import type { App } from '@hodor/core/types/app.js';
import { getEnv } from '@hodor/core/utils/env.js';

/** Freeze all business requests, including reads whose hooks may write audit state. */
export function registerMaintenanceMode(app: App): void {
  app.use('*', async (context, next) => {
    if (
      getEnv('ONE_GATE_MAINTENANCE') !== '1' ||
      ['/healthCheck', '/readyz', '/version.json'].includes(context.req.path)
    )
      return next();
    context.header('retry-after', '60');
    context.header('cache-control', 'no-store');
    return context.json(
      {
        ok: false,
        code: 'MAINTENANCE_MODE',
        message: 'Service is under maintenance. Please try again later.',
        data: {},
      },
      503,
    );
  });
}
