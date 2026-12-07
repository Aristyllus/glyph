import fs from 'node:fs';
import path from 'node:path';
import fg from 'fast-glob';
import ignore from 'ignore';
import { toPosix } from './fs.js';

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
  '.docusaurus/',
  '.cache-loader/',
  'storybook-static/',
  '__generated__/',
  'generated/',
  'tmp/',
  'temp/',
  'third_party/',
  'third-party/',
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
      if (fs.existsSync(filePath)) matcher.add(fs.readFileSync(filePath, 'utf8'));
    } catch {
      // A malformed ignore file should not abort the scan.
    }
  }

  const nestedIgnoreFiles = fg.sync(['**/.gitignore', '**/.glyphignore'], {
    cwd: root,
    dot: true,
    onlyFiles: true,
    followSymbolicLinks: false,
    ignore: [
      '**/node_modules/**',
      '**/.git/**',
      '**/dist/**',
      '**/build/**',
      '**/out/**',
      '**/coverage/**',
      '**/.glyph/**',
    ],
  });

  for (const rawRelPath of nestedIgnoreFiles.sort()) {
    const relPath = toPosix(rawRelPath);
    if (relPath === '.gitignore' || relPath === '.glyphignore') continue;

    const baseDir = path.posix.dirname(relPath);
    try {
      const contents = fs.readFileSync(path.join(root, relPath), 'utf8');
      const scoped = scopeIgnoreFile(contents, baseDir);
      if (scoped.length > 0) matcher.add(scoped);
    } catch {
      // A malformed or unreadable nested ignore file should not abort the scan.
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

function scopeIgnoreFile(contents: string, baseDir: string): string[] {
  const scoped: string[] = [];
  for (const rawLine of contents.replaceAll('\r\n', '\n').split('\n')) {
    const rule = scopeIgnorePattern(rawLine, baseDir);
    if (rule) scoped.push(rule);
  }
  return scoped;
}

function scopeIgnorePattern(rawLine: string, baseDir: string): string | null {
  const trimmed = rawLine.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;

  let pattern = trimmed;
  let negated = false;
  if (pattern.startsWith('!')) {
    negated = true;
    pattern = pattern.slice(1);
  } else if (pattern.startsWith('\\!')) {
    pattern = pattern.slice(1);
  } else if (pattern.startsWith('\\#')) {
    pattern = pattern.slice(1);
  }

  if (!pattern) return null;

  let anchored = false;
  if (pattern.startsWith('/')) {
    anchored = true;
    pattern = pattern.slice(1);
  }

  let directoryOnly = false;
  if (pattern.endsWith('/')) {
    directoryOnly = true;
    pattern = pattern.slice(0, -1);
  }
  if (!pattern) return null;

  const containsSlash = pattern.includes('/');
  const scope = baseDir === '.' || baseDir.length === 0 ? '' : `${baseDir}/`;
  const directorySuffix = directoryOnly ? '/' : '';
  const valueWithDirectorySuffix = `${pattern}${directorySuffix}`;

  let scopedPattern: string;
  if (anchored || containsSlash) {
    scopedPattern = `${scope}${valueWithDirectorySuffix}`;
  } else if (pattern === '**') {
    scopedPattern = `${scope}**${directorySuffix}`;
  } else {
    scopedPattern = `${scope}**/${valueWithDirectorySuffix}`;
  }

  return `${negated ? '!' : ''}${scopedPattern}`;
}
