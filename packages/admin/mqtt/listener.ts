import { EventEmitter } from 'events';
import { createHash } from 'node:crypto';
import type { MqttClient } from 'mqtt';
import { DeviceApplicationError } from '../mobile/device/application/error.js';

import {
  processIncomingDeviceTaskResult,
  timeoutExpiredDeviceTasks,
  type DeviceTaskResultPayload,
} from '../mobile/async-task/facade.js';
import {
  processIncomingDeploymentEvent,
  timeoutExpiredClientDeployments,
} from '../mobile/client-deployment/facade.js';
import { parseDeviceDeploymentEvent } from '../mobile/client-deployment/domain/deployment.js';
import {
  cleanupDeviceOpsAudits,
  expireDeviceOpsSessions,
  processDeviceOpsSessionEvent,
} from '../mobile/device-ops/facade.js';
import {
  cleanupExpiredDeviceEvents,
  getDeviceLogLabel,
  markTimedOutDevicesOffline,
  processDeviceEvent,
  processDeviceInfo,
  processDevicePresence,
  type DeviceEventInput,
  type DeviceInfoInput,
  type DevicePresenceInput,
} from '../mobile/device/facade.js';
import { getActiveCredentials } from './service.js';
import { resolveMqttConnect } from './runtime.js';
import { getEnv } from '@hodor/core/utils/env';
import { initializeMobileTaskResultHandlers } from '../mobile/bootstrap.js';
import { parseNetworkRoutingStatusEvent } from '../mobile/network-routing/domain.js';
import { processNetworkRoutingStatus } from '../mobile/network-routing/facade.js';
import { allowedDeviceIds, deviceProfile } from '../mobile/common/device-scope.js';
import { deviceTopics } from './device-topics.js';

/** 兼容旧订阅者的设备事件结构。 */
export interface DeviceEventPayload {
  clientId: string;
  type: string;
  timestamp: number;
  data: Record<string, unknown>;
}

/** 设备事件总线，供其他服务订阅非敏感事件摘要与 Presence。 */
export const deviceEventBus = new EventEmitter();

let mqttClient: MqttClient | null = null;
let started = false;
let timeoutScanner: ReturnType<typeof setInterval> | null = null;
let retentionScanner: ReturnType<typeof setInterval> | null = null;
let listenerGeneration = 0;
let stopping: Promise<void> | undefined;

export type MqttOperationRunner = <T>(operation: () => Promise<T>) => Promise<T>;
type MqttMaintenanceOwner = 'listener' | 'scheduler';

class InvalidMqttMessageError extends Error {}

function logMqttFailure(event: string): void {
  console.error(JSON.stringify({ event, level: 'error' }));
}

/** 为日志生成不可逆的短设备标签，避免记录真实设备标识。 */
async function deviceLogLabel(deviceId: string): Promise<string> {
  return getDeviceLogLabel(deviceId);
}

/** 判断 MQTT 解码值是否为普通对象。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 将未知 MQTT 载荷解析为 v2 任务结果。 */
function parseTaskResult(value: unknown): DeviceTaskResultPayload | null {
  if (!isRecord(value) || value.protocolVersion !== 2) return null;
  const requiredStrings = [
    'taskId',
    'deviceId',
    'scriptId',
    'status',
    'code',
    'message',
    'traceId',
  ] as const;
  if (requiredStrings.some((key) => typeof value[key] !== 'string')) {
    return null;
  }
  const status = value.status;
  if (
    status !== 'SUCCESS' &&
    status !== 'FAILURE' &&
    status !== 'TIMEOUT' &&
    status !== 'REJECTED' &&
    status !== 'CANCELLED'
  ) {
    return null;
  }
  const requiredNumbers = ['startedAt', 'finishedAt', 'durationMs'] as const;
  if (
    requiredNumbers.some((key) => typeof value[key] !== 'number' || !Number.isFinite(value[key]))
  ) {
    return null;
  }
  return {
    protocolVersion: 2,
    taskId: value.taskId as string,
    deviceId: value.deviceId as string,
    scriptId: value.scriptId as string,
    status,
    code: value.code as string,
    message: value.message as string,
    data: value.data ?? null,
    startedAt: value.startedAt as number,
    finishedAt: value.finishedAt as number,
    durationMs: value.durationMs as number,
    traceId: value.traceId as string,
  };
}

/** 解析最小 Presence。 */
function parsePresence(value: unknown): DevicePresenceInput | null {
  if (
    !isRecord(value) ||
    value.protocolVersion !== 2 ||
    typeof value.deviceId !== 'string' ||
    (value.status !== 'ONLINE' && value.status !== 'OFFLINE') ||
    typeof value.timestamp !== 'number'
  ) {
    return null;
  }
  return {
    protocolVersion: 2,
    deviceId: value.deviceId,
    status: value.status,
    timestamp: value.timestamp,
  };
}

/** 解析进程级设备信息。 */
function parseDeviceInfo(value: unknown): DeviceInfoInput | null {
  if (
    !isRecord(value) ||
    value.protocolVersion !== 2 ||
    typeof value.deviceId !== 'string' ||
    typeof value.timestamp !== 'number' ||
    typeof value.manufacturer !== 'string' ||
    typeof value.brand !== 'string' ||
    typeof value.model !== 'string' ||
    typeof value.androidVersion !== 'string' ||
    (typeof value.androidSdk !== 'number' && value.androidSdk !== null) ||
    typeof value.autojs6Version !== 'string' ||
    typeof value.clientVersion !== 'string' ||
    !isRecord(value.identifiers) ||
    !Array.isArray(value.identifiers.imeis) ||
    !value.identifiers.imeis.every((item) => typeof item === 'string') ||
    (value.identifiers.imeiStatus !== 'available' &&
      value.identifiers.imeiStatus !== 'unavailable') ||
    (typeof value.identifiers.serialNumber !== 'string' &&
      value.identifiers.serialNumber !== null) ||
    (value.identifiers.serialStatus !== 'available' &&
      value.identifiers.serialStatus !== 'unavailable') ||
    !isRecord(value.capabilities) ||
    !isRecord(value.reportedExtra)
  ) {
    return null;
  }
  return {
    protocolVersion: 2,
    deviceId: value.deviceId,
    timestamp: value.timestamp,
    manufacturer: value.manufacturer,
    brand: value.brand,
    model: value.model,
    androidVersion: value.androidVersion,
    androidSdk: value.androidSdk as number | null,
    autojs6Version: value.autojs6Version,
    clientVersion: value.clientVersion,
    identifiers: {
      imeis: value.identifiers.imeis,
      imeiStatus: value.identifiers.imeiStatus,
      serialNumber: value.identifiers.serialNumber as string | null,
      serialStatus: value.identifiers.serialStatus,
    },
    capabilities: value.capabilities,
    reportedExtra: value.reportedExtra,
  };
}

/** 解析带 eventId 的设备事件。 */
function parseDeviceEvent(value: unknown): DeviceEventInput | null {
  if (
    !isRecord(value) ||
    value.protocolVersion !== 2 ||
    typeof value.eventId !== 'string' ||
    typeof value.deviceId !== 'string' ||
    (value.type !== 'battery' &&
      value.type !== 'network' &&
      value.type !== 'sms' &&
      value.type !== 'notification') ||
    typeof value.timestamp !== 'number' ||
    !isRecord(value.data)
  ) {
    return null;
  }
  return {
    protocolVersion: 2,
    eventId: value.eventId,
    deviceId: value.deviceId,
    type: value.type,
    timestamp: value.timestamp,
    data: value.data,
  };
}

/** 校验 Topic 中设备标识与载荷一致。 */
function assertTopicDevice(topic: string, deviceId: string): void {
  if (topic.split('/')[3] !== deviceId) {
    throw new InvalidMqttMessageError('Payload deviceId does not match MQTT topic');
  }
}

/** 校验独立部署管理 Topic 中的设备标识。 */
function assertDeploymentTopicDevice(topic: string, deviceId: string): void {
  if (topic.split('/')[4] !== deviceId) {
    throw new InvalidMqttMessageError('Deployment payload deviceId does not match MQTT topic');
  }
}

/** Parse a non-sensitive device operations session lifecycle event. */
function parseDeviceOpsEvent(value: unknown) {
  if (
    !isRecord(value) ||
    value.protocolVersion !== 1 ||
    typeof value.sessionId !== 'string' ||
    typeof value.deviceId !== 'string' ||
    (value.status !== 'CONNECTING' &&
      value.status !== 'CONNECTED' &&
      value.status !== 'CLOSED' &&
      value.status !== 'REJECTED') ||
    typeof value.code !== 'string' ||
    typeof value.message !== 'string' ||
    typeof value.timestamp !== 'number'
  ) {
    return null;
  }
  return {
    protocolVersion: 1 as const,
    sessionId: value.sessionId,
    deviceId: value.deviceId,
    status: value.status as 'CONNECTING' | 'CONNECTED' | 'CLOSED' | 'REJECTED',
    code: value.code,
    message: value.message,
    timestamp: value.timestamp,
  };
}

/** 按 Topic 路由一条 MQTT 入站消息。 */
async function routeMessage(topic: string, payload: Buffer | string): Promise<void> {
  let value: unknown;
  try {
    value = JSON.parse(payload.toString());
  } catch {
    throw new InvalidMqttMessageError('Invalid MQTT JSON payload');
  }
  if (topic.startsWith('autojs6/v2/devices/') && topic.endsWith('/network-routing/status')) {
    const event = parseNetworkRoutingStatusEvent(value);
    if (!event) throw new InvalidMqttMessageError('Invalid network routing status payload');
    assertTopicDevice(topic, event.deviceId);
    const updated = await processNetworkRoutingStatus(event);
    console.log(
      `[NETWORK_ROUTING] [${await deviceLogLabel(event.deviceId)}] state=${event.state} generation=${event.generation} updated=${updated}`,
    );
    return;
  }
  if (topic.startsWith('autojs6/ops/v1/devices/') && topic.endsWith('/events')) {
    const event = parseDeviceOpsEvent(value);
    if (!event) throw new InvalidMqttMessageError('Invalid AutoJS6 operations event payload');
    assertDeploymentTopicDevice(topic, event.deviceId);
    await processDeviceOpsSessionEvent(event);
    return;
  }
  if (topic.startsWith('autojs6/deploy/v1/devices/') && topic.endsWith('/events')) {
    const event = parseDeviceDeploymentEvent(value);
    if (!event) throw new InvalidMqttMessageError('Invalid AutoJS6 deployment event payload');
    assertDeploymentTopicDevice(topic, event.deviceId);
    await processIncomingDeploymentEvent(event);
    return;
  }
  if (topic.startsWith('autojs6/v2/devices/') && topic.endsWith('/results')) {
    const result = parseTaskResult(value);
    if (!result) throw new InvalidMqttMessageError('Invalid AutoJS6 v2 task result payload');
    assertTopicDevice(topic, result.deviceId);
    await processIncomingDeviceTaskResult(result);
    return;
  }
  if (topic.startsWith('autojs6/v2/devices/') && topic.endsWith('/presence')) {
    const presence = parsePresence(value);
    if (!presence) throw new InvalidMqttMessageError('Invalid AutoJS6 Presence payload');
    assertTopicDevice(topic, presence.deviceId);
    await processDevicePresence(presence);
    deviceEventBus.emit('device_presence', presence);
    console.log(
      `[DEVICE_PRESENCE] [${await deviceLogLabel(presence.deviceId)}] ${presence.status}`,
    );
    return;
  }
  if (topic.startsWith('autojs6/v2/devices/') && topic.endsWith('/info')) {
    const info = parseDeviceInfo(value);
    if (!info) throw new InvalidMqttMessageError('Invalid AutoJS6 device info payload');
    assertTopicDevice(topic, info.deviceId);
    await processDeviceInfo(info);
    console.log(`[DEVICE_INFO] [${await deviceLogLabel(info.deviceId)}] snapshot updated`);
    return;
  }
  if (topic.startsWith('autojs6/v2/devices/') && topic.endsWith('/events')) {
    const event = parseDeviceEvent(value);
    if (!event) throw new InvalidMqttMessageError('Invalid AutoJS6 device event payload');
    assertTopicDevice(topic, event.deviceId);
    const result = await processDeviceEvent(event);
    deviceEventBus.emit('device_event', {
      clientId: event.deviceId,
      type: event.type,
      timestamp: event.timestamp,
      data: {},
    } satisfies DeviceEventPayload);
    console.log(
      `[DEVICE_EVENT] [${await deviceLogLabel(event.deviceId)}] [${event.type}] duplicate=${result.duplicate}`,
    );
  }
}

/** 启动后端 MQTT 设备事件、任务结果、Info 与 Presence 长连接监听。 */
export async function startMqttEventListener(
  options: { runOperation?: MqttOperationRunner; maintenance?: MqttMaintenanceOwner } = {},
): Promise<boolean> {
  const requestedGeneration = listenerGeneration;
  await stopping;
  if (requestedGeneration !== listenerGeneration) return false;
  if (started) return true;
  const generation = ++listenerGeneration;
  const runOperation: MqttOperationRunner = options.runOperation ?? ((operation) => operation());
  initializeMobileTaskResultHandlers();
  started = true;
  try {
    const ids = allowedDeviceIds();
    if (ids?.length === 0) return true;
    const topics = ids ? ids.flatMap(deviceTopics) : deviceTopics('+');
    const permittedTopics = ids ? new Set(topics) : undefined;
    const credentials = await runOperation(getActiveCredentials);
    if (!started || generation !== listenerGeneration) return false;
    const configuredClientId = String(getEnv('AUTOJS6_MQTT_RESULT_CLIENT_ID') || '').trim();
    // A changed owner or device set must not inherit another persistent subscription.
    const baseId = configuredClientId || `${credentials.clientId}_autojs6_result_listener`;
    const clientId = ids
      ? `${baseId}_${deviceProfile()}_${createHash('sha256').update(ids.join(',')).digest('hex').slice(0, 16)}`
      : baseId;
    const connectMqtt = resolveMqttConnect();
    mqttClient = connectMqtt(credentials.brokerUrl, {
      protocolVersion: 5,
      clientId,
      username: credentials.username,
      password: credentials.password,
      rejectUnauthorized: true,
      clean: false,
      properties: { sessionExpiryInterval: 86_400 },
      reconnectPeriod: 5000,
      timerVariant: 'native',
    });

    mqttClient.on('connect', () => {
      if (!started || generation !== listenerGeneration) return;
      mqttClient?.subscribe(topics, { qos: 1 }, (error, granted) => {
        if (error || granted?.some(({ qos }) => qos === 128))
          logMqttFailure('mqtt.subscribe.failed');
        else console.log(`[MQTT_LISTENER] Subscribed ${topics.length} topics`);
      });
    });
    // MQTT.js sends PUBACK only after this callback; events cannot await database work.
    mqttClient.handleMessage = (packet, done) => {
      if (!started || generation !== listenerGeneration) {
        done(new Error('MQTT_LISTENER_RETIRED'));
        return;
      }
      if (permittedTopics && !permittedTopics.has(packet.topic)) {
        logMqttFailure('mqtt.message.rejected');
        done();
        return;
      }
      let rejected = false;
      void runOperation(async () => {
        try {
          await routeMessage(packet.topic, packet.payload);
        } catch (error) {
          if (
            !(error instanceof InvalidMqttMessageError) &&
            !(error instanceof DeviceApplicationError)
          )
            throw error;
          rejected = true;
        }
      }).then(
        () => {
          if (rejected) logMqttFailure('mqtt.message.rejected');
          done();
        },
        () => {
          logMqttFailure('mqtt.message.failed');
          done(new Error('MQTT_MESSAGE_PROCESSING_FAILED'));
          void stopMqttEventListener().catch(() => logMqttFailure('mqtt.stop_failed'));
        },
      );
    };
    mqttClient.on('error', () => logMqttFailure('mqtt.connection.failed'));
    if (options.maintenance === 'scheduler') return true;

    timeoutScanner ??= setInterval(() => {
      void runOperation(async () => {
        await Promise.all([
          timeoutExpiredDeviceTasks(),
          timeoutExpiredClientDeployments(),
          markTimedOutDevicesOffline(),
          expireDeviceOpsSessions(),
        ]);
      }).catch(() => logMqttFailure('mqtt.timeout.failed'));
    }, 60_000);
    retentionScanner ??= setInterval(
      () => {
        void runOperation(async () => {
          await Promise.all([cleanupExpiredDeviceEvents(), cleanupDeviceOpsAudits()]);
        }).catch(() => logMqttFailure('mqtt.retention.failed'));
      },
      24 * 60 * 60 * 1000,
    );
    void runOperation(cleanupExpiredDeviceEvents).catch(() =>
      logMqttFailure('mqtt.events_cleanup.failed'),
    );
    void runOperation(cleanupDeviceOpsAudits).catch(() =>
      logMqttFailure('mqtt.audits_cleanup.failed'),
    );
    return true;
  } catch {
    if (generation === listenerGeneration) started = false;
    logMqttFailure('mqtt.start.failed');
    return false;
  }
}

/** Stop subscriptions and scanners before a lease or database scope is retired. */
export async function stopMqttEventListener(): Promise<void> {
  if (stopping) return stopping;
  listenerGeneration++;
  started = false;
  if (timeoutScanner) clearInterval(timeoutScanner);
  if (retentionScanner) clearInterval(retentionScanner);
  timeoutScanner = null;
  retentionScanner = null;
  const client = mqttClient;
  mqttClient = null;
  if (client) {
    client.removeAllListeners('message');
    client.removeAllListeners('connect');
    stopping = client
      .endAsync(true)
      .then(() => {})
      .finally(() => {
        stopping = undefined;
      });
    await stopping;
  }
}
