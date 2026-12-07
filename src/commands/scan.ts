import path from 'node:path';
import pc from 'picocolors';
import {
  DEFAULT_MAX_DEPTH,
  DEFAULT_MAX_FILES,
  DEFAULT_OUT_DIR,
  DEFAULT_SCAN_TIME_BUDGET_MS,
  defaultScanOptions,
  type OutputFormat,
} from '../config.js';
import { scanRepository } from '../core/scan.js';
import { formatBytes } from '../core/fs.js';

export interface ScanCliOptions {
  out?: string;
  format?: string;
  include?: string[];
  exclude?: string[];
  maxFileSize?: string;
  maxFiles?: string;
  maxDepth?: string;
  scanTimeBudget?: string;
  summary?: boolean;
  llm?: boolean;
  offline?: boolean;
  redact?: boolean;
  json?: boolean;
  quiet?: boolean;
  verbose?: boolean;
}

function parseFormat(value: string): OutputFormat {
  if (value === 'md' || value === 'json' || value === 'both') return value;
  throw new Error(`Invalid --format "${value}". Use md, json, or both.`);
}

function parseMaxFileSizeKb(value: string): number {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Invalid --max-file-size "${value}". Use a positive number of KB.`);
  }
  return parsed;
}

function parsePositiveInteger(value: string, flag: string, description: string): number {
  if (!/^\d+$/.test(value.trim())) throw new Error(`Invalid ${flag} "${value}". Use a ${description}.`);
  const parsed = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`Invalid ${flag} "${value}". Use a ${description}.`);
  }
  return parsed;
}

function parseNonnegativeInteger(value: string, flag: string, description: string): number {
  if (!/^\d+$/.test(value.trim())) throw new Error(`Invalid ${flag} "${value}". Use a ${description}.`);
  const parsed = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error(`Invalid ${flag} "${value}". Use a ${description}.`);
  }
  return parsed;
}

export async function runScanCommand(
  target: string,
  cli: ScanCliOptions,
  version: string,
): Promise<void> {
  const root = path.resolve(target);
  const outDir = cli.out
    ? path.resolve(root, cli.out)
    : path.join(root, DEFAULT_OUT_DIR);

  const options = defaultScanOptions({
    root,
    outDir,
    format: parseFormat(cli.format ?? 'both'),
    include: cli.include ?? [],
    exclude: cli.exclude ?? [],
    maxFileSizeBytes: parseMaxFileSizeKb(cli.maxFileSize ?? '512') * 1024,
    maxFiles: parsePositiveInteger(
      cli.maxFiles ?? String(DEFAULT_MAX_FILES),
      '--max-files',
      'positive integer number of files',
    ),
    maxDepth: parseNonnegativeInteger(
      cli.maxDepth ?? String(DEFAULT_MAX_DEPTH),
      '--max-depth',
      'nonnegative integer directory depth',
    ),
    scanTimeBudgetMs: parsePositiveInteger(
      cli.scanTimeBudget ?? String(DEFAULT_SCAN_TIME_BUDGET_MS),
      '--scan-time-budget',
      'positive integer number of milliseconds',
    ),
    summaryMode: cli.summary ?? false,
    redact: cli.redact !== false,
    quiet: cli.quiet ?? false,
    verbose: cli.verbose ?? false,
    version,
  });

  const startedAt = Date.now();
  const result = await scanRepository(options);
  const duration = Date.now() - startedAt;

  const truncation = result.map.repo.truncation;
  if (truncation.truncated) {
    const reasons = truncation.reasons.length > 0 ? truncation.reasons.join(', ') : 'scan-truncated';
    process.stderr.write(`glyph: warning: scan truncated (${reasons}); results are partial\n`);
    for (const warning of truncation.warnings) process.stderr.write(`glyph: warning: ${warning}\n`);
  }

  if (cli.json) {
    process.stdout.write(`${JSON.stringify(result.map, null, 2)}\n`);
    return;
  }

  if (options.quiet) return;

  const map = result.map;
  const topLanguages = map.languages
    .slice(0, 3)
    .map((language) => `${language.name} ${language.percentage}%`)
    .join(', ');
  const outputFiles = [
    result.outputs.repoMap,
    result.outputs.context,
    result.outputs.analysis,
  ]
    .filter((value): value is string => Boolean(value))
    .map((value) => path.relative(process.cwd(), value));

  process.stdout.write(
    `${pc.green('✓')} Glyph scanned ${pc.bold(map.target.name)} in ${duration}ms\n`,
  );
  process.stdout.write(
    `  files: ${map.repo.scannedFiles} scanned / ${map.repo.discoveredFiles} discovered ` +
      `(${map.repo.skipped.ignored} ignored, ${map.repo.skipped.binary} binary, ` +
      `${map.repo.skipped.tooLarge} too large, ${map.repo.skipped.redacted} redacted)\n`,
  );
  process.stdout.write(`  size: ${formatBytes(map.repo.totalBytes)}\n`);
  if (topLanguages) process.stdout.write(`  languages: ${topLanguages}\n`);
  process.stdout.write(
    `  tests: ${map.tests.files.length}` +
      (map.tests.frameworks.length > 0
        ? ` (${map.tests.frameworks.join(', ')})`
        : '') +
      '\n',
  );
  if (outputFiles.length > 0) {
    process.stdout.write(`  output: ${outputFiles.join(', ')}\n`);
  }

  if (options.verbose) {
    process.stdout.write(`  audit: ${path.relative(process.cwd(), result.outputs.audit)}\n`);
    process.stdout.write(`  entry points: ${map.entryPoints.length}\n`);
    process.stdout.write(`  risks: ${map.risks.length}\n`);
  }
}
