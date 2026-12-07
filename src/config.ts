import { VERSION } from './version.js';

export type OutputFormat = 'md' | 'json' | 'both';

export interface ScanOptions {
  root: string;
  outDir: string;
  format: OutputFormat;
  include: string[];
  exclude: string[];
  maxFileSizeBytes: number;
  maxFiles: number;
  maxDepth: number;
  scanTimeBudgetMs: number;
  summaryMode: boolean;
  redact: boolean;
  quiet: boolean;
  verbose: boolean;
  version: string;
  now?: () => number;
}

export const DEFAULT_OUT_DIR = '.glyph';
export const DEFAULT_MAX_FILE_SIZE_KB = 512;
export const DEFAULT_MAX_FILES = 20_000;
export const DEFAULT_MAX_DEPTH = 32;
export const DEFAULT_SCAN_TIME_BUDGET_MS = 30_000;

export function defaultScanOptions(overrides: Partial<ScanOptions> = {}): ScanOptions {
  return {
    root: '.',
    outDir: DEFAULT_OUT_DIR,
    format: 'both',
    include: [],
    exclude: [],
    maxFileSizeBytes: DEFAULT_MAX_FILE_SIZE_KB * 1024,
    maxFiles: DEFAULT_MAX_FILES,
    maxDepth: DEFAULT_MAX_DEPTH,
    scanTimeBudgetMs: DEFAULT_SCAN_TIME_BUDGET_MS,
    summaryMode: false,
    redact: true,
    quiet: false,
    verbose: false,
    version: VERSION,
    ...overrides,
  };
}
