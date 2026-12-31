import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type ServerResponse } from 'node:http';
import test, { type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createClient } from '../client.ts';

const config = { id: 'company', secret: 'fixture-private', scopes: ['read', 'write'] };
const grant = {
  token_type: 'Bearer',
  access_token: 'fixture_token',
  expires_in: 300,
  scope: 'read write',
};
const reply = (res: ServerResponse, value: unknown) =>
  res.setHeader('content-type', 'application/json').end(JSON.stringify(value));

interface Trace {
  url: string;
  auth?: string;
  method?: string;
  type?: string;
  body: string;
}

async function fixture(t: TestContext, respond: (req: Trace, res: ServerResponse) => void) {
  const seen: Trace[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const bytes of req) body += bytes;
    const record = {
      url: req.url!,
      auth: req.headers.authorization,
      method: req.method,
      type: req.headers['content-type'],
      body,
    };
    seen.push(record);
    respond(record, res);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return { origin: 'http://127.0.0.1:' + addr.port, seen };
}

test('only server-side clients with an exact trusted origin and safe scope names are accepted', () => {
  const origin = 'https://service.example.test';
  for (const value of [origin, origin + ':9443', 'http://[::1]:3001', 'http://localhost:4321']) {
    assert.doesNotThrow(() => createClient({ ...config, origin: value }));
  }
  for (const value of [
    'fixture-private',
    origin + '/',
    origin + '/path',
    origin + '?key=fixture-private',
    origin + '#a',
    'http://example.test',
    'https://id:fixture-private@example.test',
    'https://example.test:0',
    'http://127.0.0.1.example.test',
  ]) {
    assert.throws(() => createClient({ ...config, origin: value }), {
      message: 'Invalid One Gate configuration',
    });
  }
  for (const scopes of [[], ['a/b'], ['..'], ['%2f'], ['a b'], ['a?'], ['a#'], ['A']]) {
    assert.throws(() => createClient({ ...config, origin, scopes }), /configuration/);
  }
  const sdk = new URL('../client.ts', import.meta.url).href;
  execFileSync(process.execPath, [
    '--input-type=module',
    '-e',
    `
    import assert from 'node:assert/strict';
    import { createClient } from '${sdk}';
    globalThis.window = {};
    assert.throws(() => createClient({}), /on the server/);
  `,
  ]);
});

test('two companies sharing an origin get isolated grants and exactly one exchange each under concurrency', async (t) => {
  const a = 'Basic ' + Buffer.from('customer%3AA:fixture%2Bprivate%3DA').toString('base64');
  const b = 'Basic ' + Buffer.from('company:fixture-private').toString('base64');
  const { origin, seen } = await fixture(t, (req, res) => {
    if (req.url === '/oauth/token') {
      const name = req.auth === a ? 'one' : 'two';
      reply(res, { ...grant, access_token: name });
    } else reply(res, { company: req.auth === 'Bearer one' ? 'one' : 'two' });
  });
  const scopes = ['read', 'write'];
  const first = createClient({ origin, id: 'customer:A', secret: 'fixture+private=A', scopes });
  const second = createClient({ origin, ...config });
  scopes.push('admin');
  await assert.rejects(first.call('admin', 'GET'), /operation/);
  await assert.rejects(first.call('read', 'GET', { x: 1 }), /operation/);
  await assert.rejects(
    first.call('write', 'POST', {
      toJSON() {
        throw new Error('fixture-private');
      },
    }),
    { message: 'Invalid One Gate request body' },
  );
  assert.equal(seen.length, 0);
  const calls = Array.from({ length: 5 }, () => [
    first.call('read', 'GET'),
    second.call('write', 'POST', { v: 'hello' }),
  ]).flat();
  assert.deepEqual(
    await Promise.all(calls),
    Array.from({ length: 5 }, () => [{ company: 'one' }, { company: 'two' }]).flat(),
  );
  const tokens = seen.filter((r) => r.url === '/oauth/token');
  assert.deepEqual(tokens.map((r) => r.auth).sort(), [a, b].sort());
  for (const r of tokens) {
    assert.equal(r.method, 'POST');
    assert.match(r.type!, /^application\/x-www-form-urlencoded/i);
    assert.equal(r.body, 'grant_type=client_credentials&scope=read+write');
  }
  assert.equal(seen.length, 12);
  for (const r of seen.filter((r) => r.url !== '/oauth/token')) {
    if (r.method === 'GET')
      assert.deepEqual(r, {
        method: 'GET',
        url: '/gateway/read',
        body: '',
        auth: 'Bearer one',
        type: undefined,
      });
    else
      assert.deepEqual(r, {
        method: 'POST',
        url: '/gateway/write',
        body: '{"v":"hello"}',
        auth: 'Bearer two',
        type: 'application/json',
      });
  }
});

test('malformed or expanded token responses cannot reach a service, narrowed grants work only for their subset', async (t) => {
  let fields: Record<string, unknown> = {};
  const { origin, seen } = await fixture(t, (req, res) => {
    if (req.url === '/oauth/token') reply(res, { ...grant, ...fields });
    else res.writeHead(204).end();
  });
  const client = createClient({ ...config, origin });
  for (fields of [
    { token_type: 'Basic' },
    { expires_in: 0 },
    { expires_in: -1 },
    { expires_in: '30' },
    { expires_in: 0.5 },
    { access_token: 'invalid token' },
    { access_token: config.secret },
    { scope: 'read admin' },
    { scope: undefined },
    { scope: 'read  write' },
  ]) {
    await assert.rejects(client.call('read', 'GET'), {
      message: 'Invalid One Gate token response',
    });
  }
  fields = { scope: 'read', token_type: 'bearer' };
  await assert.rejects(client.call('write', 'POST'), /scope denied/);
  assert.equal(await client.call('read', 'GET'), undefined);
  assert.equal(seen.filter((r) => r.url !== '/oauth/token').length, 1);
});

test('512 maximum-length scopes fit the token budget and 64 KiB is a hard byte limit', async (t) => {
  const scopes = Array.from({ length: 512 }, (_, i) => 'r' + String(i).padStart(63, '0'));
  const scope = scopes.join(' ');
  const token = JSON.stringify({ ...grant, scope, extra: '示例' });
  assert.equal(scope.length, 512 * 65 - 1);
  let size = 64 * 1024 + 1;
  const { origin, seen } = await fixture(t, (req, res) => {
    if (req.url === '/oauth/token') {
      res.setHeader('content-type', 'application/json');
      res.write(token);
      res.end(' '.repeat(size - Buffer.byteLength(token)));
    } else reply(res, true);
  });
  const client = createClient({ ...config, origin, scopes });
  await assert.rejects(client.call(scopes[0], 'GET'), { message: 'One Gate request failed' });
  assert.equal(seen.length, 1);
  size = 64 * 1024;
  assert.equal(await client.call(scopes[511], 'GET'), true);
  assert.equal(await client.call(scopes[0], 'GET'), true);
  assert.equal(seen.length, 4);
  assert.equal(new URLSearchParams(seen[1].body).get('scope'), scope);
  assert.equal(seen[2].url, '/gateway/' + scopes[511]);
  assert.equal(seen[3].url, '/gateway/' + scopes[0]);
  for (const invalid of [[...scopes, 'more'], ['r'.repeat(65)]]) {
    assert.throws(() => createClient({ ...config, origin, scopes: invalid }), /configuration/);
  }
});

test('a 401 clears only the rejected grant and a failed write is never replayed', async (t) => {
  const delayed = Promise.withResolvers<ServerResponse>();
  let tokens = 0;
  const { origin, seen } = await fixture(t, (r, res) => {
    if (r.url === '/oauth/token') reply(res, { ...grant, access_token: 'ticket' + ++tokens });
    else if (r.url === '/gateway/write') res.writeHead(401).end(config.secret);
    else if (r.auth === 'Bearer ticket1') delayed.resolve(res);
    else reply(res, true);
  });
  const client = createClient({ ...config, origin });
  const pending = client.call('read', 'GET');
  const first = await delayed.promise;
  await assert.rejects(client.call('write', 'POST', { private: 1 }), {
    message: 'One Gate request failed (401)',
  });
  assert.equal(await client.call('read', 'GET'), true);
  first.writeHead(401).end();
  await assert.rejects(pending, /401/);
  assert.equal(await client.call('read', 'GET'), true);
  assert.equal(tokens, 2);
  assert.equal(seen.filter((r) => r.method === 'POST' && r.url === '/gateway/write').length, 1);
});

test('redirects, invalid responses and service failures never disclose credentials or response bodies', async (t) => {
  let mode = 'oauth';
  const { origin, seen } = await fixture(t, (req, res) => {
    if (req.url === '/oauth/token' && mode !== 'oauth') reply(res, grant);
    else if (mode === 'json')
      res.setHeader('content-type', 'application/json').end('fixture-private');
    else if (mode === 'failed') res.writeHead(502).end('fixture-private');
    else res.writeHead(307, { location: '/leak' }).end();
  });
  const client = createClient({ ...config, origin });
  for (mode of ['oauth', 'service', 'json', 'failed']) {
    await assert.rejects(
      client.call('write', 'POST', { data: 'fixture-private' }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(
          error.message,
          mode === 'failed' ? 'One Gate request failed (502)' : 'One Gate request failed',
        );
        assert.equal(error.cause, undefined);
        assert.ok(!error.stack?.includes('fixture-private'));
        return true;
      },
    );
  }
  assert.equal(
    seen.some((r) => r.url === '/leak'),
    false,
  );
  assert.equal(seen.filter((r) => r.url === '/gateway/write').length, 3);
});

test('token and body timeouts fail closed and subsequent calls can proceed', async (t) => {
  let hang = 'token';
  const { origin, seen } = await fixture(t, (req, res) => {
    if (req.url === '/oauth/token') {
      if (hang !== 'token') reply(res, grant);
    } else if (hang === 'body')
      res.writeHead(200, { 'content-type': 'application/json' }).write('{');
    else reply(res, true);
  });
  const client = createClient({ ...config, origin, timeoutMs: 500 });
  await assert.rejects(client.call('read', 'GET'), /timed out/);
  hang = 'body';
  await assert.rejects(client.call('write', 'POST'), /timed out/);
  hang = 'none';
  assert.equal(await client.call('read', 'GET'), true);
  assert.equal(seen.filter((r) => r.url === '/gateway/write').length, 1);
});

test('a short-lived token is replaced after expiry', async (t) => {
  let tokens = 0;
  const { origin } = await fixture(t, (r, res) => {
    if (r.url === '/oauth/token')
      reply(res, { ...grant, expires_in: 1, access_token: 'v' + ++tokens });
    else reply(res, true);
  });
  const client = createClient({ ...config, origin });
  await client.call('read', 'GET');
  await delay(1050);
  await client.call('read', 'GET');
  assert.equal(tokens, 2);
});
