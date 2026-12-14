import assert from 'node:assert/strict';
import test from 'node:test';
import axios, { AxiosError } from 'axios';
import { createApiClient } from '../transport.ts';
import { classifyApiFailure, readApiErrorReference } from '../failure.ts';

function fixture(adapter) {
  const events = [];
  const state = { session: { token: 'fixture', revision: 1 }, authPage: false };
  const client = createApiClient(
    { adapter, timeout: 4000, baseURL: '/root' },
    {
      captureSession: () => state.session,
      isCurrentSession: ({ revision }) => revision === state.session.revision,
      isAuthPage: () => state.authPage,
      onUnauthorized: ({ revision }) => events.push(['session', revision]),
      onTotpRequired: () => events.push(['totp']),
      onError: ({ fallback, response }) => events.push([fallback, response?.status]),
    },
  );
  return { ...client, events, state };
}

const success = (config) => ({ config, status: 200, headers: {}, data: { ok: true } });

function rejected(config, status, code) {
  const data = { ok: false, data: { code } };
  const response = { config, headers: {}, status, data };
  if (status === 200) return response;
  throw new AxiosError('mock failure', undefined, config, undefined, response);
}

test('bound + dynamic requests share host credentials, path substitution and independent request IDs', async () => {
  const { postApiJson, axiosPlus, events } = fixture(async (config) => success(config));
  const [first, second] = await Promise.all([
    postApiJson('/resource/5'),
    axiosPlus({ url: '/resource/{id}', path: { id: 5 }, method: 'post', data: { edit: 1 } }),
  ]);
  for (const { config } of [first, second]) {
    assert.equal(config.withCredentials, true);
    assert.equal(config.baseURL, '/root');
    assert.equal(config.timeout, 4000);
    assert.equal(config.url, '/resource/5');
    assert.equal(config.headers.Authorization, 'Bearer fixture');
    assert.equal(config.headers['X-Request-Id'], config.requestId);
    assert.equal(config.headers['Content-Type'], 'application/json');
  }
  assert.notEqual(first.config.requestId, second.config.requestId);
  assert.equal(first.config.data, '{}');
  assert.equal(second.config.data, '{"edit":1}');
  assert.deepEqual(events, []);
});

test('business responses, HTTP rejections and transport uncertainty have a single presentation owner', async () => {
  for (const status of [200, 403, 503, null]) {
    let attempts = 0;
    const { postApiJson, events } = fixture(async (config) => {
      attempts++;
      if (!status) throw new AxiosError('timeout', 'ECONNABORTED', config);
      return rejected(config, status, 'LIMIT');
    });
    for (const policy of [
      {},
      { errorPresentation: 'local' },
      { shouldPresentError: () => false },
    ]) {
      await assert.rejects(postApiJson('/action', policy), (error) => {
        const expected = status && status < 500 ? 'business' : 'unknown';
        assert.equal(classifyApiFailure(error).kind, expected);
        if (status === 403) {
          assert.deepEqual(readApiErrorReference(error), {
            code: 'LIMIT',
            requestId: error.config.requestId,
          });
        }
        return true;
      });
    }
    assert.deepEqual(events, [
      [status === 200 ? 'error.requestFailed' : 'error.networkError', status ?? undefined],
    ]);
    assert.equal(attempts, 3);
  }
});

test('401 ownership remains global on local errors and excludes login pages', async () => {
  const { postApiJson, state, events } = fixture(async (config) =>
    rejected(config, 401, config.url),
  );
  const local = { errorPresentation: 'local', shouldPresentError: () => false };
  await assert.rejects(postApiJson('EXPIRED', local));
  state.authPage = true;
  await assert.rejects(postApiJson('EXPIRED', local));
  await assert.rejects(postApiJson('TOTP_INVALID', local));
  await assert.rejects(postApiJson('TOTP_GATE_REQUIRED', local));
  assert.deepEqual(events, [['session', 1], ['error.requestFailed', 401], ['totp']]);
});

test('TOTP aborts only this client queue and leaves explicitly owned requests intact', async () => {
  const barrier = Promise.withResolvers();
  const adapter = async (config) => {
    if (config.url === '/gate') return rejected(config, 401, 'TOTP_GATE_REQUIRED');
    await barrier.promise;
    return success(config);
  };
  const first = fixture(adapter);
  const second = fixture(adapter);
  const aborted = assert.rejects(first.postApiJson('/queued'), axios.isCancel);
  const external = first.postApiJson('/external', { ignoreAbort: true });
  const independent = second.postApiJson('/queued');
  await assert.rejects(first.postApiJson('/gate'));
  barrier.resolve();
  await Promise.all([aborted, external, independent]);
  assert.deepEqual(first.events, [['totp']]);
  assert.deepEqual(second.events, []);
});

test('a session change blocks stale dispatch, late success, business rejection and 401', async () => {
  for (const response of ['before', 'success', 'business', 'expired']) {
    let dispatched = false;
    const { state, postApiJson, events } = fixture(async (config) => {
      dispatched = true;
      state.session = { ...state.session, revision: 2 };
      if (response === 'success') return success(config);
      return rejected(config, response === 'expired' ? 401 : 200, 'EXPIRED');
    });
    const pending = postApiJson('/save');
    if (response === 'before') state.session = { ...state.session, revision: 2 };
    await assert.rejects(pending, axios.isCancel);
    assert.equal(dispatched, response !== 'before');
    assert.deepEqual(events, []);
  }
});
