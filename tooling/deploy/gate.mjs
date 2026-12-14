import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

export const root = realpathSync(resolve(import.meta.dirname, '../..'));
export const jobs = ['secrets', 'frontend', 'backend', 'containers', 'postgresql', 'release-gate'];

export class ReleaseError extends Error {}

export function requireRelease(ok, reason) {
  if (!ok) throw new ReleaseError(reason);
}

export function privatePath(file, directory = false) {
  requireRelease(
    typeof file === 'string' && isAbsolute(file),
    'Expected an external absolute path',
  );
  const path = realpathSync(file);
  const rel = relative(root, path);
  requireRelease(
    (isAbsolute(rel) || rel.startsWith('..' + sep)) &&
      (directory ? statSync(path).isDirectory() : statSync(path).isFile()),
    'Use a private location outside this checkout',
  );
  return path;
}

export function accessCookie(origin, state, now = Date.now()) {
  const cookie = state?.cookies?.find(
    (item) =>
      item.name === 'CF_Authorization' &&
      item.domain === new URL(origin).hostname &&
      item.path === '/' &&
      item.secure === true &&
      (item.expires === -1 || item.expires * 1000 > now) &&
      /^[A-Za-z0-9_.=-]+$/.test(item.value ?? ''),
  );
  requireRelease(cookie, 'A current Access session for the exact hostname is required');
  return cookie;
}

export function readAccess(config) {
  if (!config.ONEGATE_ACCESS_STATE) return undefined;
  const state = JSON.parse(readFileSync(privatePath(config.ONEGATE_ACCESS_STATE), 'utf8'));
  return accessCookie(config.ONEGATE_ORIGIN, state.storageState ?? state);
}

// Never forward tool stderr, arguments, private configuration or response bodies to CI logs.
export function run(program, args, options = {}) {
  try {
    return execFileSync(program, args, {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
      stdio: 'pipe',
      maxBuffer: 16 * 1024 * 1024,
      ...options,
    }).trim();
  } catch {
    throw new ReleaseError('External command failed. Check local access and configuration.');
  }
}

export function revision(exec = run) {
  const sha = exec('git', ['rev-parse', '--verify', 'HEAD']);
  requireRelease(/^[a-f0-9]{40}$/.test(sha), 'Expected a complete Git SHA');
  requireRelease(
    !exec('git', ['status', '--porcelain', '--untracked-files=normal']),
    'Dirty checkout',
  );
  return sha;
}

export function assertJobs(response, sha) {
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

export function verify(expectedRepo, exec = run) {
  const sha = revision(exec);
  const remote = exec('git', ['remote', 'get-url', 'origin']);
  const repo =
    /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(
      remote,
    )?.[1];
  requireRelease(
    repo && (!expectedRepo || repo.toLowerCase() === expectedRepo.toLowerCase()),
    'Unexpected GitHub origin',
  );
  const api = (path) =>
    JSON.parse(exec('gh', ['api', '--hostname', 'github.com', 'repos/' + repo + '/' + path]));
  requireRelease(api('commits/main').sha === sha, 'HEAD must equal current remote main');
  const runs = api(
    'actions/workflows/test.yml/runs?branch=main&event=push&per_page=1&head_sha=' + sha,
  );
  const latest = runs.workflow_runs?.[0];
  requireRelease(
    Number.isSafeInteger(latest?.id) &&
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
  return { sha, runId: latest.id };
}
