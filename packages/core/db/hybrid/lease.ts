import { AsyncLocalStorage } from 'node:async_hooks';
import { and, eq, gt, lte, sql } from 'drizzle-orm';
import {
  getPostgresDb,
  withPostgresTransaction,
  withPostgresWriteCheck,
} from '../postgresql/runtime';
import { postgresNowMilliseconds, postgresSafeInteger } from '../postgresql/sql';
import { backgroundLeaseTable as leases } from './schema.pg';

export type BackgroundRuntime = 'worker' | 'node';
export interface BackgroundLease {
  readonly leaseKey: string;
  readonly owner: string;
  readonly generation: number;
}

export const BACKGROUND_LEASE_MS = 45_000;
export const BACKGROUND_MAX_RUN_MS = 4 * 60_000;
const active = new AsyncLocalStorage<BackgroundLease>();

export class BackgroundLeaseLostError extends Error {
  constructor() {
    super('Background executor lease is no longer valid');
  }
}

export async function backgroundDatabaseTime(): Promise<number> {
  return withPostgresTransaction(async (db) => {
    const { rows } = await db.execute<{ now: unknown }>(
      sql`SELECT ${postgresNowMilliseconds()} AS now`,
    );
    return postgresSafeInteger(rows[0]?.now);
  });
}

export async function claimBackgroundLease(
  runtime: BackgroundRuntime,
  leaseKey: 'maintenance' | 'mqtt' = 'maintenance',
): Promise<BackgroundLease | null> {
  const owner = crypto.randomUUID();
  return withPostgresTransaction(
    async (db) => {
      const { rows } = await db.execute<{ now: unknown }>(
        sql`SELECT ${postgresNowMilliseconds()} AS now`,
      );
      const now = postgresSafeInteger(rows[0]?.now);
      const [row] = await db
        .insert(leases)
        .values({
          leaseKey,
          runtime,
          owner,
          generation: 1,
          expiresAtUtc: now + BACKGROUND_LEASE_MS,
          deadlineAtUtc: now + BACKGROUND_MAX_RUN_MS,
          updateTimeUtc: now,
        })
        .onConflictDoUpdate({
          target: leases.leaseKey,
          set: {
            runtime,
            owner,
            generation: sql`${leases.generation} + 1`,
            expiresAtUtc: now + BACKGROUND_LEASE_MS,
            deadlineAtUtc: now + BACKGROUND_MAX_RUN_MS,
            updateTimeUtc: now,
          },
          setWhere: lte(leases.expiresAtUtc, now),
        })
        .returning({
          leaseKey: leases.leaseKey,
          owner: leases.owner,
          generation: leases.generation,
        });
      return row ?? null;
    },
    { write: true },
  );
}

function identity(lease: BackgroundLease) {
  return and(
    eq(leases.leaseKey, lease.leaseKey),
    eq(leases.owner, lease.owner),
    eq(leases.generation, lease.generation),
  );
}

export async function renewBackgroundLease(lease: BackgroundLease): Promise<boolean> {
  return withPostgresTransaction(
    async (db) => {
      const now = postgresNowMilliseconds();
      // Only a finite maintenance run has a fixed cutoff. A healthy MQTT
      // subscription must keep its generation across successive scan cycles.
      const continuous = lease.leaseKey === 'mqtt';
      const nextExpiry = sql`${now} + ${BACKGROUND_LEASE_MS}`;
      const rows = await db
        .update(leases)
        .set({
          expiresAtUtc: continuous
            ? nextExpiry
            : sql`LEAST(${nextExpiry}, ${leases.deadlineAtUtc})`,
          deadlineAtUtc: continuous ? sql`${now} + ${BACKGROUND_MAX_RUN_MS}` : undefined,
          updateTimeUtc: now,
        })
        .where(and(identity(lease), gt(leases.expiresAtUtc, now), gt(leases.deadlineAtUtc, now)))
        .returning({ leaseKey: leases.leaseKey });
      return rows.length === 1;
    },
    { write: true },
  );
}

export async function releaseBackgroundLease(lease: BackgroundLease): Promise<void> {
  await withPostgresTransaction(
    async (db) => {
      const now = postgresNowMilliseconds();
      await db.update(leases).set({ expiresAtUtc: now, updateTimeUtc: now }).where(identity(lease));
    },
    { write: true },
  );
}

/** Runs inside the guarded write transaction, so reclaim cannot overtake the side effect. */
export async function assertBackgroundLease(lease: BackgroundLease): Promise<void> {
  const rows = await getPostgresDb()
    .select({ leaseKey: leases.leaseKey })
    .from(leases)
    .where(and(identity(lease), gt(leases.expiresAtUtc, postgresNowMilliseconds())))
    .for('update');
  if (rows.length !== 1) throw new BackgroundLeaseLostError();
}

export function requireBackgroundLease(): BackgroundLease {
  const lease = active.getStore();
  if (!lease) throw new Error('A background executor lease is required');
  return lease;
}

export async function checkBackgroundLease(): Promise<void> {
  const lease = requireBackgroundLease();
  await withPostgresTransaction(() => assertBackgroundLease(lease));
}

export function withBackgroundLease<T>(
  lease: BackgroundLease,
  operation: () => Promise<T>,
): Promise<T> {
  return active.run(lease, () =>
    withPostgresWriteCheck(() => assertBackgroundLease(lease), operation),
  );
}
