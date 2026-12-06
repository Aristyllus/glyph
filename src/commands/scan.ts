import path from 'node:path';
import pc from 'picocolors';
import {
  DEFAULT_OUT_DIR,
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
    redact: cli.redact !== false,
    quiet: cli.quiet ?? false,
    verbose: cli.verbose ?? false,
    version,
  });

  const startedAt = Date.now();
  const result = await scanRepository(options);
  const duration = Date.now() - startedAt;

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
