import fs from 'node:fs';
import path from 'node:path';
import type { FileEntry, TestSourceMapping, TestSourceReason } from '../schema/repo-map.js';
import { isSensitiveFileName, toPosix } from './fs.js';

const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
const TEST_EXTENSIONS = new Set(SOURCE_EXTENSIONS);
const TEST_DIRECTORY_NAMES = new Set(['__tests__', 'test', 'tests', 'spec', 'specs', 'acceptance']);

interface ImportEdge {
  specifier: string;
  reason: Extract<TestSourceReason, 'import' | 'mock' | 'reexport'>;
}

export function findTestSourceMappings(
  root: string,
  files: readonly FileEntry[],
  testFiles?: readonly string[],
): TestSourceMapping[] {
  const existing = new Set(files.map((file) => toPosix(file.path)));
  const tests = [...(testFiles ?? files.filter((file) => isRecognizedTestFile(file.path)).map((file) => file.path))].sort();
  const mappings: TestSourceMapping[] = [];

  for (const testPath of tests.map((test) => toPosix(test))) {
    if (isSensitiveFileName(testPath)) continue;
    const testName = path.posix.basename(testPath);
    const extension = path.posix.extname(testName).toLowerCase();
    if (!TEST_EXTENSIONS.has(extension)) continue;

    addFilenameMappings(mappings, testPath, existing);

    let contents = '';
    try {
      contents = fs.readFileSync(path.join(root, testPath), 'utf8');
    } catch {
      continue;
    }

    for (const edge of extractImports(contents)) {
      if (!edge.specifier.startsWith('.')) continue;
      const sourcePath = resolveRelativeSource(testPath, edge.specifier, existing);
      if (!sourcePath) continue;
      addMapping(mappings, testPath, sourcePath, edge.reason);
    }
  }

  return sortMappings(mappings);
}

export function isRecognizedTestFile(filePath: string): boolean {
  const normalized = toPosix(filePath).replace(/\r$/, '');
  const extension = path.posix.extname(normalized).toLowerCase();
  if (!SOURCE_EXTENSIONS.includes(extension)) return false;
  if (isVendoredTestPath(normalized)) return false;

  const base = path.posix.basename(normalized, extension);
  const directoryName = path.posix.basename(path.posix.dirname(normalized));
  if (/\.(test|spec)$/i.test(base)) return true;
  if (/(?:Spec|Test)$/.test(base)) return true;
  if (TEST_DIRECTORY_NAMES.has(directoryName)) return true;
  if (/(^|\/)(__tests__|test|tests|spec|specs|acceptance)\//.test(normalized)) return true;
  return false;
}

function addFilenameMappings(
  mappings: TestSourceMapping[],
  testPath: string,
  existing: ReadonlySet<string>,
): void {
  const extension = path.posix.extname(testPath);
  const base = path.posix.basename(testPath, extension);
  const directory = path.posix.dirname(testPath);
  const directoryName = path.posix.basename(directory);
  const inTestDirectory = TEST_DIRECTORY_NAMES.has(directoryName);

  let sourceName = base;
  let reason: TestSourceReason = inTestDirectory ? 'tests-directory' : 'filename';
  if (/\.(test|spec)$/i.test(base)) {
    sourceName = base.replace(/\.(test|spec)$/i, '');
    reason = 'filename';
  } else if (/(?:Spec|Test)$/.test(base)) {
    sourceName = base.replace(/(?:Spec|Test)$/, '');
    reason = 'spec-suffix';
  }

  if (!sourceName) return;

  const sourceDirectories = new Set<string>([directory]);
  if (inTestDirectory) {
    const parentDirectory = path.posix.dirname(directory);
    sourceDirectories.add(parentDirectory);
    sourceDirectories.add(path.posix.join(parentDirectory, 'src'));
    sourceDirectories.add(path.posix.join(parentDirectory, 'lib'));
    if (directoryName === 'tests' || directoryName === 'test' || directoryName === 'acceptance') {
      sourceDirectories.add('src');
      sourceDirectories.add('lib');
      sourceDirectories.add('');
    }
  }

  for (const sourceDirectory of sourceDirectories) {
    for (const sourceExtension of SOURCE_EXTENSIONS) {
      const sourcePath = path.posix.normalize(
        path.posix.join(sourceDirectory === '.' ? '' : sourceDirectory, `${sourceName}${sourceExtension}`),
      );
      if (!existing.has(sourcePath)) continue;
      if (sourcePath === testPath) continue;
      if (isRecognizedTestFile(sourcePath)) continue;
      addMapping(mappings, testPath, sourcePath, reason);
    }
  }

}

function extractImports(contents: string): ImportEdge[] {
  const stripped = stripComments(contents);
  const edges: ImportEdge[] = [];

  const importPattern =
    /\b(?:import|export)\s+(?:type\s+)?(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  let match: RegExpExecArray | null;
  while ((match = importPattern.exec(stripped)) !== null) {
    const specifier = match[1];
    if (!specifier) continue;
    edges.push({
      specifier,
      reason: match[0].startsWith('export') ? 'reexport' : 'import',
    });
  }

  const requirePattern = /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((match = requirePattern.exec(stripped)) !== null) {
    const specifier = match[1];
    if (specifier) edges.push({ specifier, reason: 'import' });
  }

  const mockPattern = /\b(?:jest|vi)\.mock\s*\(\s*['"]([^'"]+)['"]/g;
  while ((match = mockPattern.exec(stripped)) !== null) {
    const specifier = match[1];
    if (specifier) edges.push({ specifier, reason: 'mock' });
  }

  return edges;
}

function stripComments(contents: string): string {
  return contents
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function resolveRelativeSource(
  testPath: string,
  specifier: string,
  existing: ReadonlySet<string>,
): string | null {
  const cleaned = specifier.replace(/[?#].*$/, '');
  if (!cleaned) return null;

  const testDirectory = path.posix.dirname(testPath);
  const target = path.posix.normalize(path.posix.join(testDirectory, cleaned));
  const candidates = sourceCandidatesForTarget(target);
  for (const candidate of candidates) {
    if (candidate === testPath) continue;
    if (isRecognizedTestFile(candidate)) continue;
    if (existing.has(candidate)) return candidate;
  }
  return null;
}

function sourceCandidatesForTarget(target: string): string[] {
  const candidates = new Set<string>();
  const extension = path.posix.extname(target).toLowerCase();

  if (SOURCE_EXTENSIONS.includes(extension)) {
    candidates.add(target);
    if (extension === '.js') {
      candidates.add(replaceExtension(target, '.ts'));
      candidates.add(replaceExtension(target, '.tsx'));
      candidates.add(replaceExtension(target, '.jsx'));
    } else if (extension === '.jsx') {
      candidates.add(replaceExtension(target, '.tsx'));
    } else if (extension === '.mjs') {
      candidates.add(replaceExtension(target, '.mts'));
    } else if (extension === '.cjs') {
      candidates.add(replaceExtension(target, '.cts'));
    }
  } else {
    for (const sourceExtension of SOURCE_EXTENSIONS) candidates.add(`${target}${sourceExtension}`);
    for (const sourceExtension of SOURCE_EXTENSIONS) {
      candidates.add(path.posix.join(target, `index${sourceExtension}`));
    }
  }

  return [...candidates];
}

function replaceExtension(filePath: string, replacement: string): string {
  const extension = path.posix.extname(filePath);
  return `${filePath.slice(0, -extension.length)}${replacement}`;
}

function addMapping(
  mappings: TestSourceMapping[],
  testPath: string,
  sourcePath: string,
  reason: TestSourceReason,
): void {
  const normalizedSource = toPosix(sourcePath);
  const existing = mappings.find(
    (mapping) =>
      mapping.testPath === testPath &&
      mapping.sourcePath === normalizedSource &&
      mapping.reason === reason,
  );
  if (existing) return;
  mappings.push({ testPath, sourcePath: normalizedSource, reason });
}

function sortMappings(mappings: readonly TestSourceMapping[]): TestSourceMapping[] {
  return [...mappings].sort(
    (a, b) =>
      a.testPath.localeCompare(b.testPath) ||
      a.sourcePath.localeCompare(b.sourcePath) ||
      a.reason.localeCompare(b.reason),
  );
}

function isVendoredTestPath(filePath: string): boolean {
  const normalized = filePath.replaceAll('\\', '/').toLowerCase();
  if (
    /(^|\/)(node_modules|vendor|__fixtures__|fixtures|fixture|__snapshots__|snapshots)(\/|$)/.test(
      normalized,
    )
  ) {
    return true;
  }
  if (/(^|\/)(test|tests)\/(support|helpers|fixtures|fixture)(\/|$)/.test(normalized)) return true;
  if (/(^|\/)(test|tests)\/jasmine\/lib(\/|$)/.test(normalized)) return true;
  return false;
}
