import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startOwnedMqttListener } from '../../apps/api/src/mqtt-ownership';
import type { MqttOperationRunner } from '@hodor/admin/mqtt/listener';

const fixture = vi.hoisted(() => ({
  env: {} as Record<string, string>,
  claim: vi.fn(),
  renew: vi.fn(),
  release: vi.fn(),
  fence: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  runner: undefined as MqttOperationRunner | undefined,
  transaction: vi.fn(),
}));
vi.mock('@hodor/core/db/postgresql/runtime', () => ({
  withPostgresTransaction: fixture.transaction,
}));
vi.mock('@hodor/core/utils/env', () => ({
  getEnv: (key: string) => fixture.env[key],
}));
vi.mock('@hodor/admin/mqtt/listener', () => ({
  startMqttEventListener: fixture.start,
  stopMqttEventListener: fixture.stop,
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
const database = { run: async <T>(operation: () => Promise<T>) => operation() };

beforeEach(() => {
  vi.useFakeTimers();
  fixture.env = { BACKGROUND_EXECUTOR: 'node' };
  fixture.runner = undefined;
  fixture.transaction
    .mockReset()
    .mockImplementation(async (operation: () => Promise<unknown>) => operation());
  let generation = 0;
  fixture.claim.mockReset();
  fixture.claim.mockImplementation(async () => ({
    leaseKey: 'mqtt',
    owner: `fixture-${++generation}`,
    generation,
  }));
  fixture.renew.mockReset().mockResolvedValue(true);
  fixture.release.mockReset().mockResolvedValue(undefined);
  fixture.fence.mockReset().mockResolvedValue(undefined);
  fixture.start
    .mockReset()
    .mockImplementation(async (options: { runOperation: MqttOperationRunner }) => {
      fixture.runner = options.runOperation;
      return true;
    });
  fixture.stop.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('Node MQTT ownership', () => {
  it.each([
    {},
    { BACKGROUND_EXECUTOR: 'worker' },
    { BACKGROUND_EXECUTOR: 'node', ONE_GATE_MAINTENANCE: '1' },
  ])('does not connect outside explicit Node ownership', async (env) => {
    fixture.env = env;
    const controller = await startOwnedMqttListener(database);
    expect(fixture.claim).not.toHaveBeenCalled();
    expect(fixture.start).not.toHaveBeenCalled();
    await controller.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('uses its fixed MQTT key and a fresh scoped runner for every callback', async () => {
    let runs = 0;
    const run: MqttOperationRunner = async (operation) => {
      runs++;
      return operation();
    };
    const controller = await startOwnedMqttListener({ run });
    expect(fixture.claim).toHaveBeenCalledWith('node', 'mqtt');
    const expectedOptions = { runOperation: fixture.runner, maintenance: 'scheduler' };
    expect(fixture.start).toHaveBeenCalledExactlyOnceWith(expectedOptions);
    expect(await fixture.runner!(async () => 'first')).toBe('first');
    expect(await fixture.runner!(async () => 'second')).toBe('second');
    expect(runs).toBe(3);
    expect(fixture.fence).toHaveBeenCalledTimes(4);
    expect(fixture.transaction).toHaveBeenCalledTimes(2);
    expect(fixture.transaction).toHaveBeenLastCalledWith(expect.any(Function), {
      write: true,
    });
    await controller.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('disconnects and reclaims a fresh bounded lease when renewal expires', async () => {
    const controller = await startOwnedMqttListener(database);
    const oldRunner = fixture.runner!;
    fixture.renew.mockResolvedValueOnce(false);
    await vi.advanceTimersByTimeAsync(15000);
    expect(fixture.stop).toHaveBeenCalled();
    expect(fixture.claim).toHaveBeenCalledTimes(2);
    expect(fixture.start).toHaveBeenCalledTimes(2);
    const restartedOptions = { runOperation: fixture.runner, maintenance: 'scheduler' };
    expect(fixture.start).toHaveBeenLastCalledWith(restartedOptions);
    const operation = vi.fn();
    await expect(oldRunner(operation)).rejects.toThrow();
    expect(operation).not.toHaveBeenCalled();
    await controller.stop();
  });
  it('stops on maintenance and drains active callbacks before returning', async () => {
    const controller = await startOwnedMqttListener(database);
    let finish: () => void = () => {};
    const pending = fixture.runner!(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    await Promise.resolve();
    await Promise.resolve();
    fixture.env.ONE_GATE_MAINTENANCE = '1';
    const rejected = vi.fn();
    await expect(fixture.runner!(rejected)).rejects.toThrow();
    expect(rejected).not.toHaveBeenCalled();
    let stopped = false;
    const stopping = controller.stop().then(() => {
      stopped = true;
    });
    await Promise.resolve();
    expect(stopped).toBe(false);
    finish();
    await pending;
    await stopping;
    expect(stopped).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('waits for a busy owner without starting another connection', async () => {
    fixture.claim.mockResolvedValueOnce(null);
    const controller = await startOwnedMqttListener(database);
    expect(fixture.start).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(15000);
    expect(fixture.start).toHaveBeenCalledTimes(1);
    await controller.stop();
  });
  it('retires a failed database scope and reclaims instead of renewing a stopped listener', async () => {
    const controller = await startOwnedMqttListener(database);
    const oldRunner = fixture.runner!;
    await expect(
      oldRunner(async () => {
        throw new Error('database unavailable');
      }),
    ).rejects.toThrow('database unavailable');
    expect(fixture.stop).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(15000);
    expect(fixture.claim).toHaveBeenCalledTimes(2);
    expect(fixture.start).toHaveBeenCalledTimes(2);
    expect(fixture.renew).not.toHaveBeenCalled();
    await controller.stop();
  });
});
