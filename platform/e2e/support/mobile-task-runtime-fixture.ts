import type { Page } from '@playwright/test';
import type { components, paths } from '../../packages/ui/src/types/openapi';
import { fulfillOk, installCloudflareHomeFixture } from './cloudflare-home-fixture';

type DeviceTaskState = components['schemas']['admin.mobile.async_task.state.res']['data'];
type Snapshot = NonNullable<DeviceTaskState['snapshot']>;
type Item = NonNullable<Snapshot['running']>;
type Device = components['schemas']['admin.mobile.device.get.res']['data'];
type DispatchRequest = components['schemas']['admin.mobile.async_task.dispatch.req'];
type TaskResult = components['schemas']['admin.mobile.async_task.get.res']['data'];
type TaskReadRequest = components['schemas']['admin.mobile.async_task.get.req'];
type CancelRequest = NonNullable<
  paths['/api/v1/admin/mobile/async-task/cancel']['post']['requestBody']
>['content']['application/json'];

export const runtimePermissions = [
  'admin.mobile.device:read',
  'admin.mobile.async_task:read',
  'admin.mobile.async_task:dispatch',
];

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

function preflightTask(): TaskResult {
  const now = Date.now();
  return {
    id: 101,
    taskId: '00000000-0000-4000-8000-000000000101',
    clientId: 'fixture-device-one',
    cat: 'iph',
    script: 'iph-order.preflight',
    protocolVersion: 2,
    scriptId: 'iph-order.preflight',
    scriptVersion: 1,
    paramsJson: '{}',
    timeoutMs: 30_000,
    traceId: 'fixture-preflight-trace',
    priority: 'LOW',
    preemptRunning: false,
    preemptedByTaskId: null,
    status: 'PENDING',
    resultMessage: null,
    resultCode: null,
    resultDataJson: null,
    startedAtUtc: null,
    finishedAtUtc: null,
    expiresAtUtc: now + 30_000,
    remark: null,
    creatorId: 42,
    createTimeUtc: now,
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
    iphonePreflight?: boolean;
    iphonePreview?: boolean;
  } = {},
) {
  const auth = await installCloudflareHomeFixture(page, {
    permissions: options.permissions ?? runtimePermissions,
    langCode: options.langCode,
  });
  const devices = [device(1, 'fixture-device-one'), device(2, 'fixture-device-two')];
  if (options.iphonePreflight || options.iphonePreview) {
    for (const item of devices)
      item.capabilities = {
        trustedScripts: [
          ...(options.iphonePreflight ? [{ scriptId: 'iph-order.preflight', version: 1 }] : []),
          ...(options.iphonePreview ? [{ scriptId: 'iph-order.preview', version: 1 }] : []),
        ],
      };
  }
  const state = {
    auth,
    devices,
    runtime: {
      'fixture-device-one': runtimeState(),
      'fixture-device-two': runtimeState('fixture-device-two'),
    } as Record<string, DeviceTaskState>,
    reads: [] as string[],
    cancelRequests: [] as CancelRequest[],
    preflightRequests: [] as DispatchRequest[],
    previewRequests: [] as DispatchRequest[],
    taskReads: [] as TaskReadRequest[],
    taskResponses: [] as string[],
    preflightTask: preflightTask(),
    previewTask: {
      ...preflightTask(),
      id: 102,
      taskId: '00000000-0000-4000-8000-000000000102',
      script: 'iph-order.preview',
      scriptId: 'iph-order.preview',
      timeoutMs: 300_000,
      traceId: 'fixture-preview-trace',
      expiresAtUtc: Date.now() + 300_000,
    },
    preflightMode: 'accepted' as 'accepted' | 'unknown' | 'callback-unavailable' | 'business200',
    previewMode: 'accepted' as 'accepted' | 'unknown' | 'already-requested',
    failure: false,
    failReadAfterCancel: false,
    cancelMode: 'accepted' as 'accepted' | 'unknown' | 'business' | 'business200',
    beforeRead: null as ((clientId: string, sequence: number) => Promise<void>) | null,
    beforeCancel: null as (() => Promise<void>) | null,
    beforePreflight: null as (() => Promise<void>) | null,
    beforePreview: null as (() => Promise<void>) | null,
    beforeTaskRead: null as ((taskId: string, sequence: number) => Promise<void>) | null,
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
    if (typeof request.params.previewId === 'string') {
      state.previewRequests.push(request);
      state.previewTask.taskId = request.params.previewId;
      state.previewTask.clientId = request.clientId;
      state.previewTask.paramsJson = JSON.stringify(request.params);
      if (state.beforePreview) await state.beforePreview();
      if (state.previewMode !== 'accepted') {
        await route.fulfill({
          status: state.previewMode === 'unknown' ? 503 : 409,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: false,
            data: {
              code:
                state.previewMode === 'unknown'
                  ? 'IPH_PREVIEW_DISPATCH_OUTCOME_UNKNOWN'
                  : 'IPH_PREVIEW_ALREADY_REQUESTED',
            },
            message: 'Fixture checkout preview outcome requires inspection',
          }),
        });
        return;
      }
      await route.fulfill(
        fulfillOk({
          taskId: state.previewTask.taskId,
          status: 'PENDING',
          traceId: state.previewTask.traceId,
          expiresAtUtc: state.previewTask.expiresAtUtc,
        }),
      );
      return;
    }
    state.preflightRequests.push(request);
    if (state.beforePreflight) await state.beforePreflight();
    if (state.preflightMode !== 'accepted') {
      const code =
        state.preflightMode === 'unknown'
          ? 'IPH_PREFLIGHT_DISPATCH_OUTCOME_UNKNOWN'
          : state.preflightMode === 'callback-unavailable'
            ? 'IPH_PREFLIGHT_CALLBACK_UNAVAILABLE'
            : 'IPH_PREFLIGHT_CAPABILITY_MISSING';
      await route.fulfill({
        status: state.preflightMode === 'business200' ? 200 : 503,
        contentType: 'application/json',
        body: JSON.stringify({ ok: false, data: { code }, message: 'Fixture preflight rejected' }),
      });
      return;
    }
    state.preflightTask.clientId = request.clientId;
    await route.fulfill(
      fulfillOk({
        taskId: state.preflightTask.taskId,
        status: 'PENDING',
        traceId: state.preflightTask.traceId,
        expiresAtUtc: state.preflightTask.expiresAtUtc,
      }),
    );
  });
  await page.route('**/api/v1/admin/mobile/async-task/get', async (route) => {
    const request = route.request().postDataJSON() as TaskReadRequest;
    state.taskReads.push(request);
    const task =
      request.taskId === state.preflightTask.taskId
        ? state.preflightTask
        : request.taskId === state.previewTask.taskId
          ? state.previewTask
          : null;
    if (!task) throw new Error('Unknown synthetic iPhone task');
    const result = structuredClone(task);
    if (state.beforeTaskRead) await state.beforeTaskRead(request.taskId, state.taskReads.length);
    await route.fulfill(fulfillOk(result));
    state.taskResponses.push(request.taskId);
  });
  return state;
}
