import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { defaultScanOptions } from '../src/config.js';
import { scanRepository } from '../src/core/scan.js';
import { RepoMapSchema } from '../src/schema/repo-map.js';

const repoRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const fixtureRoot = path.join(repoRoot, 'fixtures', 'ts-basic');

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeTempRepo(files: Record<string, string>): string {
  const root = makeTempDir('glyph-repo-');
  for (const [relPath, contents] of Object.entries(files)) {
    const absolutePath = path.join(root, relPath);
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
    fs.writeFileSync(absolutePath, contents, 'utf8');
  }
  return root;
}

async function scanFixture(overrides: Parameters<typeof defaultScanOptions>[0] = {}) {
  const outDir = makeTempDir('glyph-out-');
  const result = await scanRepository(
    defaultScanOptions({ root: fixtureRoot, outDir, ...overrides }),
  );
  return { result, outDir };
}

afterAll(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe('scanRepository on fixtures/ts-basic', () => {
  it('produces a repo map that matches the v0 schema', async () => {
    const { result } = await scanFixture();
    const parsed = RepoMapSchema.safeParse(result.map);

    expect(parsed.success).toBe(true);
    expect(result.map.schemaVersion).toBe('glyph/repo-map/v0');
    expect(result.map.tool.name).toBe('glyph');
    expect(result.map.target.name).toBe('glyph-fixture-ts-basic');
  });

  it('scans source files and honors .glyphignore', async () => {
    const { result } = await scanFixture();
    const files = result.map.files.map((file) => file.path);

    expect(files).toEqual(expect.arrayContaining(['src/index.ts', 'src/util.ts', 'src/util.test.ts']));
    expect(files).not.toContain('generated/skip.ts');
    expect(files).toContain('package.json');
  });

  it('detects manifests, entry points, tests, and CI config', async () => {
    const { result } = await scanFixture();
    const map = result.map;

    const manifest = map.manifests.find((entry) => entry.path === 'package.json');
    expect(manifest?.name).toBe('glyph-fixture-ts-basic');
    expect(manifest?.scripts?.map((script) => script.name)).toEqual(['build', 'dev', 'test']);

    expect(map.entryPoints).toContainEqual(
      expect.objectContaining({
        path: 'src/index.ts',
        reason: 'package.json main',
        confidence: 'high',
      }),
    );

    expect(map.tests.files).toContain('src/util.test.ts');
    expect(map.tests.frameworks).toContain('vitest');

    expect(map.config).toContainEqual({
      path: '.github/workflows/ci.yml',
      kind: 'ci',
    });
  });

  it('reports the expected deterministic risks for the fixture', async () => {
    const { result } = await scanFixture();
    const riskIds = result.map.risks.map((risk) => risk.id);

    expect(riskIds).toContain('no-lockfile');
    expect(riskIds).not.toContain('no-root-package-json');
    expect(riskIds).not.toContain('no-tests');
    expect(riskIds).not.toContain('no-ci');
  });

  it('writes repo-map.json, CONTEXT.md, analysis.md, and a JSONL audit log', async () => {
    const { result, outDir } = await scanFixture();

    expect(result.outputs.repoMap).toBe(path.join(outDir, 'repo-map.json'));
    expect(fs.existsSync(path.join(outDir, 'repo-map.json'))).toBe(true);
    expect(fs.existsSync(path.join(outDir, 'CONTEXT.md'))).toBe(true);
    expect(fs.existsSync(path.join(outDir, 'analysis.md'))).toBe(true);

    const context = fs.readFileSync(path.join(outDir, 'CONTEXT.md'), 'utf8');
    expect(context).toContain('# Context: glyph-fixture-ts-basic');
    expect(context).toContain('no model was called');

    const auditLines = fs
      .readFileSync(path.join(outDir, 'run.log'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { event: string });

    expect(auditLines[0]?.event).toBe('scan.start');
    expect(auditLines.at(-1)?.event).toBe('scan.complete');
  });

  it('writes only the JSON report when format is json', async () => {
    const { outDir } = await scanFixture({ format: 'json' });

    expect(fs.existsSync(path.join(outDir, 'repo-map.json'))).toBe(true);
    expect(fs.existsSync(path.join(outDir, 'CONTEXT.md'))).toBe(false);
    expect(fs.existsSync(path.join(outDir, 'analysis.md'))).toBe(false);
    expect(fs.existsSync(path.join(outDir, 'run.log'))).toBe(true);
  });

  it('filters files with include and exclude globs', async () => {
    const included = await scanFixture({ include: ['src/**'] });
    expect(included.result.map.files.every((file) => file.path.startsWith('src/'))).toBe(true);

    const excluded = await scanFixture({ exclude: ['src/**'] });
    expect(excluded.result.map.files.some((file) => file.path.startsWith('src/'))).toBe(false);
  });
});

describe('safety behavior', () => {
  const secretRepo = () =>
    makeTempRepo({
      'package.json': JSON.stringify({ name: 'secret-repo', version: '0.0.0' }),
      'src/index.ts': 'export const value = 1;\n',
      '.env': 'OPENAI_API_KEY=sk-test-should-never-be-read\n',
      '.env.example': 'OPENAI_API_KEY=\n',
    });

  it('skips secret-looking files by default', async () => {
    const root = secretRepo();
    const outDir = makeTempDir('glyph-out-');
    const { map } = await scanRepository(defaultScanOptions({ root, outDir }));
    const files = map.files.map((file) => file.path);

    expect(files).not.toContain('.env');
    expect(files).toContain('.env.example');
    expect(map.repo.skipped.redacted).toBe(1);
  });

  it('includes secret-looking files only when redaction is disabled', async () => {
    const root = secretRepo();
    const outDir = makeTempDir('glyph-out-');
    const { map } = await scanRepository(
      defaultScanOptions({ root, outDir, redact: false }),
    );

    expect(map.files.map((file) => file.path)).toContain('.env');
  });

  it('keeps all writes inside the output directory', async () => {
    const root = secretRepo();
    const outDir = makeTempDir('glyph-out-');
    const before = new Set(fs.readdirSync(root));

    await scanRepository(defaultScanOptions({ root, outDir }));

    const after = new Set(fs.readdirSync(root));
    expect(after).toEqual(before);
    expect(fs.existsSync(path.join(outDir, 'repo-map.json'))).toBe(true);
  });

  it('fails clearly when the target path does not exist', async () => {
    const missing = path.join(makeTempDir('glyph-missing-'), 'nope');
    const outDir = makeTempDir('glyph-out-');

    await expect(
      scanRepository(defaultScanOptions({ root: missing, outDir })),
    ).rejects.toThrow(/Repository path not found/);
  });
});
