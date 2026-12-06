import { VERSION } from './version.js';

export type OutputFormat = 'md' | 'json' | 'both';

export interface ScanOptions {
  root: string;
  outDir: string;
  format: OutputFormat;
  include: string[];
  exclude: string[];
  maxFileSizeBytes: number;
  redact: boolean;
  quiet: boolean;
  verbose: boolean;
  version: string;
}

export const DEFAULT_OUT_DIR = '.glyph';
export const DEFAULT_MAX_FILE_SIZE_KB = 512;

export function defaultScanOptions(overrides: Partial<ScanOptions> = {}): ScanOptions {
  return {
    root: '.',
    outDir: DEFAULT_OUT_DIR,
    format: 'both',
    include: [],
    exclude: [],
    maxFileSizeBytes: DEFAULT_MAX_FILE_SIZE_KB * 1024,
    redact: true,
    quiet: false,
    verbose: false,
    version: VERSION,
    ...overrides,
  };
}
