import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { accessCookie, jobs, privatePath, root, verify } from '../gate.mjs';
import { assertLocal, assertReady, expectedTarget, release, releaseVersion } from '../release.mjs';
import { composeOptions, pushImages, registryPrefix, workerConfig } from '../targets.mjs';
import { allowedRequest, sessionFor } from '../../../__tests__/acceptance/production.mjs';

const sha = 'a'.repeat(40);
const repo = 'team/project';
const origin = 'https://app.example.test';
const version = '20261214000000-aaaaaaaa';

function fixtures() {
  const records = jobs.map((name) => ({
    name,
    head_sha: sha,
    status: 'completed',
    conclusion: 'success',
  }));
  return {
    clean: true,
    sha,
    runs: [
      {
        id: 17,
        head_sha: sha,
        head_branch: 'main',
        head_repository: { full_name: repo },
        event: 'push',
        status: 'completed',
        conclusion: 'success',
        path: '.github/workflows/test.yml',
      },
    ],
    jobs: { jobs: records, total_count: records.length },
  };
}

function runner(data) {
  return (program, args) => {
    if (program === 'git') {
      if (args[0] === 'rev-parse') return sha;
      if (args[0] === 'status') return data.clean ? '' : 'M dirty';
      if (args[0] === 'remote') return 'git@github.com:' + repo + '.git';
      if (args[0] === 'show') return '2026-12-14T00:00:00Z';
    }
    if (program === 'gh') {
      const path = args.at(-1);
      if (path.endsWith('commits/main')) return JSON.stringify({ sha: data.sha });
      if (path.includes('workflows/test.yml/runs?') && path.endsWith(sha)) {
        return JSON.stringify({ workflow_runs: data.runs });
      }
      if (path.includes('/runs/17/jobs?')) return JSON.stringify(data.jobs);
    }
    throw new Error('Unexpected command');
  };
}

test('only a full successful main push to the expected repository passes', () => {
  assert.deepEqual(verify(repo, runner(fixtures())), { sha, runId: 17 });
  assert.throws(() => verify('team/other', runner(fixtures())), /origin/);
  for (const change of [
    (data) => {
      data.clean = false;
    },
    (data) => {
      data.sha = 'b'.repeat(40);
    },
    (data) => {
      data.runs[0].head_sha = 'b'.repeat(40);
    },
    (data) => {
      data.runs[0].head_repository.full_name = 'other/fork';
    },
    (data) => {
      data.runs[0].head_branch = 'branch';
    },
    (data) => {
      data.runs[0].event = 'pull_request';
    },
    (data) => {
      data.runs[0].path = '.github/workflows/other.yml';
    },
    (data) => {
      data.runs[0].status = 'in_progress';
    },
    (data) => {
      data.runs[0].conclusion = 'failure';
    },
    (data) => {
      data.runs = [];
    },
    (data) => {
      data.jobs.total_count++;
    },
    (data) => {
      data.jobs.jobs[0].head_sha = 'b'.repeat(40);
    },
    (data) => {
      data.jobs.jobs[0].conclusion = 'skipped';
    },
    (data) => {
      data.jobs.jobs[0].status = 'queued';
    },
    (data) => {
      data.jobs.jobs[0].name = 'frontend';
    },
  ]) {
    const data = fixtures();
    change(data);
    assert.throws(() => verify(repo, runner(data)));
  }
});

test('local build tags both images with the full SHA without publishing or writing configuration', async () => {
  const commands = [];
  const git = runner(fixtures());
  const result = await release('build', [], {}, (program, args) => {
    if (program !== 'docker') return git(program, args);
    commands.push(args);
    return sha;
  });
  assert.equal(result.version, version);
  assert.deepEqual(
    commands.map(([first]) => first),
    ['build', 'build', 'image', 'image'],
  );
  assert.ok(commands.every((args) => args.some((item) => item.endsWith(':' + sha))));
  assert.throws(() => releaseVersion(sha, Date.now(), '20261214000000-11111111'));
});

test('publish validates both image labels first and stops on a failed push', () => {
  assert.throws(() => registryPrefix());
  for (const prefix of [
    'registry.test/user@host',
    'https://registry.test',
    'user:secret@registry.test',
    '../local',
  ]) {
    assert.throws(() => registryPrefix(prefix));
  }
  const seen = [];
  assert.throws(
    () =>
      pushImages(sha, 'registry.test/team', (_, args) => {
        seen.push(args[0]);
        return seen.length === 2 ? 'old' : sha;
      }),
    /revision/,
  );
  assert.deepEqual(seen, ['image', 'image']);
  seen.length = 0;
  assert.throws(
    () =>
      pushImages(sha, 'registry.test/team', (_, args) => {
        seen.push(args[0]);
        if (args[0] === 'push') throw new Error('Write result unknown');
        return sha;
      }),
    /unknown/,
  );
  assert.deepEqual(seen, ['image', 'image', 'tag', 'push']);
  const published = [];
  pushImages(
    sha,
    'registry.test/team',
    (_, args) => {
      if (args[0] === 'push') published.push(args[1]);
      return sha;
    },
    'previous',
  );
  assert.deepEqual(published, [
    'registry.test/team/previous-server:' + sha,
    'registry.test/team/previous-platform:' + sha,
  ]);
});

test('no implicit confirmation, local waiver, CI, debug mode or in-repository files', () => {
  for (const action of ['push', 'compose', 'worker', 'accept', 'auth']) {
    const confirmed = ['--confirm-' + action];
    assert.doesNotThrow(() => assertLocal(action, confirmed, {}));
    assert.throws(() => assertLocal(action, [], {}));
    assert.throws(() => assertLocal(action, ['--approve-local'], {}));
    for (const key of [
      'CI',
      'GITHUB_ACTIONS',
      'DEBUG',
      'PWDEBUG',
      'NODE_DEBUG',
      'NODE_OPTIONS',
      'SSLKEYLOGFILE',
    ]) {
      assert.throws(() => assertLocal(action, confirmed, { [key]: '1' }));
    }
  }
  assert.throws(() => privatePath(join(root, 'package.json')), /private/);
  assert.throws(() => privatePath('.env'), /absolute/);
});

test('Compose uses only a private network, explicit project and mounted files, without db:init', () => {
  const config = {
    ONEGATE_COMPOSE_PROJECT: 'onegate',
    ONEGATE_ORIGIN: origin,
    ONEGATE_PRIVATE_BIND: '127.0.0.1',
    ONEGATE_TRUSTED_PROXY_CIDR: '10.0.0.1/32',
    ONEGATE_HTTP_PORT: '8080',
    ONEGATE_ENV_FILE: 'private',
    ONEGATE_PG_CA_FILE: 'ca',
  };
  const options = (changes) =>
    composeOptions({ ...config, ...changes }, sha, version, (value) => value);
  const result = options({});
  assert.equal(result.options.env.COMPOSE_DISABLE_ENV_FILE, '1');
  assert.equal(result.options.env.ONEGATE_IMAGE_REVISION, sha);
  assert.deepEqual(JSON.parse(result.options.input), {
    services: { backend: { environment: { VERSION: version } } },
  });
  for (const changes of [
    { ONEGATE_COMPOSE_PROJECT: '' },
    { ONEGATE_PRIVATE_BIND: '0.0.0.0' },
    { ONEGATE_HTTP_PORT: '99999' },
    { ONEGATE_TRUSTED_PROXY_CIDR: '0.0.0.0/0' },
    { ONEGATE_TRUSTED_PROXY_CIDR: '10.0.0.1/32; bad' },
  ])
    assert.throws(() => options(changes));
});

function workerFixture() {
  const base = {
    main: 'worker.postgresql.ts',
    assets: { binding: 'ASSETS' },
    alias: { core: '../../packages/core' },
    vars: { PG_SCHEMA: 'one_gate_prod' },
    durable_objects: {
      bindings: [
        { name: 'TOTP_GATE_COORDINATOR', class_name: 'TotpGateCoordinator' },
        { name: 'MOBILE_OPS', class_name: 'MobileOpsSession' },
      ],
    },
  };
  const target = {
    name: 'one-gate',
    account_id: '1'.repeat(32),
    vars: {
      NODE_ENV: 'production',
      BASE_API_PATH: '/api/v1',
      DATABASE_BACKEND: 'postgresql',
      R2_BUCKET_NAME: 'bucket',
      APP_PUBLIC_ORIGIN: origin,
      PG_SCHEMA: 'one_gate_prod',
      BACKGROUND_EXECUTOR: 'worker',
    },
    hyperdrive: [{ binding: 'HYPERDRIVE', id: '1'.repeat(32) }],
    kv_namespaces: [{ binding: 'KV', id: '2'.repeat(32) }],
    ai: { binding: 'AI' },
    services: [{ binding: 'BACKPLANE', service: 'existing' }],
    r2_buckets: [{ binding: 'BUCKET', bucket_name: 'bucket' }],
    durable_objects: {
      bindings: base.durable_objects.bindings.map((item) => ({ ...item, script_name: 'existing' })),
    },
  };
  const make = (changes) => workerConfig(base, { ...target, ...changes }, origin, version);
  return { base, target, make };
}

test('Worker keeps the tracked entry and existing remote PostgreSQL and namespace bindings', () => {
  const { base, target, make } = workerFixture();
  assert.equal(make({}).vars.VERSION, version);
  assert.equal(make({}).assets.directory, join(root, 'dist/web'));
  assert.equal(make({}).main, join(root, 'apps/api', base.main));
  for (const changes of [
    { services: [] },
    { account_id: '0'.repeat(32) },
    { migrations: [{}] },
    { build: {} },
    { d1_databases: [{}] },
    { hyperdrive: [] },
    { kv_namespaces: [] },
    { durable_objects: {} },
    { vars: { ...target.vars, DATABASE_BACKEND: 'sqlite' } },
  ])
    assert.throws(() => make(changes));
});

test('Worker placement is opt-in and accepts only a region or smart mode', () => {
  const { make } = workerFixture();
  assert.equal(Object.hasOwn(make({}), 'placement'), false);
  for (const placement of [
    { region: 'aws:ap-southeast-1' },
    { region: 'gcp:us-east4' },
    { region: 'azure:westeurope' },
    { mode: 'smart' },
  ]) {
    assert.deepEqual(make({ placement }), { ...make({}), placement });
  }
  for (const placement of [
    null,
    [],
    {},
    'smart',
    { mode: 'targeted' },
    { mode: 'smart', region: 'aws:us-west-2' },
    { mode: 'smart', hint: 'other' },
    { region: 'aws:us-west-2', extra: true },
    { host: 'db.example.com:5432' },
    { hostname: 'db.example.com' },
    { region: ['aws:us-west-2'] },
    { region: 'unknown:us-west-2' },
    { region: 'aws:us-west' },
    { region: 'aws:us-west-2 ' },
  ]) {
    assert.throws(() => make({ placement }), /placement/);
  }
});

test('redirects, wrong target, stale versions and HTTP 200 negative envelopes fail closed', async () => {
  const target = expectedTarget('worker', { ONEGATE_RUNTIME: 'worker', ONEGATE_ORIGIN: origin });
  assert.throws(() =>
    expectedTarget('compose', { ONEGATE_RUNTIME: 'worker', ONEGATE_ORIGIN: origin }),
  );
  for (const value of [
    'http://app.example.test',
    origin + '/',
    origin + '?a',
    origin + '/#/login',
  ]) {
    assert.throws(() =>
      expectedTarget('worker', { ONEGATE_RUNTIME: 'worker', ONEGATE_ORIGIN: value }),
    );
  }
  const probe = (overrides) =>
    assertReady(target, version, async (url, options) => {
      assert.equal(options.redirect, 'error');
      if (url.endsWith('version.json'))
        return Response.json({ ok: true, data: version, ...overrides });
      return Response.json({ ok: true, runtime: 'worker', release: version, ...overrides });
    });
  await probe({});
  await assert.rejects(probe({ ok: false }));
  await assert.rejects(probe({ release: 'stale' }));
  await assert.rejects(probe({ runtime: 'node' }));
  await assert.rejects(probe({ data: 'stale' }));
  await assertReady({ origin, runtime: 'node' }, version, async (url) =>
    Response.json(
      url.endsWith('version.json') ? { version } : { ok: true, release: version, runtime: 'node' },
    ),
  );
  await assert.rejects(assertReady(target, version, async () => new Response('', { status: 302 })));
});

test('browser only allows expected reads and explicitly pending sign-in requests on the exact origin', () => {
  const root = '/api/v1/admin/system/';
  const send = (path, approved) => allowedRequest(origin, origin + path, 'POST', approved);
  assert.ok(send(root + 'user/list'));
  assert.ok(send('/api/v1/personal/calendar/due'));
  assert.ok(!send('/api/v1/personal/calendar/ack'));
  assert.ok(send(root + 'auth/login', root + 'auth/login'));
  assert.ok(!send(root + 'user/delete'));
  assert.ok(!send(root + 'auth/gate/verify'));
  assert.ok(!send(root + 'auth/login?redirect=1', root + 'auth/login'));
  assert.ok(!allowedRequest(origin, 'https://other.example.test' + root + 'user/list', 'POST'));
  assert.ok(!allowedRequest(origin, origin + root + 'auth/login', 'GET'));
});

test('session reuse is filtered by account, exact origin, __Host- cookie and known storage keys', () => {
  const cookie = {
    name: '__Host-hodor-totp-gate',
    domain: 'app.example.test',
    secure: true,
    httpOnly: true,
    path: '/',
  };
  const state = {
    origins: [
      {
        origin,
        localStorage: [
          { name: 'userInfo', value: JSON.stringify({ username: 'fixture', token: 'mock' }) },
          { name: 'unrelated', value: 'never persist' },
        ],
      },
    ],
    cookies: [cookie, { ...cookie, domain: '.example.test' }, { ...cookie, secure: false }],
  };
  const result = sessionFor(state, origin, 'fixture');
  assert.deepEqual(result.cookies, [cookie]);
  assert.equal(result.origins[0].localStorage.length, 1);
  assert.equal(sessionFor(state, origin, 'other'), undefined);
  assert.equal(sessionFor(state, 'https://other.example.test', 'fixture'), undefined);
});

test('only a current exact-host approved Access cookie can accompany the health probes', async () => {
  const cookie = {
    name: 'CF_Authorization',
    domain: 'app.example.test',
    path: '/',
    secure: true,
    expires: 300,
    value: 'fixture',
  };
  assert.equal(accessCookie(origin, { cookies: [cookie] }, 1000), cookie);
  for (const changes of [
    { domain: '.example.test' },
    { name: 'other' },
    { expires: 1 },
    { secure: false },
    { value: 'x;y' },
  ]) {
    assert.throws(() => accessCookie(origin, { cookies: [{ ...cookie, ...changes }] }, 1000));
  }
  await assertReady(
    { origin, runtime: 'worker' },
    version,
    async (url, options) => {
      assert.equal(new URL(url).origin, origin);
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.cookie, 'CF_Authorization=fixture');
      return Response.json({ ok: true, runtime: 'worker', release: version, data: version });
    },
    cookie,
  );
});
