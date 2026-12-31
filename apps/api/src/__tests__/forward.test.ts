import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { test } from 'node:test';
import { forward } from '../forward.ts';

const TWO_MIB = 2 * 1024 * 1024;

async function withTestServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = createServer(handler);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  assert.ok(address !== null && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await run(baseUrl);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  }
}

async function withStubFetch<T>(stub: typeof globalThis.fetch, run: () => Promise<T>): Promise<T> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = stub;
  try {
    return await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function readIncomingBody(req: IncomingMessage): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });
    req.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

test('GET forwards only allowed headers to fixed route.url and strips upstream headers', async () => {
  let receivedUrl: string | undefined;
  let receivedMethod: string | undefined;
  let receivedHeaders: IncomingMessage['headers'] = {};

  await withTestServer(
    (req, res) => {
      receivedUrl = req.url;
      receivedMethod = req.method;
      receivedHeaders = req.headers;
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'set-cookie': 'session=upstream-secret',
        'x-internal-trace': 'internal-only',
        server: 'private-server',
      });
      res.end(JSON.stringify({ ok: true, count: 2 }));
    },
    async (baseUrl) => {
      const request = new Request('https://example.invalid/caller/extra/path', {
        method: 'GET',
        headers: {
          authorization: 'Bearer synthetic-token',
          cookie: 'sid=synthetic-cookie',
          'x-custom-header': 'must-not-forward',
          'content-type': 'application/json',
        },
      });

      const response = await forward(
        request,
        { id: 'items-get', method: 'GET', url: `${baseUrl}/fixed/items` },
        async () => 'client-alpha',
      );

      assert.equal(receivedMethod, 'GET');
      assert.equal(receivedUrl, '/fixed/items');
      assert.equal(receivedHeaders.accept, 'application/json');
      assert.equal(receivedHeaders['x-one-gate-client'], 'client-alpha');
      assert.equal(receivedHeaders.authorization, undefined);
      assert.equal(receivedHeaders.cookie, undefined);
      assert.equal(receivedHeaders['x-custom-header'], undefined);
      assert.equal(receivedHeaders['content-type'], undefined);

      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
      assert.equal(response.headers.get('set-cookie'), null);
      assert.equal(response.headers.get('x-internal-trace'), null);
      assert.equal(response.headers.get('server'), null);
      assert.deepEqual(await response.json(), { ok: true, count: 2 });
    },
  );
});

test('POST forwards valid JSON and accepts 204 empty upstream response', async () => {
  let receivedBody = '';
  let receivedContentType: string | undefined;

  await withTestServer(
    (req, res) => {
      if (req.url === '/create') {
        receivedContentType = req.headers['content-type'];
        void readIncomingBody(req).then((body) => {
          receivedBody = body;
          res.writeHead(201, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ created: true }));
        });
        return;
      }
      res.writeHead(204, { 'set-cookie': 'drop=1' });
      res.end();
    },
    async (baseUrl) => {
      const postRequest = new Request('https://example.invalid/proxy', {
        method: 'POST',
        headers: {
          'content-type': 'application/json; charset=utf-8',
          authorization: 'Bearer synthetic-token',
        },
        body: JSON.stringify({ action: 'sync' }),
      });

      const postResponse = await forward(
        postRequest,
        { id: 'create-item', method: 'POST', url: `${baseUrl}/create` },
        async () => 'client-beta',
      );

      assert.equal(receivedContentType, 'application/json');
      assert.equal(receivedBody, JSON.stringify({ action: 'sync' }));
      assert.equal(postResponse.status, 201);
      assert.equal(postResponse.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await postResponse.json(), { created: true });

      const emptyRequest = new Request('https://example.invalid/proxy', {
        method: 'GET',
      });
      const emptyResponse = await forward(
        emptyRequest,
        { id: 'empty-op', method: 'GET', url: `${baseUrl}/empty` },
        async () => 'client-beta',
      );

      assert.equal(emptyResponse.status, 204);
      assert.equal(emptyResponse.headers.get('cache-control'), 'no-store');
      assert.equal(emptyResponse.headers.get('set-cookie'), null);
      assert.equal(await emptyResponse.text(), '');
    },
  );
});

test('rejects caller query strings, non-JSON POST content-type, and invalid JSON body', async () => {
  let upstreamCalls = 0;

  await withTestServer(
    (_req, res) => {
      upstreamCalls += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    },
    async (baseUrl) => {
      const route = {
        id: 'strict-route',
        method: 'POST' as const,
        url: `${baseUrl}/submit`,
      };

      const withQuery = await forward(
        new Request('https://example.invalid/proxy?filter=1', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        }),
        route,
        async () => 'client-1',
      );
      assert.equal(withQuery.status, 400);
      assert.equal(withQuery.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await withQuery.json(), { error: 'query_not_allowed' });

      const withBareQuestionMark = await forward(
        new Request('https://example.invalid/proxy?', { method: 'GET' }),
        { id: 'get-route', method: 'GET', url: `${baseUrl}/submit` },
        async () => 'client-1',
      );
      assert.equal(withBareQuestionMark.status, 400);
      assert.deepEqual(await withBareQuestionMark.json(), {
        error: 'query_not_allowed',
      });

      const wrongType = await forward(
        new Request('https://example.invalid/proxy', {
          method: 'POST',
          headers: { 'content-type': 'text/plain' },
          body: '{}',
        }),
        route,
        async () => 'client-1',
      );
      assert.equal(wrongType.status, 415);
      assert.equal(wrongType.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await wrongType.json(), {
        error: 'unsupported_media_type',
      });

      const badJson = await forward(
        new Request('https://example.invalid/proxy', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{invalid',
        }),
        route,
        async () => 'client-1',
      );
      assert.equal(badJson.status, 400);
      assert.equal(badJson.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await badJson.json(), { error: 'invalid_json' });

      assert.equal(upstreamCalls, 0);
    },
  );
});

test('returns safe no-store JSON errors without leaking upstream error details', async () => {
  await withTestServer(
    (req, res) => {
      if (req.url === '/err-500') {
        res.writeHead(500, {
          'content-type': 'text/plain',
          'set-cookie': 'leak=1',
        });
        res.end('INTERNAL_STACK_TRACE_SECRET');
        return;
      }
      res.writeHead(403, {
        'content-type': 'application/json',
        'www-authenticate': 'Bearer realm="internal"',
      });
      res.end(JSON.stringify({ detail: 'PRIVATE_UPSTREAM_REASON' }));
    },
    async (baseUrl) => {
      const res500 = await forward(
        new Request('https://example.invalid/proxy', { method: 'GET' }),
        { id: 'err-500', method: 'GET', url: `${baseUrl}/err-500` },
        async () => 'client-err',
      );
      const text500 = await res500.text();
      assert.equal(res500.status, 502);
      assert.equal(res500.headers.get('cache-control'), 'no-store');
      assert.equal(res500.headers.get('set-cookie'), null);
      assert.equal(text500.includes('INTERNAL_STACK_TRACE_SECRET'), false);
      assert.deepEqual(JSON.parse(text500), { error: 'upstream_error' });

      const res403 = await forward(
        new Request('https://example.invalid/proxy', { method: 'GET' }),
        { id: 'err-403', method: 'GET', url: `${baseUrl}/err-403` },
        async () => 'client-err',
      );
      const text403 = await res403.text();
      assert.equal(res403.status, 502);
      assert.equal(res403.headers.get('cache-control'), 'no-store');
      assert.equal(res403.headers.get('www-authenticate'), null);
      assert.equal(text403.includes('PRIVATE_UPSTREAM_REASON'), false);
      assert.deepEqual(JSON.parse(text403), { error: 'upstream_error' });
    },
  );
});

test('rejects upstream redirects without following them', async () => {
  let redirectedHits = 0;

  await withTestServer(
    (req, res) => {
      if (req.url === '/target') {
        redirectedHits += 1;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"secret":true}');
        return;
      }
      res.writeHead(302, { location: '/target' });
      res.end('redirecting');
    },
    async (baseUrl) => {
      const response = await forward(
        new Request('https://example.invalid/proxy', { method: 'GET' }),
        { id: 'redir', method: 'GET', url: `${baseUrl}/start` },
        async () => 'client-redir',
      );

      assert.equal(redirectedHits, 0);
      assert.equal(response.status, 502);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.headers.get('location'), null);
      assert.deepEqual(await response.json(), {
        error: 'upstream_redirect_rejected',
      });
    },
  );
});

test('rejects non-JSON and malformed JSON upstream 200 responses', async () => {
  await withTestServer(
    (req, res) => {
      if (req.url === '/html') {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end('<html>SECRET_HTML</html>');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('not-json-SECRET_BODY');
    },
    async (baseUrl) => {
      const htmlRes = await forward(
        new Request('https://example.invalid/proxy', { method: 'GET' }),
        { id: 'html', method: 'GET', url: `${baseUrl}/html` },
        async () => 'client-json-check',
      );
      const htmlText = await htmlRes.text();
      assert.equal(htmlRes.status, 502);
      assert.equal(htmlRes.headers.get('cache-control'), 'no-store');
      assert.equal(htmlText.includes('SECRET_HTML'), false);
      assert.deepEqual(JSON.parse(htmlText), {
        error: 'invalid_upstream_content_type',
      });

      const malformedRes = await forward(
        new Request('https://example.invalid/proxy', { method: 'GET' }),
        { id: 'malformed', method: 'GET', url: `${baseUrl}/malformed` },
        async () => 'client-json-check',
      );
      const malformedText = await malformedRes.text();
      assert.equal(malformedRes.status, 502);
      assert.equal(malformedRes.headers.get('cache-control'), 'no-store');
      assert.equal(malformedText.includes('SECRET_BODY'), false);
      assert.deepEqual(JSON.parse(malformedText), {
        error: 'invalid_upstream_json',
      });
    },
  );
});

test('enforces 2 MiB upstream limit and cancels oversized stream', async () => {
  let cancelled = false;
  let pullCount = 0;
  const chunkSize = 64 * 1024;

  const oversizedResponse = await withStubFetch(
    async () => {
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          pullCount += 1;
          controller.enqueue(new Uint8Array(chunkSize).fill(0x61));
        },
        cancel() {
          cancelled = true;
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
    async () =>
      forward(
        new Request('https://example.invalid/proxy', { method: 'GET' }),
        { id: 'oversized', method: 'GET', url: 'https://upstream.invalid/big' },
        async () => 'client-limit',
      ),
  );

  assert.equal(oversizedResponse.status, 502);
  assert.equal(oversizedResponse.headers.get('cache-control'), 'no-store');
  assert.equal(cancelled, true);
  assert.ok(pullCount <= 35);
  assert.deepEqual(await oversizedResponse.json(), {
    error: 'upstream_response_too_large',
  });

  await withTestServer(
    (req, res) => {
      res.on('error', () => undefined);
      if (req.url === '/exact') {
        const prefix = '{"d":"';
        const suffix = '"}';
        const payload = prefix + 'a'.repeat(TWO_MIB - prefix.length - suffix.length) + suffix;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(payload);
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      const chunk = Buffer.alloc(64 * 1024, 'a');
      for (let i = 0; i < 34; i += 1) {
        res.write(chunk);
      }
      res.end();
    },
    async (baseUrl) => {
      const exactRes = await forward(
        new Request('https://example.invalid/proxy', { method: 'GET' }),
        { id: 'exact-2m', method: 'GET', url: `${baseUrl}/exact` },
        async () => 'client-limit',
      );
      assert.equal(exactRes.status, 200);
      const exactText = await exactRes.text();
      assert.equal(Buffer.byteLength(exactText, 'utf8'), TWO_MIB);

      const overRes = await forward(
        new Request('https://example.invalid/proxy', { method: 'GET' }),
        { id: 'over-2m', method: 'GET', url: `${baseUrl}/over` },
        async () => 'client-limit',
      );
      assert.equal(overRes.status, 502);
      assert.equal(overRes.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await overRes.json(), {
        error: 'upstream_response_too_large',
      });
    },
  );
});

test('returns 502 on network error, 504 on 5s timeout, propagates cancellation, and never retries', async (t) => {
  let networkCalls = 0;
  const networkRes = await withStubFetch(
    async () => {
      networkCalls += 1;
      throw new TypeError('internal socket error detail');
    },
    async () =>
      forward(
        new Request('https://example.invalid/proxy', { method: 'GET' }),
        { id: 'net-err', method: 'GET', url: 'https://upstream.invalid/down' },
        async () => 'client-net',
      ),
  );
  const networkText = await networkRes.text();
  assert.equal(networkCalls, 1);
  assert.equal(networkRes.status, 502);
  assert.equal(networkRes.headers.get('cache-control'), 'no-store');
  assert.equal(networkText.includes('internal socket error detail'), false);
  assert.deepEqual(JSON.parse(networkText), { error: 'bad_gateway' });

  let cancelCalls = 0;
  let upstreamAbortedByCaller = false;
  const callerAbort = new AbortController();
  const cancelledRes = await withStubFetch(
    (_input, init) => {
      cancelCalls += 1;
      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (signal) {
          signal.addEventListener(
            'abort',
            () => {
              upstreamAbortedByCaller = true;
              reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
            },
            { once: true },
          );
        }
      });
    },
    async () => {
      const req = new Request('https://example.invalid/proxy', {
        method: 'GET',
        signal: callerAbort.signal,
      });
      const pending = forward(
        req,
        { id: 'cancel-route', method: 'GET', url: 'https://upstream.invalid/slow' },
        async () => 'client-cancel',
      );
      await Promise.resolve();
      callerAbort.abort();
      return pending;
    },
  );
  assert.equal(cancelCalls, 1);
  assert.equal(upstreamAbortedByCaller, true);
  assert.equal(cancelledRes.status, 499);
  assert.equal(cancelledRes.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await cancelledRes.json(), { error: 'request_aborted' });

  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let timeoutCalls = 0;
    let upstreamAbortedByTimeout = false;
    const timeoutRes = await withStubFetch(
      (_input, init) => {
        timeoutCalls += 1;
        return new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          if (signal) {
            signal.addEventListener(
              'abort',
              () => {
                upstreamAbortedByTimeout = true;
                reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
              },
              { once: true },
            );
          }
        });
      },
      async () => {
        const pending = forward(
          new Request('https://example.invalid/proxy', { method: 'GET' }),
          { id: 'timeout-route', method: 'GET', url: 'https://upstream.invalid/hang' },
          async () => 'client-timeout',
        );
        await Promise.resolve();
        t.mock.timers.tick(5_000);
        return pending;
      },
    );
    assert.equal(timeoutCalls, 1);
    assert.equal(upstreamAbortedByTimeout, true);
    assert.equal(timeoutRes.status, 504);
    assert.equal(timeoutRes.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await timeoutRes.json(), { error: 'gateway_timeout' });
  } finally {
    t.mock.timers.reset();
  }
});
