import fs from 'node:fs';
import path from 'node:path';
import { minimatch } from 'minimatch';
import { toPosix } from './fs.js';

export function normalizeWorkspaces(value: unknown): string[] | undefined {
  if (Array.isArray(value)) {
    const patterns = value.filter((item): item is string => typeof item === 'string');
    return patterns.length > 0 ? patterns : undefined;
  }
  if (isRecord(value) && Array.isArray(value.packages)) {
    const patterns = value.packages.filter((item): item is string => typeof item === 'string');
    return patterns.length > 0 ? patterns : undefined;
  }
  return undefined;
}

export function readPnpmWorkspacePackages(root: string): string[] {
  let text = '';
  try {
    text = fs.readFileSync(path.join(root, 'pnpm-workspace.yaml'), 'utf8');
  } catch {
    return [];
  }
  return parsePnpmWorkspacePackages(text);
}

export function parsePnpmWorkspacePackages(text: string): string[] {
  const lines = text.replaceAll('\r\n', '\n').split('\n');
  const patterns: string[] = [];
  let inPackages = false;

  for (const rawLine of lines) {
    const line = rawLine.replace(/\r$/, '');
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (/^packages\s*:/.test(line)) {
      const rest = line.replace(/^packages\s*:\s*/, '').trim();
      if (rest.startsWith('[')) patterns.push(...parseInlineList(rest));
      inPackages = !rest.startsWith('[');
      continue;
    }

    if (inPackages) {
      const listItem = /^\s*-\s*(.*)$/.exec(line);
      if (listItem) {
        const value = listItem[1] ?? '';
        const scalar = parseScalar(value);
        if (scalar) patterns.push(scalar);
        continue;
      }
      if (!/^\s/.test(line)) inPackages = false;
    }
  }

  return patterns;
}

export function workspacePatterns(
  rootPackageWorkspaces: readonly string[] | undefined,
  pnpmWorkspacePackages: readonly string[] = [],
): string[] {
  return [...new Set([...(rootPackageWorkspaces ?? []), ...pnpmWorkspacePackages])];
}

export function hasWorkspacePatterns(patterns: readonly string[]): boolean {
  return patterns.some((pattern) => !pattern.startsWith('!'));
}

export function matchWorkspacePackage(
  packageJsonPath: string,
  patterns: readonly string[],
): boolean {
  const normalizedPath = normalizeRelPath(packageJsonPath);
  if (normalizedPath === 'package.json') return false;
  if (patterns.length === 0) return false;

  const packageDir = path.posix.dirname(normalizedPath);
  let matched = false;

  for (const rawPattern of patterns) {
    if (rawPattern.length === 0) continue;
    const negated = rawPattern.startsWith('!');
    const pattern = normalizeRelPath(rawPattern.replace(/^!/, ''));
    if (!pattern) continue;
    if (matchesSinglePattern(pattern, packageDir, normalizedPath)) matched = !negated;
  }

  return matched;
}

export function packageNoiseRank(packageJsonPath: string): number {
  const normalized = normalizeRelPath(packageJsonPath);
  const dir = path.posix.dirname(normalized);
  if (dir === '.') return 0;
  const segments = dir.split('/').map((segment) => segment.toLowerCase());
  const noise = segments.some((segment) =>
    [
      'node_modules',
      '.git',
      'dist',
      'build',
      'out',
      'coverage',
      'vendor',
      '.next',
      '.nuxt',
      '.output',
      '.turbo',
      '.cache',
      '.venv',
      'target',
      '__fixtures__',
      'fixtures',
      'fixture',
      'e2e',
      'test',
      'tests',
      '__tests__',
      'spec',
      'specs',
      'examples',
      'example',
      'docs',
      'doc',
    ].includes(segment),
  );
  return noise ? 3 : 2;
}

function matchesSinglePattern(pattern: string, packageDir: string, packageJsonPath: string): boolean {
  const cleanPattern = pattern.replace(/^\.\//, '').replace(/\/$/, '');
  if (!cleanPattern) return false;

  if (cleanPattern === packageDir) return true;
  if (cleanPattern === packageJsonPath) return true;
  if (cleanPattern === `${packageDir}/package.json`) return true;
  if (cleanPattern === `${packageDir}/**`) return true;
  if (cleanPattern.endsWith('/package.json')) {
    return minimatch(packageJsonPath, cleanPattern, { dot: true });
  }

  if (minimatch(packageDir, cleanPattern, { dot: true })) return true;
  if (minimatch(packageJsonPath, cleanPattern, { dot: true })) return true;

  // Pnpm `packages/*` and `packages/**` forms match package directories. These
  // explicit checks keep directory matching stable across platforms.
  if (cleanPattern.endsWith('/**')) {
    return minimatch(packageDir, cleanPattern.slice(0, -3), { dot: true });
  }
  if (cleanPattern.endsWith('/*')) {
    const parent = cleanPattern.slice(0, -2);
    return minimatch(packageDir, `${parent}/*`, { dot: true });
  }

  return false;
}

function normalizeRelPath(value: string): string {
  return toPosix(value.replace(/^\.\//, '')).replace(/\/$/, '');
}

function parseInlineList(text: string): string[] {
  const inner = text.replace(/^\[/, '').replace(/\].*$/, '');
  const results: string[] = [];
  const matcher = /'([^']*)'|"([^"]*)"|([^,\]]+)/g;
  let match: RegExpExecArray | null;
  while ((match = matcher.exec(inner)) !== null) {
    const value = match[1] ?? match[2] ?? match[3] ?? '';
    const scalar = parseScalar(value);
    if (scalar) results.push(scalar);
  }
  return results;
}

function parseScalar(text: string): string {
  let value = text.trim();
  if (!value) return '';
  if (value.startsWith('[')) return '';

  const quote = value[0];
  if (quote === "'" || quote === '"') {
    const end = value.indexOf(quote, 1);
    if (end > 0) return value.slice(1, end);
    return value.slice(1).trim();
  }

  const commentIndex = value.search(/\s+#/);
  if (commentIndex >= 0) value = value.slice(0, commentIndex).trim();
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
