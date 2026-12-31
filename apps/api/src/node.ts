import createApp from './index.js';
import { readFileSync } from 'node:fs';
import { getEnv, setEnv } from '@hodor/core/utils/env.js';
import cron from 'node-cron';
import { runMaintenance } from './maintenance.js';
import { runOwnedMaintenance } from './background-ownership.js';
import { startMqttEventListener, stopMqttEventListener } from '@hodor/admin/mqtt/listener.js';
import { startOwnedMqttListener } from './mqtt-ownership.js';
import { isPersonalRuntime, validatedDeviceIds } from './deployment-profile.js';
import { attachLocalMobileOps } from './mobile-ops-node.js';
import { bindNodeServer, resolveNodeListenConfig } from './node-listen.js';
import { isPostgresBackend } from '@hodor/core/db/postgresql/runtime.js';
import { createNodePostgresRuntime } from '@hodor/core/db/postgresql/drivers.js';
import {
  InMemoryTotpAttemptCoordinator,
  PostgresTotpAttemptCoordinator,
  HttpTotpAttemptCoordinator,
  createTotpGateCenter,
} from '@hodor/admin/system/auth/totp-gate/index.js';
import {
  createBackplaneClient,
  readBackplaneConfiguration,
} from '@hodor/core/runtime/backplane.js';

const totpCoordinator = new InMemoryTotpAttemptCoordinator();

/** 启动 Node HTTP、定时任务与 AutoJS6 MQTT 监听服务。 */
function main() {
  const postgresql = isPostgresBackend();
  const personal = isPersonalRuntime('node', postgresql);
  const deviceIds = personal ? validatedDeviceIds() : undefined;
  const connectionString = getEnv('DATABASE_URL');
  const caFile = getEnv('PG_SSL_CA_FILE');
  if (postgresql && !connectionString) throw new Error('DATABASE_URL is required for PostgreSQL');
  const backplaneConfiguration =
    postgresql && !personal
      ? readBackplaneConfiguration({
          BACKPLANE_ORIGIN: getEnv('BACKPLANE_ORIGIN'),
          BACKPLANE_TOKEN: getEnv('BACKPLANE_TOKEN'),
          APP_PUBLIC_ORIGIN: getEnv('APP_PUBLIC_ORIGIN'),
        })
      : undefined;
  if (postgresql && !personal && !backplaneConfiguration)
    throw new Error('Shared authentication coordinator is required');
  const listen = resolveNodeListenConfig({
    port: getEnv('PORT'),
    host: getEnv('HOST'),
  });
  const database =
    postgresql && connectionString
      ? createNodePostgresRuntime({
          connectionString,
          schema: getEnv('PG_SCHEMA') || 'one_gate',
          ca: caFile ? readFileSync(caFile, 'utf8') : undefined,
        })
      : undefined;
  const coordinator = personal
    ? new PostgresTotpAttemptCoordinator()
    : backplaneConfiguration
      ? new HttpTotpAttemptCoordinator(createBackplaneClient(backplaneConfiguration))
      : totpCoordinator;
  const app = createApp({
    resolveTotpGateCenter: () => createTotpGateCenter(coordinator),
  });
  void bindNodeServer(
    listen,
    database ? (request, env) => database.run(async () => app.fetch(request, env)) : app.fetch,
  ).then(startRuntime, (error: NodeJS.ErrnoException) => {
    process.exitCode = 1;
    console.error(
      JSON.stringify({
        event: 'server.listen_failed',
        runtime: 'node',
        code: error.code,
        level: 'error',
      }),
    );
    void database
      ?.close()
      .catch(() =>
        console.error(
          JSON.stringify({ event: 'runtime.shutdown_failed', runtime: 'node', level: 'error' }),
        ),
      );
  });

  function startRuntime({ server, url }: Awaited<ReturnType<typeof bindNodeServer>>) {
    console.log(`🚀 Server started: ${url}`);
    const operations = personal && database ? attachLocalMobileOps(server, database) : undefined;
    // A personal candidate may serve a scoped browser without competing with the
    // primary Node process for the broker subscription or scheduled maintenance.
    const apiOnly = personal && getEnv('ONE_GATE_PERSONAL_API_ONLY') === '1';
    if (!postgresql && !apiOnly) void startMqttEventListener({ maintenance: 'scheduler' });
    const mqtt =
      database && !apiOnly && deviceIds?.length !== 0
        ? startOwnedMqttListener(database)
        : undefined;
    void mqtt?.catch(() =>
      console.error(JSON.stringify({ event: 'mqtt.start_failed', level: 'error' })),
    );

    // 启动定时任务驱动 (每分钟扫描并执行一次)
    let maintenance: Promise<unknown> | undefined;
    const scheduler = cron.schedule('* * * * *', async () => {
      if (apiOnly || getEnv('ONE_GATE_MAINTENANCE') === '1' || maintenance) return;
      maintenance = (async () => {
        try {
          if (database) await database.run(() => runOwnedMaintenance('node', runMaintenance));
          else await runMaintenance();
        } catch {
          console.error(
            JSON.stringify({
              event: 'scheduler.failed',
              runtime: 'node',
              level: 'error',
            }),
          );
        }
      })();
      try {
        await maintenance;
      } finally {
        maintenance = undefined;
      }
    });
    let closing: Promise<void> | undefined;
    let consumerClosing: Promise<void> | undefined;
    const stopConsumer = () =>
      (consumerClosing ??= (async () => {
        await (await mqtt)?.stop();
        if (!database) await stopMqttEventListener();
      })());
    const closeResources = () =>
      (closing ??= (async () => {
        await scheduler.stop();
        const consumer = stopConsumer();
        await maintenance;
        try {
          await Promise.all([consumer, operations?.close()]);
        } finally {
          await database?.close();
        }
      })());
    server.on('close', () => {
      void closeResources().catch(() =>
        console.error(
          JSON.stringify({
            event: 'runtime.shutdown_failed',
            runtime: 'node',
            level: 'error',
          }),
        ),
      );
    });
    for (const signal of ['SIGINT', 'SIGTERM'] as const)
      process.once(signal, () => {
        setEnv({ ONE_GATE_MAINTENANCE: '1' });
        void scheduler.stop();
        void stopConsumer().catch(() =>
          console.error(JSON.stringify({ event: 'mqtt.stop_failed', level: 'error' })),
        );
        if (operations) {
          void operations
            .close()
            .catch(() =>
              console.error(JSON.stringify({ event: 'mobile_ops.stop_failed', level: 'error' })),
            )
            .finally(() => server.close());
        } else server.close();
      });
  }
}
main();
