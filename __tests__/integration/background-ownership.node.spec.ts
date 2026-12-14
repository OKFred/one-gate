import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  desiredBackgroundRuntime,
  runOwnedMaintenance,
} from '../../apps/api/src/background-ownership';

const fixture = vi.hoisted(() => ({
  executor: undefined as string | undefined,
  postgresql: true,
  maintenance: undefined as string | undefined,
  claim: vi.fn(),
  renew: vi.fn(),
  release: vi.fn(),
  fence: vi.fn(),
}));
vi.mock('@hodor/core/utils/env', () => ({
  getEnv: (key: string) =>
    key === 'BACKGROUND_EXECUTOR'
      ? fixture.executor
      : key === 'ONE_GATE_MAINTENANCE'
        ? fixture.maintenance
        : undefined,
}));
vi.mock('@hodor/core/db/postgresql/runtime', () => ({
  isPostgresBackend: () => fixture.postgresql,
}));
vi.mock('@hodor/core/db/hybrid/lease', () => ({
  BACKGROUND_LEASE_MS: 45_000,
  BackgroundLeaseLostError: class extends Error {},
  claimBackgroundLease: fixture.claim,
  renewBackgroundLease: fixture.renew,
  releaseBackgroundLease: fixture.release,
  checkBackgroundLease: fixture.fence,
  withBackgroundLease: async (_lease: unknown, operation: () => Promise<unknown>) => operation(),
}));

beforeEach(() => {
  vi.useFakeTimers();
  fixture.executor = undefined;
  fixture.postgresql = true;
  fixture.maintenance = undefined;
  fixture.claim.mockReset().mockResolvedValue({
    leaseKey: 'maintenance',
    owner: 'fixture-owner',
    generation: 1,
  });
  fixture.renew.mockReset().mockResolvedValue(true);
  fixture.release.mockReset().mockResolvedValue(undefined);
  fixture.fence.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('background ownership lifecycle', () => {
  it('defaults to Worker ownership and leaves Node HTTP work untouched', async () => {
    const operation = vi.fn();
    expect(desiredBackgroundRuntime()).toBe('worker');
    expect(await runOwnedMaintenance('node', operation)).toBe(false);
    expect(operation).not.toHaveBeenCalled();
    expect(fixture.claim).not.toHaveBeenCalled();
  });
  it('accepts explicit private Node takeover and rejects invalid selection', async () => {
    fixture.executor = 'node';
    const operation = vi.fn();
    expect(await runOwnedMaintenance('node', operation)).toBe(true);
    expect(fixture.claim).toHaveBeenCalledWith('node');
    fixture.executor = 'both';
    expect(() => desiredBackgroundRuntime()).toThrow();
  });
  it('does not run when another owner holds the lease', async () => {
    fixture.claim.mockResolvedValueOnce(null);
    const operation = vi.fn();
    expect(await runOwnedMaintenance('worker', operation)).toBe(false);
    expect(operation).not.toHaveBeenCalled();
  });
  it('does not claim during maintenance freeze', async () => {
    fixture.maintenance = '1';
    const operation = vi.fn();
    expect(await runOwnedMaintenance('worker', operation)).toBe(false);
    expect(fixture.claim).not.toHaveBeenCalled();
    expect(operation).not.toHaveBeenCalled();
  });
  it('renews during long work and clears the timer on completion', async () => {
    const running = runOwnedMaintenance(
      'worker',
      () => new Promise((resolve) => setTimeout(resolve, 20_000)),
    );
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(running).resolves.toBe(true);
    expect(fixture.renew).toHaveBeenCalledTimes(1);
    expect(fixture.release).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('awaits an in-flight renewal before releasing the request-scoped database', async () => {
    let finishRenewal: (value: boolean) => void = () => {};
    fixture.renew.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          finishRenewal = resolve;
        }),
    );
    const running = runOwnedMaintenance(
      'worker',
      () => new Promise((resolve) => setTimeout(resolve, 16_000)),
    );
    await vi.advanceTimersByTimeAsync(16_000);
    expect(fixture.release).not.toHaveBeenCalled();
    finishRenewal(true);
    await expect(running).resolves.toBe(true);
    expect(fixture.release).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('cleans up after an operation failure', async () => {
    const error = new Error('fixture operation failed');
    await expect(
      runOwnedMaintenance('worker', async () => {
        throw error;
      }),
    ).rejects.toBe(error);
    expect(fixture.release).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('rejects if the final in-flight renewal fails after the operation finishes', async () => {
    let finishRenewal: (value: boolean) => void = () => {};
    fixture.renew.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          finishRenewal = resolve;
        }),
    );
    const running = runOwnedMaintenance(
      'worker',
      () => new Promise((resolve) => setTimeout(resolve, 16_000)),
    );
    await vi.advanceTimersByTimeAsync(16_000);
    const assertion = expect(running).rejects.toThrow();
    finishRenewal(false);
    await assertion;
    expect(fixture.release).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
