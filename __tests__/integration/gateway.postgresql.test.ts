import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGateway } from '../../apps/api/src/gateway.ts';
import {
  adminCredentials,
  expire,
  randomKey,
  testDatabaseUrl,
  upstream,
} from '../support/pg-gateway.ts';

type Client = { id: string; secret: string };
type App = {
  id: string;
  name: string;
  enabled: boolean;
  scopes: string[];
  version: number;
  createdAt: string;
};
type Route = { id: string; name: string; method: 'GET' | 'POST'; url: string };
type Token = { access_token: string; token_type: string; expires_in: number; scope: string };

function rejected(response: Response) {
  assert.ok(
    response.status >= 400 && response.status < 500,
    'Expected a client error, got ' + response.status,
  );
}

async function success<T>(response: Response): Promise<T> {
  assert.ok(response.ok, 'Expected success, got ' + response.status);
  return response.json();
}

function basic(client: Client) {
  const plain = encodeURIComponent(client.id) + ':' + encodeURIComponent(client.secret);
  return 'Basic ' + Buffer.from(plain).toString('base64');
}

test('PostgreSQL fixtures reject remote, ambiguous and non-test database URLs', () => {
  for (const url of [
    '',
    'not a URL',
    'postgresql://server.example.test/one_gate_test',
    'postgresql://127.0.0.1/postgres',
    'postgres://127.0.0.1/one_gate_test?host=server.example.test',
    'http://localhost/one_gate_test',
  ])
    assert.throws(() => testDatabaseUrl(url), /loopback/);
});

const databaseUrl = testDatabaseUrl(process.env.ONE_GATE_TEST_POSTGRES_URL);
test(
  'PostgreSQL gateway',
  {
    skip:
      databaseUrl === undefined &&
      'Set ONE_GATE_TEST_POSTGRES_URL to an isolated loopback one_gate_test database',
  },
  async (t) => {
    assert.ok(databaseUrl);
    const first = await upstream();
    t.after(first.close);
    const second = await upstream();
    t.after(second.close);

    const routes: Route[] = [
      { id: 'submit', name: 'Submit', method: 'POST', url: first.url + '/submit' },
      { id: 'lookup', name: 'Lookup', method: 'GET', url: second.url + '/lookup' },
      { id: 'fault', name: 'Fault', method: 'POST', url: first.url + '/disconnect' },
    ];
    let origin = 'http://127.0.0.1:18480';
    const credentials = adminCredentials();
    const config = {
      project: 'integration',
      databaseUrl,
      origin,
      routes,
      adminKey: credentials.adminKey,
      totpSecret: credentials.totpSecret,
    };
    let gateway = await createGateway(config);
    t.after(() => gateway.close());
    async function restart(changes: Partial<typeof config> = {}) {
      await gateway.close();
      const next = { ...config, ...changes };
      gateway = await createGateway(next);
      origin = next.origin;
    }

    const request = async (path: string, init: RequestInit): Promise<Response> =>
      gateway.fetch(new Request(origin + path, init));
    let cookie = '';
    function admin(action: string, body: object = {}, headers: Record<string, string> = {}) {
      return request('/admin/' + action, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin,
          'x-one-gate': 'console',
          cookie,
          ...headers,
        },
        body: JSON.stringify(body),
      });
    }
    async function login(auth = credentials) {
      const code = auth.code();
      const result = await admin('login', { key: auth.adminKey, code }, { cookie: '' });
      assert.equal(result.status, 200);
      const setCookie = result.headers.get('set-cookie');
      assert.ok(setCookie && /HttpOnly/i.test(setCookie) && /SameSite=/i.test(setCookie));
      cookie = setCookie.split(';')[0];
      assert.ok(cookie.includes('='));
      return code;
    }
    async function freshSession() {
      const auth = adminCredentials();
      await restart({ adminKey: auth.adminKey, totpSecret: auth.totpSecret });
      await login(auth);
      await state();
      return { adminKey: auth.adminKey, totpSecret: auth.totpSecret };
    }
    const state = async () =>
      success<{ apps: App[]; routes: Omit<Route, 'url'>[] }>(await admin('state'));
    async function app(id: string) {
      const found = (await state()).apps.find((entry) => entry.id === id);
      assert.ok(found);
      return found;
    }
    async function create(name: string, scopes: string[]) {
      const client = await success<Client>(await admin('create', { name, scopes }));
      assert.ok(client.id && client.secret && client.id !== client.secret);
      return client;
    }
    function update({ id, name, enabled, scopes, version }: App, changes: Partial<App>) {
      return admin('update', { id, name, enabled, scopes, version, ...changes });
    }
    function token(client: Client, scope?: string, fields: Record<string, string> = {}) {
      const body = new URLSearchParams({ grant_type: 'client_credentials', ...fields });
      if (scope !== undefined) body.set('scope', scope);
      return request('/oauth/token', {
        method: 'POST',
        headers: { authorization: basic(client) },
        body,
      });
    }
    async function grant(client: Client, scope?: string) {
      const response = await token(client, scope);
      const result = await success<Token>(response);
      assert.ok(response.headers.get('cache-control')?.includes('no-store'));
      assert.equal(result.token_type.toLowerCase(), 'bearer');
      assert.ok(
        result.access_token && result.expires_in > 0 && result.access_token !== client.secret,
      );
      return result;
    }
    const invoke = (id: string, bearer: string, method = 'POST') =>
      request('/gateway/' + id, {
        method,
        headers: {
          authorization: 'Bearer ' + bearer,
          cookie: 'caller=private',
          'x-api-key': 'private',
          'x-one-gate': 'console',
          'content-type': 'application/json',
        },
        body: method === 'POST' ? JSON.stringify({ value: 7 }) : undefined,
      });

    await t.test(
      'admin requires same-origin console requests, key, fresh TOTP and a session',
      async () => {
        rejected(await admin('state'));
        rejected(await admin('login', { key: randomKey(), code: credentials.code() }));
        const wrong = String((Number(credentials.code()) + 1) % 1_000_000).padStart(6, '0');
        rejected(await admin('login', { key: credentials.adminKey, code: wrong }));
        const code = await login();
        rejected(await admin('login', { key: credentials.adminKey, code }, { cookie: '' }));
        rejected(await admin('state', {}, { origin: 'https://wrong.example.test' }));
        rejected(await admin('state', {}, { 'x-one-gate': '' }));
        rejected(
          await request('/admin/state', {
            method: 'POST',
            headers: { cookie, 'x-one-gate': 'console', 'content-type': 'application/json' },
            body: '{}',
          }),
        );
        rejected(await admin('create', { name: 'Invalid', scopes: ['unknown'] }));
        const empty = await create('Unassigned', []);
        rejected(await token(empty));
        const snapshot = await state();
        assert.deepEqual(
          snapshot.routes.sort((a, b) => a.id.localeCompare(b.id)),
          routes
            .map(({ id, name, method }) => ({ id, name, method }))
            .sort((a, b) => a.id.localeCompare(b.id)),
        );
        assert.ok(!JSON.stringify(snapshot).includes(empty.secret));
        assert.deepEqual(Object.keys(await app(empty.id)).sort(), [
          'createdAt',
          'enabled',
          'id',
          'name',
          'scopes',
          'version',
        ]);
      },
    );

    await t.test(
      'only Basic client_credentials can request a nonempty subset of the application grants',
      async () => {
        const client = await create('Reports', ['lookup', 'submit']);
        rejected(
          await request('/oauth/token', {
            method: 'POST',
            body: new URLSearchParams({
              grant_type: 'client_credentials',
              client_id: client.id,
              client_secret: client.secret,
            }),
          }),
        );
        rejected(await token(client, 'lookup', { grant_type: 'password' }));
        assert.equal((await token({ ...client, secret: randomKey() })).status, 401);
        rejected(await token(client, 'lookup fault'));
        rejected(await token(client, 'unknown'));
        const all = await grant(client);
        assert.deepEqual(all.scope.split(' ').sort(), ['lookup', 'submit']);
        const limited = await grant(client, 'submit');
        assert.equal(limited.scope, 'submit');
        assert.equal((await invoke('lookup', limited.access_token, 'GET')).status, 403);
        rejected(await invoke('submit', limited.access_token, 'GET'));
        rejected(await invoke('unknown', all.access_token));
        assert.equal((await invoke('submit', randomKey())).status, 401);
        rejected(await request('/gateway/submit', { method: 'POST' }));
        assert.equal(first.calls.length + second.calls.length, 0);
        const result = await invoke('submit', limited.access_token);
        assert.deepEqual(await success(result), { path: '/submit' });
        assert.equal(result.headers.get('set-cookie'), null);
        assert.deepEqual(first.calls, [
          { method: 'POST', path: '/submit', body: '{"value":7}', privateHeaders: [] },
        ]);
        assert.equal(second.calls.length, 0);
        assert.deepEqual(await success(await invoke('lookup', all.access_token, 'GET')), {
          path: '/lookup',
        });
        assert.deepEqual(second.calls, [
          { method: 'GET', path: '/lookup', body: '', privateHeaders: [] },
        ]);
        assert.equal(first.calls.length, 1);
        await expire(databaseUrl, 'token', all.access_token);
        rejected(await invoke('lookup', all.access_token, 'GET'));
        assert.equal(second.calls.length, 1);
      },
    );

    await t.test(
      'a disconnected upstream fails once without calling an unrelated backend',
      async () => {
        const client = await create('Error path', ['fault']);
        const { access_token } = await grant(client);
        const before = [first.calls.length, second.calls.length];
        const failed = await invoke('fault', access_token);
        assert.equal(failed.status, 502);
        assert.ok(!(await failed.text()).includes(first.url));
        assert.deepEqual([first.calls.length, second.calls.length], [before[0] + 1, before[1]]);
        assert.equal(first.calls.at(-1)?.path, '/disconnect');
      },
    );

    await t.test(
      'the same configuration survives restart and concurrent writes admit only one version',
      async () => {
        const client = await create('Concurrent', ['submit']);
        const { access_token } = await grant(client);
        const before = await app(client.id);
        await restart();
        assert.deepEqual(await app(client.id), before);
        assert.equal((await invoke('submit', access_token)).status, 200);
        const names = ['First change', 'Second change'];
        const results = await Promise.all(names.map((name) => update(before, { name })));
        assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
        const winner = results.findIndex((r) => r.ok);
        assert.deepEqual(await results[winner].json(), { ok: true });
        const current = await app(client.id);
        assert.equal(current.name, names[winner]);
        assert.equal(current.version, before.version + 1);
        const issued = await grant(client);
        const rotated = await success<Client>(
          await admin('rotate', { id: client.id, version: current.version }),
        );
        assert.equal(rotated.id, client.id);
        assert.ok(rotated.secret && rotated.secret !== client.secret);
        assert.equal(
          (await admin('rotate', { id: client.id, version: current.version })).status,
          409,
        );
        rejected(await token(client));
        rejected(await invoke('submit', issued.access_token));
        await grant(rotated);
        assert.ok(!JSON.stringify(await state()).includes(rotated.secret));
      },
    );

    await t.test(
      'revocation and disable invalidate old grants even when permissions are restored',
      async () => {
        const client = await create('Revocation', ['submit']);
        const original = await grant(client);
        const set = async (changes: Partial<App>) =>
          assert.deepEqual(await success(await update(await app(client.id), changes)), {
            ok: true,
          });
        await set({ scopes: [] });
        rejected(await token(client));
        rejected(await invoke('submit', original.access_token));
        await set({ scopes: ['submit'] });
        rejected(await invoke('submit', original.access_token));
        const issued = await grant(client);
        await set({ enabled: false });
        rejected(await token(client));
        rejected(await invoke('submit', issued.access_token));
        await set({ enabled: true });
        rejected(await invoke('submit', issued.access_token));
        await grant(client);
      },
    );

    await t.test(
      'a revoked grant cannot dispatch a POST whose body was still being read',
      async () => {
        const client = await create('Delayed upload', ['submit']);
        const current = await app(client.id);
        const issued = await grant(client);
        const before = [first.calls.length, second.calls.length];
        const reading = Promise.withResolvers<void>();
        const resume = Promise.withResolvers<void>();
        const init: RequestInit & { duplex: 'half' } = {
          method: 'POST',
          duplex: 'half',
          headers: {
            authorization: 'Bearer ' + issued.access_token,
            'content-type': 'application/json',
          },
          body: new ReadableStream<Uint8Array>(
            {
              async pull(controller) {
                reading.resolve();
                await resume.promise;
                controller.enqueue(new TextEncoder().encode('{"value":7}'));
                controller.close();
              },
            },
            // Prevent prefetch so pull signals an actual read by the gateway.
            { highWaterMark: 0 },
          ),
        };
        const pending = request('/gateway/submit', init);
        try {
          await Promise.race([
            reading.promise,
            pending.then(() => assert.fail('Request ended before reading the body')),
          ]);
          assert.equal((await update(current, { scopes: [] })).status, 200);
        } finally {
          resume.resolve();
        }
        assert.equal((await pending).status, 401);
        assert.deepEqual([first.calls.length, second.calls.length], before);
      },
    );

    await t.test(
      'connection options cannot put another project outside the installation binding',
      async () => {
        const alternate = new URL(config.databaseUrl);
        // A connection-local schema cannot leave tables behind even if this check regresses.
        alternate.searchParams.set('options', '-c search_path=pg_temp');
        await assert.rejects(async () => {
          const wrong = await createGateway({
            ...config,
            project: 'another',
            databaseUrl: alternate.href,
          });
          await wrong.close();
        }, /Dedicated project database required/);
        assert.ok((await state()).apps.length > 0);
      },
    );

    await t.test(
      'reusing a route ID for a new destination requires fresh authorization',
      async () => {
        const client = await create('Bound target', ['submit']);
        const issued = await grant(client);
        const before = [first.calls.length, second.calls.length];
        const changed = routes.map((route) =>
          route.id === 'submit' ? { ...route, url: second.url + '/changed' } : route,
        );
        await restart({ routes: changed });
        rejected(await invoke('submit', issued.access_token));
        rejected(await token(client, 'submit'));
        await restart();
        rejected(await invoke('submit', issued.access_token));
        rejected(await token(client, 'submit'));
        assert.deepEqual([first.calls.length, second.calls.length], before);
      },
    );

    await t.test(
      'logout revokes the cookie and database expiry rejects a fresh session',
      async () => {
        await freshSession();
        assert.equal((await admin('logout')).status, 200);
        rejected(await admin('state'));
        await freshSession();
        await expire(databaseUrl, 'session', cookie.slice(cookie.indexOf('=') + 1));
        rejected(await admin('state'));
      },
    );

    await t.test(
      'a different admin key or console origin invalidates existing sessions',
      async () => {
        const current = await freshSession();
        await restart({ ...current, adminKey: randomKey() });
        rejected(await admin('state'));
        const next = await freshSession();
        await restart({ ...next, origin: 'http://127.0.0.1:18481' });
        rejected(await admin('state'));
      },
    );
  },
);
