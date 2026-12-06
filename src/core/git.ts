import { execFileSync } from 'node:child_process';
import type { GitInfo } from '../schema/repo-map.js';

function git(cwd: string, args: string[]): string | null {
  try {
    const output = execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return output.length > 0 ? output : null;
  } catch {
    return null;
  }
}

export function readGitInfo(cwd: string): GitInfo {
  const inside = git(cwd, ['rev-parse', '--is-inside-work-tree']);

  if (inside !== 'true') {
    return { branch: null, commit: null, dirty: false, remote: null };
  }

  const branch = git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const commit = git(cwd, ['rev-parse', '--short', 'HEAD']);
  const status = git(cwd, ['status', '--porcelain']);
  const remote = git(cwd, ['config', '--get', 'remote.origin.url']);

  return {
    branch: branch === 'HEAD' ? null : branch,
    commit,
    dirty: status !== null,
    remote,
  };
}
