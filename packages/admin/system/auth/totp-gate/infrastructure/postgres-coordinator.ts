import { sql } from 'drizzle-orm';
import { personalAuthSchema } from '@hodor/core/db/postgresql/personal-auth.js';
import { getPostgresSchema, withPostgresTransaction } from '@hodor/core/db/postgresql/runtime.js';
import type {
  TotpAttemptCoordinator,
  TotpAttemptInput,
  TotpAttemptResult,
} from '../application/ports.js';
import { findMatchingTotpStep } from '../domain/totp-gate.js';

function attemptTable() {
  return sql`${sql.identifier(personalAuthSchema(getPostgresSchema()))}.totp_attempt_v1`;
}

/** Probe the same private relation and privileges as login, without consuming a code. */
export async function assertPostgresTotpReady(): Promise<void> {
  await withPostgresTransaction(async (database) => {
    const table = attemptTable();
    await database.execute(
      sql`SELECT gate_id, scope, bucket, failures, expires_at_ms FROM ${table} LIMIT 0`,
    );
    const name = `${personalAuthSchema(getPostgresSchema())}.totp_attempt_v1`;
    const { rows } = await database.execute<{ writable: boolean }>(
      sql`SELECT has_table_privilege(${name}::text, 'INSERT')
        AND has_table_privilege(${name}::text, 'UPDATE')
        AND has_table_privilege(${name}::text, 'DELETE') AS writable`,
    );
    if (!rows[0]?.writable) throw new Error('Personal authentication storage is not writable');
  });
}

/** Persist failures and consumed time steps in the local instance, never OTPs or candidate codes. */
export class PostgresTotpAttemptCoordinator implements TotpAttemptCoordinator {
  async verifyAttempt(input: TotpAttemptInput): Promise<TotpAttemptResult> {
    return withPostgresTransaction<TotpAttemptResult>(
      async (database) => {
        // The database write guard serializes the decision across all Node processes.
        const table = attemptTable();
        const bucket = Math.floor(input.nowMs / input.windowMs);
        const client = `client:${input.clientKey}`;
        await database.execute(sql`DELETE FROM ${table} WHERE expires_at_ms < ${input.nowMs}`);
        const { rows } = await database.execute<{ scope: string; failures: number }>(
          sql`SELECT scope, failures FROM ${table}
              WHERE gate_id = ${input.gateId} AND bucket = ${bucket} AND scope IN ('global', ${client})`,
        );
        const count = (scope: string) => rows.find((row) => row.scope === scope)?.failures ?? 0;
        if (count(client) >= input.clientLimit) return { outcome: 'client_rate_limited' };
        if (count('global') >= input.globalLimit) return { outcome: 'global_rate_limited' };

        const matchedStep = findMatchingTotpStep(input.submittedCode, input.candidates);
        if (matchedStep !== undefined) {
          const consumed = await database.execute(
            sql`INSERT INTO ${table} (gate_id, scope, bucket, failures, expires_at_ms)
                VALUES (${input.gateId}, 'step', ${matchedStep}, 0, ${input.nowMs + 3 * input.windowMs})
                ON CONFLICT (gate_id, scope, bucket) DO NOTHING RETURNING bucket`,
          );
          if (consumed.rows.length) return { outcome: 'accepted', matchedStep };
        }
        const expires = (bucket + 2) * input.windowMs - 1;
        await database.execute(
          sql`INSERT INTO ${table} AS attempts (gate_id, scope, bucket, failures, expires_at_ms)
              VALUES (${input.gateId}, 'global', ${bucket}, 1, ${expires}),
                     (${input.gateId}, ${client}, ${bucket}, 1, ${expires})
              ON CONFLICT (gate_id, scope, bucket) DO UPDATE SET failures = attempts.failures + 1`,
        );
        return { outcome: matchedStep === undefined ? 'invalid' : 'replayed' };
      },
      { write: true },
    );
  }
}
