import type { Page } from '@playwright/test';
import type { components, paths } from '../../../packages/ui/types/openapi';
import { fulfillOk, installCloudflareHomeFixture } from './cloudflare-home-fixture';

type DeviceTaskState = components['schemas']['admin.mobile.async_task.state.res']['data'];
type Snapshot = NonNullable<DeviceTaskState['snapshot']>;
type Item = NonNullable<Snapshot['running']>;
type Device = components['schemas']['admin.mobile.device.get.res']['data'];
type DispatchRequest = components['schemas']['admin.mobile.async_task.dispatch.req'];
type ScenarioBundleItem =
  components['schemas']['admin.mobile.client_release.scenario.list.res']['data'][number];
type CancelRequest = NonNullable<
  paths['/api/v1/admin/mobile/async-task/cancel']['post']['requestBody']
>['content']['application/json'];

export const runtimePermissions = [
  'admin.mobile.device:read',
  'admin.mobile.async_task:read',
  'admin.mobile.async_task:dispatch',
  'admin.mobile.client_release:read',
];

export function fixtureTaskIdentity(sequence: number) {
  const suffix = String(sequence).padStart(12, '0');
  return {
    taskId: `00000000-0000-4000-8000-${suffix}`,
    traceId: `00000000-0000-4000-9000-${suffix}`,
  };
}

export function createFixtureScenarioBundle(): ScenarioBundleItem {
  return {
    bundleId: 'acme-ops',
    bundleVersion: 'v1.0.0',
    artifactKey: `mobile-client/scenarios/acme-ops/v1.0.0/${'a'.repeat(64)}.tar.gz`,
    artifactSha256: 'a'.repeat(64),
    artifactSize: 1024,
    releaseNotes: 'Fixture scenario bundle',
    publishedAt: 1_800_000_000_000,
    manifest: {
      formatVersion: 1,
      bundleId: 'acme-ops',
      bundleVersion: 'v1.0.0',
      gitCommit: 'abcdef123456',
      createdAt: '2026-01-01T00:00:00.000Z',
      scripts: [
        {
          scriptId: 'acme.demo.run',
          title: 'Demo Workflow',
          control: { mode: 'remote' },
          description: 'Execute generic demo automation workflow',
          kind: 'autojs',
          entryFile: 'scripts/demo.js',
          version: 1,
          defaultTimeoutMs: 30_000,
          maxTimeoutMs: 60_000,
          paramsSchema: {
            type: 'object',
            required: ['keyword', 'repeat', 'mode', 'tags'],
            additionalProperties: false,
            properties: {
              keyword: { type: 'string', title: 'Keyword', minLength: 2 },
              repeat: {
                type: 'integer',
                title: 'Repeat Count',
                minimum: 1,
                maximum: 5,
                default: 2,
              },
              dryRun: { type: 'boolean', title: 'Dry Run', default: false },
              mode: { type: 'string', title: 'Run Mode', enum: ['standard', 'strict'] },
              tags: { type: 'array', title: 'Tags', items: { type: 'string' }, minItems: 1 },
            },
          },
        },
      ],
      files: {
        'scripts/demo.js': 'b'.repeat(64),
      },
    },
  };
}

export function runtimeState(clientId = 'fixture-device-one'): DeviceTaskState {
  const now = Date.now();
  const item = (taskId: string, priority: Item['priority'], position: number): Item => ({
    taskId,
    scriptId: 'device.network.switch',
    priority,
    createdAt: now - 4000 + position,
    startedAt: null,
    position,
    phase: 'QUEUED',
    cancellable: true,
  });
  return {
    clientId,
    serverTimeUtc: now,
    receivedTimeUtc: now,
    stale: false,
    cancellableTaskIds: [
      'task-running-01',
      'task-queued-high',
      'task-queued-normal',
      'task-queued-low',
    ],
    snapshot: {
      protocolVersion: 2,
      deviceId: clientId,
      timestamp: now,
      sessionId: 'fixture-process-session',
      sessionStartedAt: now - 30_000,
      revision: 1,
      running: {
        ...item('task-running-01', 'NORMAL', 1),
        phase: 'RUNNING',
        startedAt: now - 5000,
        createdAt: now - 10_000,
        position: null,
      },
      queued: [
        item('task-queued-high', 'HIGH', 1),
        item('task-queued-normal', 'NORMAL', 2),
        item('task-queued-low', 'LOW', 3),
        item('task-external-01', 'LOW', 4),
      ],
    },
  };
}

function device(id: number, clientId: string): Device {
  return {
    id,
    clientId,
    deviceName: clientId,
    isEnabled: true,
    remark: null,
    reportedStatus: 'ONLINE',
    isOnline: true,
    lastHeartbeatTimeUtc: Date.now(),
    lastOnlineTimeUtc: null,
    lastOfflineTimeUtc: null,
    manufacturer: null,
    brand: null,
    model: 'Synthetic device',
    androidVersion: '14',
    androidSdk: 34,
    autojs6Version: null,
    clientVersion: 'fixture',
    protocolVersion: 2,
    batteryLevel: 70,
    isCharging: false,
    networkConnected: true,
    networkType: 'wifi',
    imeiStatus: null,
    imeiMasked: [],
    serialStatus: null,
    serialMasked: null,
    capabilities: {},
    reportedExtra: {},
    customMetadata: {},
    creatorId: 42,
    createTimeUtc: Date.now(),
    updaterId: null,
    updateTimeUtc: null,
  };
}

/** Device reads and task writes remain inside the blocked-network fixture. */
export async function installMobileTaskRuntimeFixture(
  page: Page,
  options: {
    permissions?: string[];
    langCode?: 'en-US' | 'zh-CN';
    screenLock?: boolean;
    scenarioBundles?: ScenarioBundleItem[];
    advertiseScenarioCapabilities?: boolean;
  } = {},
) {
  const auth = await installCloudflareHomeFixture(page, {
    permissions: options.permissions ?? runtimePermissions,
    langCode: options.langCode,
  });
  const devices = [device(1, 'fixture-device-one'), device(2, 'fixture-device-two')];
  const scenarioBundles = options.scenarioBundles ?? [];
  const trustedScripts: Array<{
    scriptId: string;
    version: number;
    scenario?: DispatchRequest['scenario'];
  }> = [];
  if (options.screenLock) {
    trustedScripts.push({ scriptId: 'device.screen.lock', version: 1 });
  }
  if (options.advertiseScenarioCapabilities !== false) {
    for (const bundle of scenarioBundles) {
      for (const script of bundle.manifest.scripts) {
        trustedScripts.push({
          scriptId: script.scriptId,
          version: script.version,
          scenario: {
            bundleId: bundle.bundleId,
            bundleVersion: bundle.bundleVersion,
            artifactSha256: bundle.artifactSha256,
          },
        });
      }
    }
  }
  if (trustedScripts.length > 0) {
    for (const item of devices) {
      item.capabilities = { trustedScripts: structuredClone(trustedScripts) };
    }
  }

  const state = {
    auth,
    devices,
    scenarioBundles,
    scenarioListReads: 0,
    runtime: {
      'fixture-device-one': runtimeState(),
      'fixture-device-two': runtimeState('fixture-device-two'),
    } as Record<string, DeviceTaskState>,
    reads: [] as string[],
    cancelRequests: [] as CancelRequest[],
    dispatchRequests: [] as DispatchRequest[],
    dispatchMode: 'accepted' as 'accepted' | 'unknown' | 'rejected',
    failure: false,
    failReadAfterCancel: false,
    cancelMode: 'accepted' as 'accepted' | 'unknown' | 'business' | 'business200',
    beforeRead: null as ((clientId: string, sequence: number) => Promise<void>) | null,
    beforeCancel: null as (() => Promise<void>) | null,
    beforeDispatch: null as (() => Promise<void>) | null,
  };

  await page.route('**/api/v1/admin/system/menu/tree', (route) =>
    route.fulfill(
      fulfillOk([
        {
          id: 501,
          name: 'sidebar.menu.admin.mobile.device',
          path: '/admin/mobile/device',
          children: [],
        },
      ]),
    ),
  );
  await page.route('**/api/v1/admin/data/schema_form/batch_get', (route) =>
    route.fulfill(fulfillOk({ version: 'mobile-task-fixture', schemas: {} })),
  );
  await page.route('**/api/v1/admin/mobile/device/list', (route) =>
    route.fulfill(
      fulfillOk({
        list: devices,
        total: devices.length,
        totalPage: 1,
        currentPage: 1,
        pageSize: 10,
      }),
    ),
  );
  await page.route('**/api/v1/admin/mobile/device/get', (route) => {
    const request: unknown = route.request().postDataJSON();
    const id =
      typeof request === 'object' && request !== null && 'id' in request ? request.id : null;
    return route.fulfill(fulfillOk(devices.find((item) => item.id === id) ?? devices[0]));
  });
  await page.route('**/api/v1/admin/mobile/client-release/scenario/list', async (route) => {
    state.scenarioListReads += 1;
    await route.fulfill(fulfillOk(state.scenarioBundles));
  });
  await page.route('**/api/v1/admin/mobile/async-task/state', async (route) => {
    const request: unknown = route.request().postDataJSON();
    if (
      typeof request !== 'object' ||
      request === null ||
      !('clientId' in request) ||
      typeof request.clientId !== 'string'
    )
      throw new Error('Invalid fixture state request');
    const clientId = request.clientId;
    state.reads.push(clientId);
    const result = structuredClone(state.runtime[clientId]);
    if (!result) throw new Error('Unknown synthetic device');
    result.serverTimeUtc = Date.now();
    if (state.beforeRead) await state.beforeRead(clientId, state.reads.length);
    if (state.failure || (state.failReadAfterCancel && state.cancelRequests.length)) {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ ok: false, message: 'Fixture read unavailable' }),
      });
      return;
    }
    await route.fulfill(fulfillOk(result));
  });
  await page.route('**/api/v1/admin/mobile/async-task/cancel', async (route) => {
    state.cancelRequests.push(route.request().postDataJSON() as CancelRequest);
    if (state.beforeCancel) await state.beforeCancel();
    if (state.cancelMode === 'unknown') return route.abort('failed');
    if (state.cancelMode === 'business' || state.cancelMode === 'business200')
      return route.fulfill({
        status: state.cancelMode === 'business' ? 409 : 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: false,
          message: 'Fixture cancellation rejected',
          data: { code: 'MOBILE_TASK_NOT_CANCELLABLE' },
        }),
      });
    const request = state.cancelRequests.at(-1);
    if (!request) throw new Error('Missing fixture cancellation request');
    return route.fulfill(
      fulfillOk({
        taskId: request.taskId,
        commandId: 'fixture-cancel-command',
        status: 'CANCEL_REQUESTED',
      }),
    );
  });
  await page.route('**/api/v1/admin/mobile/async-task/dispatch', async (route) => {
    const request = route.request().postDataJSON() as DispatchRequest;
    state.dispatchRequests.push(request);
    if (state.beforeDispatch) await state.beforeDispatch();
    if (state.dispatchMode === 'unknown') {
      await route.abort('failed');
      return;
    }
    if (state.dispatchMode === 'rejected') {
      await route.fulfill({
        status: 422,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: false,
          data: { code: 'VALIDATION_FAILED' },
          message: 'Fixture dispatch rejected',
        }),
      });
      return;
    }
    await route.fulfill(
      fulfillOk({
        ...fixtureTaskIdentity(state.dispatchRequests.length),
        status: 'PENDING',
        expiresAtUtc: Date.now() + (request.timeoutMs ?? 30_000),
      }),
    );
  });

  return state;
}
