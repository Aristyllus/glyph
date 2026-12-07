import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { defaultScanOptions } from '../src/config.js';
import { scanRepository } from '../src/core/scan.js';
import { renderContextMarkdown } from '../src/render/context-md.js';
import { RepoMapSchema } from '../src/schema/repo-map.js';

const repoRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const fixtureRoot = path.join(repoRoot, 'fixtures', 'test-source-mapping');
const tempDirs: string[] = [];

function makeTempDir(prefix = 'glyph-mapping-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

async function scanFixture() {
  const outDir = makeTempDir('glyph-mapping-out-');
  const result = await scanRepository(defaultScanOptions({ root: fixtureRoot, outDir }));
  return { result, context: renderContextMarkdown(result.map) };
}

describe('test↔source mapping', () => {
  it('maps foo.test, __tests__, test-directory, and imported tests to source files', async () => {
    const { result } = await scanFixture();
    const mappings = result.map.tests.sourceMappings;

    expect(mappings).toContainEqual({
      testPath: 'src/foo.test.ts',
      sourcePath: 'src/foo.ts',
      reason: 'filename',
    });
    expect(mappings).toContainEqual({
      testPath: 'src/foo.test.ts',
      sourcePath: 'src/foo.ts',
      reason: 'import',
    });
    expect(mappings).toContainEqual({
      testPath: 'src/__tests__/bar.ts',
      sourcePath: 'src/bar.ts',
      reason: 'tests-directory',
    });
    expect(mappings).toContainEqual({
      testPath: 'src/__tests__/bar.ts',
      sourcePath: 'src/bar.ts',
      reason: 'import',
    });
    expect(mappings).toContainEqual({
      testPath: 'src/imported.test.ts',
      sourcePath: 'src/imported.ts',
      reason: 'filename',
    });
    expect(mappings).toContainEqual({
      testPath: 'src/imported.test.ts',
      sourcePath: 'src/imported.ts',
      reason: 'import',
    });
    expect(mappings).toContainEqual({
      testPath: 'tests/baz.test.ts',
      sourcePath: 'src/baz.ts',
      reason: 'filename',
    });
    expect(mappings).toContainEqual({
      testPath: 'tests/baz.test.ts',
      sourcePath: 'src/baz.ts',
      reason: 'import',
    });

    expect(RepoMapSchema.safeParse(result.map).success).toBe(true);
  });

  it('renders test→source links + reasons in CONTEXT.md', async () => {
    const { context } = await scanFixture();
    expect(context).toContain('src/foo.test.ts');
    expect(context).toContain('src/foo.ts');
    expect(context).toContain('(filename)');
    expect(context).toContain('(import)');
    expect(context).toContain('src/__tests__/bar.ts');
    expect(context).toContain('src/bar.ts');
    expect(context).toContain('(tests-directory)');
  });

  it('preserves nested test-directory matching + acceptance tests', async () => {
    const root = makeTempRepo({
      'package.json': '{"name":"x"}',
      'test/acceptance/auth.js': '',
      'test/acceptance/auth-source.js': '',
      'tests/support/noop.js': '',
    });
    const result = await scanRepository(defaultScanOptions({ root, outDir: makeTempDir('glyph-out-') }));
    expect(result.map.tests.files).toContain('test/acceptance/auth.js');
    expect(result.map.tests.files).not.toContain('tests/support/noop.js');
  });

  it('does not invent source mappings for unmatched tests or external imports', async () => {
    const root = makeTempDir();
    fs.writeFileSync(path.join(root, 'package.json'), '{"name":"x"}');
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'unmatched.test.ts'), "import { x } from 'left-pad';\n");
    const result = await scanRepository(defaultScanOptions({ root, outDir: makeTempDir('glyph-out-') }));
    expect(result.map.tests.files).toContain('src/unmatched.test.ts');
    expect(result.map.tests.sourceMappings).toEqual([]);
  });
});

describe('entry-point confidence', () => {
  it('labels explicit package evidence high and conventional source entries lower', async () => {
    const { result, context } = await scanFixture();
    const entries = result.map.entryPoints;

    const explicitIndex = entries.find((entry) => entry.path === 'src/index.ts');
    expect(explicitIndex).toMatchObject({
      confidence: 'high',
      reason: 'package.json main',
      confidenceReason: expect.any(String),
    });
    expect(explicitIndex?.reason).toBe('package.json main');
    expect(explicitIndex?.confidenceReason).toContain('package.json');
    expect(context).toContain('confidence: high');
    expect(context).toContain(explicitIndex?.confidenceReason ?? '');

    for (const entry of entries) {
      expect(['high', 'medium', 'low']).toContain(entry.confidence);
      expect(entry.reason.length).toBeGreaterThan(0);
      expect(entry.confidenceReason.length).toBeGreaterThan(0);
    }
  });

  it('resolves extensionless package main + directory index targets', async () => {
    const root = makeTempRepo({
      'package.json': JSON.stringify({ name: 'x', main: 'src/index' }),
      'src/index.js': '',
    });
    const result = await scanRepository(defaultScanOptions({ root, outDir: makeTempDir('glyph-out-') }));
    expect(result.map.entryPoints).toContainEqual(
      expect.objectContaining({ path: 'src/index.js', reason: 'package.json main', confidence: 'high' }),
    );
  });

  it('supports package.json bin + exports + module confidence', async () => {
    const root = makeTempDir();
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'index.ts'), 'export {};\n');
    fs.writeFileSync(path.join(root, 'src', 'cli.ts'), 'export {};\n');
    fs.writeFileSync(path.join(root, 'src', 'feature.ts'), 'export {};\n');
    fs.writeFileSync(path.join(root, 'src', 'esm.ts'), 'export {};\n');
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({
        name: 'x',
        main: './src/index.js',
        module: './src/esm.js',
        bin: { x: './src/cli.js' },
        exports: { '.': './src/feature.js' },
      }),
    );

    const result = await scanRepository(defaultScanOptions({ root, outDir: makeTempDir('glyph-out-') }));
    const entries = new Map(result.map.entryPoints.map((entry) => [entry.path, entry]));

    expect(entries.get('src/index.ts')).toMatchObject({ confidence: 'high', reason: 'package.json main' });
    expect(entries.get('src/esm.ts')).toMatchObject({ confidence: 'high', reason: 'package.json module' });
    expect(entries.get('src/cli.ts')).toMatchObject({ confidence: 'high', reason: 'package.json bin' });
    expect(entries.get('src/feature.ts')).toMatchObject({ confidence: 'high', reason: 'package.json exports' });
  });

  it('marks Next.js + NestJS + nested package conventions correctly', async () => {
    const root = makeTempDir();
    const files = [
      'apps/web/package.json',
      'apps/web/app/page.tsx',
      'packages/core/package.json',
      'packages/core/src/index.ts',
      'packages/nest/package.json',
      'packages/nest/src/main.ts',
      'packages/cli/package.json',
      'packages/cli/bin/run.js',
    ];
    for (const relPath of files) {
      const absolutePath = path.join(root, relPath);
      fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
      if (relPath.endsWith('package.json')) {
        const dependencies =
          relPath.startsWith('apps/web')
            ? { next: '15.0.0' }
            : relPath.startsWith('packages/nest')
              ? { '@nestjs/core': '11.0.0' }
              : relPath.startsWith('packages/cli')
                ? { '@oclif/core': '4.0.0' }
                : {};
        fs.writeFileSync(absolutePath, JSON.stringify({ name: path.basename(path.dirname(absolutePath)), dependencies }));
      } else {
        fs.writeFileSync(absolutePath, relPath.endsWith('.tsx') ? 'export {};\n' : '#!/usr/bin/env node\n');
      }
    }
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'root', workspaces: ['apps/*', 'packages/*'] }));

    const result = await scanRepository(defaultScanOptions({ root, outDir: makeTempDir('glyph-out-') }));
    const entries = new Map(result.map.entryPoints.map((entry) => [entry.path, entry]));

    expect(entries.get('apps/web/app/page.tsx')).toMatchObject({ confidence: 'high' });
    expect(entries.get('packages/core/src/index.ts')).toMatchObject({ confidence: 'medium' });
    expect(entries.get('packages/nest/src/main.ts')).toMatchObject({ confidence: 'high' });
    expect(entries.get('packages/cli/bin/run.js')).toMatchObject({ confidence: 'high' });
  });

  it('marks packageless + weak fallbacks honestly', async () => {
    const root = makeTempRepo({ 'lib/index.js': '' });
    const result = await scanRepository(defaultScanOptions({ root, outDir: makeTempDir('glyph-out-') }));
    const lib = result.map.entryPoints.find((entry) => entry.path === 'lib/index.js');
    expect(lib).toMatchObject({ confidence: 'low', confidenceReason: expect.any(String) });
  });
});

function makeTempRepo(files: Record<string, string>): string {
  const root = makeTempDir();
  for (const [relPath, contents] of Object.entries(files)) {
    const absolutePath = path.join(root, relPath);
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
    fs.writeFileSync(absolutePath, contents, 'utf8');
  }
  return root;
}
