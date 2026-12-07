import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { defaultScanOptions } from '../src/config.js';
import { scanRepository } from '../src/core/scan.js';
import { renderContextMarkdown } from '../src/render/context-md.js';
import { keyDirectories, startHereItems } from '../src/render/orientation.js';

const repoRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const fixtureRoot = path.join(repoRoot, 'fixtures', 'ts-basic');
const tempDirs: string[] = [];

function makeTempDir(prefix = 'glyph-orientation-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeTempRepo(files: Record<string, string>): string {
  const root = makeTempDir();
  for (const [relPath, contents] of Object.entries(files)) {
    const absolutePath = path.join(root, relPath);
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
    fs.writeFileSync(absolutePath, contents, 'utf8');
  }
  return root;
}

async function scanRoot(root: string) {
  const outDir = makeTempDir('glyph-orientation-out-');
  const result = await scanRepository(defaultScanOptions({ root, outDir }));
  return result.map;
}

function headings(context: string): string[] {
  return [...context.matchAll(/^## .+$/gm)].map((match) => match[0]);
}

function section(context: string, heading: string): string {
  const start = context.indexOf(heading);
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = context.slice(start + heading.length);
  const end = rest.indexOf('\n## ');
  return end === -1 ? rest : rest.slice(0, end);
}

function listedPaths(sectionBody: string, ordered: boolean): string[] {
  const pattern = ordered ? /^\d+\. `([^`]+)`/gm : /^- `([^`]+)`/gm;
  return [...sectionBody.matchAll(pattern)].map((match) => match[1] ?? '');
}

afterAll(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe('CONTEXT.md orientation sections', () => {
  it('renders stable Start here + Key directories sections on a fixture', async () => {
    const root = fixtureRoot;
    const outDir = makeTempDir('glyph-orientation-out-');
    const result = await scanRepository(defaultScanOptions({ root, outDir }));
    const map = result.map;

    const context = renderContextMarkdown(map);
    const again = renderContextMarkdown(map);

    // Section presence + stable ordering (byte-for-byte stable for the same map).
    expect(context).toBe(again);
    const sectionHeadings = headings(context);
    const startHereIndex = sectionHeadings.indexOf('## Start here');
    const keyDirectoriesIndex = sectionHeadings.indexOf('## Key directories');
    expect(startHereIndex).toBeGreaterThanOrEqual(0);
    expect(keyDirectoriesIndex).toBeGreaterThan(startHereIndex);
    expect(sectionHeadings.indexOf('## Stack')).toBeGreaterThan(keyDirectoriesIndex);
    expect(sectionHeadings.indexOf('## Entry points')).toBeGreaterThan(keyDirectoriesIndex);
    expect(sectionHeadings.indexOf('## Layout')).toBeGreaterThan(keyDirectoriesIndex);
    expect(sectionHeadings.indexOf('## How to run')).toBeGreaterThan(keyDirectoriesIndex);

    // Content is derived from scanned facts, in stable order.
    const startHereBody = section(context, '## Start here');
    const startHerePaths = listedPaths(startHereBody, true);
    expect(startHerePaths.length).toBeGreaterThan(0);
    expect(startHerePaths[0]).toBe('README.md');
    expect(startHerePaths).toContain('package.json');
    expect(startHerePaths).toContain('src/index.ts'); // entry point
    expect(startHerePaths).toEqual(startHerePaths.filter((p, i, all) => all.indexOf(p) === i)); // no duplicates
    expect(startHereItems(map)).toEqual(startHereItems(map)); // pure + stable

    const keyDirectoryBody = section(context, '## Key directories');
    const keyDirectoryPaths = listedPaths(keyDirectoryBody, false);
    expect(keyDirectoryPaths).toContain('src');
    expect(keyDirectoryPaths).not.toContain('(root)');
    const srcLine = keyDirectoryBody.split('\n').find((line) => line.startsWith('- `src`'));
    expect(srcLine).toContain('conventional source directory');
    expect(srcLine).toContain('3 scanned files');
    expect(srcLine).toContain('mostly TypeScript');
    expect(srcLine).toContain('includes test files');
    expect(keyDirectories(map)).toEqual(keyDirectories(map));
  });

  it('derives largest + central module picks after entry-point + layout picks', async () => {
    const root = makeTempRepo({
      'package.json': JSON.stringify({ name: 'x', main: 'src/index.ts' }),
      'README.md': '# x\n',
      'src/index.ts': 'export {};\n',
      'src/utils.ts': 'export const x = 1;\n', // central name
      'src/giant1.ts': `export const a = '${'a'.repeat(1000)}';\n`, // largest
      'src/giant2.ts': `export const b = '${'b'.repeat(1000)}';\n`,
      'src/giant3.ts': `export const c = '${'c'.repeat(1000)}';\n`,
      'src/giant4.ts': `export const d = '${'d'.repeat(1000)}';\n`,
      'docs/readme-notes.md': '# notes\n',
    });
    const map = await scanRoot(root);
    const items = startHereItems(map);
    const notes = items.map((item) => item.note);
    const paths = items.map((item) => item.path);

    expect(notes.some((note) => note.startsWith('entry point:'))).toBe(true);
    expect(notes.some((note) => note.startsWith('largest source module by scanned size'))).toBe(true);
    expect(notes.some((note) => note.startsWith('central-module path heuristic'))).toBe(true);
    expect(paths).toContain('src/utils.ts'); // not crowded out by larger non-central modules
    expect(notes.some((note) => note.startsWith('representative file in `docs`'))).toBe(true);

    // Entry points come before layout picks; largest/central come after; order reproducible.
    const rendered1 = renderContextMarkdown(map);
    const rendered2 = renderContextMarkdown(map);
    expect(rendered1).toBe(rendered2);
    const startHerePaths = listedPaths(section(rendered1, '## Start here'), true);
    expect(startHerePaths).toEqual(paths);
  });

  it('renders honest empty states when nothing can be derived', async () => {
    const root = makeTempRepo({ 'notes.md': 'hello\n' });
    const map = await scanRoot(root);
    const context = renderContextMarkdown(map);

    expect(context).toContain('## Start here');
    expect(context).toContain('## Key directories');
    const startHereBody = section(context, '## Start here');
    expect(startHereBody).not.toContain('\n1. `');
    expect(listedPaths(startHereBody, true)).toEqual([]);
    const keyDirectoryBody = section(context, '## Key directories');
    expect(listedPaths(keyDirectoryBody, false)).toEqual([]);
    expect(keyDirectoryBody).toContain('No key directories detected.');
  });
});
