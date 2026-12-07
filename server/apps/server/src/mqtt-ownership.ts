import { getEnv } from "@hodor/core/utils/env";
import { withPostgresTransaction } from "@hodor/core/db/postgresql/runtime";
import {
  BackgroundLeaseLostError,
  BACKGROUND_LEASE_MS,
  checkBackgroundLease,
  claimBackgroundLease,
  releaseBackgroundLease,
  renewBackgroundLease,
  withBackgroundLease,
  type BackgroundLease,
} from "@hodor/core/db/hybrid/lease";
import {
  startMqttEventListener,
  stopMqttEventListener,
  type MqttOperationRunner,
} from "@hodor/admin/mqtt/listener";
import { desiredBackgroundRuntime } from "./background-ownership";

interface ScopedDatabase {
  run<T>(operation: () => Promise<T>): Promise<T>;
}
export interface MqttOwnershipController {
  stop(): Promise<void>;
}

function selected(): boolean {
  return (
    getEnv("ONE_GATE_MAINTENANCE") !== "1" &&
    desiredBackgroundRuntime() === "node"
  );
}

/** Each callback opens its own PG scope; reconnecting only reclaims the broker's persistent session. */
export async function startOwnedMqttListener(
  database: ScopedDatabase
): Promise<MqttOwnershipController> {
  if (!selected()) return { stop: async () => {} };
  let stopped = false;
  let lost = false;
  let lease: BackgroundLease | undefined;
  let ticking: Promise<void> | undefined;
  const pending = new Set<Promise<unknown>>();

  async function retire() {
    const previous = lease;
    lease = undefined;
    lost = false;
    await stopMqttEventListener();
    await Promise.allSettled([...pending]);
    if (previous) await database.run(() => releaseBackgroundLease(previous));
  }

  async function work() {
    if (stopped || !selected()) {
      await retire();
      return;
    }
    if (lease && !lost) {
      if (await database.run(() => renewBackgroundLease(lease!))) return;
    }
    if (lease) await retire();
    if (stopped || !selected()) return;
    const claimed = await database.run(() =>
      claimBackgroundLease("node", "mqtt")
    );
    if (!claimed) return;
    lease = claimed;
    const runOperation: MqttOperationRunner = async (operation) => {
      if (stopped || !selected() || lease !== claimed || lost)
        throw new BackgroundLeaseLostError();
      const operationTask = database.run(() =>
        withBackgroundLease(claimed, () =>
          withPostgresTransaction(
            async () => {
              await checkBackgroundLease();
              const result = await operation();
              await checkBackgroundLease();
              return result;
            },
            { write: true }
          )
        )
      );
      pending.add(operationTask);
      try {
        return await operationTask;
      } catch (error) {
        lost = true;
        throw error;
      } finally {
        pending.delete(operationTask);
        if (lost) await stopMqttEventListener();
      }
    };
    if (!(await startMqttEventListener({ runOperation })) || stopped)
      await retire();
  }

  function tick(): Promise<void> {
    if (ticking) return ticking;
    ticking = work()
      .catch(async () => {
        try {
          await retire();
        } catch {
          /* The next claim remains database fenced. */
        }
        console.error(
          JSON.stringify({ event: "mqtt.ownership.failed", level: "error" })
        );
      })
      .finally(() => {
        ticking = undefined;
      });
    return ticking;
  }
  const timer = setInterval(() => {
    void tick();
  }, BACKGROUND_LEASE_MS / 3);
  await tick();
  return {
    async stop() {
      if (stopped) {
        await ticking;
        return;
      }
      stopped = true;
      clearInterval(timer);
      await stopMqttEventListener();
      await ticking;
      await retire();
    },
  };
}
