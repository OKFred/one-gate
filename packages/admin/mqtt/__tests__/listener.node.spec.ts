import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startMqttEventListener, stopMqttEventListener } from '../listener';
import type { MqttOperationRunner } from '../listener';
import type { MqttClient } from 'mqtt';
import { DeviceApplicationError } from '../../mobile/device/application/error';
import { setEnv } from '@hodor/core/utils/env';

const fixture = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => void>(),
  connect: vi.fn(),
  credentials: vi.fn(),
  end: vi.fn(),
  cleanup: vi.fn(),
  timeout: vi.fn(),
  presence: vi.fn(),
  subscribe: vi.fn(),
  client: undefined as { handleMessage: MqttClient['handleMessage'] } | undefined,
}));
vi.mock('mqtt', () => ({ default: { connect: fixture.connect } }));
vi.mock('../service.js', () => ({ getActiveCredentials: fixture.credentials }));
vi.mock('../../mobile/bootstrap.js', () => ({
  initializeMobileTaskResultHandlers: () => {},
}));
vi.mock('../../mobile/async-task/facade.js', () => ({
  processIncomingDeviceTaskResult: async () => {},
  timeoutExpiredDeviceTasks: fixture.timeout,
}));
vi.mock('../../mobile/client-deployment/facade.js', () => ({
  processIncomingDeploymentEvent: async () => {},
  timeoutExpiredClientDeployments: fixture.timeout,
}));
vi.mock('../../mobile/device-ops/facade.js', () => ({
  cleanupDeviceOpsAudits: fixture.cleanup,
  expireDeviceOpsSessions: fixture.timeout,
  processDeviceOpsSessionEvent: async () => {},
}));
vi.mock('../../mobile/device/facade.js', () => ({
  cleanupExpiredDeviceEvents: fixture.cleanup,
  markTimedOutDevicesOffline: fixture.timeout,
  getDeviceLogLabel: async () => 'fixture-label',
  processDeviceEvent: async () => {},
  processDeviceInfo: async () => {},
  processDevicePresence: fixture.presence,
}));
vi.mock('../../mobile/network-routing/facade.js', () => ({
  processNetworkRoutingStatus: async () => {},
}));

beforeEach(() => {
  vi.useFakeTimers();
  fixture.handlers.clear();
  fixture.end.mockReset().mockResolvedValue(undefined);
  fixture.cleanup.mockReset().mockResolvedValue(0);
  fixture.timeout.mockReset().mockResolvedValue(0);
  fixture.presence.mockReset().mockResolvedValue(undefined);
  fixture.subscribe.mockReset();
  fixture.credentials.mockReset();
  fixture.credentials.mockResolvedValue({
    brokerUrl: 'mqtt://broker.example.com',
    clientId: 'fixture',
    username: 'fixture',
    password: 'synthetic-password',
  });
  const client = {
    handleMessage: ((_packet, done) => done()) as MqttClient['handleMessage'],
    on: (name: string, callback: (...args: unknown[]) => void) => {
      fixture.handlers.set(name, callback);
      return client;
    },
    subscribe: fixture.subscribe,
    removeAllListeners: (name: string) => {
      fixture.handlers.delete(name);
    },
    endAsync: fixture.end,
  };
  fixture.client = client;
  fixture.connect.mockReset().mockReturnValue(client);
});
afterEach(async () => {
  await stopMqttEventListener();
  setEnv({ ONE_GATE_PROFILE: undefined, ONE_GATE_DEVICE_IDS: undefined });
  vi.useRealTimers();
});

describe('MQTT listener operation scopes', () => {
  function presencePacket() {
    return {
      cmd: 'publish' as const,
      qos: 1 as const,
      dup: false,
      retain: false,
      topic: 'autojs6/v2/devices/fixture/presence',
      payload: Buffer.from(
        JSON.stringify({
          protocolVersion: 2,
          deviceId: 'fixture',
          status: 'ONLINE',
          timestamp: 123,
        }),
      ),
    };
  }
  it('isolates durable sessions and rejects old subscriptions even on reconnect', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      setEnv({ ONE_GATE_PROFILE: 'personal', ONE_GATE_DEVICE_IDS: 'fixture, fixture' });
      expect(await startMqttEventListener()).toBe(true);
      fixture.handlers.get('connect')!();
      const id = fixture.connect.mock.calls[0][1].clientId;
      expect(id).toContain('_personal_');
      const topics = fixture.subscribe.mock.calls[0][0] as string[];
      expect(topics).toHaveLength(7);
      expect(topics.every((topic) => topic.includes('/devices/fixture/'))).toBe(true);
      expect(topics).toContain('autojs6/deploy/v1/devices/fixture/events');
      expect(topics).toContain('autojs6/ops/v1/devices/fixture/events');
      expect(topics).toContain('autojs6/v2/devices/fixture/network-routing/status');
      const accepted = vi.fn();
      fixture.client!.handleMessage(presencePacket(), accepted);
      await vi.waitFor(() => expect(accepted).toHaveBeenCalledExactlyOnceWith());
      expect(fixture.presence).toHaveBeenCalledTimes(1);
      await stopMqttEventListener();
      setEnv({ ONE_GATE_DEVICE_IDS: 'next' });
      await startMqttEventListener();
      expect(fixture.connect.mock.calls[1][1].clientId).not.toBe(id);
      await stopMqttEventListener();
      setEnv({ ONE_GATE_PROFILE: 'business', ONE_GATE_DEVICE_IDS: 'work' });
      await startMqttEventListener();
      fixture.handlers.get('connect')!();
      fixture.handlers.get('connect')!();
      expect(fixture.connect.mock.calls[2][1].clientId).toContain('_business_');
      for (const call of fixture.subscribe.mock.calls.slice(1)) {
        expect(call[0]).not.toContain('autojs6/v2/devices/fixture/presence');
      }
      const stale = vi.fn();
      fixture.client!.handleMessage(presencePacket(), stale);
      expect(stale).toHaveBeenCalledExactlyOnceWith();
      const mismatch = vi.fn();
      fixture.client!.handleMessage(
        {
          ...presencePacket(),
          topic: 'autojs6/v2/devices/work/presence',
        },
        mismatch,
      );
      await vi.waitFor(() => expect(mismatch).toHaveBeenCalledExactlyOnceWith());
      expect(fixture.presence).toHaveBeenCalledTimes(1);
    } finally {
      error.mockRestore();
      log.mockRestore();
    }
  });
  it('does not connect or retrieve credentials for a profile with no registered devices', async () => {
    setEnv({ ONE_GATE_PROFILE: 'business', ONE_GATE_DEVICE_IDS: '' });
    expect(await startMqttEventListener()).toBe(true);
    expect(fixture.credentials).not.toHaveBeenCalled();
    expect(fixture.connect).not.toHaveBeenCalled();
  });
  it('acknowledges permanent domain rejection and continues with the next message', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    fixture.presence.mockRejectedValueOnce(new DeviceApplicationError('private-domain-detail'));
    try {
      await startMqttEventListener();
      const rejected = vi.fn();
      fixture.client!.handleMessage(presencePacket(), rejected);
      await vi.waitFor(() => expect(rejected).toHaveBeenCalledExactlyOnceWith());
      const next = vi.fn();
      fixture.client!.handleMessage(presencePacket(), next);
      await vi.waitFor(() => expect(next).toHaveBeenCalledExactlyOnceWith());
      expect(fixture.presence).toHaveBeenCalledTimes(2);
      expect(fixture.end).not.toHaveBeenCalled();
      expect(JSON.stringify(error.mock.calls)).not.toContain('private-domain-detail');
    } finally {
      error.mockRestore();
    }
  });
  it('does not acknowledge infrastructure failure inside a valid message', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    fixture.presence.mockRejectedValueOnce(new Error('private-infrastructure-detail'));
    try {
      await startMqttEventListener();
      const done = vi.fn();
      fixture.client!.handleMessage(presencePacket(), done);
      await vi.waitFor(() =>
        expect(done).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ message: 'MQTT_MESSAGE_PROCESSING_FAILED' }),
        ),
      );
      expect(fixture.end).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(error.mock.calls)).not.toContain('private-infrastructure-detail');
    } finally {
      error.mockRestore();
    }
  });
  it('wraps credentials, message handling, scanners and initial cleanup', async () => {
    const run: MqttOperationRunner = vi.fn(async (operation) => operation());
    expect(await startMqttEventListener({ runOperation: run })).toBe(true);
    expect(run).toHaveBeenCalledTimes(3);
    const done = vi.fn();
    fixture.client!.handleMessage(
      {
        cmd: 'publish',
        qos: 1,
        dup: false,
        retain: false,
        topic: 'fixture/unsupported',
        payload: Buffer.from('{}'),
      },
      done,
    );
    await vi.waitFor(() => expect(done).toHaveBeenCalledExactlyOnceWith());
    expect(run).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(60000);
    expect(run).toHaveBeenCalledTimes(5);
    await stopMqttEventListener();
    await stopMqttEventListener();
    expect(fixture.end).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('keeps the default runner and makes repeated stop safe', async () => {
    expect(await startMqttEventListener()).toBe(true);
    await Promise.all([stopMqttEventListener(), stopMqttEventListener()]);
    expect(fixture.end).toHaveBeenCalledTimes(1);
  });
  it('rejects buffered delivery after its connection is retired', async () => {
    const run: MqttOperationRunner = vi.fn(async (operation) => operation());
    await startMqttEventListener({ runOperation: run });
    const receive = fixture.client!.handleMessage;
    await stopMqttEventListener();
    const done = vi.fn();
    receive(
      {
        cmd: 'publish',
        qos: 1,
        dup: false,
        retain: false,
        topic: 'fixture/unsupported',
        payload: Buffer.from('{}'),
      },
      done,
    );
    expect(done).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: 'MQTT_LISTENER_RETIRED' }),
    );
    expect(run).toHaveBeenCalledTimes(3);
  });
  it('withholds acknowledgement until scoped processing completes', async () => {
    let entered: () => void = () => {};
    let finish: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let calls = 0;
    const run: MqttOperationRunner = async (operation) => {
      if (++calls === 4) {
        entered();
        await gate;
      }
      return operation();
    };
    await startMqttEventListener({ runOperation: run });
    const done = vi.fn();
    fixture.client!.handleMessage(
      {
        cmd: 'publish',
        qos: 1,
        dup: false,
        retain: false,
        topic: 'fixture/unsupported',
        payload: Buffer.from('{}'),
      },
      done,
    );
    await started;
    expect(done).not.toHaveBeenCalled();
    finish();
    await vi.waitFor(() => expect(done).toHaveBeenCalledExactlyOnceWith());
    expect(fixture.handlers.has('message')).toBe(false);
  });
  it('returns a sanitized error without ACK and retires after a scope failure', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    let calls = 0;
    const run: MqttOperationRunner = async (operation) => {
      if (++calls === 4) throw new Error('private-db-detail');
      return operation();
    };
    try {
      await startMqttEventListener({ runOperation: run });
      const done = vi.fn();
      fixture.client!.handleMessage(
        {
          cmd: 'publish',
          qos: 1,
          dup: false,
          retain: false,
          topic: 'fixture/unsupported',
          payload: Buffer.from('{}'),
        },
        done,
      );
      await vi.waitFor(() =>
        expect(done).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ message: 'MQTT_MESSAGE_PROCESSING_FAILED' }),
        ),
      );
      expect(fixture.end).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(error.mock.calls)).not.toContain('private-db-detail');
    } finally {
      error.mockRestore();
    }
  });
  it.each(['not-json', '{}'])(
    'acknowledges malformed payloads without replaying them: %s',
    async (payload) => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        await startMqttEventListener();
        const done = vi.fn();
        fixture.client!.handleMessage(
          {
            cmd: 'publish',
            qos: 1,
            dup: false,
            retain: false,
            topic: 'autojs6/v2/devices/fixture/results',
            payload: Buffer.from(payload),
          },
          done,
        );
        await vi.waitFor(() => expect(done).toHaveBeenCalledExactlyOnceWith());
        expect(fixture.end).not.toHaveBeenCalled();
      } finally {
        error.mockRestore();
      }
    },
  );
  it('does not reconnect after stop overtakes credential loading', async () => {
    let finish: (value: unknown) => void = () => {};
    fixture.credentials.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const starting = startMqttEventListener();
    await Promise.resolve();
    await Promise.resolve();
    await stopMqttEventListener();
    finish({
      brokerUrl: 'mqtt://broker.example.com',
      clientId: 'fixture',
      username: 'fixture',
      password: 'synthetic-password',
    });
    expect(await starting).toBe(false);
    expect(fixture.connect).not.toHaveBeenCalled();
  });
  it('skips maintenance in scheduler mode across messages and restarts', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const run: MqttOperationRunner = vi.fn(async (operation) => operation());
    const schedulerMode = { runOperation: run, maintenance: 'scheduler' as const };
    const listenerMode = { runOperation: run, maintenance: 'listener' as const };
    try {
      expect(await startMqttEventListener(schedulerMode)).toBe(true);
      expect(run).toHaveBeenCalledTimes(1);
      expect(fixture.cleanup).not.toHaveBeenCalled();
      expect(fixture.timeout).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);

      fixture.handlers.get('connect')!();
      expect(fixture.subscribe).toHaveBeenCalledTimes(1);
      const ack = vi.fn();
      fixture.client!.handleMessage(presencePacket(), ack);
      await vi.waitFor(() => expect(ack).toHaveBeenCalledExactlyOnceWith());
      expect(fixture.presence).toHaveBeenCalledTimes(1);
      expect(run).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
      expect(fixture.cleanup).not.toHaveBeenCalled();
      expect(fixture.timeout).not.toHaveBeenCalled();

      await stopMqttEventListener();
      expect(fixture.end).toHaveBeenCalledTimes(1);

      expect(await startMqttEventListener(listenerMode)).toBe(true);
      expect(fixture.cleanup).toHaveBeenCalledTimes(2);
      expect(vi.getTimerCount()).toBe(2);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fixture.timeout).toHaveBeenCalledTimes(4);

      await stopMqttEventListener();
      expect(await startMqttEventListener(schedulerMode)).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
      expect(fixture.cleanup).toHaveBeenCalledTimes(2);
      const nextAck = vi.fn();
      fixture.client!.handleMessage(presencePacket(), nextAck);
      await vi.waitFor(() => expect(nextAck).toHaveBeenCalledExactlyOnceWith());
      expect(fixture.presence).toHaveBeenCalledTimes(2);
    } finally {
      log.mockRestore();
    }
  });
});
