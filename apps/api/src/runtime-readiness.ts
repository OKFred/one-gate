import { sql } from 'drizzle-orm';
import { getRuntimeKey } from 'hono/adapter';
import type { Context } from '@hodor/core/types/app';
import { getEnv } from '@hodor/core/utils/env';
import {
  getPostgresSchema,
  isPostgresBackend,
  READY_MIGRATION_ID,
  validatePostgresSchema,
  withPostgresTransaction,
} from '@hodor/core/db/postgresql/runtime';
import { readBackplaneConfiguration } from '@hodor/core/runtime/backplane';
import { desiredBackgroundRuntime } from './background-ownership';
import { isPersonalRuntime, validatedDeviceIds } from './deployment-profile';
import { assertPostgresTotpReady } from '@hodor/admin/system/auth/totp-gate/index';

export { READY_MIGRATION_ID };

function required(key: string): string {
  const value = getEnv(key);
  if (typeof value !== 'string' || !value.trim() || value.length > 8192)
    throw new Error('Runtime configuration is incomplete');
  return value.trim();
}

function validateConfiguration(runtime: 'worker' | 'node'): boolean {
  if (getEnv('ONE_GATE_MAINTENANCE') === '1') throw new Error('Runtime is in maintenance mode');
  if (!isPostgresBackend()) throw new Error('Hybrid runtime requires PostgreSQL');
  const schema = validatePostgresSchema(required('PG_SCHEMA'));
  if (schema !== getPostgresSchema())
    throw new Error('Database scope does not match runtime configuration');
  required('JWT_SECRET');
  const master = required('HODOR_AUTH_MASTER_KEY');
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(master) || Buffer.from(master, 'base64').byteLength !== 32)
    throw new Error('Invalid encryption configuration');
  if (!/^[A-Z2-7]{32}$/i.test(required('HODOR_TOTP_GATE_SECRET').replace(/=+$/, '')))
    throw new Error('Invalid authentication configuration');
  desiredBackgroundRuntime();
  if (isPersonalRuntime(runtime, true)) {
    validatedDeviceIds();
    return true;
  }
  if (runtime === 'node') {
    const configuration = readBackplaneConfiguration({
      BACKPLANE_ORIGIN: required('BACKPLANE_ORIGIN'),
      BACKPLANE_TOKEN: required('BACKPLANE_TOKEN'),
      APP_PUBLIC_ORIGIN: getEnv('APP_PUBLIC_ORIGIN'),
    });
    if (!configuration) throw new Error('Backplane configuration is missing');
  } else if (!/^[\x21-\x7e]{32,512}$/.test(required('BACKPLANE_TOKEN'))) {
    throw new Error('Backplane authentication is missing');
  }
  return false;
}

/** Readiness checks local configuration and the actual database, without probing external services. */
export function readinessPayload(ready: boolean, runtime: 'worker' | 'node') {
  const configuredRelease = getEnv('VERSION') || 'unknown';
  const release = /^[A-Za-z0-9._+-]{1,128}$/.test(configuredRelease)
    ? configuredRelease
    : 'unknown';
  return { ok: ready, runtime, release };
}

export async function readyzHandler(context: Context): Promise<Response> {
  const runtime = getRuntimeKey() === 'workerd' ? 'worker' : 'node';
  let ready = false;
  try {
    const personal = validateConfiguration(runtime);
    ready = await withPostgresTransaction(async (database) => {
      if (personal) await assertPostgresTotpReady();
      const { rows } = await database.execute<{
        connected: number;
        guarded: boolean;
        checksum: string | null;
        contract: string | null;
        latest: string | null;
      }>(sql`
        SELECT 1 AS connected,
          EXISTS(SELECT 1 FROM one_gate_write_guard WHERE id = 1) AS guarded,
          (SELECT checksum FROM _one_gate_pg_migrations WHERE id = ${READY_MIGRATION_ID}) AS checksum,
          (SELECT contract_checksum FROM _one_gate_pg_migrations WHERE id = ${READY_MIGRATION_ID}) AS contract,
          (SELECT max(id) FROM _one_gate_pg_migrations) AS latest`);
      const row = rows[0];
      const expected = getEnv('PG_CONTRACT_CHECKSUM');
      return Boolean(
        row?.connected === 1 &&
        row.latest === READY_MIGRATION_ID &&
        row.guarded &&
        /^[a-f0-9]{64}$/.test(row.checksum || '') &&
        /^[a-f0-9]{64}$/.test(row.contract || '') &&
        (!expected || (/^[a-f0-9]{64}$/.test(expected) && row.contract === expected)),
      );
    });
  } catch {
    ready = false;
  }
  context.header('cache-control', 'no-store');
  return context.json(readinessPayload(ready, runtime), ready ? 200 : 503);
}
