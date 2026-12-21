import { EventEmitter } from 'events';
import { describe, expect, it, vi } from 'vitest';
import mqttDefault from 'mqtt';
import mqttBrowserEsm from 'mqtt/dist/mqtt.esm';
import type { MqttClient } from 'mqtt';

import {
  isEdgeWebSocketOnlyRuntime,
  resolveMqttConnect,
  resolveMqttConnectAsync,
} from '../runtime.js';

describe('MQTT 跨运行时 ESM/CJS 导出解析与边缘运行时适配', () => {
  it('默认 mqtt 入口与 mqtt/dist/mqtt.esm.js 浏览器/Worker ESM 入口均可解析出 connect 与 connectAsync', () => {
    const defaultConnect = resolveMqttConnect(mqttDefault);
    const defaultConnectAsync = resolveMqttConnectAsync(mqttDefault);
    expect(typeof defaultConnect).toBe('function');
    expect(typeof defaultConnectAsync).toBe('function');

    const esmConnect = resolveMqttConnect(mqttBrowserEsm);
    const esmConnectAsync = resolveMqttConnectAsync(mqttBrowserEsm);
    expect(typeof esmConnect).toBe('function');
    expect(typeof esmConnectAsync).toBe('function');

    // 确保未被同名业务目录 packages/admin/mqtt/index.ts 遮蔽（路由工厂无 connectAsync）
    expect(defaultConnect.name).not.toBe('createApp');
    expect(esmConnect.name).not.toBe('createApp');
  });

  it('兼容多层 default 嵌套导出与仅提供 connect 的单测替身', async () => {
    const fakeEmitter = new EventEmitter();
    const endSpy = vi.fn();
    const fakeClient = Object.assign(fakeEmitter, {
      end: endSpy,
    }) as unknown as MqttClient;

    const connectSpy = vi.fn(() => {
      queueMicrotask(() => {
        fakeEmitter.emit('connect');
      });
      return fakeClient;
    });

    const nestedMock = {
      default: {
        default: {
          connect: connectSpy,
        },
      },
    };

    expect(resolveMqttConnect(nestedMock)).toBe(connectSpy);
    const connectAsync = resolveMqttConnectAsync(nestedMock);
    const client = await connectAsync('wss://broker.example.com:8084/mqtt', {
      timerVariant: 'native',
    });
    expect(client).toBe(fakeClient);
    expect(connectSpy).toHaveBeenCalledOnce();
  });

  it('connect 替身在 allowRetries=false 且收到 close 时立即失败并清理连接', async () => {
    const fakeEmitter = new EventEmitter();
    const endSpy = vi.fn();
    const fakeClient = Object.assign(fakeEmitter, {
      end: endSpy,
    }) as unknown as MqttClient;

    const connectAsync = resolveMqttConnectAsync({
      default: {
        connect: () => {
          queueMicrotask(() => {
            fakeEmitter.emit('close');
          });
          return fakeClient;
        },
      },
    });

    await expect(
      connectAsync('wss://broker.example.com:8084/mqtt', { timerVariant: 'native' }, false),
    ).rejects.toThrow("Couldn't connect to server");
    expect(endSpy).toHaveBeenCalledWith(true);
  });

  it('兼容访问未定义具名导出即抛异常的严格 Namespace Proxy 替身', async () => {
    const fakeClient = { end: vi.fn() } as unknown as MqttClient;
    const connectAsyncSpy = vi.fn(async () => fakeClient);
    const strictNamespaceProxy = new Proxy(
      { default: { connectAsync: connectAsyncSpy } },
      {
        get(target, prop, receiver) {
          if (prop !== 'default') {
            throw new Error(`No "${String(prop)}" export is defined on mock`);
          }
          return Reflect.get(target, prop, receiver);
        },
      },
    );

    const resolved = resolveMqttConnectAsync(strictNamespaceProxy);
    const client = await resolved('wss://broker.example.com:8084/mqtt', {
      reconnectPeriod: 0,
      timerVariant: 'native',
    });
    expect(client).toBe(fakeClient);
    expect(connectAsyncSpy).toHaveBeenCalledOnce();
  });

  it('isEdgeWebSocketOnlyRuntime 按运行环境返回稳定布尔值', () => {
    expect(typeof isEdgeWebSocketOnlyRuntime()).toBe('boolean');
  });
});
