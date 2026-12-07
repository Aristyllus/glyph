import fs from 'node:fs';
import path from 'node:path';
import { minimatch } from 'minimatch';
import type { ScanOptions } from '../config.js';
import {
  SCHEMA_VERSION,
  type FileEntry,
  type RepoMap,
} from '../schema/repo-map.js';
import { AuditLogger } from './audit.js';
import { findEntryPoints } from './entrypoints.js';
import {
  detectLanguage,
  summarizeLanguages,
  summarizeLayout,
} from './languages.js';
import { readGitInfo } from './git.js';
import { createIgnoreMatcher } from './ignore.js';
import {
  isBinaryFile,
  isKnownBinary,
  isSensitiveFileName,
  toPosix,
} from './fs.js';
import { readManifests } from './manifests.js';
import { findRisks } from './risks.js';
import { findTestSourceMappings } from './test-mapping.js';
import { findTests } from './tests.js';
import { writeJson } from '../render/json.js';
import { renderContextMarkdown } from '../render/context-md.js';
import { renderAnalysisMarkdown } from '../render/analysis-md.js';

const GLOB_IGNORE = [
  '**/node_modules/**',
  '**/.git/**',
  '**/.next/**',
  '**/dist/**',
  '**/build/**',
  '**/out/**',
  '**/coverage/**',
  '**/.cache/**',
  '**/.turbo/**',
  '**/.vercel/**',
];

const PRUNE_DIRECTORIES = new Set([
  '.git',
  '.glyph',
  'node_modules',
  '.next',
  '.nuxt',
  '.output',
  '.svelte-kit',
  'dist',
  'build',
  'out',
  'coverage',
  '.cache',
  '.turbo',
  '.vercel',
  '.venv',
  'venv',
  '__pycache__',
  'vendor',
  'target',
  '.docusaurus',
  '.cache-loader',
  'storybook-static',
  '__generated__',
  'generated',
  'tmp',
  'temp',
  'third_party',
  'third-party',
]);

const PROTECTED_FILE_PRIORITY = new Map<string, number>([
  ['package.json', 0],
  ['pnpm-workspace.yaml', 1],
  ['pnpm-workspace.yml', 1],
  ['package-lock.json', 2],
  ['pnpm-lock.yaml', 2],
  ['yarn.lock', 2],
  ['bun.lockb', 2],
  ['tsconfig.json', 3],
  ['jsconfig.json', 3],
  ['readme.md', 4],
  ['license', 4],
  ['.gitignore', 4],
  ['.glyphignore', 4],
]);

export interface ScanResult {
  map: RepoMap;
  outputs: {
    repoMap?: string;
    context?: string;
    analysis?: string;
    audit: string;
  };
}

function relativeInside(root: string, target: string): string | null {
  const relative = path.relative(root, target);
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    return null;
  }
  return toPosix(relative);
}

function matchesAny(relPath: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => minimatch(relPath, pattern, { dot: true }));
}

type TruncationReason = 'max-files' | 'max-depth' | 'scan-time-budget';

export async function scanRepository(options: ScanOptions): Promise<ScanResult> {
  const now = options.now ?? Date.now;
  const startedAt = now();
  const root = path.resolve(options.root);

  if (!fs.existsSync(root)) {
    throw new Error(`Repository path not found: ${root}`);
  }

  const rootStat = fs.statSync(root);
  if (!rootStat.isDirectory()) throw new Error(`Not a directory: ${root}`);

  const outDir = path.resolve(options.outDir);
  fs.mkdirSync(outDir, { recursive: true });

  const auditPath = path.join(outDir, 'run.log');
  const audit = new AuditLogger(auditPath);
  audit.log('scan.start', { root, outDir, version: options.version });

  const outputRelative = relativeInside(root, outDir);
  const extraIgnore = outputRelative
    ? [`${outputRelative}/`, `${outputRelative}/**`]
    : [];
  const matcher = createIgnoreMatcher(root, extraIgnore);

  const maxFiles = Math.max(1, Math.floor(options.maxFiles));
  const maxDepth = Math.max(0, Math.floor(options.maxDepth));
  const scanTimeBudgetMs = Math.max(0, Math.floor(options.scanTimeBudgetMs));
  const summaryMode = options.summaryMode;

  const files: FileEntry[] = [];
  const skipped = { ignored: 0, binary: 0, tooLarge: 0, redacted: 0 };
  const truncationReasons = new Set<TruncationReason>();
  let discoveredFiles = 0;
  let omittedFiles = 0;
  let omittedDirectories = 0;
  let discoveredComplete = true;

  function markTruncated(reason: TruncationReason): void {
    truncationReasons.add(reason);
    discoveredComplete = false;
  }

  function timeExpired(): boolean {
    return now() - startedAt >= scanTimeBudgetMs;
  }

  function checkStopScanning(): boolean {
    if (files.length >= maxFiles) {
      markTruncated('max-files');
      return true;
    }
    if (timeExpired()) {
      markTruncated('scan-time-budget');
      return true;
    }
    return false;
  }

  async function scanFile(relPath: string): Promise<void> {
    if (checkStopScanning()) {
      omittedFiles += 1;
      return;
    }

    if (matcher.isIgnored(relPath)) {
      skipped.ignored += 1;
      audit.log('file.skip', { path: relPath, reason: 'ignored' });
      return;
    }

    if (options.include.length > 0 && !matchesAny(relPath, options.include)) {
      skipped.ignored += 1;
      audit.log('file.skip', { path: relPath, reason: 'not-included' });
      return;
    }

    if (options.exclude.length > 0 && matchesAny(relPath, options.exclude)) {
      skipped.ignored += 1;
      audit.log('file.skip', { path: relPath, reason: 'excluded' });
      return;
    }

    if (options.redact && isSensitiveFileName(relPath)) {
      skipped.redacted += 1;
      audit.log('file.redact', { path: relPath, reason: 'sensitive' });
      return;
    }

    const absolutePath = path.join(root, relPath);

    let size: number;
    try {
      const fileStat = fs.statSync(absolutePath);
      if (!fileStat.isFile()) {
        skipped.ignored += 1;
        audit.log('file.skip', { path: relPath, reason: 'not-a-file' });
        return;
      }
      size = fileStat.size;
    } catch {
      skipped.ignored += 1;
      audit.log('file.skip', { path: relPath, reason: 'stat-failed' });
      return;
    }

    if (size > options.maxFileSizeBytes) {
      skipped.tooLarge += 1;
      audit.log('file.skip', { path: relPath, reason: 'too-large', bytes: size });
      return;
    }

    if (isKnownBinary(relPath)) {
      skipped.binary += 1;
      audit.log('file.skip', { path: relPath, reason: 'binary' });
      return;
    }

    let language = detectLanguage(relPath);
    if (language === 'Other') {
      try {
        if (isBinaryFile(absolutePath)) {
          skipped.binary += 1;
          audit.log('file.skip', { path: relPath, reason: 'binary' });
          return;
        }
      } catch {
        skipped.binary += 1;
        audit.log('file.skip', { path: relPath, reason: 'binary-check-failed' });
        return;
      }
      language = 'Other';
    }

    if (checkStopScanning()) {
      omittedFiles += 1;
      return;
    }

    files.push({ path: relPath, language, bytes: size });
    audit.log('file.read', { path: relPath, bytes: size });
  }

  function directoryIgnored(relPath: string): boolean {
    return matchesAny(relPath + '/__glyph_probe__', GLOB_IGNORE);
  }

  async function scanDirectory(absoluteDir: string, relativeDir: string, depth: number): Promise<void> {
    if (checkStopScanning()) return;

    let directoryEntries: fs.Dirent[];
    try {
      directoryEntries = await fs.promises.readdir(absoluteDir, { withFileTypes: true });
    } catch {
      skipped.ignored += 1;
      audit.log('file.skip', { path: relativeDir, reason: 'stat-failed' });
      return;
    }

    const fileEntries = directoryEntries.filter((entry) => entry.isFile());
    const directoryEntriesOnly = directoryEntries
      .filter((entry) => entry.isDirectory())
      .filter((entry) => {
        const relPath = toPosix(relativeDir ? `${relativeDir}/${entry.name}` : entry.name);
        const lowerName = entry.name.toLowerCase();
        return (
          !PRUNE_DIRECTORIES.has(lowerName) &&
          !directoryIgnored(relPath) &&
          !matchesAny(relPath, options.exclude)
        );
      });
    const symlinkEntries = directoryEntries.filter((entry) => entry.isSymbolicLink());

    fileEntries.sort((a, b) => {
      const aName = a.name.toLowerCase();
      const bName = b.name.toLowerCase();
      const aPriority = PROTECTED_FILE_PRIORITY.get(aName) ?? 99;
      const bPriority = PROTECTED_FILE_PRIORITY.get(bName) ?? 99;
      return aPriority - bPriority || a.name.localeCompare(b.name);
    });
    directoryEntriesOnly.sort((a, b) => a.name.localeCompare(b.name));
    symlinkEntries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of symlinkEntries) {
      const relPath = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
      skipped.ignored += 1;
      audit.log('file.skip', { path: toPosix(relPath), reason: 'symlink' });
    }

    for (const entry of fileEntries) {
      if (checkStopScanning()) break;
      const relPath = toPosix(relativeDir ? `${relativeDir}/${entry.name}` : entry.name);
      discoveredFiles += 1;
      await scanFile(relPath);
    }

    if (timeExpired()) {
      markTruncated('scan-time-budget');
      return;
    }

    for (const entry of directoryEntriesOnly) {
      const relPath = toPosix(relativeDir ? `${relativeDir}/${entry.name}` : entry.name);

      if (checkStopScanning()) break;
      if (depth >= maxDepth) {
        omittedDirectories += 1;
        markTruncated('max-depth');
        continue;
      }

      await scanDirectory(path.join(absoluteDir, entry.name), relPath, depth + 1);
      if (checkStopScanning()) break;
    }
  }

  await scanDirectory(root, '', 0);
  files.sort((a, b) => a.path.localeCompare(b.path));

  if (
    (truncationReasons.has('max-files') || truncationReasons.has('scan-time-budget')) &&
    omittedFiles === 0
  ) {
    omittedFiles = 1;
  }
  const truncationReasonsSorted = [...truncationReasons].sort();
  const warnings: string[] = [];
  if (truncationReasons.has('max-files')) {
    warnings.push(`Stopped after scanning ${maxFiles} files; results are partial. Increase --max-files or narrow scan scope.`);
  }
  if (truncationReasons.has('max-depth')) {
    warnings.push(`Skipped directories deeper than max depth ${maxDepth}; results are partial. Increase --max-depth.`);
  }
  if (truncationReasons.has('scan-time-budget')) {
    warnings.push(`Scan time budget ${scanTimeBudgetMs}ms expired; results are partial. Increase --scan-time-budget.`);
  }

  const truncation = {
    truncated: truncationReasons.size > 0,
    summaryMode,
    reasons: truncationReasonsSorted,
    maxFiles,
    maxDepth,
    scanTimeBudgetMs,
    omittedFiles,
    omittedDirectories,
    discoveredComplete,
    warnings,
  };

  const git = readGitInfo(root);
  const { manifests, config, packageManager } = readManifests(root, files);
  const entryPoints = findEntryPoints(files, manifests);
  const testInfo = findTests(files, manifests);
  const tests = {
    ...testInfo,
    sourceMappings: findTestSourceMappings(root, files, testInfo.files),
  };
  const risks = findRisks({
    files,
    manifests,
    config,
    entryPoints,
    tests,
    git,
    packageManager,
  });

  const languages = summarizeLanguages(files);
  const layout = summarizeLayout(files);
  const totalBytes = files.reduce((sum, file) => sum + file.bytes, 0);
  const rootPackage = manifests.find(
    (manifest) => manifest.path === 'package.json',
  );

  const map: RepoMap = {
    schemaVersion: SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    tool: { name: 'glyph', version: options.version },
    target: {
      name: rootPackage?.name ?? path.basename(root),
      path: root,
    },
    git,
    repo: {
      discoveredFiles,
      scannedFiles: files.length,
      totalBytes,
      packageManager,
      skipped,
      truncation,
    },
    languages,
    layout,
    files,
    manifests,
    entryPoints,
    tests,
    config,
    risks,
    audit: {
      logPath: path.join(options.outDir, 'run.log'),
      events: audit.events,
    },
  };

  const outputs: ScanResult['outputs'] = { audit: auditPath };

  if (options.format === 'json' || options.format === 'both') {
    const outputPath = path.join(outDir, 'repo-map.json');
    writeJson(outputPath, map);
    outputs.repoMap = outputPath;
    audit.log('output.write', { path: outputPath });
  }

  if (options.format === 'md' || options.format === 'both') {
    const contextPath = path.join(outDir, 'CONTEXT.md');
    fs.writeFileSync(contextPath, renderContextMarkdown(map), 'utf8');
    outputs.context = contextPath;
    audit.log('output.write', { path: contextPath });

    const analysisPath = path.join(outDir, 'analysis.md');
    fs.writeFileSync(analysisPath, renderAnalysisMarkdown(map), 'utf8');
    outputs.analysis = analysisPath;
    audit.log('output.write', { path: analysisPath });
  }

  audit.log('scan.complete', {
    durationMs: now() - startedAt,
    files: files.length,
    discovered: discoveredFiles,
  });

  return { map, outputs };
}
