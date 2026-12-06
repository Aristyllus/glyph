import { Command } from 'commander';
import { runScanCommand, type ScanCliOptions } from './commands/scan.js';
import { VERSION } from './version.js';

const program = new Command();

program
  .name('glyph')
  .description('Glyph — repository onboarding agent. Map any codebase before you change it.')
  .version(VERSION);

program
  .command('scan')
  .description('Scan a repository and write a context pack.')
  .argument('[path]', 'repository path', '.')
  .option('-o, --out <dir>', 'output directory', '.glyph')
  .option('--format <format>', 'output format: md, json, or both', 'both')
  .option('--include <glob...>', 'only include files matching these globs')
  .option('--exclude <glob...>', 'exclude files matching these globs')
  .option('--max-file-size <kb>', 'skip files larger than this many KB', '512')
  .option('--no-llm', 'disable model synthesis (default in v0)')
  .option('--offline', 'do not use the network')
  .option('--no-redact', 'do not skip files that look like secrets')
  .option('--json', 'print the repo map to stdout')
  .option('-q, --quiet', 'suppress the summary')
  .option('-v, --verbose', 'print extra details')
  .action(async (target: string, options: ScanCliOptions) => {
    await runScanCommand(target, options, VERSION);
  });

program.parseAsync(process.argv).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`glyph: ${message}\n`);
  process.exitCode = 1;
});
