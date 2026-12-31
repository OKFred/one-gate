import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const jobs = ['secrets', 'frontend', 'backend', 'containers', 'postgresql', 'release-gate'];

class ReleaseError extends Error {}

function requireRelease(ok, reason) {
  if (!ok) throw new ReleaseError(reason);
}

function run(program, args) {
  return execFileSync(program, args, {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    stdio: 'pipe',
    timeout: 30000,
    maxBuffer: 16 * 1024 * 1024,
  }).trim();
}

function revision(exec) {
  const sha = exec('git', ['rev-parse', '--verify', 'HEAD']);
  requireRelease(/^[a-f0-9]{40}$/.test(sha), 'Expected a complete Git SHA');
  requireRelease(
    !exec('git', ['status', '--porcelain', '--untracked-files=normal']),
    'Dirty checkout',
  );
  return sha;
}

function assertJobs(response, sha) {
  const list = response.jobs;
  requireRelease(
    Array.isArray(list) && list.length === response.total_count,
    'Incomplete job list',
  );
  for (const name of jobs) {
    const matches = list.filter((job) => job.name === name);
    requireRelease(matches.length === 1, 'Missing or ambiguous job ' + name);
  }
  for (const job of list) {
    requireRelease(
      job.head_sha === sha && job.status === 'completed' && job.conclusion === 'success',
      'Every main job must succeed on the same commit',
    );
  }
}

export function verify(args, exec = run) {
  requireRelease(
    args.length === 1 && args[0] === 'verify',
    'Only the read-only verify command is supported',
  );
  const sha = revision(exec);
  const remote = exec('git', ['remote', 'get-url', 'origin']);
  const repo =
    /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(
      remote,
    )?.[1];
  requireRelease(repo?.toLowerCase() === 'okfred/one-gate', 'Unexpected GitHub origin');
  const api = (path) =>
    JSON.parse(exec('gh', ['api', '--hostname', 'github.com', 'repos/' + repo + '/' + path]));
  requireRelease(api('commits/main').sha === sha, 'HEAD must equal current remote main');
  const runs = api(
    'actions/workflows/test.yml/runs?branch=main&event=push&per_page=1&head_sha=' + sha,
  );
  const latest = runs.workflow_runs?.[0];
  requireRelease(
    Number.isSafeInteger(latest?.id) &&
      latest.id > 0 &&
      latest.head_sha === sha &&
      latest.head_branch === 'main' &&
      latest.event === 'push' &&
      latest.status === 'completed' &&
      latest.conclusion === 'success' &&
      latest.path === '.github/workflows/test.yml' &&
      latest.head_repository?.full_name?.toLowerCase() === repo.toLowerCase(),
    'Latest push workflow for this main commit has not passed',
  );
  assertJobs(api('actions/runs/' + latest.id + '/jobs?filter=latest&per_page=100'), sha);
  requireRelease(
    revision(exec) === sha && api('commits/main').sha === sha,
    'Commit changed during verification',
  );
  return { sha, runId: latest.id };
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify({ ok: true, ...verify(process.argv.slice(2)) }));
  } catch (error) {
    // Do not forward Git remotes, GitHub response bodies or tool stderr.
    const reason = error instanceof ReleaseError ? error.message : 'Unable to verify GitHub CI';
    console.error(JSON.stringify({ ok: false, reason }));
    process.exitCode = 1;
  }
}
