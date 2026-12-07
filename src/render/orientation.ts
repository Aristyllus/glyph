import { formatBytes } from '../core/fs.js';
import type {
  Confidence,
  FileEntry,
  RepoMap,
} from '../schema/repo-map.js';

export interface OrientationItem {
  path: string;
  note: string;
}

export interface KeyDirectory {
  path: string;
  explanation: string;
}

const SOURCE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
]);

const CONFIDENCE_RANK: Record<Confidence, number> = { high: 0, medium: 1, low: 2 };

const README_NAMES = ['readme.md', 'readme.mdx', 'readme'];

const KNOWN_DIRECTORIES = new Map<string, string>([
  ['src', 'conventional source directory'],
  ['lib', 'library source directory'],
  ['app', 'application source/routes directory'],
  ['apps', 'multi-application workspace directory'],
  ['packages', 'multi-package workspace directory'],
  ['components', 'reusable component directory'],
  ['pages', 'page-routing directory'],
  ['routes', 'route definitions/handlers directory'],
  ['route', 'route definitions/handlers directory'],
  ['api', 'API route/handler directory'],
  ['server', 'server-side code directory'],
  ['client', 'client-side code directory'],
  ['web', 'web application directory'],
  ['bin', 'executable scripts directory'],
  ['scripts', 'automation scripts directory'],
  ['test', 'test directory'],
  ['tests', 'test directory'],
  ['__tests__', 'test directory'],
  ['spec', 'test/spec directory'],
  ['specs', 'test/spec directory'],
  ['docs', 'documentation directory'],
  ['documentation', 'documentation directory'],
  ['examples', 'example code directory'],
  ['fixtures', 'test fixture directory'],
  ['config', 'configuration directory'],
  ['types', 'type definitions directory'],
  ['hooks', 'reusable hooks directory'],
  ['utils', 'utility helpers directory'],
  ['util', 'utility helpers directory'],
  ['shared', 'shared code directory'],
  ['common', 'shared code directory'],
  ['core', 'core logic directory'],
  ['models', 'data model directory'],
  ['model', 'data model directory'],
  ['schema', 'schema directory'],
  ['schemas', 'schema directory'],
  ['services', 'service layer directory'],
  ['service', 'service layer directory'],
  ['controllers', 'controller directory'],
  ['controller', 'controller directory'],
  ['middleware', 'middleware directory'],
  ['migrations', 'migration directory'],
  ['styles', 'styling directory'],
  ['assets', 'asset directory'],
  ['public', 'public asset directory'],
  ['static', 'static asset directory'],
  ['infra', 'infrastructure configuration directory'],
  ['dist', 'build output directory'],
  ['build', 'build output directory'],
]);

// Preferred order for layout-derived representative picks in "Start here".
const START_HERE_DIRECTORIES = [
  'src',
  'lib',
  'app',
  'apps',
  'packages',
  'components',
  'pages',
  'routes',
  'api',
  'server',
  'client',
  'web',
  'core',
  'shared',
  'docs',
  'tests',
];

const REPRESENTATIVE_STEMS = [
  'index',
  'main',
  'app',
  'page',
  'server',
  'router',
  'routes',
  'config',
  'schema',
  'types',
  'readme',
];

const CENTRAL_STEMS = [
  'index',
  'main',
  'app',
  'server',
  'router',
  'routes',
  'route',
  'config',
  'types',
  'type',
  'schema',
  'schemas',
  'model',
  'models',
  'store',
  'shared',
  'common',
  'utils',
  'util',
  'helpers',
  'helper',
  'lib',
  'core',
  'api',
  'db',
  'database',
  'context',
  'provider',
  'middleware',
  'service',
  'services',
  'controller',
  'module',
  'setup',
  'constants',
  'env',
  'validation',
  'errors',
  'error',
  'auth',
  'logger',
];

const CENTRAL_DIRECTORIES = new Set([
  'src',
  'lib',
  'app',
  'apps',
  'packages',
  'core',
  'shared',
  'common',
  'components',
  'pages',
  'routes',
  'api',
  'server',
  'services',
  'service',
  'hooks',
  'utils',
  'util',
  'models',
  'model',
  'schemas',
  'schema',
  'types',
  'config',
  'db',
  'database',
  'middleware',
  'auth',
]);

function comparePath(a: string, b: string): number {
  return a.localeCompare(b);
}

function basename(p: string): string {
  return p.slice(p.lastIndexOf('/') + 1);
}

function extname(p: string): string {
  const base = basename(p);
  const dot = base.lastIndexOf('.');
  return dot <= 0 ? '' : base.slice(dot).toLowerCase();
}

function stem(p: string): string {
  const base = basename(p);
  const extension = extname(p);
  return (extension ? base.slice(0, -extension.length) : base).toLowerCase();
}

function pathDepth(p: string): number {
  return p.split('/').length;
}

function isSourceFile(p: string): boolean {
  if (!SOURCE_EXTENSIONS.has(extname(p))) return false;
  if (/\.d\.(ts|mts|cts)$/i.test(p)) return false;
  return true;
}

function findRootReadme(files: readonly FileEntry[]): string | null {
  const rootFiles = files.filter((file) => !file.path.includes('/'));
  for (const name of README_NAMES) {
    const match = rootFiles.find((file) => basename(file.path).toLowerCase() === name);
    if (match) return match.path;
  }
  return null;
}

function filesUnderDirectory(files: readonly FileEntry[], dir: string): FileEntry[] {
  const prefix = `${dir}/`;
  return files.filter((file) => file.path.startsWith(prefix));
}

function dominantLanguage(inside: readonly FileEntry[]): string | null {
  const counts = new Map<string, number>();
  for (const file of inside) counts.set(file.language, (counts.get(file.language) ?? 0) + 1);
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1] || comparePath(a[0], b[0]));
  const first = sorted[0];
  if (!first) return null;
  const second = sorted[1];
  if (second && second[1] === first[1]) return null; // tie: don't claim "mostly"
  return first[0];
}

function representativeScore(file: FileEntry, dir: string): number {
  const rest = file.path.slice(dir.length + 1);
  const atRoot = !rest.includes('/');
  let score = atRoot ? 8 : 0;
  const stemIndex = REPRESENTATIVE_STEMS.indexOf(stem(file.path));
  if (stemIndex >= 0) score += REPRESENTATIVE_STEMS.length - stemIndex;
  return score;
}

function representativeFile(
  files: readonly FileEntry[],
  testPaths: ReadonlySet<string>,
  dir: string,
): FileEntry | null {
  const inside = filesUnderDirectory(files, dir);
  if (inside.length === 0) return null;

  const sourceInside = inside.filter((file) => isSourceFile(file.path));
  const nonTestSource = sourceInside.filter((file) => !testPaths.has(file.path));
  const pool = nonTestSource.length > 0 ? nonTestSource : sourceInside.length > 0 ? sourceInside : inside;

  const scored = pool.map((file) => ({ file, score: representativeScore(file, dir) }));
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      pathDepth(a.file.path) - pathDepth(b.file.path) ||
      comparePath(a.file.path, b.file.path),
  );
  return scored[0]?.file ?? null;
}

function centralSignals(file: FileEntry): string[] {
  const signals: string[] = [];
  const stemName = stem(file.path);
  if (CENTRAL_STEMS.includes(stemName)) signals.push(`name \`${stemName}\``);
  const directoryMatch = file.path
    .split('/')
    .slice(0, -1)
    .map((segment) => segment.toLowerCase())
    .find((segment) => CENTRAL_DIRECTORIES.has(segment));
  if (directoryMatch) signals.push(`directory \`${directoryMatch}\``);
  if (pathDepth(file.path) <= 2) signals.push('shallow path');
  return signals;
}

function centralScore(file: FileEntry): number {
  let score = 0;
  const stemName = stem(file.path);
  const stemIndex = CENTRAL_STEMS.indexOf(stemName);
  if (stemIndex >= 0) score += CENTRAL_STEMS.length - stemIndex + 4;
  const directoryMatch = file.path
    .split('/')
    .slice(0, -1)
    .map((segment) => segment.toLowerCase())
    .find((segment) => CENTRAL_DIRECTORIES.has(segment));
  if (directoryMatch) score += 4;
  if (pathDepth(file.path) <= 2) score += 1;
  return score;
}

export function startHereItems(map: RepoMap, summaryMode = false): OrientationItem[] {
  const files = map.files;
  const scannedPaths = new Set(files.map((file) => file.path));
  const testPaths = new Set(map.tests.files);
  const items: OrientationItem[] = [];
  const seen = new Set<string>();

  function add(itemPath: string, note: string): boolean {
    if (seen.has(itemPath)) return false;
    seen.add(itemPath);
    items.push({ path: itemPath, note });
    return true;
  }

  // Orientation at the repository root (factual, not model prose).
  const readme = findRootReadme(files);
  if (readme) add(readme, 'root README');
  if (scannedPaths.has('package.json')) {
    const rootPackage = map.manifests.find(
      (manifest) => manifest.kind === 'package.json' && manifest.path === 'package.json',
    );
    const hasScripts = (rootPackage?.scripts?.length ?? 0) > 0;
    add('package.json', hasScripts ? 'package metadata + scripts (root package.json)' : 'package metadata (root package.json)');
  }

  // Entry points, strongest confidence first.
  const entryLimit = summaryMode ? 3 : 5;
  const sortedEntryPoints = [...map.entryPoints].sort(
    (a, b) =>
      CONFIDENCE_RANK[a.confidence] - CONFIDENCE_RANK[b.confidence] || comparePath(a.path, b.path),
  );
  const entrySection: OrientationItem[] = [];
  for (const entryPoint of sortedEntryPoints) {
    if (entrySection.length >= entryLimit) break;
    if (seen.has(entryPoint.path)) continue;
    const item: OrientationItem = {
      path: entryPoint.path,
      note: `entry point: ${entryPoint.reason}; confidence ${entryPoint.confidence}`,
    };
    if (add(item.path, item.note)) entrySection.push(item);
  }

  // Layout-derived representative picks from key directories.
  const layoutDirs = map.layout.map((directory) => directory.path).filter((dir) => dir !== '(root)');
  const actualByLower = new Map(layoutDirs.map((dir) => [dir.toLowerCase(), dir]));
  const preferredDirs: string[] = [];
  for (const wanted of START_HERE_DIRECTORIES) {
    const actual = actualByLower.get(wanted);
    if (actual) preferredDirs.push(actual);
  }
  const remainingDirs = layoutDirs
    .filter((dir) => !preferredDirs.includes(dir))
    .sort(comparePath);
  const layoutLimit = summaryMode ? 1 : 3;
  const layoutSection: OrientationItem[] = [];
  const dirsToConsider = preferredDirs.length > 0 ? preferredDirs : remainingDirs;
  for (const dir of dirsToConsider) {
    if (layoutSection.length >= layoutLimit) break;
    const representative = representativeFile(files, testPaths, dir);
    if (!representative) continue;
    if (seen.has(representative.path)) continue;
    const known = KNOWN_DIRECTORIES.get(dir.toLowerCase());
    const note = known
      ? `representative file in \`${dir}\` (${known})`
      : `representative file in \`${dir}\``;
    if (add(representative.path, note)) layoutSection.push({ path: representative.path, note });
  }

  // Largest source modules by scanned size (tests excluded; full graph is Phase 2).
  const sourceFiles = files.filter((file) => isSourceFile(file.path) && !testPaths.has(file.path));
  const largestLimit = summaryMode ? 2 : 4;
  const largestSection: OrientationItem[] = [];
  const bySize = [...sourceFiles].sort((a, b) => b.bytes - a.bytes || comparePath(a.path, b.path));
  for (const file of bySize) {
    if (largestSection.length >= largestLimit) break;
    if (seen.has(file.path)) continue;
    const note = `largest source module by scanned size (${formatBytes(file.bytes)})`;
    if (add(file.path, note)) largestSection.push({ path: file.path, note });
  }

  // Central-module path heuristics (no import graph yet; full graph is Phase 2).
  const centralLimit = summaryMode ? 2 : 4;
  const centralSection: OrientationItem[] = [];
  const central = sourceFiles
    .filter((file) => centralScore(file) > 0)
    .map((file) => ({ file, score: centralScore(file), signals: centralSignals(file) }))
    .sort(
      (a, b) =>
        b.score - a.score || b.file.bytes - a.file.bytes || comparePath(a.file.path, b.file.path),
    );
  for (const candidate of central) {
    if (centralSection.length >= centralLimit) break;
    if (seen.has(candidate.file.path)) continue;
    const signalText = candidate.signals.length > 0 ? candidate.signals.join(', ') : 'path heuristic';
    const note = `central-module path heuristic: ${signalText}`;
    if (add(candidate.file.path, note)) centralSection.push({ path: candidate.file.path, note });
  }

  // `items` preserves insertion order; sections above were added in stable order.
  return items;
}

export function keyDirectories(map: RepoMap, summaryMode = false): KeyDirectory[] {
  const files = map.files;
  const testPaths = new Set(map.tests.files);
  const limit = summaryMode ? 5 : 10;

  const rendered: KeyDirectory[] = [];
  for (const directory of map.layout) {
    if (rendered.length >= limit) break;
    const dirPath = directory.path;
    if (dirPath === '(root)') continue;

    const inside = filesUnderDirectory(files, dirPath);
    const testCount = inside.filter((file) => testPaths.has(file.path)).length;
    const nestedPackages = map.manifests.filter(
      (manifest) => manifest.kind === 'package.json' && manifest.path.startsWith(`${dirPath}/`),
    );
    const known = KNOWN_DIRECTORIES.get(dirPath.toLowerCase());
    const parts: string[] = [known ?? 'directory with scanned files'];
    parts.push(`${directory.files} scanned ${directory.files === 1 ? 'file' : 'files'}`);
    parts.push(formatBytes(directory.bytes));
    const dominant = dominantLanguage(inside);
    if (dominant) parts.push(`mostly ${dominant}`);
    if (testCount > 0) parts.push('includes test files');
    if (nestedPackages.length > 0) parts.push('contains package.json');

    rendered.push({ path: dirPath, explanation: parts.join('; ') });
  }

  return rendered;
}
