import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const generator = fileURLToPath(new URL('../create-system.mjs', import.meta.url));
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));

function fixture(t) {
  const base = realpathSync(tmpdir());
  const root = mkdtempSync(join(base, 'one-gate-system-'));
  t.after(() => {
    assert.equal(realpathSync(root), root);
    assert.equal(dirname(root), base);
    rmSync(root, { recursive: true, maxRetries: 3 });
    assert.ok(!existsSync(root));
  });
  const run = (...args) =>
    spawnSync(process.execPath, [generator, ...args], {
      cwd: root,
      windowsHide: true,
      encoding: 'utf8',
      timeout: 10000,
    });
  return { root, run, output: join(root, 'example') };
}

async function withService(output, check) {
  const child = spawn(process.execPath, [join(output, 'server.mjs')], {
    cwd: dirname(output),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exit = once(child, 'exit');
  try {
    const [line] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(10000) });
    const { origin, pid } = JSON.parse(line.toString('utf8'));
    assert.equal(pid, child.pid);
    assert.match(origin, /^http:\/\/127\.0\.0\.1:[1-9]\d*$/);
    assert.deepEqual(read(join(output, 'assembly.json')), {
      project: 'acme',
      modules: ['orders', 'users'].map((module) => ({ module, origin })),
    });
    const call = (path, data) =>
      fetch(origin + path, {
        method: data === undefined ? 'GET' : 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(data),
        signal: AbortSignal.timeout(5000),
      });
    await check(call);
  } finally {
    child.kill();
    await exit;
  }
}

test('invalid IDs and traversal fail before creation, existing output is never overwritten', (t) => {
  const { run, root, output } = fixture(t);
  for (const args of [
    ['acme'],
    ['../acme', 'orders'],
    ['acme', 'orders', 'orders'],
    ['acme', 'Orders'],
    ['acme', 'a'.repeat(25)],
    ['acme', 'one/two'],
    ['acme', '..\\other'],
  ])
    assert.equal(run(output, ...args).status, 1);
  assert.ok(!existsSync(output));
  assert.equal(run('dir/../example', 'acme', 'orders').status, 1);
  assert.ok(!existsSync(output));
  assert.equal(run(root, 'acme', 'orders').status, 1);
  assert.ok(!existsSync(join(root, 'server.mjs')));
});

test('standalone modules isolate writes, persist across restarts and support local changes', async (t) => {
  const { run, output } = fixture(t);
  const result = run(output, 'acme', 'orders', 'users');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(run(output, 'different', 'orders').status, 1);
  const descriptor = join(output, 'modules/orders.json');
  assert.deepEqual(read(descriptor), {
    id: 'orders',
    name: 'orders',
    actions: [
      { id: 'list', name: 'List orders', method: 'GET', path: '/orders/list' },
      { id: 'create', name: 'Create orders', method: 'POST', path: '/orders/create' },
    ],
  });
  const orders = { name: "O'Neil 模拟订单" };
  const users = { name: '测试用户' };
  await withService(output, async (call) => {
    assert.equal((await call('/orders/list', orders)).status, 405);
    assert.equal((await call('/orders/create', { name: '  ' })).status, 400);
    assert.equal((await call('/orders/create', { ...orders, extra: true })).status, 400);
    assert.equal((await call('/orders/create', orders)).status, 201);
    assert.deepEqual(await (await call('/users/list')).json(), { items: [] });
    assert.deepEqual(await (await call('/users/create', users)).json(), users);
    assert.deepEqual(await (await call('/orders/list')).json(), { items: [orders] });
  });
  const changed = read(descriptor);
  changed.actions[0].path = '/orders/recent';
  writeFileSync(descriptor, JSON.stringify(changed));
  appendFileSync(
    join(output, 'handlers.mjs'),
    "overrides.set('orders.list', (records) => ({ recent: records.list() }));\n",
  );
  await withService(output, async (call) => {
    assert.equal((await call('/orders/list')).status, 404);
    assert.deepEqual(await (await call('/orders/recent')).json(), { recent: [orders] });
    assert.deepEqual(await (await call('/users/list')).json(), { items: [users] });
  });
});

test('the copied SDK requests and caches only the scope of each invoked action', async (t) => {
  const { run, output } = fixture(t);
  const result = run(output, 'acme', 'orders');
  assert.equal(result.status, 0, result.stderr);
  const { moduleClient } = await import(pathToFileURL(join(output, 'gateway.mjs')).href);
  const origin = 'https://example.test';
  const seen = [];
  let readOnly = false;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === origin + '/oauth/token') {
      const scope = init.body.get('scope');
      seen.push([url, scope]);
      if (readOnly && scope !== 'orders.list')
        return Response.json({ error: 'invalid_scope' }, { status: 400 });
      return Response.json({
        token_type: 'Bearer',
        access_token: scope === 'orders.list' ? 'reader' : 'writer',
        expires_in: 300,
        scope,
      });
    }
    seen.push([url, init.method]);
    assert.equal(
      init.headers.get('authorization'),
      init.method === 'GET' ? 'Bearer reader' : 'Bearer writer',
    );
    return Response.json(init.body ? JSON.parse(init.body) : { items: [] });
  });
  const client = moduleClient({ origin, id: 'fixture-id', secret: 'fixture-secret' }, 'orders');
  assert.deepEqual(seen, []);
  assert.deepEqual(await client.list(), { items: [] });
  assert.deepEqual(await client.create('Example'), { name: 'Example' });
  assert.deepEqual(await client.list(), { items: [] });
  assert.deepEqual(seen, [
    [origin + '/oauth/token', 'orders.list'],
    [origin + '/gateway/orders.list', 'GET'],
    [origin + '/oauth/token', 'orders.create'],
    [origin + '/gateway/orders.create', 'POST'],
    [origin + '/gateway/orders.list', 'GET'],
  ]);

  readOnly = true;
  seen.length = 0;
  const reader = moduleClient({ origin, id: 'read-only', secret: 'fixture-secret' }, 'orders');
  assert.deepEqual(await reader.list(), { items: [] });
  await assert.rejects(reader.create('Denied'), /\(400\)/);
  assert.deepEqual(await reader.list(), { items: [] });
  assert.deepEqual(seen, [
    [origin + '/oauth/token', 'orders.list'],
    [origin + '/gateway/orders.list', 'GET'],
    [origin + '/oauth/token', 'orders.create'],
    [origin + '/gateway/orders.list', 'GET'],
  ]);
});
