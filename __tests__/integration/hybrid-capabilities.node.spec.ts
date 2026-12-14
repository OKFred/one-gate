import { afterAll, describe, expect, it } from 'vitest';
import { getEnv, setEnv } from '@hodor/core/utils/env';
import {
  createTotpGateCenter,
  InMemoryTotpAttemptCoordinator,
} from '@hodor/admin/system/auth/totp-gate';
import createApp from '../../apps/api/src';
import { supportsPostgresPath } from '../../apps/api/src/postgresql-capabilities';

const previous = {
  BASE_API_PATH: getEnv('BASE_API_PATH'),
  NODE_ENV: getEnv('NODE_ENV'),
};
afterAll(() => setEnv(previous));
describe('hybrid PostgreSQL route coverage', () => {
  it('covers each current HTTP route without allowing arbitrary nested domains', () => {
    setEnv({ BASE_API_PATH: '/api/v1', NODE_ENV: 'production' });
    const app = createApp({
      resolveTotpGateCenter: () => createTotpGateCenter(new InMemoryTotpAttemptCoordinator()),
    });
    const missing = [
      ...new Set(
        app.routes
          .filter(
            (route) =>
              route.method !== 'ALL' &&
              route.path.startsWith('/api/v1/') &&
              !route.path.includes('*'),
          )
          .map((route) => route.path.slice('/api/v1'.length))
          .filter((path) => !supportsPostgresPath(path)),
      ),
    ];
    expect(missing).toEqual([]);
    for (const path of [
      '/enterprise/asset/unknown/nested',
      '/admin/maintenance/init/reset',
      '/admin/system/auth/ssoLogin',
      '/unregistered/list',
    ])
      expect(supportsPostgresPath(path)).toBe(false);
  });
});
