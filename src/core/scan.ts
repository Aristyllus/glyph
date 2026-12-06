import fs from 'node:fs';
import path from 'node:path';
import fg from 'fast-glob';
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

export async function scanRepository(options: ScanOptions): Promise<ScanResult> {
  const startedAt = Date.now();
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

  const entries = await fg('**/*', {
    cwd: root,
    dot: true,
    onlyFiles: true,
    followSymbolicLinks: false,
    ignore: GLOB_IGNORE,
    absolute: false,
  });

  const files: FileEntry[] = [];
  const skipped = { ignored: 0, binary: 0, tooLarge: 0, redacted: 0 };

  for (const entry of entries) {
    const relPath = toPosix(entry);

    if (matcher.isIgnored(relPath)) {
      skipped.ignored += 1;
      audit.log('file.skip', { path: relPath, reason: 'ignored' });
      continue;
    }

    if (options.include.length > 0 && !matchesAny(relPath, options.include)) {
      skipped.ignored += 1;
      audit.log('file.skip', { path: relPath, reason: 'not-included' });
      continue;
    }

    if (options.exclude.length > 0 && matchesAny(relPath, options.exclude)) {
      skipped.ignored += 1;
      audit.log('file.skip', { path: relPath, reason: 'excluded' });
      continue;
    }

    if (options.redact && isSensitiveFileName(relPath)) {
      skipped.redacted += 1;
      audit.log('file.redact', { path: relPath, reason: 'sensitive' });
      continue;
    }

    const absolutePath = path.join(root, relPath);

    let size: number;
    try {
      const fileStat = fs.statSync(absolutePath);
      if (!fileStat.isFile()) {
        skipped.ignored += 1;
        audit.log('file.skip', { path: relPath, reason: 'not-a-file' });
        continue;
      }
      size = fileStat.size;
    } catch {
      skipped.ignored += 1;
      audit.log('file.skip', { path: relPath, reason: 'stat-failed' });
      continue;
    }

    if (size > options.maxFileSizeBytes) {
      skipped.tooLarge += 1;
      audit.log('file.skip', { path: relPath, reason: 'too-large', bytes: size });
      continue;
    }

    if (isKnownBinary(relPath)) {
      skipped.binary += 1;
      audit.log('file.skip', { path: relPath, reason: 'binary' });
      continue;
    }

    let language = detectLanguage(relPath);
    if (language === 'Other') {
      try {
        if (isBinaryFile(absolutePath)) {
          skipped.binary += 1;
          audit.log('file.skip', { path: relPath, reason: 'binary' });
          continue;
        }
      } catch {
        skipped.binary += 1;
        audit.log('file.skip', { path: relPath, reason: 'binary-check-failed' });
        continue;
      }
      language = 'Other';
    }

    files.push({ path: relPath, language, bytes: size });
    audit.log('file.read', { path: relPath, bytes: size });
  }

  const git = readGitInfo(root);
  const { manifests, config, packageManager } = readManifests(root, files);
  const entryPoints = findEntryPoints(files, manifests);
  const tests = findTests(files, manifests);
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
      discoveredFiles: entries.length,
      scannedFiles: files.length,
      totalBytes,
      packageManager,
      skipped,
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
    durationMs: Date.now() - startedAt,
    files: files.length,
    discovered: entries.length,
  });

  return { map, outputs };
}
