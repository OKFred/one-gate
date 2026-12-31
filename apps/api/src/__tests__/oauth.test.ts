import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { describe, it } from 'node:test';
import { oauthError, parseGrant, readBearer, tokenResponse } from '../oauth.ts';

const FORM_TYPE = 'application/x-www-form-urlencoded';

function basicHeader(rawPair: string, scheme = 'Basic'): string {
  return `${scheme} ${Buffer.from(rawPair, 'utf8').toString('base64')}`;
}

async function assertOAuthError(
  response: Response,
  expectedError: string,
  expectedStatus: number,
  forbiddenInput?: string,
): Promise<void> {
  assert.equal(response.status, expectedStatus);
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('pragma'), 'no-cache');
  const wwwAuth = response.headers.get('www-authenticate');
  if (expectedStatus === 401) {
    assert.ok(wwwAuth !== null && /^Basic\b/.test(wwwAuth));
  } else {
    assert.equal(wwwAuth, null);
  }
  const text = await response.text();
  if (forbiddenInput !== undefined) {
    assert.equal(text.includes(forbiddenInput), false);
  }
  assert.deepEqual(JSON.parse(text), { error: expectedError });
}

describe('parseGrant', () => {
  it('parses valid client_credentials with randomBytes base64url credentials of varying lengths', () => {
    for (const [idBytes, secretBytes] of [
      [6, 12],
      [16, 32],
      [24, 48],
    ] as const) {
      const id = randomBytes(idBytes).toString('base64url');
      const secret = randomBytes(secretBytes).toString('base64url');
      const result = parseGrant(
        basicHeader(`${id}:${secret}`),
        FORM_TYPE,
        'grant_type=client_credentials',
      );
      assert.ok(!(result instanceof Response));
      assert.deepEqual(result, { id, secret, scopes: undefined });
    }
  });

  it('accepts valid content-type charset variants and case-insensitive Basic scheme', () => {
    const id = randomBytes(12).toString('base64url');
    const secret = randomBytes(24).toString('base64url');
    for (const contentType of [
      'application/x-www-form-urlencoded',
      'Application/X-WWW-Form-Urlencoded',
      'application/x-www-form-urlencoded; charset=utf-8',
      'application/x-www-form-urlencoded;charset=UTF-8',
      'application/x-www-form-urlencoded; charset="utf-8"',
      'application/x-www-form-urlencoded; charset="UTF-8"',
    ]) {
      const result = parseGrant(
        basicHeader(`${id}:${secret}`, 'basic'),
        contentType,
        'grant_type=client_credentials&extra_ignored=1',
      );
      assert.ok(!(result instanceof Response));
      assert.deepEqual(result, { id, secret, scopes: undefined });
    }
  });

  it('decodes form-urlencoded Basic credential components after canonical base64 decoding', () => {
    const result = parseGrant(
      basicHeader('id%2D1%5F2:sec%2D3%5F4', 'BASIC'),
      FORM_TYPE,
      'grant_type=client_credentials',
    );
    assert.ok(!(result instanceof Response));
    assert.deepEqual(result, { id: 'id-1_2', secret: 'sec-3_4', scopes: undefined });

    const encodedSpecial = parseGrant(
      basicHeader('part+one%3Atwo:sec+ret%3Aval'),
      FORM_TYPE,
      'grant_type=client_credentials',
    );
    assert.ok(!(encodedSpecial instanceof Response));
    assert.deepEqual(encodedSpecial, {
      id: 'part one:two',
      secret: 'sec ret:val',
      scopes: undefined,
    });
  });

  it('parses and deduplicates valid single-space scopes', () => {
    const auth = basicHeader(
      `${randomBytes(12).toString('base64url')}:${randomBytes(24).toString('base64url')}`,
    );
    const maxScope = `a${'0'.repeat(63)}`;
    const result = parseGrant(
      auth,
      FORM_TYPE,
      `grant_type=client_credentials&scope=a+users.read+svc_1-a%20users.read%20${maxScope}`,
    );
    assert.ok(!(result instanceof Response));
    assert.deepEqual(result.scopes, ['a', 'users.read', 'svc_1-a', maxScope]);
  });

  it('rejects missing or invalid content-type', async () => {
    const auth = basicHeader('abc:def');
    for (const contentType of [
      null,
      '',
      'application/json',
      'application/x-www-form-urlencoded;',
      'application/x-www-form-urlencoded; charset=iso-8859-1',
      'application/x-www-form-urlencoded; foo=bar',
      'application/x-www-form-urlencoded; charset=utf-8; foo=bar',
    ]) {
      const result = parseGrant(auth, contentType, 'grant_type=client_credentials');
      assert.ok(result instanceof Response);
      await assertOAuthError(result, 'invalid_request', 400);
    }
  });

  it('rejects missing, non-Basic, non-canonical base64, or malformed Basic credentials', async () => {
    const badUtf8 = Buffer.from([0xff, 0x3a, 0x61]).toString('base64');
    const secretProbe = randomBytes(24).toString('base64url');
    const invalidHeaders: Array<string | null> = [
      null,
      '',
      'Bearer abcdef',
      'Basic',
      'Basic ',
      `Basic  ${Buffer.from('abc:def').toString('base64')}`,
      ` Basic ${Buffer.from('abc:def').toString('base64')}`,
      `Basic ${Buffer.from('abc:def').toString('base64')} `,
      'Basic YWJjOmRlZg',
      'Basic YWJjOmRlZg===',
      'Basic YR==',
      'Basic YWJ=',
      'Basic YW_j',
      `Basic ${badUtf8}`,
      basicHeader('nocolon'),
      basicHeader(':onlysecret'),
      basicHeader('onlyid:'),
      basicHeader('a:b:c'),
      basicHeader(`id%ZZ:${secretProbe}`),
      basicHeader(`id:${secretProbe}%2`),
    ];
    for (const header of invalidHeaders) {
      const result = parseGrant(header, FORM_TYPE, 'grant_type=client_credentials');
      assert.ok(result instanceof Response);
      await assertOAuthError(result, 'invalid_client', 401, secretProbe);
    }
  });

  it('rejects body credentials, duplicate fields, and malformed form bodies', async () => {
    const auth = basicHeader('abc:def');
    const badBodies = [
      '',
      'grant_type=client_credentials&client_id=abc',
      'grant_type=client_credentials&client_secret=def',
      'grant_type=client_credentials&client%5Fid=abc',
      'grant_type=client_credentials&client%5Fsecret=def',
      'grant_type=client_credentials&grant_type=client_credentials',
      'grant_type=client_credentials&grant%5Ftype=client_credentials',
      'grant_type=client_credentials&scope=a&scope=b',
      'grant_type=client_credentials&x=1&x=2',
      'grant_type=client_credentials&',
      '&grant_type=client_credentials',
      'grant_type=client_credentials&&scope=a',
      'grant_type',
      '=client_credentials',
      'grant_type=',
      'grant_type=client_credentials&scope=%ZZ',
      'grant_type=client_credentials&scope=%FF',
    ];
    for (const body of badBodies) {
      const result = parseGrant(auth, FORM_TYPE, body);
      assert.ok(result instanceof Response);
      await assertOAuthError(result, 'invalid_request', 400);
    }

    const postOnly = parseGrant(
      null,
      FORM_TYPE,
      'grant_type=client_credentials&client_id=abc&client_secret=def',
    );
    assert.ok(postOnly instanceof Response);
    await assertOAuthError(postOnly, 'invalid_client', 401);
  });

  it('rejects unsupported grant_type', async () => {
    const auth = basicHeader('abc:def');
    for (const grant of ['password', 'authorization_code', 'refresh_token', 'CLIENT_CREDENTIALS']) {
      const result = parseGrant(auth, FORM_TYPE, `grant_type=${grant}`);
      assert.ok(result instanceof Response);
      await assertOAuthError(result, 'unsupported_grant_type', 400, grant);
    }
  });

  it('rejects invalid scopes', async () => {
    const auth = basicHeader('abc:def');
    const tooLong = `a${'b'.repeat(64)}`;
    const badScopes = [
      '',
      '+',
      '+a',
      'a+',
      'a++b',
      'a%20%20b',
      'a%09b',
      'Read',
      'aB',
      '1abc',
      '.abc',
      '_abc',
      '-abc',
      'a:b',
      'a/b',
      tooLong,
    ];
    for (const scope of badScopes) {
      const result = parseGrant(auth, FORM_TYPE, `grant_type=client_credentials&scope=${scope}`);
      assert.ok(result instanceof Response);
      await assertOAuthError(result, 'invalid_scope', 400, tooLong);
    }
  });
});

describe('readBearer', () => {
  it('accepts case-insensitive Bearer with unpadded base64url token', () => {
    const token = randomBytes(32).toString('base64url');
    assert.equal(readBearer(`Bearer ${token}`), token);
    assert.equal(readBearer(`bearer ${token}`), token);
    assert.equal(readBearer(`BEARER ${token}`), token);
    assert.equal(readBearer('BeArEr abc-123_XYZ'), 'abc-123_XYZ');
  });

  it('rejects invalid headers, padding, and non-base64url tokens', () => {
    for (const header of [
      null,
      '',
      'Bearer',
      'Bearer ',
      'Bearer  abc',
      ' Bearer abc',
      'Bearer abc ',
      'Bearer\tabc',
      'Basic YWJjOmRlZg==',
      'Bearer abc=',
      'Bearer abc==',
      'Bearer abc+def',
      'Bearer abc/def',
      'Bearer abc.def',
      'Bearer abc def',
      'Bearer abc\n',
    ]) {
      assert.equal(readBearer(header), undefined);
    }
  });
});

describe('oauthError and tokenResponse', () => {
  it('formats OAuth2 errors with proper status and security headers', async () => {
    await assertOAuthError(oauthError('invalid_client'), 'invalid_client', 401);
    await assertOAuthError(oauthError('invalid_request'), 'invalid_request', 400);
    await assertOAuthError(oauthError('unsupported_grant_type'), 'unsupported_grant_type', 400);
    await assertOAuthError(oauthError('invalid_scope'), 'invalid_scope', 400);
  });

  it('formats tokenResponse with Bearer token, space-delimited scope, no refresh token, and no-store headers', async () => {
    const token = randomBytes(32).toString('base64url');
    const response = tokenResponse(token, ['users.read', 'orders.write'], 900);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('pragma'), 'no-cache');
    const payload = (await response.json()) as Record<string, unknown>;
    assert.deepEqual(payload, {
      access_token: token,
      token_type: 'Bearer',
      expires_in: 900,
      scope: 'users.read orders.write',
    });
    assert.equal('refresh_token' in payload, false);

    const emptyScopeResponse = tokenResponse(token, [], 300);
    const emptyPayload = (await emptyScopeResponse.json()) as Record<string, unknown>;
    assert.deepEqual(emptyPayload, {
      access_token: token,
      token_type: 'Bearer',
      expires_in: 300,
    });
    assert.equal('scope' in emptyPayload, false);
    assert.equal('refresh_token' in emptyPayload, false);
  });
});
