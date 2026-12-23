import { personalAuthSchema } from '../../../packages/core/db/postgresql/personal-auth';
import type { PostgresMigrationClient } from './migrate';

/**
 * Private runtime storage has its own versioned relation, outside the shared business
 * migrations. The caller holds the seed lock and rolls this back with the other seeds.
 */
export async function initializePersonalAuth(
  client: PostgresMigrationClient,
  applicationSchema: string,
  apply: boolean,
): Promise<number> {
  const schema = personalAuthSchema(applicationSchema);
  const namespace = await client.query<{ present: boolean }>(
    'SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname=$1) AS present',
    [schema],
  );
  if (!namespace.rows[0]?.present) {
    if (!apply) return 1;
    await client.query(`CREATE SCHEMA "${schema}"`);
  }
  const { rows } = await client.query<{ name: string }>(
    `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname=$1 AND c.relkind IN ('r','p','v','m','f')`,
    [schema],
  );
  if (rows.length > 0) {
    if (rows.length !== 1 || rows[0]?.name !== 'totp_attempt_v1')
      throw new Error('Unexpected objects in personal authentication schema');
    await client.query(
      `SELECT gate_id, scope, bucket, failures, expires_at_ms FROM "${schema}".totp_attempt_v1 LIMIT 0`,
    );
    return 0;
  }
  if (apply) {
    await client.query(`CREATE TABLE "${schema}".totp_attempt_v1 (
      gate_id text NOT NULL,
      scope text NOT NULL,
      bucket bigint NOT NULL,
      failures integer NOT NULL CHECK (failures >= 0),
      expires_at_ms bigint NOT NULL,
      PRIMARY KEY (gate_id, scope, bucket)
    )`);
  }
  return 1;
}
