const MAX_REQUEST_BYTES = 1024 * 1024;
const MAX_UPSTREAM_BYTES = 2 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 5_000;

export class PayloadTooLargeError extends Error {}
const noStore = { 'cache-control': 'no-store' };
const error = (status: number, code: string) =>
  Response.json({ error: code }, { status, headers: noStore });
export function isJson(headers: Headers) {
  return /^application\/json(?:\s*;\s*charset=(?:utf-8|"utf-8"))?$/i.test(
    headers.get('content-type') ?? '',
  );
}

export async function readLimited(message: Request | Response, limit: number) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (message.body) {
    for await (const chunk of message.body) {
      size += chunk.byteLength;
      if (size > limit) throw new PayloadTooLargeError();
      chunks.push(chunk);
    }
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
}

export async function forward(
  request: Request,
  route: { id: string; method: 'GET' | 'POST'; url: string },
  authorize: () => Promise<string>,
) {
  if (request.url.split('#')[0].includes('?')) return error(400, 'query_not_allowed');
  if (request.signal.aborted) return error(499, 'request_aborted');
  let body: string | undefined;
  const headers = new Headers({ accept: 'application/json' });
  if (route.method === 'POST') {
    if (!isJson(request.headers)) return error(415, 'unsupported_media_type');
    try {
      body = await readLimited(request, MAX_REQUEST_BYTES);
      JSON.parse(body);
    } catch (e) {
      return e instanceof PayloadTooLargeError
        ? error(413, 'payload_too_large')
        : error(400, 'invalid_json');
    }
    headers.set('content-type', 'application/json');
  }
  // A slow upload must not keep a grant that has since been revoked.
  headers.set('x-one-gate-client', await authorize());
  if (request.signal.aborted) return error(499, 'request_aborted');
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), UPSTREAM_TIMEOUT_MS);
  const signal = AbortSignal.any([request.signal, deadline.signal]);
  try {
    // No caller headers, URL components or gateway credentials cross the service boundary.
    const result = await fetch(route.url, {
      method: route.method,
      headers,
      body,
      redirect: 'manual',
      signal,
    });
    const { status } = result;
    if (status === 204) return new Response(null, { status, headers: noStore });
    if (!result.ok || !isJson(result.headers) || status === 205) {
      await result.body?.cancel();
      if (status >= 300 && status < 400) return error(502, 'upstream_redirect_rejected');
      return error(502, result.ok ? 'invalid_upstream_content_type' : 'upstream_error');
    }
    const text = await readLimited(result, MAX_UPSTREAM_BYTES);
    try {
      JSON.parse(text);
    } catch {
      return error(502, 'invalid_upstream_json');
    }
    return new Response(text, {
      status,
      headers: { ...noStore, 'content-type': 'application/json; charset=utf-8' },
    });
  } catch (e) {
    if (e instanceof PayloadTooLargeError) return error(502, 'upstream_response_too_large');
    if (deadline.signal.aborted) return error(504, 'gateway_timeout');
    if (request.signal.aborted) return error(499, 'request_aborted');
    return error(502, 'bad_gateway');
  } finally {
    clearTimeout(timer);
  }
}
