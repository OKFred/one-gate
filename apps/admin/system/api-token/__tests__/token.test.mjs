import assert from 'node:assert/strict';
import test from 'node:test';
import { createdToken, effectiveStatus, formatPermissions } from '../token.ts';

test('token state gives revocation priority and keeps existing time boundaries', () => {
  const token = { status: 'active', startTimeUtc: 10, expireTimeUtc: 20 };
  assert.equal(effectiveStatus(token, 9), 'Pending');
  assert.equal(effectiveStatus(token, 10), 'Active');
  assert.equal(effectiveStatus(token, 20), 'Active');
  assert.equal(effectiveStatus(token, 21), 'Expired');
  assert.equal(effectiveStatus({ ...token, status: 'revoked' }, 21), 'Revoked');
  assert.deepEqual(formatPermissions('["a","b","c"]'), { summary: 'a, b +1', full: 'a\nb\nc' });
  assert.deepEqual(formatPermissions('[]'), { summary: '--', full: '--' });
});

test('only an explicit successful response can reveal a new token', () => {
  const data = { rawToken: 'fixture' };
  assert.equal(createdToken({ data: { ok: true, data } }), 'fixture');
  for (const response of [
    null,
    { data: { data } },
    { data: { ok: false, data } },
    { data: { ok: true, data: { rawToken: 123 } } },
  ]) {
    assert.equal(createdToken(response), '');
  }
});
