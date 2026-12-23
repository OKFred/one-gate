import { inArray, type Column } from 'drizzle-orm';
import { allowedDeviceIds } from './device-scope.js';

/** Apply scope before counting or paging. An empty allowlist yields no rows. */
export function deviceScopeFilter(clientId: Column) {
  const ids = allowedDeviceIds();
  return ids === undefined ? undefined : inArray(clientId, [...ids]);
}
