import { z } from 'zod';

export const SCHEMA_VERSION = 'glyph/repo-map/v0';

export const LanguageStatSchema = z.object({
  name: z.string(),
  files: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
  percentage: z.number().nonnegative(),
});

export const DirectoryStatSchema = z.object({
  path: z.string(),
  files: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
});

export const FileEntrySchema = z.object({
  path: z.string(),
  language: z.string(),
  bytes: z.number().int().nonnegative(),
});

export const ScriptSchema = z.object({
  name: z.string(),
  command: z.string(),
});

export const ManifestSchema = z.object({
  path: z.string(),
  kind: z.string(),
  name: z.string().optional(),
  version: z.string().optional(),
  scripts: z.array(ScriptSchema).optional(),
  dependencies: z.array(z.string()).optional(),
  devDependencies: z.array(z.string()).optional(),
  workspaces: z.array(z.string()).optional(),
  main: z.string().optional(),
  module: z.string().optional(),
  bin: z.array(z.string()).optional(),
  hasExports: z.boolean().optional(),
  exports: z.array(z.string()).optional(),
  packageManager: z.string().optional(),
});

export const ConfidenceSchema = z.enum(['high', 'medium', 'low']);

export const EntryPointSchema = z.object({
  path: z.string(),
  reason: z.string(),
  confidence: ConfidenceSchema,
  confidenceReason: z.string(),
});

export const TestSourceReasonSchema = z.enum([
  'filename',
  'tests-directory',
  'spec-suffix',
  'import',
  'mock',
  'reexport',
]);

export const TestSourceMappingSchema = z.object({
  testPath: z.string(),
  sourcePath: z.string(),
  reason: TestSourceReasonSchema,
});

export const TestInfoSchema = z.object({
  files: z.array(z.string()),
  frameworks: z.array(z.string()),
  sourceMappings: z.array(TestSourceMappingSchema),
});

export const ConfigFileSchema = z.object({
  path: z.string(),
  kind: z.string(),
});

export const RiskFindingSchema = z.object({
  id: z.string(),
  severity: z.enum(['info', 'low', 'medium', 'high']),
  message: z.string(),
  path: z.string().optional(),
});

export const GitInfoSchema = z.object({
  branch: z.string().nullable(),
  commit: z.string().nullable(),
  dirty: z.boolean(),
  remote: z.string().nullable(),
});

export const TruncationReasonSchema = z.enum([
  'max-files',
  'max-depth',
  'scan-time-budget',
]);

export const ScanTruncationSchema = z.object({
  truncated: z.boolean(),
  summaryMode: z.boolean(),
  reasons: z.array(TruncationReasonSchema),
  maxFiles: z.number().int().nonnegative(),
  maxDepth: z.number().int().nonnegative(),
  scanTimeBudgetMs: z.number().int().nonnegative(),
  omittedFiles: z.number().int().nonnegative(),
  omittedDirectories: z.number().int().nonnegative(),
  discoveredComplete: z.boolean(),
  warnings: z.array(z.string()),
});

export const RepoMapSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  generatedAt: z.string(),
  tool: z.object({
    name: z.literal('glyph'),
    version: z.string(),
  }),
  target: z.object({
    name: z.string(),
    path: z.string(),
  }),
  git: GitInfoSchema,
  repo: z.object({
    discoveredFiles: z.number().int().nonnegative(),
    scannedFiles: z.number().int().nonnegative(),
    totalBytes: z.number().int().nonnegative(),
    packageManager: z.string().nullable(),
    skipped: z.object({
      ignored: z.number().int().nonnegative(),
      binary: z.number().int().nonnegative(),
      tooLarge: z.number().int().nonnegative(),
      redacted: z.number().int().nonnegative(),
    }),
    truncation: ScanTruncationSchema,
  }),
  languages: z.array(LanguageStatSchema),
  layout: z.array(DirectoryStatSchema),
  files: z.array(FileEntrySchema),
  manifests: z.array(ManifestSchema),
  entryPoints: z.array(EntryPointSchema),
  tests: TestInfoSchema,
  config: z.array(ConfigFileSchema),
  risks: z.array(RiskFindingSchema),
  audit: z.object({
    logPath: z.string(),
    events: z.number().int().nonnegative(),
  }),
});

export type RepoMap = z.infer<typeof RepoMapSchema>;
export type LanguageStat = z.infer<typeof LanguageStatSchema>;
export type DirectoryStat = z.infer<typeof DirectoryStatSchema>;
export type FileEntry = z.infer<typeof FileEntrySchema>;
export type ManifestInfo = z.infer<typeof ManifestSchema>;
export type EntryPoint = z.infer<typeof EntryPointSchema>;
export type Confidence = z.infer<typeof ConfidenceSchema>;
export type TestInfo = z.infer<typeof TestInfoSchema>;
export type TestSourceMapping = z.infer<typeof TestSourceMappingSchema>;
export type TestSourceReason = z.infer<typeof TestSourceReasonSchema>;
export type ConfigFile = z.infer<typeof ConfigFileSchema>;
export type RiskFinding = z.infer<typeof RiskFindingSchema>;
export type GitInfo = z.infer<typeof GitInfoSchema>;
