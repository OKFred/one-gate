import { getEnv } from '@hodor/core/utils/env';
import { isPostgresBackend } from '@hodor/core/db/postgresql/runtime';
import {
  BACKGROUND_LEASE_MS,
  BackgroundLeaseLostError,
  checkBackgroundLease,
  claimBackgroundLease,
  releaseBackgroundLease,
  renewBackgroundLease,
  withBackgroundLease,
  type BackgroundRuntime,
} from '@hodor/core/db/hybrid/lease';

/** Defaults to Worker ownership; both deployments must use the operator's same selection. */
export function desiredBackgroundRuntime(): BackgroundRuntime {
  const runtime = getEnv('BACKGROUND_EXECUTOR') || 'worker';
  if (runtime !== 'worker' && runtime !== 'node')
    throw new Error('BACKGROUND_EXECUTOR must be worker or node');
  return runtime;
}

export async function runOwnedMaintenance(
  runtime: BackgroundRuntime,
  operation: () => Promise<unknown>,
): Promise<boolean> {
  if (!isPostgresBackend()) {
    await operation();
    return true;
  }
  if (getEnv('ONE_GATE_MAINTENANCE') === '1') return false;
  if (desiredBackgroundRuntime() !== runtime) return false;
  const lease = await claimBackgroundLease(runtime);
  if (!lease) return false;
  let renewal: Promise<void> | undefined;
  let renewalFailure: unknown;
  const timer = setInterval(() => {
    if (renewal || renewalFailure) return;
    renewal = renewBackgroundLease(lease)
      .then((renewed) => {
        if (!renewed) throw new BackgroundLeaseLostError();
      })
      .catch((error: unknown) => {
        renewalFailure = error;
      })
      .finally(() => {
        renewal = undefined;
      });
  }, BACKGROUND_LEASE_MS / 3);
  try {
    await withBackgroundLease(lease, async () => {
      await operation();
      await checkBackgroundLease();
    });
  } finally {
    clearInterval(timer);
    await renewal;
    await releaseBackgroundLease(lease);
  }
  if (renewalFailure) throw renewalFailure;
  return true;
}
