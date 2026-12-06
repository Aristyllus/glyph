import path from 'node:path';
import type { DirectoryStat, FileEntry, LanguageStat } from '../schema/repo-map.js';

const EXTENSION_LANGUAGE: Record<string, string> = {
  '.ts': 'TypeScript',
  '.tsx': 'TypeScript',
  '.mts': 'TypeScript',
  '.cts': 'TypeScript',
  '.js': 'JavaScript',
  '.jsx': 'JavaScript',
  '.mjs': 'JavaScript',
  '.cjs': 'JavaScript',
  '.json': 'JSON',
  '.jsonc': 'JSON',
  '.md': 'Markdown',
  '.mdx': 'MDX',
  '.css': 'CSS',
  '.scss': 'SCSS',
  '.sass': 'Sass',
  '.less': 'Less',
  '.html': 'HTML',
  '.yml': 'YAML',
  '.yaml': 'YAML',
  '.toml': 'TOML',
  '.py': 'Python',
  '.go': 'Go',
  '.rs': 'Rust',
  '.java': 'Java',
  '.rb': 'Ruby',
  '.php': 'PHP',
  '.sh': 'Shell',
  '.ps1': 'PowerShell',
  '.sql': 'SQL',
  '.graphql': 'GraphQL',
  '.gql': 'GraphQL',
  '.vue': 'Vue',
  '.svelte': 'Svelte',
};

export function detectLanguage(relPath: string): string {
  return EXTENSION_LANGUAGE[path.extname(relPath).toLowerCase()] ?? 'Other';
}

export function summarizeLanguages(files: readonly FileEntry[]): LanguageStat[] {
  const byName = new Map<string, { files: number; bytes: number }>();
  let totalBytes = 0;

  for (const file of files) {
    totalBytes += file.bytes;
    const current = byName.get(file.language) ?? { files: 0, bytes: 0 };
    current.files += 1;
    current.bytes += file.bytes;
    byName.set(file.language, current);
  }

  return [...byName.entries()]
    .map(([name, stat]) => ({
      name,
      files: stat.files,
      bytes: stat.bytes,
      percentage:
        totalBytes === 0 ? 0 : Math.round((stat.bytes / totalBytes) * 1000) / 10,
    }))
    .sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name));
}

export function summarizeLayout(files: readonly FileEntry[]): DirectoryStat[] {
  const byDirectory = new Map<string, { files: number; bytes: number }>();

  for (const file of files) {
    const segments = file.path.split('/');
    const first = segments[0];
    const directory = segments.length > 1 && first ? first : '(root)';
    const current = byDirectory.get(directory) ?? { files: 0, bytes: 0 };
    current.files += 1;
    current.bytes += file.bytes;
    byDirectory.set(directory, current);
  }

  return [...byDirectory.entries()]
    .map(([directory, stat]) => ({
      path: directory,
      files: stat.files,
      bytes: stat.bytes,
    }))
    .sort((a, b) => b.files - a.files || a.path.localeCompare(b.path));
}
