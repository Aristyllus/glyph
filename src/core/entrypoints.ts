import path from 'node:path';
import type {
  Confidence,
  EntryPoint,
  FileEntry,
  ManifestInfo,
} from '../schema/repo-map.js';

interface Candidate {
  path: string;
  reason: string;
}

interface FoundEntry {
  reason: string;
  confidence: Confidence;
  confidenceReason: string;
}

const CANDIDATES: Candidate[] = [
  { path: 'src/index.ts', reason: 'source index' },
  { path: 'src/index.tsx', reason: 'source index' },
  { path: 'src/index.js', reason: 'source index' },
  { path: 'src/index.jsx', reason: 'source index' },
  { path: 'index.ts', reason: 'source index' },
  { path: 'index.tsx', reason: 'source index' },
  { path: 'index.js', reason: 'source index' },
  { path: 'index.jsx', reason: 'source index' },
  { path: 'lib/index.js', reason: 'source index' },
  { path: 'lib/index.ts', reason: 'source index' },
  { path: 'src/main.ts', reason: 'application entry' },
  { path: 'src/main.tsx', reason: 'application entry' },
  { path: 'src/main.js', reason: 'application entry' },
  { path: 'src/cli.ts', reason: 'CLI entry' },
  { path: 'src/cli.js', reason: 'CLI entry' },
  { path: 'bin/run.js', reason: 'CLI entry' },
  { path: 'bin/run', reason: 'CLI entry' },
  { path: 'bin/cli.js', reason: 'CLI entry' },
  { path: 'cli.js', reason: 'CLI entry' },
  { path: 'app/page.tsx', reason: 'Next.js route' },
  { path: 'app/page.jsx', reason: 'Next.js route' },
  { path: 'app/page.js', reason: 'Next.js route' },
  { path: 'app/page.ts', reason: 'Next.js route' },
  { path: 'src/app/page.tsx', reason: 'Next.js route' },
  { path: 'src/app/page.jsx', reason: 'Next.js route' },
  { path: 'src/app/page.js', reason: 'Next.js route' },
  { path: 'pages/index.tsx', reason: 'Next.js page' },
  { path: 'pages/index.jsx', reason: 'Next.js page' },
  { path: 'pages/index.js', reason: 'Next.js page' },
  { path: 'pages/index.ts', reason: 'Next.js page' },
  { path: 'src/pages/index.tsx', reason: 'Next.js page' },
  { path: 'src/pages/index.jsx', reason: 'Next.js page' },
  { path: 'src/pages/index.js', reason: 'Next.js page' },
];

const CONFIDENCE_RANK: Record<Confidence, number> = { low: 1, medium: 2, high: 3 };

function manifestRelativePath(prefix: string, value: string): string {
  const cleaned = value.replace(/^\.\//, '').replace(/^\//, '');
  return path.posix.normalize(`${prefix}${cleaned}`);
}

function resolveExisting(
  prefix: string,
  value: string,
  existing: ReadonlySet<string>,
): string | null {
  const joined = manifestRelativePath(prefix, value);
  const variants = [
    joined,
    joined.replace(/\.js$/i, '.ts'),
    joined.replace(/\.js$/i, '.tsx'),
    joined.replace(/\.jsx$/i, '.tsx'),
    joined.replace(/\.mjs$/i, '.mts'),
    joined.replace(/\.cjs$/i, '.cts'),
  ];

  if (!path.posix.extname(joined)) {
    const sourceExtensions = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
    for (const extension of sourceExtensions) {
      variants.push(`${joined}${extension}`);
      variants.push(path.posix.join(joined, `index${extension}`));
    }
  }

  return variants.find((candidate) => existing.has(candidate)) ?? null;
}

function addEntry(
  found: Map<string, FoundEntry>,
  entryPath: string,
  reason: string,
  confidence: Confidence,
  confidenceReason: string,
): void {
  const existing = found.get(entryPath);
  if (!existing) {
    found.set(entryPath, { reason, confidence, confidenceReason });
    return;
  }
  if (CONFIDENCE_RANK[confidence] > CONFIDENCE_RANK[existing.confidence]) {
    found.set(entryPath, { reason, confidence, confidenceReason });
  }
}

function isSourceExportTarget(value: string): boolean {
  const cleaned = value.replace(/^\.\//, '').replace(/^\//, '');
  if (cleaned.includes('*')) return false;
  if (/\.d\.(?:ts|mts|cts)$/i.test(cleaned)) return false;
  if (/\.(?:json|css|md|html|wasm|node)$/i.test(cleaned)) return false;
  return /\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts)$/i.test(cleaned);
}

function packageForPrefix(prefix: string, manifests: readonly ManifestInfo[]): ManifestInfo | null {
  const packageJsonPath = `${prefix}package.json`;
  return (
    manifests.find(
      (manifest) => manifest.kind === 'package.json' && manifest.path === packageJsonPath,
    ) ?? null
  );
}

function hasDependency(manifest: ManifestInfo | null, name: string): boolean {
  if (!manifest) return false;
  return (
    (manifest.dependencies ?? []).includes(name) ||
    (manifest.devDependencies ?? []).includes(name)
  );
}

function confidenceForCandidate(
  candidatePath: string,
  reason: string,
  prefix: string,
  manifests: readonly ManifestInfo[],
): { confidence: Confidence; confidenceReason: string } {
  const pkg = packageForPrefix(prefix, manifests);
  const hasPackageMetadata = pkg !== null;
  const hasNext = hasDependency(pkg, 'next');
  const hasNest = hasDependency(pkg, '@nestjs/core') || hasDependency(pkg, '@nestjs/common');
  const hasCli = Boolean(
    pkg?.bin?.length ||
      pkg?.name?.includes('oclif') ||
      pkg?.name?.includes('cli') ||
      hasDependency(pkg, 'oclif') ||
      hasDependency(pkg, '@oclif/core') ||
      hasDependency(pkg, 'commander') ||
      hasDependency(pkg, 'yargs'),
  );

  const normalized = candidatePath.toLowerCase();
  if (normalized.endsWith('/app/page.tsx') || normalized.endsWith('/app/page.jsx') || normalized.endsWith('/app/page.js')) {
    return hasNext
      ? { confidence: 'high', confidenceReason: 'Next.js app router + `next` dependency' }
      : { confidence: 'medium', confidenceReason: 'Next.js `app/page` convention' };
  }
  if (normalized === 'app/page.tsx' || normalized === 'app/page.jsx' || normalized === 'app/page.js' || normalized === 'app/page.ts') {
    return hasNext
      ? { confidence: 'high', confidenceReason: 'Next.js app router + `next` dependency' }
      : { confidence: 'medium', confidenceReason: 'Next.js `app/page` convention' };
  }
  if (normalized.endsWith('/pages/index.tsx') || normalized.endsWith('/pages/index.jsx') || normalized.endsWith('/pages/index.js')) {
    return hasNext
      ? { confidence: 'high', confidenceReason: 'Next.js pages router + `next` dependency' }
      : { confidence: 'medium', confidenceReason: 'Next.js `pages/index` convention' };
  }
  if (normalized === 'pages/index.tsx' || normalized === 'pages/index.jsx' || normalized === 'pages/index.js' || normalized === 'pages/index.ts') {
    return hasNext
      ? { confidence: 'high', confidenceReason: 'Next.js pages router + `next` dependency' }
      : { confidence: 'medium', confidenceReason: 'Next.js `pages/index` convention' };
  }
  if (normalized.endsWith('/app/page.tsx') || normalized.endsWith('/app/page.jsx')) {
    return { confidence: 'medium', confidenceReason: 'Next.js route convention' };
  }
  if (normalized.endsWith('/src/app/page.tsx') || normalized.endsWith('/src/app/page.jsx') || normalized.endsWith('/src/app/page.js')) {
    return hasNext
      ? { confidence: 'high', confidenceReason: 'Next.js `src/app` + `next` dependency' }
      : { confidence: 'medium', confidenceReason: 'Next.js `src/app/page` convention' };
  }
  if (normalized.endsWith('/src/pages/index.tsx') || normalized.endsWith('/src/pages/index.jsx') || normalized.endsWith('/src/pages/index.js')) {
    return hasNext
      ? { confidence: 'high', confidenceReason: 'Next.js `src/pages` + `next` dependency' }
      : { confidence: 'medium', confidenceReason: 'Next.js `src/pages/index` convention' };
  }

  if (reason === 'application entry') {
    if (hasNest && normalized.endsWith('/src/main.ts')) {
      return { confidence: 'high', confidenceReason: 'NestJS `src/main` + framework dependency' };
    }
    if (hasNest && normalized === 'src/main.ts') {
      return { confidence: 'high', confidenceReason: 'NestJS `src/main` + framework dependency' };
    }
    return hasPackageMetadata
      ? { confidence: 'medium', confidenceReason: 'application `src/main` convention + package metadata' }
      : { confidence: 'medium', confidenceReason: 'application `src/main` convention' };
  }

  if (reason === 'CLI entry') {
    if (hasCli) return { confidence: 'high', confidenceReason: 'CLI convention + package/framework evidence' };
    if (normalized.endsWith('/bin/run.js') || normalized.endsWith('/bin/run') || normalized === 'bin/run.js' || normalized === 'bin/run') {
      return { confidence: 'medium', confidenceReason: 'CLI `bin/run` convention' };
    }
    return { confidence: 'medium', confidenceReason: 'CLI convention' };
  }

  if (reason === 'source index') {
    if (hasPackageMetadata) {
      return { confidence: 'medium', confidenceReason: 'conventional source index + package metadata' };
    }
    if (candidatePath.startsWith('lib/')) return { confidence: 'low', confidenceReason: 'library `lib/index` fallback' };
    if (candidatePath === 'cli.js') return { confidence: 'low', confidenceReason: 'CLI fallback' };
    return candidatePath.startsWith('src/')
      ? { confidence: 'medium', confidenceReason: '`src/index` convention' }
      : { confidence: 'medium', confidenceReason: 'root `index` convention' };
  }

  return { confidence: 'medium', confidenceReason: 'source convention' };
}

export function findEntryPoints(
  files: readonly FileEntry[],
  manifests: readonly ManifestInfo[],
): EntryPoint[] {
  const existing = new Set(files.map((file) => file.path));
  const found = new Map<string, FoundEntry>();

  for (const manifest of manifests) {
    if (manifest.kind !== 'package.json') continue;

    const prefix =
      manifest.path === 'package.json'
        ? ''
        : manifest.path.slice(0, -'package.json'.length);

    const fields: Array<[string, string | undefined]> = [
      ['main', manifest.main],
      ['module', manifest.module],
    ];

    for (const [field, value] of fields) {
      if (!value) continue;
      const resolved = resolveExisting(prefix, value, existing);
      if (resolved) {
        addEntry(found, resolved, `package.json ${field}`, 'high', `explicit package.json ${field}`);
      }
    }

    for (const bin of manifest.bin ?? []) {
      const resolved = resolveExisting(prefix, bin, existing);
      if (resolved) addEntry(found, resolved, 'package.json bin', 'high', 'explicit package.json bin');
    }

    for (const exportTarget of manifest.exports ?? []) {
      if (!isSourceExportTarget(exportTarget)) continue;
      const resolved = resolveExisting(prefix, exportTarget, existing);
      if (resolved) {
        addEntry(found, resolved, 'package.json exports', 'high', 'explicit package.json exports');
      }
    }

    for (const candidate of CANDIDATES) {
      const candidatePath = `${prefix}${candidate.path}`;
      if (!existing.has(candidatePath)) continue;
      const confidence = confidenceForCandidate(candidatePath, candidate.reason, prefix, manifests);
      addEntry(found, candidatePath, candidate.reason, confidence.confidence, confidence.confidenceReason);
    }
  }

  // Source conventions work even in repositories without package metadata.
  for (const candidate of CANDIDATES) {
    if (!existing.has(candidate.path)) continue;
    const confidence = confidenceForCandidate(candidate.path, candidate.reason, '', manifests);
    addEntry(found, candidate.path, candidate.reason, confidence.confidence, confidence.confidenceReason);
  }

  return [...found.entries()]
    .map(([entryPath, entry]) => ({
      path: entryPath,
      reason: entry.reason,
      confidence: entry.confidence,
      confidenceReason: entry.confidenceReason,
    }))
    .sort((a, b) => a.path.localeCompare(b.path));
}
