import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { runScanCommand } from '../src/commands/scan.js';
import { defaultScanOptions } from '../src/config.js';
import { scanRepository } from '../src/core/scan.js';
import { renderContextMarkdown } from '../src/render/context-md.js';
import { RepoMapSchema } from '../src/schema/repo-map.js';

const tempDirs: string[] = [];

function makeTempDir(prefix = 'glyph-cap-'): string {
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

async function scan(root: string, overrides: Partial<Parameters<typeof defaultScanOptions>[0]> = {}) {
  const outDir = makeTempDir('glyph-cap-out-');
  const result = await scanRepository(defaultScanOptions({ root, outDir, ...overrides }));
  const contextPath = path.join(outDir, 'CONTEXT.md');
  const context = fs.existsSync(contextPath) ? fs.readFileSync(contextPath, 'utf8') : '';
  return { result, context, outDir };
}

afterAll(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe('performance + safety caps', () => {
  it('enforces max-files, persists truncation, renders warning, preserves scanned files', async () => {
    const root = makeTempRepo({
      'a.js': '',
      'b.js': '',
      'c.js': '',
      'd.js': '',
      'e.js': '',
    });
    const { result, context } = await scan(root, { maxFiles: 2 });
    const truncation = result.map.repo.truncation;

    expect(result.map.files).toHaveLength(2);
    expect(result.map.repo.scannedFiles).toBe(2);
    expect(truncation.truncated).toBe(true);
    expect(truncation.reasons).toContain('max-files');
    expect(truncation.maxFiles).toBe(2);
    expect(truncation.omittedFiles).toBeGreaterThan(0);
    expect(truncation.warnings.join('\n')).toContain('--max-files');
    expect(truncation.discoveredComplete).toBe(false);

    expect(context).toContain('## Scan coverage');
    expect(context).toContain('**WARNING:** Scan truncated; results are partial.');
    expect(context).toContain('`max-files`');
    expect(context).toContain('Increase --max-files');
    expect(RepoMapSchema.safeParse(result.map).success).toBe(true);
  });

  it('does not mark truncation when scanned file count equals max-files with nothing omitted', async () => {
    const root = makeTempRepo({ 'a.js': '', 'b.js': '' });
    const { result, context } = await scan(root, { maxFiles: 2 });
    expect(result.map.files).toHaveLength(2);
    expect(result.map.repo.truncation.truncated).toBe(false);
    expect(result.map.repo.truncation.reasons).toEqual([]);
    expect(context).not.toContain('**WARNING:** Scan truncated');
  });

  it('does not count filtered, ignored, secret, binary, or too-large files toward max-files', async () => {
    const root = makeTempRepo({
      '.gitignore': 'ignored.js\n',
      '.glyphignore': 'glyph-ignored.js\n',
      'a.js': '',
      'b.js': '',
      'ignored.js': '',
      'glyph-ignored.js': '',
      '.env': 'SECRET=1',
      'skipped-large.js': 'x'.repeat(2048),
      'binary.png': 'not really binary',
      'c.js': '',
    });

    const { result } = await scan(root, {
      maxFiles: 3,
      maxFileSizeBytes: 512,
      exclude: ['.gitignore', '.glyphignore'],
    });
    expect(result.map.files.map((file) => file.path)).toContain('a.js');
    expect(result.map.files.map((file) => file.path)).toContain('b.js');
    expect(result.map.files.map((file) => file.path)).toContain('c.js');
    expect(result.map.repo.scannedFiles).toBe(3);

    const { result: all } = await scan(root, {
      maxFiles: 20,
      maxFileSizeBytes: 512,
    });
    expect(all.map.repo.skipped.ignored).toBeGreaterThan(0);
    expect(all.map.repo.skipped.redacted).toBe(1);
    expect(all.map.repo.skipped.tooLarge).toBe(1);
    expect(all.map.repo.skipped.binary).toBe(1);
  });

  it('protects root + per-directory metadata when files are sorted', async () => {
    const root = makeTempRepo({
      'aaa.js': '',
      'package.json': '{"name":"root"}',
      'pnpm-workspace.yaml': 'packages: []',
      'tsconfig.json': '{}',
      'README.md': '',
      'z.js': '',
    });
    const { result } = await scan(root, { maxFiles: 4 });
    const files = result.map.files.map((file) => file.path);
    expect(files).toContain('package.json');
    expect(files).toContain('pnpm-workspace.yaml');
    expect(files).not.toContain('z.js');
    expect(files.length).toBe(4);
  });

  it('enforces max-depth with root=0, retains shallow files, records omitted directories', async () => {
    const root = makeTempRepo({
      'root.js': '',
      'a/shallow.js': '',
      'a/b/deep.js': '',
      'a/b/c/deeper.js': '',
      'a/b/c/d/deepest.js': '',
    });

    const { result, context } = await scan(root, { maxDepth: 1 });
    const files = result.map.files.map((file) => file.path);
    expect(files).toContain('root.js');
    expect(files).toContain('a/shallow.js');
    expect(files).not.toContain('a/b/deep.js');
    expect(files).not.toContain('a/b/c/deeper.js');
    expect(result.map.repo.truncation.truncated).toBe(true);
    expect(result.map.repo.truncation.reasons).toContain('max-depth');
    expect(result.map.repo.truncation.omittedDirectories).toBeGreaterThan(0);
    expect(context).toContain('`max-depth`');
    expect(context).toContain('Increase --max-depth');
  });

  it('max-depth=0 scans root files only', async () => {
    const root = makeTempRepo({ 'root.js': '', 'a/nested.js': '' });
    const { result } = await scan(root, { maxDepth: 0 });
    expect(result.map.files.map((file) => file.path)).toEqual(['root.js']);
    expect(result.map.repo.truncation.reasons).toContain('max-depth');
  });

  it('checks scan-time budget between files with injected clock; no real sleeping', async () => {
    const root = makeTempRepo({
      'a.js': '',
      'b.js': '',
      'c.js': '',
      'd.js': '',
      'e.js': '',
    });

    let current = 0;
    const now = () => {
      current += 1;
      return current;
    };

    const { result, context } = await scan(root, { scanTimeBudgetMs: 5, now });
    expect(result.map.files.length).toBeGreaterThan(0);
    expect(result.map.files.length).toBeLessThan(5);
    expect(result.map.repo.truncation.truncated).toBe(true);
    expect(result.map.repo.truncation.reasons).toContain('scan-time-budget');
    expect(result.map.repo.truncation.scanTimeBudgetMs).toBe(5);
    expect(result.map.repo.truncation.omittedFiles).toBeGreaterThan(0);
    expect(context).toContain('`scan-time-budget`');
    expect(context).toContain('Increase --scan-time-budget');
  });

  it('summary mode renders concise output + scan coverage without hiding truncation facts', async () => {
    const files = Object.fromEntries(
      Array.from({ length: 45 }, (_, index) => [`file${String(index).padStart(2, '0')}.js`, '']),
    );
    const packages = Object.fromEntries(
      Array.from({ length: 30 }, (_, index) => [
        `packages/pkg${String(index).padStart(2, '0')}/package.json`,
        JSON.stringify({ name: `pkg-${index}` }),
      ]),
    );
    const root = makeTempRepo({
      ...files,
      ...packages,
      'package.json': JSON.stringify({ name: 'root', scripts: { test: 'vitest run' } }),
    });
    const { result, context } = await scan(root, { summaryMode: true });

    expect(result.map.repo.truncation.summaryMode).toBe(true);
    expect(context).toContain('## Scan coverage');
    expect(context).toContain('Summary mode: enabled; rendered lists are capped.');
    expect(context).toContain('## How to run');
    expect(context).toContain('Detected from repository metadata. Verify before relying on these commands.');
    expect(context).toContain('…and');

    // Renderer caps rendered lists, but repo-map retains scanned facts.
    expect(result.map.files.length).toBe(76);
    expect(renderContextMarkdown(result.map)).toBe(context);
  });

  it('normal repos are unaffected: no truncation + full output + same findings', async () => {
    const root = makeTempRepo({
      'package.json': pkgRoot(),
      'src/index.ts': 'export const value = 1;\n',
      'src/index.test.ts': 'test("x", () => {});\n',
    });
    const { result, context } = await scan(root, {
      maxFiles: 20_000,
      maxDepth: 32,
      scanTimeBudgetMs: 30_000,
      summaryMode: false,
    });
    expect(result.map.repo.truncation).toMatchObject({
      truncated: false,
      summaryMode: false,
      reasons: [],
      omittedFiles: 0,
      omittedDirectories: 0,
      discoveredComplete: true,
      warnings: [],
    });
    expect(context).not.toContain('## Scan coverage');
    expect(context).not.toContain('**WARNING:** Scan truncated');
    expect(result.map.repo.scannedFiles).toBe(3);
    expect(result.map.tests.files).toContain('src/index.test.ts');
    expect(RepoMapSchema.safeParse(result.map).success).toBe(true);
  });
});

describe('CLI mapping + validation', () => {
  it('adds --max-files + --summary + depth/time flags without changing existing flags', async () => {
    const root = makeTempRepo({ 'a.js': '', 'b.js': '', 'c.js': '' });
    const outDir = makeTempDir('glyph-cli-out-');

    await runScanCommand(
      root,
      {
        out: outDir,
        format: 'json',
        maxFiles: '1',
        maxDepth: '0',
        scanTimeBudget: '1000',
        summary: true,
      },
      'test-version',
    );

    const map = JSON.parse(fs.readFileSync(path.join(outDir, 'repo-map.json'), 'utf8')) as unknown;
    const parsed = RepoMapSchema.parse(map);
    expect(parsed.repo.scannedFiles).toBe(1);
    expect(parsed.repo.truncation.maxFiles).toBe(1);
    expect(parsed.repo.truncation.maxDepth).toBe(0);
    expect(parsed.repo.truncation.scanTimeBudgetMs).toBe(1000);
    expect(parsed.repo.truncation.summaryMode).toBe(true);
  });

  it('rejects invalid max-files, max-depth, scan-time-budget, and preserves max-file-size handling', async () => {
    const root = makeTempRepo({ 'a.js': '' });
    for (const invalid of ['0', '-1', '1.5', 'abc', '']) {
      await expect(runScanCommand(root, { maxFiles: invalid }, 'test')).rejects.toThrow(/--max-files/);
    }
    await expect(runScanCommand(root, { maxDepth: '-1' }, 'test')).rejects.toThrow(/--max-depth/);
    await expect(runScanCommand(root, { maxDepth: '1.5' }, 'test')).rejects.toThrow(/--max-depth/);
    await expect(runScanCommand(root, { scanTimeBudget: '0' }, 'test')).rejects.toThrow(/--scan-time-budget/);
    await expect(runScanCommand(root, { scanTimeBudget: '1.5' }, 'test')).rejects.toThrow(/--scan-time-budget/);
    await expect(runScanCommand(root, { maxFileSize: '0' }, 'test')).rejects.toThrow(/--max-file-size/);
  });
});

function pkgRoot(): string {
  return JSON.stringify({ name: 'normal', version: '0.0.0', main: 'src/index.js' });
}
