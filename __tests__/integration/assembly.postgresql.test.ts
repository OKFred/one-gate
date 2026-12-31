import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startGateway } from '../../apps/api/src/server.ts';
import type { Project } from '../../packages/contracts/catalog.ts';
import { compose } from '../../packages/foundation/compose.ts';
import { freshDatabase } from '../support/browser.ts';
import { adminCredentials, testDatabaseUrl } from '../support/pg-gateway.ts';

const generator = fileURLToPath(new URL('../../tooling/create-system.mjs', import.meta.url));
const loopback = { host: '127.0.0.1', port: '0' };
type Credentials = { id: string; secret: string };
type ModuleClient = (
  input: Credentials & { origin: string },
  module: string,
) => {
  list(): Promise<unknown>;
  create(name: string): Promise<unknown>;
};

async function company(
  cleanup: AsyncDisposableStack,
  root: string,
  project: string,
  modules: string[],
) {
  const dir = join(root, project);
  execFileSync(process.execPath, [generator, dir, project, ...modules], {
    env: {},
    cwd: root,
    windowsHide: true,
  });
  const child = spawn(process.execPath, ['server.mjs'], {
    env: {},
    cwd: dir,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exit = once(child, 'close');
  cleanup.defer(async () => {
    child.kill();
    await exit;
  });
  const [line] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(10000) });
  const listener = JSON.parse(line.toString());
  assert.equal(listener.pid, child.pid);
  assert.match(listener.origin, /^http:\/\/127\.0\.0\.1:[1-9]\d*$/);

  const catalog: Project = await compose(join(dir, 'assembly.json'));
  assert.equal(catalog.project, project);
  assert.deepEqual(
    catalog.routes.map((route) => route.id).sort(),
    modules.flatMap((module) => [module + '.create', module + '.list']).sort(),
  );
  for (const route of catalog.routes) assert.equal(new URL(route.url).origin, listener.origin);

  const database = await freshDatabase();
  cleanup.defer(database.close);
  const { adminKey, totpSecret, code } = adminCredentials();
  const config = { ...catalog, databaseUrl: database.databaseUrl, adminKey, totpSecret };
  const { url: origin, close } = await startGateway(config, loopback);
  cleanup.defer(close);
  const request = (path: string, options: RequestInit) =>
    fetch(origin + path, {
      ...options,
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
  let session = '';
  const admin = (action: string, body: object, cookie = session) =>
    request('/admin/' + action, {
      method: 'POST',
      headers: { origin, 'x-one-gate': 'console', 'content-type': 'application/json', cookie },
      body: JSON.stringify(body),
    });
  const login = await admin('login', { key: adminKey, code: code() });
  assert.equal(login.status, 200);
  session = login.headers.get('set-cookie')?.split(';')[0] ?? '';
  assert.ok(session);
  await login.body?.cancel();
  const result = await admin('create', {
    name: 'Orders client',
    scopes: ['orders.list', 'orders.create'],
  });
  assert.equal(result.status, 200);
  const app: Credentials = await result.json();
  const { moduleClient }: { moduleClient: ModuleClient } = await import(
    pathToFileURL(join(dir, 'gateway.mjs')).href
  );
  const client = (module: string, credentials = app) =>
    moduleClient({ ...credentials, origin }, module);
  async function bearer() {
    const basic = Buffer.from(app.id + ':' + app.secret).toString('base64');
    const grant = await request('/oauth/token', {
      method: 'POST',
      headers: { authorization: 'Basic ' + basic },
      body: new URLSearchParams({ grant_type: 'client_credentials', scope: 'orders.list' }),
    });
    assert.equal(grant.status, 200);
    const token: { access_token: string } = await grant.json();
    return { authorization: 'Bearer ' + token.access_token };
  }
  return { config, admin, session, app, client, request, bearer };
}

const databaseUrl = testDatabaseUrl(process.env.ONE_GATE_TEST_POSTGRES_URL);
test(
  'two generated companies keep grants, tokens and module data private over HTTP',
  {
    skip: databaseUrl === undefined && 'Set ONE_GATE_TEST_POSTGRES_URL for isolated assembly tests',
  },
  async () => {
    await using cleanup = new AsyncDisposableStack();
    const base = realpathSync(tmpdir());
    const root = mkdtempSync(join(base, 'one-gate-assembly-'));
    cleanup.defer(() => {
      assert.equal(realpathSync(root), root);
      assert.equal(dirname(root), base);
      rmSync(root, { recursive: true, maxRetries: 3 });
    });
    const north = await company(cleanup, root, 'north', ['orders', 'inventory']);
    const south = await company(cleanup, root, 'south', ['orders']);
    const first = north.client('orders');
    const second = south.client('orders');
    const a = { name: 'North sample' };
    const b = { name: 'South sample' };
    assert.deepEqual(await first.create(a.name), a);
    assert.deepEqual(await second.list(), { items: [] });
    assert.deepEqual(await second.create(b.name), b);

    const readOnly = await north.admin('create', {
      name: 'Reports client',
      scopes: ['orders.list'],
    });
    assert.equal(readOnly.status, 200);
    const reader = north.client('orders', await readOnly.json());
    assert.deepEqual(await reader.list(), { items: [a] });
    await assert.rejects(reader.create('Denied'), /\(400\)/);
    assert.deepEqual(await reader.list(), { items: [a] });

    // Same action names and application labels do not make credentials transferable.
    assert.equal((await south.admin('state', {}, north.session)).status, 401);
    await assert.rejects(south.client('orders', north.app).list(), /\(401\)/);
    await assert.rejects(north.client('orders', south.app).create('Denied'), /\(401\)/);
    await assert.rejects(north.client('inventory').list(), /\(400\)/);
    const stock = { name: 'Stock client', scopes: ['inventory.create', 'inventory.list'] };
    assert.equal((await south.admin('create', stock)).status, 400);
    const approved = await north.admin('create', stock);
    assert.equal(approved.status, 200);
    const inventory = north.client('inventory', await approved.json());
    assert.deepEqual(await inventory.list(), { items: [] });
    assert.deepEqual(await inventory.create('Synthetic item'), { name: 'Synthetic item' });

    const headers = await north.bearer();
    assert.equal((await north.request('/gateway/orders.list', { headers })).status, 200);
    assert.equal((await south.request('/gateway/orders.list', { headers })).status, 401);
    assert.equal(
      (await south.request('/gateway/inventory.list', { headers: await south.bearer() })).status,
      404,
    );

    await assert.rejects(async () => {
      const wrong = await startGateway(
        { ...south.config, databaseUrl: north.config.databaseUrl },
        loopback,
      );
      await wrong.close();
    }, /Dedicated project database required/);
    assert.deepEqual(await first.list(), { items: [a] });
    assert.deepEqual(await second.list(), { items: [b] });
  },
);
