import { setEnv } from '@hodor/core/utils/env.js';
import { allowedDeviceIds } from '@hodor/admin/mobile/common/device-scope.js';
import { isPersonalRuntime } from './deployment-profile.js';

export interface WorkerProfileBindings {
  readonly DATABASE_BACKEND?: string;
  readonly PG_SCHEMA?: string;
  readonly ONE_GATE_PROFILE?: string;
  readonly ONE_GATE_DEVICE_IDS?: string;
}

/** Validate every cloud entry point before opening a database, forwarding or scheduling work. */
export function bindWorkerEnvironment(env: WorkerProfileBindings): readonly string[] | undefined {
  // setEnv merges updates. Replace optional scope keys even when a binding is absent.
  setEnv({
    ...env,
    PG_SCHEMA: env.PG_SCHEMA,
    ONE_GATE_PROFILE: env.ONE_GATE_PROFILE,
    ONE_GATE_DEVICE_IDS: env.ONE_GATE_DEVICE_IDS,
  });
  isPersonalRuntime('worker', env.DATABASE_BACKEND === 'postgresql');
  return allowedDeviceIds();
}
