import { Buffer } from 'node:buffer';

const FORM_CONTENT_TYPE =
  /^[ \t]*application\/x-www-form-urlencoded(?:[ \t]*;[ \t]*charset=(?:utf-8|"utf-8"))?[ \t]*$/i;
const BASIC_HEADER = /^basic ([A-Za-z0-9+/=]+)$/i;
const BEARER_HEADER = /^bearer ([A-Za-z0-9_-]+)$/i;
const CANONICAL_BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const SCOPE_ID = /^[a-z][a-z0-9._-]{0,63}$/;
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });

function decodeFormComponent(raw: string): string | undefined {
  try {
    return decodeURIComponent(raw.replaceAll('+', ' '));
  } catch {
    return undefined;
  }
}

function decodeCanonicalBase64(encoded: string): string | undefined {
  if (encoded.length === 0 || !CANONICAL_BASE64.test(encoded)) {
    return undefined;
  }
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.toString('base64') !== encoded) {
    return undefined;
  }
  try {
    return UTF8_DECODER.decode(bytes);
  } catch {
    return undefined;
  }
}

function parseBasicCredentials(
  authorization: string | null,
): { id: string; secret: string } | undefined {
  if (authorization === null) {
    return undefined;
  }
  const match = BASIC_HEADER.exec(authorization);
  const encoded = match?.[1];
  if (encoded === undefined) {
    return undefined;
  }
  const decoded = decodeCanonicalBase64(encoded);
  if (decoded === undefined) {
    return undefined;
  }
  const colon = decoded.indexOf(':');
  if (colon <= 0 || decoded.indexOf(':', colon + 1) !== -1) {
    return undefined;
  }
  const id = decodeFormComponent(decoded.slice(0, colon));
  const secret = decodeFormComponent(decoded.slice(colon + 1));
  if (id === undefined || secret === undefined || id.length === 0 || secret.length === 0) {
    return undefined;
  }
  return { id, secret };
}

function parseFormBody(body: string): Map<string, string> | undefined {
  if (body.length === 0) {
    return new Map();
  }
  const fields = new Map<string, string>();
  for (const pair of body.split('&')) {
    if (pair.length === 0) {
      return undefined;
    }
    const eq = pair.indexOf('=');
    if (eq <= 0) {
      return undefined;
    }
    const key = decodeFormComponent(pair.slice(0, eq));
    const value = decodeFormComponent(pair.slice(eq + 1));
    if (key === undefined || value === undefined || fields.has(key)) {
      return undefined;
    }
    fields.set(key, value);
  }
  return fields;
}

function parseScopes(raw: string): string[] | undefined {
  if (raw.length === 0) {
    return undefined;
  }
  const scopes = new Set<string>();
  for (const item of raw.split(' ')) {
    if (!SCOPE_ID.test(item)) {
      return undefined;
    }
    scopes.add(item);
  }
  return [...scopes];
}

export function oauthError(
  error: 'invalid_request' | 'unsupported_grant_type' | 'invalid_client' | 'invalid_scope',
): Response {
  const headers: Record<string, string> = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    pragma: 'no-cache',
  };
  let status = 400;
  if (error === 'invalid_client') {
    status = 401;
    headers['www-authenticate'] = 'Basic realm="oauth"';
  }
  return new Response(JSON.stringify({ error }), { status, headers });
}

export function tokenResponse(token: string, scopes: string[], expiresIn: number): Response {
  const payload: {
    access_token: string;
    token_type: 'Bearer';
    expires_in: number;
    scope?: string;
  } = {
    access_token: token,
    token_type: 'Bearer',
    expires_in: expiresIn,
  };
  if (scopes.length > 0) {
    payload.scope = scopes.join(' ');
  }
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      pragma: 'no-cache',
    },
  });
}

export function readBearer(header: string | null): string | undefined {
  if (header === null) {
    return undefined;
  }
  const match = BEARER_HEADER.exec(header);
  return match?.[1];
}

export function parseGrant(
  authorization: string | null,
  contentType: string | null,
  body: string,
): { id: string; secret: string; scopes: string[] | undefined } | Response {
  if (contentType === null || !FORM_CONTENT_TYPE.test(contentType)) {
    return oauthError('invalid_request');
  }
  const credentials = parseBasicCredentials(authorization);
  if (credentials === undefined) {
    return oauthError('invalid_client');
  }
  const fields = parseFormBody(body);
  if (fields === undefined || fields.has('client_id') || fields.has('client_secret')) {
    return oauthError('invalid_request');
  }
  const grantType = fields.get('grant_type');
  if (grantType === undefined || grantType.length === 0) {
    return oauthError('invalid_request');
  }
  if (grantType !== 'client_credentials') {
    return oauthError('unsupported_grant_type');
  }
  const rawScope = fields.get('scope');
  let scopes: string[] | undefined;
  if (rawScope !== undefined) {
    scopes = parseScopes(rawScope);
    if (scopes === undefined) {
      return oauthError('invalid_scope');
    }
  }
  return { id: credentials.id, secret: credentials.secret, scopes };
}
