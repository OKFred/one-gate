import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { Secret, TOTP } from 'otpauth';
import { Client } from 'pg';

export function testDatabaseUrl(value: string | undefined): string | undefined {
  if (value === undefined) return;
  if (URL.canParse(value)) {
    const url = new URL(value);
    if (
      ['postgres:', 'postgresql:'].includes(url.protocol) &&
      ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) &&
      url.pathname === '/one_gate_test' &&
      !url.search &&
      !url.hash
    ) {
      if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
      return url.href;
    }
  }
  throw new Error('ONE_GATE_TEST_POSTGRES_URL must target a loopback one_gate_test database');
}

export const randomKey = () => randomBytes(32).toString('base64url');

export function adminCredentials() {
  const totp = new TOTP({
    secret: new Secret({ size: 20 }),
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
  });
  return { adminKey: randomKey(), totpSecret: totp.secret.base32, code: () => totp.generate() };
}

// Expire only the synthetic credential issued in this test, using the database clock.
export async function expire(databaseUrl: string, kind: 'session' | 'token', value: string) {
  const client = new Client({ connectionString: testDatabaseUrl(databaseUrl) });
  await client.connect();
  try {
    const query =
      kind === 'session'
        ? "UPDATE one_gate_gateway.sessions SET expires_at=now()-interval '1 second' WHERE digest=$1"
        : "UPDATE one_gate_gateway.access_tokens SET expires_at=now()-interval '1 second' WHERE digest=$1";
    const digest = createHash('sha256').update(value).digest('hex');
    assert.equal((await client.query(query, [digest])).rowCount, 1);
  } finally {
    await client.end();
  }
}

export async function upstream() {
  const calls: { method: string; path: string; body: string; privateHeaders: string[] }[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    calls.push({
      method: req.method ?? '',
      path: req.url ?? '',
      body: Buffer.concat(chunks).toString('utf8'),
      privateHeaders: [
        'authorization',
        'cookie',
        'proxy-authorization',
        'x-api-key',
        'x-one-gate',
      ].filter((name) => name in req.headers),
    });
    if (req.url === '/disconnect') {
      res.destroy();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'upstream=private' });
    res.end(JSON.stringify({ path: req.url }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return {
    url: 'http://127.0.0.1:' + address.port,
    calls,
    close: () => server[Symbol.asyncDispose](),
  };
}
