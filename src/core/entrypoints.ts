import path from 'node:path';
import type { EntryPoint, FileEntry, ManifestInfo } from '../schema/repo-map.js';

const CANDIDATES: Array<{ path: string; reason: string }> = [
  { path: 'src/index.ts', reason: 'source index' },
  { path: 'src/index.tsx', reason: 'source index' },
  { path: 'src/index.js', reason: 'source index' },
  { path: 'index.ts', reason: 'source index' },
  { path: 'index.js', reason: 'source index' },
  { path: 'src/main.ts', reason: 'application entry' },
  { path: 'src/main.tsx', reason: 'application entry' },
  { path: 'src/main.js', reason: 'application entry' },
  { path: 'src/cli.ts', reason: 'CLI entry' },
  { path: 'src/cli.js', reason: 'CLI entry' },
  { path: 'app/page.tsx', reason: 'Next.js route' },
  { path: 'src/app/page.tsx', reason: 'Next.js route' },
  { path: 'pages/index.tsx', reason: 'Next.js page' },
  { path: 'src/pages/index.tsx', reason: 'Next.js page' },
];

function manifestRelativePath(prefix: string, value: string): string {
  return path.posix.normalize(`${prefix}${value.replace(/^\.\//, '')}`);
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
    joined.replace(/\.mjs$/i, '.mts'),
    joined.replace(/\.cjs$/i, '.cts'),
  ];

  return variants.find((candidate) => existing.has(candidate)) ?? null;
}

export function findEntryPoints(
  files: readonly FileEntry[],
  manifests: readonly ManifestInfo[],
): EntryPoint[] {
  const existing = new Set(files.map((file) => file.path));
  const found = new Map<string, string>();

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
      if (resolved) found.set(resolved, `package.json ${field}`);
    }

    for (const bin of manifest.bin ?? []) {
      const resolved = resolveExisting(prefix, bin, existing);
      if (resolved) found.set(resolved, 'package.json bin');
    }
  }

  for (const candidate of CANDIDATES) {
    if (existing.has(candidate.path) && !found.has(candidate.path)) {
      found.set(candidate.path, candidate.reason);
    }
  }

  return [...found.entries()]
    .map(([entryPath, reason]) => ({ path: entryPath, reason }))
    .sort((a, b) => a.path.localeCompare(b.path));
}
