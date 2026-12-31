import { Buffer } from 'node:buffer';

interface ClientOptions {
  origin: string;
  id: string;
  secret: string;
  scopes: readonly string[];
  timeoutMs?: number;
}

interface Grant {
  value: string;
  scopes: Set<string>;
  reuseUntil: number;
}

function requireValid(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function postBody(value: unknown) {
  try {
    const json = JSON.stringify(value === undefined ? null : value);
    if (json !== undefined && Buffer.byteLength(json) <= 1024 * 1024) return json;
  } catch {
    // Serializers may throw errors containing caller data.
  }
  throw new Error('Invalid One Gate request body');
}

async function readJson(response: Response, limit: number): Promise<unknown> {
  if (
    !response.body ||
    !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')
  ) {
    await response.body?.cancel();
    throw new Error();
  }
  const parts: Uint8Array[] = [];
  let bytes = 0;
  const reader = response.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        throw new Error();
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts)));
}

/** Use one server-side instance per application. Configure the origin from trusted deployment data. */
export function createClient({ origin, id, secret, scopes, timeoutMs = 10_000 }: ClientOptions) {
  requireValid(
    typeof process !== 'undefined' && process.release?.name === 'node' && !('window' in globalThis),
    'One Gate requires Node.js on the server',
  );
  const invalid = 'Invalid One Gate configuration';
  requireValid(typeof origin === 'string' && URL.canParse(origin), invalid);
  const url = new URL(origin);
  requireValid(
    origin === url.origin &&
      !url.hostname.endsWith('.') &&
      url.port !== '0' &&
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname))) &&
      typeof id === 'string' &&
      id &&
      typeof secret === 'string' &&
      secret &&
      Number.isInteger(timeoutMs) &&
      timeoutMs > 0 &&
      timeoutMs <= 10_000 &&
      Array.isArray(scopes) &&
      scopes.length > 0 &&
      scopes.length <= 512,
    invalid,
  );
  const allowed = new Set(scopes);
  for (const scope of allowed)
    requireValid(typeof scope === 'string' && /^[a-z][a-z0-9._-]{0,63}$/.test(scope), invalid);

  // OAuth Basic escapes both components as form fields before joining them with a colon.
  const pair = new URLSearchParams([[id, secret]]).toString().replace('=', ':');
  const basic = 'Basic ' + Buffer.from(pair).toString('base64');
  let cached: Grant | undefined;
  let pending: Promise<Grant> | undefined;

  async function request(path: string, init: RequestInit, grant?: Grant): Promise<unknown> {
    const signal = AbortSignal.timeout(timeoutMs);
    let response: Response | undefined;
    try {
      response = await fetch(origin + path, {
        ...init,
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
        signal,
      });
      if (!response.ok || (!grant && response.status !== 200)) {
        // A late 401 for an older request must not clear a replacement token.
        if (response.status === 401 && grant && cached === grant) cached = undefined;
        await response.body?.cancel();
        throw new Error();
      }
      if (grant && response.status === 204) return undefined;
      // A full catalog needs 33,279 bytes for the space-separated scope field alone.
      return await readJson(response, grant ? 2 * 1024 * 1024 : 64 * 1024);
    } catch {
      if (signal.aborted) throw new Error('One Gate request timed out');
      const status = response && !response.ok ? ' (' + response.status + ')' : '';
      throw new Error('One Gate request failed' + status);
    }
  }

  async function exchange(): Promise<Grant> {
    const start = performance.now();
    const response = await request('/oauth/token', {
      method: 'POST',
      headers: { authorization: basic },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        scope: [...allowed].join(' '),
      }),
    });
    const invalidGrant = 'Invalid One Gate token response';
    requireValid(response && typeof response === 'object', invalidGrant);
    const { access_token, token_type, expires_in, scope } = response as Record<string, unknown>;
    requireValid(
      typeof access_token === 'string' &&
        /^[A-Za-z0-9_-]+$/.test(access_token) &&
        access_token !== secret &&
        typeof token_type === 'string' &&
        token_type.toLowerCase() === 'bearer' &&
        typeof expires_in === 'number' &&
        Number.isSafeInteger(expires_in) &&
        expires_in > 0 &&
        typeof scope === 'string',
      invalidGrant,
    );
    const granted = new Set(scope.split(' '));
    for (const item of granted) requireValid(allowed.has(item), invalidGrant);
    const lifetime = Math.min(300, expires_in) * 1000;
    requireValid(performance.now() < start + lifetime, invalidGrant);
    cached = { value: access_token, scopes: granted, reuseUntil: start + lifetime * 0.9 };
    return cached;
  }

  async function call(scope: string, method: 'GET' | 'POST', body?: unknown): Promise<unknown> {
    requireValid(
      allowed.has(scope) && (method === 'POST' || (method === 'GET' && body === undefined)),
      'Invalid One Gate operation',
    );
    const init: RequestInit = { method };
    const headers = new Headers({ accept: 'application/json' });
    if (method === 'POST') {
      init.body = postBody(body);
      headers.set('content-type', 'application/json');
    }
    const grant =
      cached && performance.now() < cached.reuseUntil
        ? cached
        : await (pending ??= exchange().finally(() => {
            pending = undefined;
          }));
    requireValid(grant.scopes.has(scope), 'One Gate scope denied');
    headers.set('authorization', 'Bearer ' + grant.value);
    return request('/gateway/' + scope, { ...init, headers }, grant);
  }

  return { call };
}
