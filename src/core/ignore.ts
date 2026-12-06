import fs from 'node:fs';
import path from 'node:path';
import ignore from 'ignore';

const DENY_PATTERNS = [
  'node_modules/',
  '.git/',
  '.next/',
  '.nuxt/',
  '.output/',
  '.svelte-kit/',
  'dist/',
  'build/',
  'out/',
  'coverage/',
  '.cache/',
  '.turbo/',
  '.vercel/',
  '.venv/',
  'venv/',
  '__pycache__/',
  'vendor/',
  'target/',
  '.glyph/',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'npm-shrinkwrap.json',
  'bun.lockb',
  '*.min.js',
  '*.min.css',
  '*.map',
];

export interface IgnoreMatcher {
  isIgnored(relPath: string): boolean;
}

export function createIgnoreMatcher(
  root: string,
  extraPatterns: string[] = [],
): IgnoreMatcher {
  const matcher = ignore();
  matcher.add(DENY_PATTERNS);

  for (const name of ['.gitignore', '.glyphignore']) {
    const filePath = path.join(root, name);
    try {
      if (fs.existsSync(filePath)) {
        matcher.add(fs.readFileSync(filePath, 'utf8'));
      }
    } catch {
      // A malformed ignore file should not abort the scan.
    }
  }

  if (extraPatterns.length > 0) matcher.add(extraPatterns);

  return {
    isIgnored(relPath: string): boolean {
      const normalized = relPath.replaceAll('\\', '/');
      if (normalized.length === 0) return false;
      return matcher.ignores(normalized);
    },
  };
}
