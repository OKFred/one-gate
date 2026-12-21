import { describe, expect, it } from 'vitest';
import {
  DEVICE_SCREEN_LOCK_SCRIPT_ID,
  DeviceTaskRuleViolation,
  calculateTaskTimeoutMs,
  defaultTaskPriority,
  isSafeMobileScriptId,
  normalizeResultGraceMs,
  prepareScenarioTask,
  prepareTrustedTask,
  validateDeviceClientId,
  validateTrustedScriptParams,
} from '../trusted-script.js';

describe('可信设备脚本领域规则', () => {
  it.each(['device-01', 'device.example:1883', 'A_b.c-1'])(
    '接受可安全用于 MQTT Topic 的设备 ID: %s',
    (clientId) => {
      expect(() => validateDeviceClientId(clientId)).not.toThrow();
    },
  );

  it.each(['', 'device/01', '含中文', 'x'.repeat(101)])('拒绝非法设备 ID: %s', (clientId) => {
    expect(() => validateDeviceClientId(clientId)).toThrow(DeviceTaskRuleViolation);
  });

  it('校验安装与压缩包更新必须使用 HTTPS', () => {
    expect(() =>
      validateTrustedScriptParams('app.install', {
        downloadUrl: 'https://example.com/app.apk',
      }),
    ).not.toThrow();
    expect(() =>
      validateTrustedScriptParams('app.update.zip', {
        downloadUrl: 'http://example.com/update.zip',
      }),
    ).toThrow('仅允许 HTTPS');
  });

  it('校验应用列表类型与文件下载目标目录', () => {
    expect(() => validateTrustedScriptParams('device.apps.list', { type: 'third' })).not.toThrow();
    expect(() => validateTrustedScriptParams('device.apps.list', { type: 'unknown' })).toThrow(
      '仅支持 all/third/system',
    );
    expect(() =>
      validateTrustedScriptParams('file.download', {
        downloadUrl: 'http://example.com/archive.zip',
        targetPath: '/sdcard/Download/archive.zip',
      }),
    ).not.toThrow();
    expect(() =>
      validateTrustedScriptParams('file.download', {
        downloadUrl: 'ftp://example.com/archive.zip',
        targetPath: '/data/archive.zip',
      }),
    ).toThrow('仅允许 HTTP/HTTPS');
  });

  it('校验网络切换目标和探测超时', () => {
    expect(() =>
      validateTrustedScriptParams('device.network.switch', {
        target: 'WiFi',
        timeoutMs: 120_000,
      }),
    ).not.toThrow();
    expect(() =>
      validateTrustedScriptParams('device.network.switch', {
        target: 'bluetooth',
      }),
    ).toThrow('仅支持 wifi/ethernet/carrier');
    expect(() =>
      validateTrustedScriptParams('device.network.switch', {
        target: 'carrier',
        timeoutMs: 999,
      }),
    ).toThrow('必须介于1000到120000');
  });

  it('校验独立网络分流指令并使用 HIGH 优先级', () => {
    expect(() =>
      validateTrustedScriptParams('device.network.routing.apply', {
        generation: 2,
        policyRevision: 3,
        internetTarget: 'carrier',
        lanCidrs: ['192.168.0.0/16'],
        lanProbeUrls: ['http://192.168.1.4/'],
        internetProbeUrl: 'http://ip.3322.net/',
        probeTimeoutMs: 10_000,
      }),
    ).not.toThrow();
    expect(() =>
      validateTrustedScriptParams('device.network.routing.apply', {
        generation: 2,
        policyRevision: 3,
        internetTarget: 'default',
        lanCidrs: ['192.168.0.0/16'],
        lanProbeUrls: ['http://192.168.1.4/'],
        internetProbeUrl: 'http://ip.3322.net/',
        probeTimeoutMs: 10_000,
      }),
    ).not.toThrow();
    expect(() =>
      validateTrustedScriptParams('device.network.routing.apply', {
        generation: 2,
        policyRevision: 3,
        internetTarget: 'carrier',
        lanCidrs: ['192.168.0.0/16'],
        lanProbeUrls: ['http://8.8.8.8/'],
        internetProbeUrl: 'http://ip.3322.net/',
        probeTimeoutMs: 10_000,
      }),
    ).toThrow(/CIDR/);
    expect(() =>
      validateTrustedScriptParams('device.network.routing.disable', {
        generation: 0,
      }),
    ).toThrow(/正整数/);
    expect(defaultTaskPriority('device.network.routing.apply')).toBe('HIGH');
  });

  it('应用包名只允许安全字符', () => {
    expect(() =>
      validateTrustedScriptParams('app.update.store', {
        packageName: 'com.example.app',
        storePackage: 'com.android.vending',
      }),
    ).not.toThrow();
    expect(() =>
      validateTrustedScriptParams('app.update.store', {
        packageName: 'com.example/app',
      }),
    ).toThrow('应用包名格式无效');
  });

  it('默认优先级仅对网络切换使用 HIGH', () => {
    expect(defaultTaskPriority('device.network.switch')).toBe('HIGH');
    expect(defaultTaskPriority('device.apps.list')).toBe('NORMAL');
  });

  it('将普通脚本超时裁剪到 1 秒和脚本上限之间', () => {
    expect(calculateTaskTimeoutMs('device.apps.list', {}, 100)).toBe(1_000);
    expect(calculateTaskTimeoutMs('device.apps.list', {}, 1_000_000)).toBe(300_000);
    expect(calculateTaskTimeoutMs('device.apps.list', {})).toBe(120_000);
  });

  it('拒绝非有限数值的超时', () => {
    expect(() => calculateTaskTimeoutMs('device.apps.list', {}, Number.NaN)).toThrow(
      '任务超时必须是有限数值',
    );
    expect(() => calculateTaskTimeoutMs('device.apps.list', {}, Number.POSITIVE_INFINITY)).toThrow(
      '任务超时必须是有限数值',
    );
  });

  it('网络切换额外预留 20 秒结果时间且不突破上限', () => {
    expect(
      calculateTaskTimeoutMs(
        'device.network.switch',
        { target: 'wifi', timeoutMs: 80_000 },
        30_000,
      ),
    ).toBe(100_000);
    expect(
      calculateTaskTimeoutMs(
        'device.network.switch',
        { target: 'carrier', timeoutMs: 120_000 },
        900_000,
      ),
    ).toBe(150_000);
  });

  it('准备任务时限制参数体积并要求 HTTPS 回调', () => {
    expect(() =>
      prepareTrustedTask({
        scriptId: 'device.apps.list',
        params: { payload: '中'.repeat(22_000) },
      }),
    ).toThrow('任务参数不能超过 65536 字节');
    expect(() =>
      prepareTrustedTask({
        scriptId: 'device.apps.list',
        params: {},
        callbackUrl: 'http://example.com/callback',
      }),
    ).toThrow('仅支持 HTTPS');
    expect(() =>
      prepareTrustedTask({
        scriptId: 'device.apps.list',
        params: {},
        callbackUrl: 'not-a-url',
      }),
    ).toThrow(TypeError);

    expect(
      prepareTrustedTask({
        scriptId: 'device.apps.list',
        params: { type: 'all' },
        callbackUrl: 'https://example.com/callback',
      }),
    ).toMatchObject({
      paramsJson: JSON.stringify({ type: 'all' }),
      priority: 'NORMAL',
      preemptRunning: false,
      timeoutMs: 120_000,
      callbackUrl: 'https://example.com/callback',
    });
  });

  it.each([
    { input: undefined, expected: 30_000 },
    { input: '1000', expected: 1_000 },
    { input: -1, expected: 0 },
    { input: 900_000, expected: 300_000 },
    { input: 'not-a-number', expected: 30_000 },
  ])('裁剪结果宽限值 $input 为 $expected', ({ input, expected }) => {
    expect(normalizeResultGraceMs(input)).toBe(expected);
  });

  it('校验内置锁屏脚本 device.screen.lock 仅接受空对象参数并约束超时', () => {
    expect(
      prepareTrustedTask({
        scriptId: DEVICE_SCREEN_LOCK_SCRIPT_ID,
        params: {},
      }),
    ).toMatchObject({
      definition: { version: 1, defaultTimeoutMs: 15_000, maxTimeoutMs: 30_000 },
      paramsJson: '{}',
      priority: 'NORMAL',
      preemptRunning: false,
      timeoutMs: 15_000,
    });
    expect(calculateTaskTimeoutMs(DEVICE_SCREEN_LOCK_SCRIPT_ID, {}, 60_000)).toBe(30_000);
    expect(() =>
      validateTrustedScriptParams(DEVICE_SCREEN_LOCK_SCRIPT_ID, { force: true }),
    ).toThrow('仅接受空对象参数');
  });

  it('校验安全脚本标识正则与私有场景包脚本 Schema 参数/超时约束', () => {
    expect(isSafeMobileScriptId('acme.demo.run')).toBe(true);
    expect(isSafeMobileScriptId('device.screen.lock')).toBe(true);
    expect(isSafeMobileScriptId('UPPERCASE.script')).toBe(false);
    expect(isSafeMobileScriptId('singleword')).toBe(false);
    expect(isSafeMobileScriptId('../escape')).toBe(false);

    const scriptDef = {
      scriptId: 'acme.demo.run',
      title: 'Demo Run',
      kind: 'autojs' as const,
      entryFile: 'scripts/run.js',
      version: 2,
      defaultTimeoutMs: 25_000,
      maxTimeoutMs: 90_000,
      paramsSchema: {
        type: 'object',
        required: ['keyword', 'count'],
        additionalProperties: false,
        properties: {
          keyword: { type: 'string', minLength: 2 },
          count: { type: 'integer', minimum: 1, maximum: 10 },
          tags: { type: 'array', items: { type: 'string' } },
        },
      },
    };

    expect(
      prepareScenarioTask({
        scriptDef,
        params: { keyword: 'hello', count: 3, tags: ['a', 'b'] },
      }),
    ).toMatchObject({
      definition: { version: 2, defaultTimeoutMs: 25_000, maxTimeoutMs: 90_000 },
      timeoutMs: 25_000,
      priority: 'NORMAL',
    });

    expect(() =>
      prepareScenarioTask({
        scriptDef,
        params: { keyword: 'x', count: 3 },
      }),
    ).toThrow('场景脚本参数校验失败');

    expect(() =>
      prepareScenarioTask({
        scriptDef,
        params: { keyword: 'hello', count: 3 },
        timeoutMs: 90_001,
      }),
    ).toThrow('90000');
  });
});
