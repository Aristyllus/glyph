# Glyph

**Map a repository before you change it.**

Glyph is a local-first, read-only repository analyst. Point it at a TypeScript or
JavaScript project and it writes a deterministic context pack: what the project
is, how it is laid out, how to run it, where the entry points are, and what looks
risky.

Status: **v0 preview.** The current scan is deterministic and does not call a
model. Treat every detected command and finding as a lead to verify, not a
guarantee.

## Quickstart

Requires Node.js 22 or newer.

```bash
npm install
npm run build
node bin/glyph.js scan fixtures/ts-basic
```

The scan writes a `.glyph/` directory inside the target repository:

```text
.glyph/
├─ repo-map.json   # versioned, machine-readable facts
├─ CONTEXT.md      # orientation for a new contributor
├─ analysis.md     # deterministic risks and gaps
└─ run.log         # JSONL audit trail of what was read and skipped
```

Open `.glyph/CONTEXT.md` first.

Once the package is published, the intended invocation is:

```bash
npx @aristyllus/glyph scan ./path/to/repo
```

## What it does

- Walks the working tree, honoring `.gitignore` and `.glyphignore`.
- Reads repository metadata: `package.json` files, workspaces, lockfiles,
  `tsconfig`, test and CI configuration.
- Detects languages, layout, entry points, test files, and test frameworks.
- Reports deterministic risks: missing README/license/CI/lockfile/tests,
  TypeScript without a tsconfig, oversized files, dirty worktree.
- Records an audit log of every read and skip.

## What it does not do

- It does not edit code, open pull requests, or run an autonomous coding loop.
- It does not install dependencies or execute anything from the repository.
- It does not use the network. `--no-llm` is the default in v0; model synthesis
  arrives in a later phase.
- It does not audit dependencies for vulnerabilities or judge code quality
  beyond the listed heuristics.
- It does not support languages other than TypeScript/JavaScript yet.

## CLI

```text
glyph scan [path] [options]
```

| Option | Default | Description |
| --- | --- | --- |
| `-o, --out <dir>` | `.glyph` | Output directory. Relative paths resolve inside the target repo. |
| `--format <format>` | `both` | `md`, `json`, or `both`. |
| `--include <glob...>` | all | Only scan files matching these globs. |
| `--exclude <glob...>` | none | Skip files matching these globs. |
| `--max-file-size <kb>` | `512` | Skip files larger than this many KB. |
| `--no-llm` | on | Disable model synthesis (accepted for forward compatibility). |
| `--offline` | on | Do not use the network (accepted for forward compatibility). |
| `--no-redact` | off | Do not skip files that look like secrets. |
| `--json` | off | Print the repo map to stdout. |
| `-q, --quiet` | off | Suppress the human-readable summary. |
| `-v, --verbose` | off | Print extra details. |

## Safety model

- **Read-only.** Glyph never writes outside the output directory.
- **No network.** v0 makes no outbound requests.
- **Secrets skip.** Files such as `.env`, `.npmrc`, private keys, and keystores
  are skipped by default; `.env.example` and `.env.sample` are allowed.
- **Output-aware ignoring.** The output directory is excluded from the scan, so
  repeated runs do not pick up their own reports.
- **Audited.** `run.log` records file reads, skips, and output writes as JSONL.

## Development

```bash
npm install
npm run typecheck
npm run test
npm run build
npm run dev -- scan fixtures/ts-basic
```

Layout:

```text
bin/glyph.js        # executable shim -> dist/cli.js
src/cli.ts          # argument parsing
src/commands/       # command implementations
src/core/           # ingestion, git, ignore, manifests, risks, audit
src/schema/         # zod schema for repo-map.json
src/render/         # JSON and Markdown renderers
fixtures/           # test repositories
tests/              # vitest suite
```

## Roadmap (short)

1. Import graph via tree-sitter, module cycles, test-to-source mapping.
2. Deterministic `CONTEXT.md` sections backed by `file:line` citations.
3. Optional multi-provider model synthesis with citation validation and evals.
4. GitHub URL input via shallow clone.

## License

Apache-2.0. See [LICENSE](./LICENSE).
