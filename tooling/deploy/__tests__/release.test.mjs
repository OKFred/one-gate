import assert from 'node:assert/strict';
import test from 'node:test';
import { verify } from '../release.mjs';

const sha = 'a'.repeat(40);
const other = 'b'.repeat(40);
const repo = 'OKFred/one-gate';
const checks = ['secrets', 'frontend', 'backend', 'containers', 'postgresql', 'release-gate'];
const success = { head_sha: sha, status: 'completed', conclusion: 'success' };

function fixture() {
  return {
    origin: 'https://github.com/' + repo + '.git',
    head: [sha, sha],
    main: [sha, sha],
    status: ['', ''],
    runs: [
      {
        ...success,
        id: 17,
        head_branch: 'main',
        head_repository: { full_name: repo },
        event: 'push',
        path: '.github/workflows/test.yml',
      },
    ],
    jobs: { total_count: checks.length, jobs: checks.map((name) => ({ name, ...success })) },
  };
}

function check(data) {
  return verify(['verify'], (program, args) => {
    const command = [program, ...args].join(' ');
    switch (command) {
      case 'git rev-parse --verify HEAD':
        return data.head.shift();
      case 'git status --porcelain --untracked-files=normal':
        return data.status.shift();
      case 'git remote get-url origin':
        return data.origin;
      case 'gh api --hostname github.com repos/OKFred/one-gate/commits/main':
        return JSON.stringify({ sha: data.main.shift() });
      case 'gh api --hostname github.com repos/OKFred/one-gate/actions/workflows/test.yml/runs?branch=main&event=push&per_page=1&head_sha=' +
        sha:
        return JSON.stringify({ workflow_runs: data.runs });
      case 'gh api --hostname github.com repos/OKFred/one-gate/actions/runs/17/jobs?filter=latest&per_page=100':
        return JSON.stringify(data.jobs);
      default:
        assert.fail('Unexpected command');
    }
  });
}

test('only verify is available, with no deployment, local waiver or flags', () => {
  for (const args of [
    [],
    ['verify', '--approve-local'],
    ['push'],
    ['build'],
    ['compose'],
    ['worker'],
    ['auth'],
    ['accept'],
  ]) {
    assert.throws(
      () => verify(args, () => assert.fail('Must reject before running commands')),
      /read-only/,
    );
  }
});

test('clean local HEAD and the remote main commit must agree before and after inspection', () => {
  for (const origin of [
    'https://github.com/OKFred/one-gate.git',
    'git@github.com:OKFred/one-gate.git',
    'ssh://git@github.com/OKFred/one-gate',
  ]) {
    assert.deepEqual(check({ ...fixture(), origin }), { sha, runId: 17 });
  }
  for (const override of [
    { origin: 'https://github.com/other/one-gate.git' },
    { origin: 'https://example.test/OKFred/one-gate.git' },
    { head: ['deadbeef'] },
    { main: [other] },
    { status: ['M changed'] },
    { status: ['', '?? new'] },
    { main: [sha, other] },
    { head: [sha, other] },
  ])
    assert.throws(() => check({ ...fixture(), ...override }), /origin|SHA|main|Dirty|changed/);
});

test('latest workflow must be a successful main push in this repository', () => {
  assert.throws(() => check({ ...fixture(), runs: [] }), /push workflow/);
  for (const override of [
    { id: 0 },
    { head_sha: other },
    { head_repository: { full_name: 'other/one-gate' } },
    { head_branch: 'feature' },
    { event: 'pull_request' },
    { event: 'workflow_dispatch' },
    { path: '.github/workflows/other.yml' },
    { status: 'in_progress' },
    { conclusion: 'failure' },
  ]) {
    const data = fixture();
    data.runs.unshift({ ...data.runs[0], ...override });
    assert.throws(() => check(data), /push workflow/);
  }
});

test('all six checks must be present once, complete and successful on this SHA', () => {
  const truncated = fixture();
  truncated.jobs.total_count++;
  assert.throws(() => check(truncated), /Incomplete/);
  for (const [index, name] of checks.entries()) {
    const missing = fixture();
    missing.jobs.jobs.splice(index, 1);
    missing.jobs.total_count--;
    assert.throws(() => check(missing), /Missing/);
    const duplicate = fixture();
    duplicate.jobs.jobs.push({ ...success, name });
    duplicate.jobs.total_count++;
    assert.throws(() => check(duplicate), /ambiguous/);
    for (const override of [
      { head_sha: other },
      { status: 'queued' },
      { conclusion: 'skipped' },
      { conclusion: 'failure' },
      { conclusion: 'cancelled' },
    ]) {
      const data = fixture();
      Object.assign(data.jobs.jobs[index], override);
      assert.throws(() => check(data), /Every main job/);
    }
  }
});
