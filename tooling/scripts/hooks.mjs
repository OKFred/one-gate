import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
const current = spawnSync('git', ['config', '--get', 'core.hooksPath'], { encoding: 'utf8' });
if (current.stdout.trim() === 'hooks') process.exit(0);
if (
  current.status !== 1 ||
  ['pre-commit', 'post-commit'].some((name) =>
    existsSync(
      execFileSync('git', ['rev-parse', '--git-path', 'hooks/' + name], {
        encoding: 'utf8',
      }).trim(),
    ),
  )
)
  throw new Error('Custom hooks detected. Integrate the project hooks manually.');
execFileSync('git', ['config', '--local', 'core.hooksPath', 'hooks']);
