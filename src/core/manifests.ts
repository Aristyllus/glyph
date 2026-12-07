import fs from 'node:fs';
import path from 'node:path';
import type { ConfigFile, FileEntry, ManifestInfo } from '../schema/repo-map.js';
import { parseJsonc } from './jsonc.js';
import {
  hasWorkspacePatterns,
  matchWorkspacePackage,
  normalizeWorkspaces,
  packageNoiseRank,
  readPnpmWorkspacePackages,
  workspacePatterns,
} from './workspaces.js';

export interface ManifestScanResult {
  manifests: ManifestInfo[];
  config: ConfigFile[];
  packageManager: string | null;
}

interface PackageJson {
  name?: unknown;
  version?: unknown;
  scripts?: unknown;
  dependencies?: unknown;
  devDependencies?: unknown;
  workspaces?: unknown;
  main?: unknown;
  module?: unknown;
  bin?: unknown;
  exports?: unknown;
  packageManager?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function normalizeBin(value: unknown): string[] | undefined {
  if (typeof value === 'string') return [value];
  if (isRecord(value)) {
    const values = Object.values(value).filter(
      (item): item is string => typeof item === 'string',
    );
    return values.length > 0 ? values : undefined;
  }
  return undefined;
}

function normalizeScripts(value: unknown): ManifestInfo['scripts'] {
  if (!isRecord(value)) return undefined;
  const scripts = Object.entries(value)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    .map(([name, command]) => ({ name, command }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return scripts.length > 0 ? scripts : undefined;
}

function normalizeExports(value: unknown): string[] | undefined {
  const targets: string[] = [];
  collectExports(value, targets);
  const unique = [...new Set(targets)].sort();
  return unique.length > 0 ? unique : undefined;
}

function collectExports(value: unknown, targets: string[]): void {
  if (typeof value === 'string') {
    addExportTarget(value, targets);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectExports(item, targets);
    return;
  }
  if (!isRecord(value)) return;

  const entries = Object.entries(value);
  const hasSubpaths = entries.some(([key]) => key === '.' || key.startsWith('.'));
  if (hasSubpaths) {
    if ('.' in value) collectExports(value['.'], targets);
    return;
  }

  for (const [condition, nested] of entries) {
    if (condition === 'types') continue;
    collectExports(nested, targets);
  }
}

function addExportTarget(value: string, targets: string[]): void {
  const target = value.replace(/^\.\//, '').replace(/^\//, '');
  if (!target || target.includes('*')) return;
  if (/\.d\.(?:ts|mts|cts)$/i.test(target)) return;
  if (!/\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts)$/i.test(target)) return;
  targets.push(target);
}

function normalizeDependencyNames(value: unknown): string[] | undefined {
  if (!isRecord(value)) return undefined;
  const names = Object.keys(value).sort();
  return names.length > 0 ? names : undefined;
}

function normalizePackageManager(value: unknown): string | undefined {
  const raw = asString(value);
  if (!raw) return undefined;
  const name = raw.split('@')[0];
  return name || undefined;
}

function classifyConfig(relPath: string): string | null {
  const base = path.posix.basename(relPath);
  const lower = base.toLowerCase();

  if (lower === '.editorconfig') return 'editorconfig';
  if (lower === 'dockerfile' || lower.startsWith('dockerfile.')) return 'docker';
  if (/^docker-compose.*\.ya?ml$/.test(lower)) return 'docker-compose';
  if (
    relPath.startsWith('.github/workflows/') &&
    (lower.endsWith('.yml') || lower.endsWith('.yaml'))
  ) {
    return 'ci';
  }
  if (lower === '.gitlab-ci.yml') return 'ci';
  if (lower === 'pnpm-workspace.yaml' || lower === 'pnpm-workspace.yml') return 'workspace';
  if (lower === 'makefile') return 'make';
  if (
    /^(eslint|prettier|vitest|jest|playwright|cypress|tailwind|postcss|vite|next|nuxt|astro|svelte|webpack|rollup|tsup|babel)\.config\.(js|mjs|cjs|ts|mts|cts)$/.test(
      lower,
    )
  ) {
    return 'tool-config';
  }
  if (lower.startsWith('.eslintrc')) return 'eslint';
  if (lower.startsWith('.prettierrc')) return 'prettier';
  if (lower === 'codeowners' || relPath.endsWith('/CODEOWNERS')) return 'ownership';

  return null;
}

function detectPackageManager(
  root: string,
  manifests: readonly ManifestInfo[],
): string | null {
  const rootManifest = manifests.find((manifest) => manifest.path === 'package.json');
  if (rootManifest?.packageManager) return rootManifest.packageManager;

  const lockfiles: Array<[string, string]> = [
    ['pnpm-lock.yaml', 'pnpm'],
    ['yarn.lock', 'yarn'],
    ['bun.lockb', 'bun'],
    ['package-lock.json', 'npm'],
  ];

  for (const [name, manager] of lockfiles) {
    if (fs.existsSync(path.join(root, name))) return manager;
  }

  return null;
}

function readPackageJsonFile(absolutePath: string): PackageJson | null {
  try {
    return parseJsonc<PackageJson>(fs.readFileSync(absolutePath, 'utf8')) ?? null;
  } catch {
    return null;
  }
}

export function readManifests(
  root: string,
  files: readonly FileEntry[],
): ManifestScanResult {
  const manifests: ManifestInfo[] = [];
  const discoveredPackagePaths = files
    .filter((file) => path.posix.basename(file.path) === 'package.json')
    .map((file) => file.path)
    .sort();

  const rootPackageJson = readPackageJsonFile(path.join(root, 'package.json'));
  const pnpmWorkspacePackages = readPnpmWorkspacePackages(root);
  const rootWorkspaces = normalizeWorkspaces(rootPackageJson?.workspaces) ?? [];
  const workspacePatternList = workspacePatterns(rootWorkspaces, pnpmWorkspacePackages);
  const matchingWorkspace = hasWorkspacePatterns(workspacePatternList);

  function packageRank(packageJsonPath: string): number {
    if (packageJsonPath === 'package.json') return 0;
    if (matchingWorkspace && matchWorkspacePackage(packageJsonPath, workspacePatternList)) return 1;
    return packageNoiseRank(packageJsonPath);
  }

  const packagePaths = discoveredPackagePaths.sort((a, b) => packageRank(a) - packageRank(b));

  for (const relPath of packagePaths) {
    const absolutePath = path.join(root, relPath);
    try {
      const parsed = readPackageJsonFile(absolutePath);
      if (!parsed) continue;

      let workspaces = normalizeWorkspaces(parsed.workspaces);
      if (relPath === 'package.json') {
        const merged = [...new Set([...(workspaces ?? []), ...pnpmWorkspacePackages])];
        workspaces = merged.length > 0 ? merged : undefined;
      }

      manifests.push({
        path: relPath,
        kind: 'package.json',
        name: asString(parsed.name),
        version: asString(parsed.version),
        scripts: normalizeScripts(parsed.scripts),
        dependencies: normalizeDependencyNames(parsed.dependencies),
        devDependencies: normalizeDependencyNames(parsed.devDependencies),
        workspaces,
        main: asString(parsed.main),
        module: asString(parsed.module),
        bin: normalizeBin(parsed.bin),
        hasExports: parsed.exports !== undefined,
        exports: normalizeExports(parsed.exports),
        packageManager: normalizePackageManager(parsed.packageManager),
      });
    } catch {
      // A broken package.json should not abort the scan.
    }
  }

  for (const file of files) {
    const base = path.posix.basename(file.path);
    if (!/^(tsconfig|jsconfig)(\.[\w-]+)?\.json$/.test(base)) continue;
    manifests.push({ path: file.path, kind: base.startsWith('tsconfig') ? 'tsconfig.json' : 'jsconfig.json' });
  }

  const config: ConfigFile[] = [];
  for (const file of files) {
    const kind = classifyConfig(file.path);
    if (kind) config.push({ path: file.path, kind });
  }

  return {
    manifests,
    config: config.sort((a, b) => a.path.localeCompare(b.path)),
    packageManager: detectPackageManager(root, manifests),
  };
}
