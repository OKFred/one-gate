import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppBindings } from '@hodor/core/types/app';
import {
  createPostgresTestHarness,
  postgresTestsConfigured,
  type PostgresTestHarness,
} from '../support/postgresql';
import { getEnv, setEnv } from '@hodor/core/utils/env';
import { withPostgresTransaction } from '@hodor/core/db/postgresql/runtime';
import {
  BackgroundLeaseLostError,
  backgroundDatabaseTime,
  claimBackgroundLease,
  releaseBackgroundLease,
  renewBackgroundLease,
  withBackgroundLease,
} from '@hodor/core/db/hybrid/lease';
import { runOwnedMaintenance } from '../../apps/api/src/background-ownership';
import { readyzHandler, READY_MIGRATION_ID } from '../../apps/api/src/runtime-readiness';
import * as cron from '@hodor/admin/maintenance/cron/repository';
import {
  claimCronOccurrence,
  finishCronOccurrence,
  markAbandonedOccurrences,
} from '@hodor/admin/maintenance/cron/repository.pg';
import { runPendingJobs } from '@hodor/admin/maintenance/cron/scheduler';
import { jobsRegistry } from '@hodor/admin/maintenance/cron/registry';

describe.skipIf(!postgresTestsConfigured)(
  'real PostgreSQL background ownership and readiness',
  () => {
    let harness: PostgresTestHarness;
    const keys = [
      'BACKGROUND_EXECUTOR',
      'PG_SCHEMA',
      'JWT_SECRET',
      'HODOR_AUTH_MASTER_KEY',
      'HODOR_TOTP_GATE_SECRET',
      'BACKPLANE_ORIGIN',
      'BACKPLANE_TOKEN',
      'VERSION',
      'PG_CONTRACT_CHECKSUM',
    ];
    const original = Object.fromEntries(keys.map((key) => [key, getEnv(key)]));
    beforeAll(async () => {
      harness = await createPostgresTestHarness('background');
    });
    beforeEach(async () => {
      await harness.reset();
      setEnv({ BACKGROUND_EXECUTOR: 'worker' });
    });
    afterEach(() => {
      delete jobsRegistry.fixture;
      setEnv(original);
    });
    afterAll(async () => {
      await harness?.close();
    });

    async function seedJob() {
      return harness.run(async () => {
        const now = await backgroundDatabaseTime();
        const id = await cron.onInsert({
          jobKey: 'fixture',
          name: 'Fixture',
          cronExpression: '* * * * *',
          status: true,
          runCount: 0,
          nextRunTimeUtc: now - 1000,
          creatorId: 1,
        });
        return (await cron.findById(id!))!;
      });
    }
    async function expireLease() {
      await harness.query(sql`UPDATE one_gate_background_lease SET expires_at_utc = 0`, true);
    }

    it('allows one database owner across competing runtimes', async () => {
      const leases = await Promise.all(
        ['worker', 'node'].map((runtime) =>
          harness.run(() => claimBackgroundLease(runtime as 'worker' | 'node')),
        ),
      );
      expect(leases.filter(Boolean)).toHaveLength(1);
      const winner = leases.find((lease) => lease)!;
      await harness.run(() => releaseBackgroundLease(winner));
      const next = await harness.run(() => claimBackgroundLease('node'));
      expect(next?.generation).toBe(winner.generation + 1);
    });
    it('keeps the MQTT lease independent from the maintenance tick', async () => {
      const maintenance = await harness.run(() => claimBackgroundLease('worker'));
      const mqtt = await harness.run(() => claimBackgroundLease('node', 'mqtt'));
      expect(maintenance?.leaseKey).toBe('maintenance');
      expect(mqtt?.leaseKey).toBe('mqtt');
      expect(mqtt?.owner).not.toBe(maintenance?.owner);
      expect(await harness.run(() => claimBackgroundLease('node', 'mqtt'))).toBeNull();
    });

    it('renews a live MQTT listener past its initial deadline without reviving a stale owner', async () => {
      const mqtt = (await harness.run(() => claimBackgroundLease('node', 'mqtt')))!;
      const boundary = (await harness.run(backgroundDatabaseTime)) + 10_000;
      await harness.query(
        sql`UPDATE one_gate_background_lease
            SET expires_at_utc = ${boundary}, deadline_at_utc = ${boundary}
            WHERE lease_key = 'mqtt'`,
        true,
      );
      expect(await harness.run(() => renewBackgroundLease(mqtt))).toBe(true);
      const [row] = await harness.query<{ extended: boolean }>(
        sql`SELECT expires_at_utc > ${boundary} AND expires_at_utc <= deadline_at_utc AS extended
            FROM one_gate_background_lease WHERE lease_key = 'mqtt'`,
      );
      expect(row.extended).toBe(true);
      expect(await harness.run(() => claimBackgroundLease('node', 'mqtt'))).toBeNull();
      await expireLease();
      expect(await harness.run(() => renewBackgroundLease(mqtt))).toBe(false);
      const next = (await harness.run(() => claimBackgroundLease('node', 'mqtt')))!;
      expect(next.generation).toBe(mqtt.generation + 1);
      expect(await harness.run(() => renewBackgroundLease(mqtt))).toBe(false);
      expect(await harness.run(() => renewBackgroundLease(next))).toBe(true);
    });

    it('rejects stale owner writes after DB-time expiry and reclaim', async () => {
      const first = (await harness.run(() => claimBackgroundLease('worker')))!;
      await expireLease();
      const second = (await harness.run(() => claimBackgroundLease('node')))!;
      await expect(
        harness.run(() =>
          withBackgroundLease(first, () =>
            withPostgresTransaction(
              (db) =>
                db.execute(
                  sql`INSERT INTO system_cron_job(job_key,name,cron_expression,status,run_count,creator_id) VALUES ('stale','Fixture','* * * * *',true,0,1)`,
                ),
              { write: true },
            ),
          ),
        ),
      ).rejects.toBeInstanceOf(BackgroundLeaseLostError);
      expect(
        (
          await harness.query<{ count: string }>(
            sql`SELECT count(*)::text AS count FROM system_cron_job`,
          )
        )[0].count,
      ).toBe('0');
      expect(await harness.run(() => renewBackgroundLease(first))).toBe(false);
      expect(await harness.run(() => renewBackgroundLease(second))).toBe(true);
    });

    it('bounds renewal by its database deadline', async () => {
      const lease = (await harness.run(() => claimBackgroundLease('worker')))!;
      await harness.query(
        sql`UPDATE one_gate_background_lease SET deadline_at_utc = floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint + 10000`,
        true,
      );
      expect(await harness.run(() => renewBackgroundLease(lease))).toBe(true);
      expect(
        (
          await harness.query<{ bounded: boolean }>(
            sql`SELECT expires_at_utc <= deadline_at_utc AS bounded FROM one_gate_background_lease`,
          )
        )[0].bounded,
      ).toBe(true);
      await harness.query(sql`UPDATE one_gate_background_lease SET deadline_at_utc = 0`, true);
      expect(await harness.run(() => renewBackgroundLease(lease))).toBe(false);
    });

    it('leaves background tables untouched when the runtime is not selected', async () => {
      let called = false;
      expect(
        await harness.run(() =>
          runOwnedMaintenance('node', async () => {
            called = true;
          }),
        ),
      ).toBe(false);
      expect(called).toBe(false);
      expect(
        (
          await harness.query<{ count: string }>(
            sql`SELECT count(*)::text AS count FROM one_gate_background_lease`,
          )
        )[0].count,
      ).toBe('0');
    });

    it('records known completion once and skips replay of the same occurrence', async () => {
      const job = await seedJob();
      let calls = 0;
      jobsRegistry.fixture = async () => {
        calls++;
      };
      await harness.run(() => runOwnedMaintenance('worker', runPendingJobs));
      await harness.query(
        sql`UPDATE system_cron_job SET next_run_time_utc = ${job.nextRunTimeUtc} WHERE id = ${job.id}`,
        true,
      );
      await harness.run(() => runOwnedMaintenance('worker', runPendingJobs));
      expect(calls).toBe(1);
      expect(
        (
          await harness.query<{ status: string }>(sql`SELECT status FROM one_gate_job_execution`)
        ).map((row) => row.status),
      ).toEqual(['succeeded']);
      expect(
        (
          await harness.query<{ count: string }>(
            sql`SELECT count(*)::text AS count FROM system_cron_job_log`,
          )
        )[0].count,
      ).toBe('1');
    });

    it('marks abandoned external work unknown without dispatching it again', async () => {
      const job = await seedJob();
      const old = (await harness.run(() => claimBackgroundLease('worker')))!;
      await harness.run(() =>
        withBackgroundLease(old, () => claimCronOccurrence(job, Date.now(), Date.now() + 60000)),
      );
      await expireLease();
      let calls = 0;
      jobsRegistry.fixture = async () => {
        calls++;
      };
      await harness.run(() => runOwnedMaintenance('worker', runPendingJobs));
      expect(calls).toBe(0);
      const rows = await harness.query<{ status: string; result_code: string }>(
        sql`SELECT status,result_code FROM one_gate_job_execution`,
      );
      expect(rows).toEqual([{ status: 'unknown', result_code: 'EXECUTOR_LEASE_LOST' }]);
    });

    it('rolls back the occurrence completion when its log write fails', async () => {
      const job = await seedJob();
      const lease = (await harness.run(() => claimBackgroundLease('worker')))!;
      const id = (await harness.run(() =>
        withBackgroundLease(lease, () => claimCronOccurrence(job, Date.now(), Date.now() + 60000)),
      ))!;
      await expect(
        harness.run(() =>
          withBackgroundLease(lease, () =>
            finishCronOccurrence(id, {
              jobId: job.id,
              status: true,
              startTimeUtc: 1,
              endTimeUtc: 2,
              durationMs: Number.NaN,
            }),
          ),
        ),
      ).rejects.toThrow();
      expect(
        (await harness.query<{ status: string }>(sql`SELECT status FROM one_gate_job_execution`))[0]
          .status,
      ).toBe('running');
      await expireLease();
      await harness.run(() => runOwnedMaintenance('worker', markAbandonedOccurrences));
      expect(
        (await harness.query<{ status: string }>(sql`SELECT status FROM one_gate_job_execution`))[0]
          .status,
      ).toBe('unknown');
    });

    it('distinguishes trusted idempotent failures from unknown external outcomes', async () => {
      await seedJob();
      jobsRegistry.fixture = Object.assign(
        async () => {
          throw new Error('Synthetic retry-safe failure');
        },
        { retrySafe: true },
      );
      await harness.run(() => runOwnedMaintenance('worker', runPendingJobs));
      expect(
        await harness.query<{ status: string; result_code: string }>(
          sql`SELECT status,result_code FROM one_gate_job_execution`,
        ),
      ).toEqual([{ status: 'failed', result_code: 'IDEMPOTENT_RETRY_SAFE' }]);
    });

    it('checks the real PG guard and current marker for readiness', async () => {
      setEnv({
        PG_SCHEMA: harness.schema,
        JWT_SECRET: 'synthetic-signing-key',
        HODOR_AUTH_MASTER_KEY: Buffer.alloc(32, 1).toString('base64'),
        HODOR_TOTP_GATE_SECRET: 'A'.repeat(32),
        BACKPLANE_ORIGIN: 'https://backplane.example.com',
        BACKPLANE_TOKEN: 'synthetic-control-token-32-characters',
        VERSION: 'fixture',
        PG_CONTRACT_CHECKSUM: 'b'.repeat(64),
      });
      await harness.query(
        sql`CREATE TABLE _one_gate_pg_migrations (id text PRIMARY KEY,checksum text NOT NULL,contract_checksum text NOT NULL,applied_time_utc bigint NOT NULL)`,
        true,
      );
      await harness.query(
        sql`INSERT INTO _one_gate_pg_migrations VALUES (${READY_MIGRATION_ID}, ${'a'.repeat(64)}, ${'b'.repeat(64)}, 1)`,
        true,
      );
      const app = new Hono<AppBindings>().get('/readyz', readyzHandler);
      expect(
        (await harness.run(async () => app.request('https://example.com/readyz'))).status,
      ).toBe(200);
      await harness.query(sql`DELETE FROM _one_gate_pg_migrations`, true);
      expect(
        (await harness.run(async () => app.request('https://example.com/readyz'))).status,
      ).toBe(503);
    });
  },
);
