import type {
  ConfigFile,
  EntryPoint,
  FileEntry,
  GitInfo,
  ManifestInfo,
  RiskFinding,
  TestInfo,
} from '../schema/repo-map.js';
import { formatBytes } from './fs.js';

interface RiskInput {
  files: readonly FileEntry[];
  manifests: readonly ManifestInfo[];
  config: readonly ConfigFile[];
  entryPoints: readonly EntryPoint[];
  tests: TestInfo;
  git: GitInfo;
  packageManager: string | null;
}

const LARGE_FILE_BYTES = 200 * 1024;

export function findRisks(input: RiskInput): RiskFinding[] {
  const risks: RiskFinding[] = [];
  const rootFiles = new Set(
    input.files
      .filter((file) => !file.path.includes('/'))
      .map((file) => file.path.toLowerCase()),
  );
  const rootPackage = input.manifests.find(
    (manifest) => manifest.path === 'package.json' && manifest.kind === 'package.json',
  );

  if (!rootPackage) {
    risks.push({
      id: 'no-root-package-json',
      severity: 'medium',
      message:
        'No package.json at the repository root. Glyph v0 only analyzes TypeScript/JavaScript projects.',
    });
  }

  if (![...rootFiles].some((name) => /^readme(\.md|\.mdx|\.txt)?$/.test(name))) {
    risks.push({
      id: 'no-readme',
      severity: 'low',
      message: 'No README at the repository root. New contributors have less context.',
    });
  }

  if (![...rootFiles].some((name) => /^(license|license\.md|license\.txt|copying)$/.test(name))) {
    risks.push({
      id: 'no-license',
      severity: 'low',
      message: 'No license file detected at the repository root.',
    });
  }

  if (input.tests.files.length === 0) {
    risks.push({
      id: 'no-tests',
      severity: 'medium',
      message: 'No test files detected. Changes are harder to verify safely.',
    });
  }

  if (!input.config.some((config) => config.kind === 'ci')) {
    risks.push({
      id: 'no-ci',
      severity: 'low',
      message: 'No CI configuration detected (GitHub Actions or GitLab CI).',
    });
  }

  if (!input.packageManager) {
    risks.push({
      id: 'no-lockfile',
      severity: 'low',
      message: 'No lockfile or packageManager field detected. Installs may be unreproducible.',
    });
  }

  if (input.entryPoints.length === 0) {
    risks.push({
      id: 'no-entry-points',
      severity: 'low',
      message: 'No entry points detected. Start from the package metadata or the largest modules.',
    });
  }

  const typescriptFiles = input.files.filter((file) => file.language === 'TypeScript');
  const hasTsConfig = input.manifests.some(
    (manifest) => manifest.kind === 'tsconfig.json',
  );
  if (typescriptFiles.length > 0 && !hasTsConfig) {
    risks.push({
      id: 'typescript-without-tsconfig',
      severity: 'low',
      message: 'TypeScript files found without a tsconfig.json.',
    });
  }

  if (input.files.length > 5000) {
    risks.push({
      id: 'large-repository',
      severity: 'info',
      message: `Large repository: ${input.files.length} scanned files. Expect a longer scan and larger report.`,
    });
  }

  const largeFiles = [...input.files]
    .filter((file) => file.bytes >= LARGE_FILE_BYTES)
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 3);

  for (const file of largeFiles) {
    risks.push({
      id: 'large-file',
      severity: 'info',
      path: file.path,
      message: `Large file (${formatBytes(file.bytes)}). Consider splitting it or confirming it is generated.`,
    });
  }

  if (input.git.dirty) {
    risks.push({
      id: 'dirty-worktree',
      severity: 'info',
      message: 'The working tree has uncommitted changes; this report reflects the current files.',
    });
  }

  return risks;
}
