import { OpenAPIHono } from '@hono/zod-openapi';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '@hodor/core/types/app';
import { getEnv, setEnv } from '@hodor/core/utils/env';
import { registerMaintenanceMode } from '../../apps/api/src/maintenance-mode';

const original = getEnv('ONE_GATE_MAINTENANCE');
afterEach(() => setEnv({ ONE_GATE_MAINTENANCE: original }));
describe('migration maintenance boundary', () => {
  it('blocks business reads, writes, subscriptions and callbacks before their handlers', async () => {
    setEnv({ ONE_GATE_MAINTENANCE: '1' });
    const app = new OpenAPIHono<AppBindings>();
    registerMaintenanceMode(app);
    const handle = vi.fn((context) => context.json({ ok: true }));
    app.all('*', handle);
    for (const [path, method] of [
      ['/api/v1/admin/system/auth/login', 'POST'],
      ['/api/v1/admin/mobile/device/report/info', 'POST'],
      ['/calendar/subscription/synthetic.ics', 'GET'],
    ]) {
      const response = await app.request(path, { method });
      expect(response.status).toBe(503);
      expect(response.headers.get('retry-after')).toBe('60');
      expect(await response.json()).toMatchObject({
        ok: false,
        code: 'MAINTENANCE_MODE',
      });
    }
    expect(handle).not.toHaveBeenCalled();
    expect((await app.request('/readyz')).status).toBe(200);
    setEnv({ ONE_GATE_MAINTENANCE: '0' });
    expect((await app.request('/api/v1/admin/system/auth/login', { method: 'POST' })).status).toBe(
      200,
    );
  });
});
