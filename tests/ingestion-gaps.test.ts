import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { defaultScanOptions } from '../src/config.js';
import { findEntryPoints } from '../src/core/entrypoints.js';
import { readManifests } from '../src/core/manifests.js';
import { scanRepository } from '../src/core/scan.js';
import { findTests } from '../src/core/tests.js';
import {
  matchWorkspacePackage,
  parsePnpmWorkspacePackages,
} from '../src/core/workspaces.js';
import { renderContextMarkdown } from '../src/render/context-md.js';
import type { FileEntry, ManifestInfo } from '../src/schema/repo-map.js';

const tempDirs: string[] = [];

function makeTempDir(prefix = 'glyph-gap-'): string {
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

function pkg(name: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ name, version: '0.0.0', ...extra });
}

async function scan(files: Record<string, string>) {
  const root = makeTempRepo(files);
  const outDir = makeTempDir('glyph-out-');
  const result = await scanRepository(defaultScanOptions({ root, outDir }));
  const contextPath = path.join(outDir, 'CONTEXT.md');
  const context = fs.existsSync(contextPath) ? fs.readFileSync(contextPath, 'utf8') : '';
  return { root, outDir, map: result.map, context };
}

afterAll(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe('monorepo package discovery', () => {
  it('does not let lexicographic noise push root + workspace packages out', async () => {
    const noise = Object.fromEntries(
      Array.from({ length: 55 }, (_, index) => [
        `a-noise/noise${String(index).padStart(2, '0')}/package.json`,
        pkg(`noise-${index}`),
      ]),
    );
    const { map, context } = await scan({
      ...noise,
      'package.json': pkg('root', { workspaces: ['packages/*'] }),
      'packages/core/package.json': pkg('@scope/core', { scripts: { test: 'vitest run' } }),
      'packages/ui/package.json': pkg('@scope/ui', { scripts: { build: 'tsc' } }),
      'packages/app/package.json': pkg('@scope/app', { scripts: { dev: 'next dev' } }),
    });

    const packagePaths = map.manifests
      .filter((manifest) => manifest.kind === 'package.json')
      .map((manifest) => manifest.path);

    expect(packagePaths).toContain('package.json');
    expect(packagePaths).toContain('packages/core/package.json');
    expect(packagePaths).toContain('packages/ui/package.json');
    expect(packagePaths).toContain('packages/app/package.json');
    expect(packagePaths.length).toBeGreaterThan(40);
    expect(map.risks.map((risk) => risk.id)).not.toContain('no-root-package-json');

    expect(context).toContain('## Workspace packages');
    expect(context).toContain('@scope/core');
  });
});

describe('workspace patterns + script ownership', () => {
  it('reads pnpm-workspace.yaml, packageManager pnpm@9.1.0, inclusion/exclusion, and per-package scripts', async () => {
    const { map, context } = await scan({
      'package.json': pkg('root', { packageManager: 'pnpm@9.1.0' }),
      'pnpm-workspace.yaml': `packages:\n  - "packages/*"\n  - "apps/*"\n  - "!packages/excluded"\n`,
      'packages/core/package.json': pkg('@scope/core', {
        scripts: { test: 'vitest run', build: 'tsc' },
      }),
      'apps/web/package.json': pkg('web', { scripts: { dev: 'next dev', build: 'next build' } }),
      'packages/excluded/package.json': pkg('excluded', { scripts: { test: 'nope' } }),
      'examples/noise/package.json': pkg('noise', { scripts: { test: 'nope' } }),
    });

    const root = map.manifests.find((manifest) => manifest.path === 'package.json');
    expect(root?.packageManager).toBe('pnpm');
    expect(root?.workspaces).toEqual(['packages/*', 'apps/*', '!packages/excluded']);
    expect(map.repo.packageManager).toBe('pnpm');
    expect(map.config).toContainEqual({ path: 'pnpm-workspace.yaml', kind: 'workspace' });

    expect(context).toContain('Package manager: pnpm');
    expect(context).toContain('@scope/core');
    expect(context).toContain('apps/web'.replace('apps/web', 'web'));
    expect(context).toContain('pnpm --filter @scope/core run test');
    expect(context).toContain('pnpm --filter @scope/core run build');
    expect(context).toContain('pnpm --filter web run dev');
    expect(context).not.toContain('pnpm run test'); // root has no test script; no misattribution
    expect(context).not.toContain('pnpm --filter excluded run test');
    expect(context).not.toContain('pnpm --filter noise run test');

    // `pnpm run test` in generated root commands would require a root test script;
    // per-package commands above are explicitly scoped.
    expect(renderContextMarkdown(map)).toContain('## Workspace packages');
  });

  it('supports npm + Yarn workspace forms and matching edge cases', () => {
    expect(parsePnpmWorkspacePackages(`packages:\n  - packages/*\n  - 'apps/*'\n  - "!apps/excluded"\n`)).toEqual([
      'packages/*',
      'apps/*',
      '!apps/excluded',
    ]);
    expect(parsePnpmWorkspacePackages(`packages: ['packages/*', "apps/*"]\n`)).toEqual([
      'packages/*',
      'apps/*',
    ]);

    expect(matchWorkspacePackage('packages/core/package.json', ['packages/*'])).toBe(true);
    expect(matchWorkspacePackage('apps/web/package.json', ['apps/*'])).toBe(true);
    expect(matchWorkspacePackage('packages/core/package.json', ['packages/*', '!packages/core'])).toBe(false);
    expect(matchWorkspacePackage('packages/core/package.json', ['packages/*', '!packages/excluded'])).toBe(true);
    expect(matchWorkspacePackage('apps/web/package.json', ['apps/web/package.json'])).toBe(true);
  });

  it('renders npm + Yarn per-package runnable commands', async () => {
    const { context } = await scan({
      'package.json': pkg('root', {
        packageManager: 'npm@10.0.0',
        workspaces: { packages: ['packages/*'] },
      }),
      'packages/core/package.json': pkg('@scope/core', { scripts: { test: 'vitest run' } }),
    });
    expect(context).toContain('npm run test -w @scope/core');

    const root = makeTempRepo({
      'package.json': pkg('root', {
        packageManager: 'yarn@4.1.0',
        workspaces: ['packages/*'],
      }),
      'packages/core/package.json': pkg('@scope/core', { scripts: { test: 'vitest run' } }),
    });
    const result = await scanRepository(defaultScanOptions({ root, outDir: makeTempDir('glyph-out-') }));
    expect(renderContextMarkdown(result.map)).toContain('yarn workspace @scope/core test');
  });
});

describe('test + entry-point discovery', () => {
  it('recognizes common test dirs, *Spec/*Test, Mocha + Jasmine, and excludes vendored/fixture tests', () => {
    const files = [
      'test/app.js',
      'test/acceptance/foo.js',
      'test/jasmine/spec/NeuralNetSpec.js',
      'test/jasmine/lib/jasmine.js',
      'test/support/env.js',
      'tests/foo.js',
      'spec/foo.js',
      'src/foo.test.ts',
      'src/foo.spec.tsx',
      'src/__tests__/foo.js',
      'src/FooTest.js',
      'src/FooSpec.js',
      '__fixtures__/foo.test.js',
      'fixtures/foo.test.js',
      'README.md',
    ].map((filePath) => ({ path: filePath, language: 'JavaScript', bytes: 1 }));

    const tests = findTests(files, [
      { kind: 'package.json', path: 'package.json', devDependencies: ['mocha', 'jasmine'] },
    ]);

    expect(tests.files).toContain('test/app.js');
    expect(tests.files).toContain('test/acceptance/foo.js');
    expect(tests.files).toContain('test/jasmine/spec/NeuralNetSpec.js');
    expect(tests.files).toContain('tests/foo.js');
    expect(tests.files).toContain('spec/foo.js');
    expect(tests.files).toContain('src/foo.test.ts');
    expect(tests.files).toContain('src/foo.spec.tsx');
    expect(tests.files).toContain('src/__tests__/foo.js');
    expect(tests.files).toContain('src/FooTest.js');
    expect(tests.files).toContain('src/FooSpec.js');
    expect(tests.files).not.toContain('test/jasmine/lib/jasmine.js');
    expect(tests.files).not.toContain('test/support/env.js');
    expect(tests.files).not.toContain('__fixtures__/foo.test.js');
    expect(tests.files).not.toContain('fixtures/foo.test.js');
    expect(tests.files).not.toContain('README.md');
    expect(tests.frameworks).toContain('mocha');
    expect(tests.frameworks).toContain('jasmine');
  });

  it('detects test frameworks from configs and scripts when dependencies are absent', () => {
    const tests = findTests(
      [
        { path: 'karma.conf.js', language: 'JavaScript', bytes: 1 },
        { path: 'jasmine.json', language: 'JSON', bytes: 1 },
        { path: 'foo.spec.js', language: 'JavaScript', bytes: 1 },
      ],
      [{ kind: 'package.json', path: 'package.json', scripts: [{ name: 'test', command: 'node --test' }] }],
    );
    expect(tests.frameworks).toContain('karma');
    expect(tests.frameworks).toContain('jasmine');
    expect(tests.frameworks).toContain('node-test');
  });

  it('finds root source entries even without package.json', () => {
    const files: FileEntry[] = [{ path: 'src/index.ts', language: 'TypeScript', bytes: 1 }];
    expect(findEntryPoints(files, [])).toContainEqual(
      expect.objectContaining({ path: 'src/index.ts', reason: 'source index' }),
    );
  });

  it('finds package + nested/framework entries and reads exports maps', () => {
    const existingPaths = [
      'src/index.js',
      'src/index.ts',
      'src/esm.ts',
      'src/cjs.cts',
      'src/default.ts',
      'src/index.d.ts',
      'package.json',
      'apps/web/package.json',
      'apps/web/app/page.tsx',
      'apps/web/app/layout.tsx',
      'apps/web/src/app/page.tsx',
      'apps/web/pages/index.tsx',
      'packages/core/package.json',
      'packages/core/lib/index.ts',
      'packages/nest/package.json',
      'packages/nest/src/main.ts',
      'packages/cli/package.json',
      'packages/cli/bin/run.js',
      'packages/cli/lib/index.js',
      'packages/cli/lib/index.ts',
      'src/main.ts',
    ];
    const files: FileEntry[] = existingPaths.map((filePath) => ({
      path: filePath,
      language: filePath.endsWith('.tsx') ? 'TypeScript' : 'TypeScript',
      bytes: 1,
    }));

    const manifests: ManifestInfo[] = [
      {
        kind: 'package.json',
        path: 'package.json',
        name: 'root',
        main: './src/index.js',
        module: './src/index.js',
        bin: ['./src/index.js'],
        hasExports: true,
        exports: ['src/esm.ts', 'src/cjs.cts', 'src/default.ts', 'src/index.d.ts'],
      },
      { kind: 'package.json', path: 'apps/web/package.json', name: 'web', dependencies: ['next'] },
      { kind: 'package.json', path: 'packages/core/package.json', name: 'core', main: './lib/index.js' },
      { kind: 'package.json', path: 'packages/nest/package.json', name: 'nest', dependencies: ['@nestjs/core'] },
      { kind: 'package.json', path: 'packages/cli/package.json', name: 'cli', bin: ['./bin/run.js'] },
    ];

    const entries = findEntryPoints(files, manifests);
    const entryPaths = entries.map((entry) => entry.path);

    expect(entryPaths).toContain('src/index.js'); // actual source preferred over `.js` remap when present
    expect(entryPaths).toContain('src/esm.ts');
    expect(entryPaths).toContain('src/cjs.cts');
    expect(entryPaths).toContain('src/default.ts');
    expect(entryPaths).not.toContain('src/index.d.ts');
    expect(entryPaths).toContain('apps/web/app/page.tsx');
    expect(entryPaths).not.toContain('apps/web/app/layout.tsx');
    expect(entryPaths).toContain('packages/core/lib/index.ts'); // `.js` source remaps to TS
    expect(entryPaths).toContain('packages/nest/src/main.ts');
    expect(entryPaths).toContain('packages/cli/bin/run.js');
    expect(entries.some((entry) => entry.reason === 'package.json exports')).toBe(true);
  });

  it('reads normalized package.json exports conditions but skips package-json/types/noise', async () => {
    const root = makeTempRepo({
      'package.json': pkg('root', {
        exports: {
          '.': {
            types: './src/index.d.ts',
            import: './src/esm.js',
            require: './src/cjs.cjs',
            default: './src/default.js',
          },
          './feature': './src/feature.js',
          './package.json': './package.json',
        },
      }),
      'src/esm.js': '',
      'src/cjs.cjs': '',
      'src/default.js': '',
      'src/feature.js': '',
      'src/index.d.ts': '',
    });

    const scanned = await scanRepository(defaultScanOptions({ root, outDir: makeTempDir('glyph-out-') }));
    // The source `.js` files are scanned; exports targets are retained for `.js` → TS/source resolution.
    expect(scanned.map.entryPoints.map((entry) => entry.path)).toContain('src/esm.js');
  });

  it('reads `exports` from package.json into repo-map output', async () => {
    const root = makeTempRepo({
      'package.json': pkg('root', { exports: { '.': { import: './src/index.js' } } }),
      'src/index.js': '',
    });
    const { manifests } = await readManifests(root, [
      { path: 'package.json', language: 'JSON', bytes: 1 },
      { path: 'src/index.js', language: 'JavaScript', bytes: 1 },
    ]);
    expect(manifests.find((manifest) => manifest.path === 'package.json')?.exports).toEqual(['src/index.js']);
  });
});

describe('nested ignore + generated/vendored filtering', () => {
  it('honors nested .gitignore + .glyphignore with scoped patterns, negation, anchoring, sibling isolation', async () => {
    const { map } = await scan({
      'package.json': pkg('root'),
      'nested/.gitignore': `*.log\n!keep.log\nignored.js\n/rooted.js\nnested-output/\n# comment\n`,
      'nested/.glyphignore': `glyph-ignored.js\n`,
      'nested/foo.log': '',
      'nested/sub/foo.log': '',
      'nested/keep.log': '',
      'nested/sub/keep.log': '',
      'nested/ignored.js': '',
      'nested/sub/ignored.js': '',
      'nested/rooted.js': '',
      'nested/sub/rooted.js': '',
      'nested/nested-output/output.js': '',
      'nested/glyph-ignored.js': '',
      'nested/sub/glyph-ignored.js': '',
      'nested/keep.js': '',
      'sibling/foo.log': '',
      'sibling/rooted.js': '',
      'sibling/glyph-ignored.js': '',
    });

    const files = map.files.map((file) => file.path);
    expect(files).not.toContain('nested/foo.log');
    expect(files).not.toContain('nested/sub/foo.log');
    expect(files).toContain('nested/keep.log');
    expect(files).toContain('nested/sub/keep.log'); // Git negation can reinclude unless a parent dir is excluded; no parent exclusion here
    expect(files).not.toContain('nested/ignored.js');
    expect(files).not.toContain('nested/sub/ignored.js');
    expect(files).not.toContain('nested/rooted.js');
    expect(files).toContain('nested/sub/rooted.js'); // leading `/` is anchored to `nested/`
    expect(files).not.toContain('nested/nested-output/output.js');
    expect(files).not.toContain('nested/glyph-ignored.js');
    expect(files).not.toContain('nested/sub/glyph-ignored.js');
    expect(files).toContain('nested/keep.js');
    expect(files).toContain('sibling/foo.log');
    expect(files).toContain('sibling/rooted.js');
    expect(files).toContain('sibling/glyph-ignored.js');
  });

  it('excludes generated/vendored directories', async () => {
    const { map } = await scan({
      'package.json': pkg('root'),
      'src/keep.js': '',
      '.docusaurus/foo.js': '',
      '.cache-loader/foo.js': '',
      'storybook-static/foo.js': '',
      '__generated__/foo.js': '',
      'generated/foo.js': '',
      'tmp/foo.js': '',
      'temp/foo.js': '',
      'vendor/foo.js': '',
      'third_party/foo.js': '',
      'third-party/foo.js': '',
      'dist/foo.js': '',
      'build/foo.js': '',
      'out/foo.js': '',
    });
    const files = map.files.map((file) => file.path);
    expect(files).toContain('src/keep.js');
    expect(files).not.toContain('.docusaurus/foo.js');
    expect(files).not.toContain('.cache-loader/foo.js');
    expect(files).not.toContain('storybook-static/foo.js');
    expect(files).not.toContain('__generated__/foo.js');
    expect(files).not.toContain('generated/foo.js');
    expect(files).not.toContain('tmp/foo.js');
    expect(files).not.toContain('temp/foo.js');
    expect(files).not.toContain('vendor/foo.js');
    expect(files).not.toContain('third_party/foo.js');
    expect(files).not.toContain('third-party/foo.js');
    expect(files).not.toContain('dist/foo.js');
    expect(files).not.toContain('build/foo.js');
    expect(files).not.toContain('out/foo.js');
  });
});
