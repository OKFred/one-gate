import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setEnv } from '@hodor/core/utils/env';
import { allowedDeviceIds, assertDeviceOwned } from '../../mobile/common/device-scope.js';
import { classifyDispatchFailure } from '../../mobile/common/dispatch-uow.js';
import { buildTaskCallbackUrl } from '../../mobile/async-task/interfaces/http/callback-url.js';
import { MqttDeviceTaskPublisher } from '../../mobile/async-task/infrastructure/mqtt-publisher.js';
import { publishApi, getCredentialsApi, publishDeviceManagementCommand } from '../service.js';
import { isEdgeWebSocketOnlyRuntime } from '../runtime.js';

const fixture = vi.hoisted(() => ({
  connect: vi.fn(),
  audit: vi.fn(),
  primary: vi.fn(),
  publishAsync: vi.fn(),
  end: vi.fn(),
}));
vi.mock('mqtt', () => ({ default: { connectAsync: fixture.connect } }));
vi.mock('../../base/sys_config/repository.js', () => ({
  findPrimaryByNamespace: fixture.primary,
}));
vi.mock('../../base/log/service.js', () => ({ default: { biz: { add: fixture.audit } } }));

const actor = { id: 42, userId: 42, username: 'test-operator' };
const callbackUrl = 'https://personal.example.test/api/v1/admin/mobile/async-task/callback';
const publisher = new MqttDeviceTaskPublisher();
const task = {
  protocolVersion: 2 as const,
  taskId: 'example-task',
  deviceId: 'private',
  scriptId: 'device.apps.list',
  scriptVersion: 1,
  params: { secret: 'never-in-audit' },
  timeoutMs: 1000,
  createdAt: 1000,
  expiresAt: 2000,
  traceId: 'synthetic-trace',
  priority: 'NORMAL' as const,
  preemptRunning: false,
  callbackUrl,
};
beforeEach(() => {
  vi.clearAllMocks();
  setEnv({
    ONE_GATE_PROFILE: 'personal',
    ONE_GATE_DEVICE_IDS: 'private',
    APP_PUBLIC_ORIGIN: 'https://personal.example.test',
    BASE_API_PATH: '/api/v1',
  });
  fixture.primary.mockResolvedValue({
    configValue: {
      protocol: 'mqtts',
      host: 'broker.example.test',
      port: 8883,
      username: 'test-owner',
      password: 'synthetic-only',
    },
  });
  fixture.connect.mockResolvedValue(fixture);
  fixture.audit.mockResolvedValue(undefined);
  fixture.publishAsync.mockResolvedValue(undefined);
});
afterEach(() => {
  setEnv({
    ONE_GATE_PROFILE: undefined,
    ONE_GATE_DEVICE_IDS: undefined,
    APP_PUBLIC_ORIGIN: undefined,
    BASE_API_PATH: undefined,
  });
});

describe('device scope at MQTT and callback boundaries', () => {
  it('uses exact IDs and refuses malformed or incomplete settings', () => {
    setEnv({ ONE_GATE_DEVICE_IDS: 'private, work-1, private' });
    expect(allowedDeviceIds()).toEqual(['private', 'work-1']);
    expect(() => assertDeviceOwned('privatE')).toThrow('PERMISSION_DENIED');
    for (const id of ['#', '+', 'test/other', 'private, +', 'work 1']) {
      setEnv({ ONE_GATE_DEVICE_IDS: id });
      expect(() => allowedDeviceIds()).toThrow('PERMISSION_DENIED');
    }
    setEnv({ ONE_GATE_PROFILE: undefined, ONE_GATE_DEVICE_IDS: 'private' });
    expect(() => assertDeviceOwned('private')).toThrow('PERMISSION_DENIED');
    setEnv({ ONE_GATE_PROFILE: 'personel' });
    expect(() => assertDeviceOwned('private')).toThrow('PERMISSION_DENIED');
    setEnv({ ONE_GATE_PROFILE: 'business', ONE_GATE_DEVICE_IDS: undefined });
    expect(() => assertDeviceOwned('private')).toThrow('PERMISSION_DENIED');
    setEnv({ ONE_GATE_PROFILE: undefined });
    expect(allowedDeviceIds()).toBeUndefined();
  });

  it('pins HTTPS callbacks for aliases, internal HTTP and untrusted request hosts', async () => {
    expect(buildTaskCallbackUrl('http://alias.test/other')).toBe(callbackUrl);
    await expect(
      publisher.publish({ ...task, callbackUrl: 'https://other.test' }, actor),
    ).rejects.toThrow('PERMISSION_DENIED');
    expect(fixture.primary).not.toHaveBeenCalled();
    for (const origin of [
      '',
      'http://local.test',
      'https://host.test/path',
      'https://user@host.test',
    ]) {
      setEnv({ APP_PUBLIC_ORIGIN: origin });
      expect(() => buildTaskCallbackUrl('https://old.test')).toThrow(
        'DEVICE_CALLBACK_ORIGIN_INVALID',
      );
    }
  });

  it('does not expose credentials or allow the generic publisher to address any device', async () => {
    await expect(getCredentialsApi.service()).rejects.toThrow('PERMISSION_DENIED');
    for (const topic of [
      'autojs6/v2/devices/private/tasks',
      'autojs6/deploy/v1/devices/work/commands',
      'autojs6/ops/v1/devices/private/commands',
      '$delayed/10/autojs6/v2/devices/private/tasks',
    ]) {
      await expect(publishApi.service({ topic, payload: '{}' })).rejects.toThrow(
        'PERMISSION_DENIED',
      );
    }
    expect(fixture.primary).not.toHaveBeenCalled();
    await publishApi.service({ topic: 'sensors/temperature', payload: '20' });
    expect(fixture.publishAsync).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['TASK_CANCEL', 'autojs6/v2/devices/private/task-control'],
    ['CLIENT_DEPLOYMENT_APPLY', 'autojs6/deploy/v1/devices/private/commands'],
    ['OPEN_SESSION', 'autojs6/ops/v1/devices/private/commands'],
  ])(
    'checks %s ownership, payload and topic before accessing the broker',
    async (commandType, topic) => {
      const command = {
        actor,
        sessionId: 'example',
        clientId: 'private',
        commandType,
        topic,
        payload: { deviceId: 'private', action: 'CANCEL' },
      };
      await expect(
        publishDeviceManagementCommand({ ...command, topic: topic.replace('private', 'work') }),
      ).rejects.toThrow('PERMISSION_DENIED');
      await expect(
        publishDeviceManagementCommand({
          ...command,
          payload: { ...command.payload, deviceId: 'work' },
        }),
      ).rejects.toThrow('PERMISSION_DENIED');
      expect(fixture.primary).not.toHaveBeenCalled();
      await publishDeviceManagementCommand(command);
      expect(fixture.publishAsync).toHaveBeenCalledTimes(1);
      setEnv({ ONE_GATE_PROFILE: 'business', ONE_GATE_DEVICE_IDS: 'work' });
      await expect(publishDeviceManagementCommand(command)).rejects.toThrow('PERMISSION_DENIED');
      expect(fixture.publishAsync).toHaveBeenCalledTimes(1);
    },
  );

  it('uses a single authenticated, non-retained write and redacts task data', async () => {
    await publisher.publish(task, actor);
    expect(fixture.publishAsync).toHaveBeenCalledExactlyOnceWith(
      'autojs6/v2/devices/private/tasks',
      JSON.stringify(task),
      { qos: 1, retain: false },
    );
    expect(fixture.connect.mock.calls[0][1]).toMatchObject({
      rejectUnauthorized: true,
      reconnectPeriod: 0,
    });
    expect(fixture.connect.mock.calls[0][0]).toBe(
      isEdgeWebSocketOnlyRuntime()
        ? 'wss://broker.example.test:8084/mqtt'
        : 'mqtts://broker.example.test:8883',
    );
    expect(JSON.stringify(fixture.audit.mock.calls)).not.toContain('never-in-audit');
    expect(fixture.audit.mock.calls[0][0].logValue).toMatchObject({
      clientId: 'private',
      deviceProfile: 'personal',
    });
    setEnv({ ONE_GATE_PROFILE: 'business', ONE_GATE_DEVICE_IDS: 'work' });
    await expect(publisher.publish(task, actor)).rejects.toThrow('PERMISSION_DENIED');
    expect(fixture.publishAsync).toHaveBeenCalledTimes(1);
  });

  it('keeps the task pending after a lost acknowledgement and never replays the command', async () => {
    fixture.publishAsync.mockRejectedValueOnce(new Error('acknowledgement lost'));
    const outcome = await publisher.publish(task, actor).catch((e: unknown) => e);
    expect(classifyDispatchFailure(outcome)).toBe('OUTCOME_UNKNOWN');
    expect(fixture.publishAsync).toHaveBeenCalledTimes(1);
    expect(fixture.end).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('refuses fallback MQTT accounts and insecure credentials', async () => {
    fixture.primary.mockResolvedValueOnce(null);
    await expect(publisher.publish(task, actor)).rejects.toThrow('MQTT_PRIMARY_CONFIG_REQUIRED');
    fixture.primary.mockResolvedValueOnce({
      configValue: { protocol: 'mqtt', username: 'sample', password: 'sample' },
    });
    await expect(publisher.publish(task, actor)).rejects.toThrow(
      'MQTT_SECURE_CREDENTIALS_REQUIRED',
    );
    expect(fixture.connect).not.toHaveBeenCalled();
  });
});
