import type { FromSchema, JSONSchema } from 'json-schema-to-ts';

import type { API } from '@hodor/core/middleware/encapsulation';
import {
  bodyUserAdapter,
  bodyUserContextAdapter,
} from '@hodor/core/middleware/encapsulation/adapter';
import {
  listReqBase,
  listResponseWrapper,
} from '@hodor/core/middleware/encapsulation/common.schema';
import { BusinessError } from '@hodor/core/middleware/errorHandler/businessError';
import type { Context, UserObj } from '@hodor/core/types/app';
import { getEnv } from '@hodor/core/utils/env.js';
import { isPostgresBackend } from '@hodor/core/db/postgresql/runtime.js';
import {
  createBackplaneClient,
  readBackplaneConfiguration,
} from '@hodor/core/runtime/backplane.js';
import baseLogService from '../../base/log/service.js';
import { publishDeviceManagementCommand } from '../../mqtt/service.js';
import { executeTrackedDispatchUnitOfWork } from '../common/dispatch-uow.js';
import { assertDeviceOwned } from '../common/device-scope.js';
import { findDeviceTaskTarget } from '../device/facade.js';
import { decryptSensitiveText, hashDeviceToken } from '../device/infrastructure/crypto.js';
import { DeviceOpsAuditVO, DeviceOpsSessionVO } from './model.js';
import { deviceOpsRepository } from './repository.js';
import { localOpsControl, type LocalOpsSession } from './local-control.js';

function privateBackplane() {
  try {
    const configuration = readBackplaneConfiguration({
      BACKPLANE_ORIGIN: getEnv('BACKPLANE_ORIGIN'),
      BACKPLANE_TOKEN: getEnv('BACKPLANE_TOKEN'),
      APP_PUBLIC_ORIGIN: getEnv('APP_PUBLIC_ORIGIN'),
    });
    return configuration ? createBackplaneClient(configuration) : undefined;
  } catch {
    throw new BusinessError('OPS_REALTIME_UNAVAILABLE');
  }
}

function sessionWebsocketUrl(context: Context, sessionId: string): string {
  const local = localOpsControl();
  if (local) return local.websocketUrl(sessionId);
  const backplane = privateBackplane();
  if (backplane) return backplane.websocketUrl(sessionId);
  if (isPostgresBackend()) throw new BusinessError('OPS_REALTIME_UNAVAILABLE');
  const url = new URL(context.req.url);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = `/api/v1/admin/mobile/device-ops/ws/${sessionId}`;
  url.search = '';
  url.hash = '';
  return url.href;
}

/** Keep local session control in-process and preserve the remote coordinator protocol. */
function controlSession(context: Context, sessionId: string) {
  const local = localOpsControl();
  if (local) return local;
  const stub = context.env?.MOBILE_OPS?.getByName(sessionId);
  const backplane = stub ? undefined : privateBackplane();
  if (!stub && !backplane) throw new BusinessError('OPS_REALTIME_UNAVAILABLE');
  async function send(action: 'init' | 'ticket' | 'close', payload: object = {}) {
    if (stub) {
      return stub.fetch(`https://mobile-ops.internal/${action}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-ops-internal': '1' },
        body: JSON.stringify(payload),
      });
    }
    try {
      if (!backplane) throw new BusinessError('OPS_REALTIME_UNAVAILABLE');
      return Response.json(
        await backplane.post(`/internal/mobile/${sessionId}/${action}`, payload),
      );
    } catch {
      throw new BusinessError('OPS_REALTIME_UNAVAILABLE');
    }
  }
  return {
    async init(session: LocalOpsSession, ticketHash: string) {
      const response = await send('init', { ...session, ticketHash });
      if (!response.ok) throw new BusinessError('运维实时会话初始化失败');
    },
    async issueTicket(_sessionId: string, ticketHash: string) {
      return (await send('ticket', { ticketHash })).ok;
    },
    async revoke() {
      if (!(await send('close')).ok) throw new BusinessError('OPS_REALTIME_UNAVAILABLE');
    },
  };
}

/** Encode cryptographically random bytes as URL-safe Base64. */
function randomToken(bytes = 32): string {
  let binary = '';
  crypto.getRandomValues(new Uint8Array(bytes)).forEach((value) => {
    binary += String.fromCharCode(value);
  });
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

/** Convert a session database row to its public shape. */
function sessionView(row: Awaited<ReturnType<typeof deviceOpsRepository.getSession>>) {
  if (!row) throw new BusinessError('运维会话不存在');
  assertDeviceOwned(row.clientId);
  const { id: _id, activeClientId: _activeClientId, ...view } = row;
  return view;
}

/** Convert an audit row to non-sensitive index fields. */
function auditView(row: Awaited<ReturnType<typeof deviceOpsRepository.getAudit>>) {
  if (!row) throw new BusinessError('运维审计不存在');
  assertDeviceOwned(row.clientId);
  const { requestCiphertext, responseCiphertext, ...view } = row;
  return view;
}

const openReq = {
  type: 'object',
  properties: {
    clientId: DeviceOpsSessionVO.clientId,
    durationMinutes: { type: 'integer', minimum: 1, maximum: 30, default: 10 },
  },
  required: ['clientId'],
  additionalProperties: false,
} as const satisfies JSONSchema;
const ticketRes = {
  type: 'object',
  properties: {
    sessionId: DeviceOpsSessionVO.sessionId,
    status: DeviceOpsSessionVO.status,
    wsUrl: { type: 'string' },
    operatorTicket: { type: 'string' },
    expiresAtUtc: { type: 'integer' },
  },
  required: ['sessionId', 'status', 'wsUrl', 'operatorTicket', 'expiresAtUtc'],
  additionalProperties: false,
} as const satisfies JSONSchema;

/** Create an asynchronous, short-lived device operations session. */
async function onOpen(
  params: FromSchema<typeof openReq>,
  user: UserObj,
  context: Context,
): Promise<FromSchema<typeof ticketRes>> {
  assertDeviceOwned(params.clientId);
  await localOpsControl()?.ready();
  const target = await findDeviceTaskTarget(params.clientId);
  if (!target?.isEnabled) throw new BusinessError('设备不存在或已停用');
  const issuedAt = Date.now();
  const expiresAt = issuedAt + (params.durationMinutes || 10) * 60_000;
  const sessionId = `ops_${crypto.randomUUID().replaceAll('-', '')}`;
  const nonce = randomToken(16);
  const operatorTicket = randomToken();
  const ticketHash = await hashDeviceToken(operatorTicket);
  const wsUrl = sessionWebsocketUrl(context, sessionId);

  const control = controlSession(context, sessionId);
  return executeTrackedDispatchUnitOfWork({
    operation: 'mobile.device_ops.open_session',
    clientId: params.clientId,
    resolveEntityId: (record) => record.sessionId,
    deterministicFailureCode: 'OPS_MQTT_PUBLISH_FAILED',
    persist: async (): Promise<FromSchema<typeof ticketRes>> => {
      await deviceOpsRepository.createSession({
        sessionId,
        clientId: params.clientId,
        actorId: user.userId,
        actorName: user.username,
        expiresAtUtc: expiresAt,
      });
      await control.init(
        { sessionId, clientId: params.clientId, actorId: user.userId, expiresAt },
        ticketHash,
      );
      return {
        sessionId,
        status: 'PENDING_DEVICE',
        wsUrl,
        operatorTicket,
        expiresAtUtc: expiresAt,
      };
    },
    publish: () =>
      publishDeviceManagementCommand({
        topic: `autojs6/ops/v1/devices/${params.clientId}/commands`,
        payload: {
          protocolVersion: 1,
          type: 'OPEN_SESSION',
          sessionId,
          deviceId: params.clientId,
          wsUrl,
          nonce,
          issuedAt,
          expiresAt,
        },
        actor: { userId: user.userId, username: user.username },
        sessionId,
        clientId: params.clientId,
        commandType: 'OPEN_SESSION',
      }),
    onDeterministicFailure: async (_record, failure) => {
      await deviceOpsRepository.updateSession(sessionId, {
        status: 'REJECTED',
        code: failure.errorCode,
        message: failure.errorMessage,
        terminal: true,
      });
      await control.revoke(sessionId);
    },
  });
}

const openApi = {
  req: openReq,
  res: ticketRes,
  pathInfo: {
    path: '/session/open',
    method: 'post',
    summary: '开启短期设备运维会话',
  },
  adapter: bodyUserContextAdapter,
  service: onOpen,
  permission: { action: 'write' },
} satisfies API;

const sessionIdReq = {
  type: 'object',
  properties: { sessionId: DeviceOpsSessionVO.sessionId },
  required: ['sessionId'],
  additionalProperties: false,
} as const satisfies JSONSchema;
const sessionRes = {
  type: 'object',
  properties: DeviceOpsSessionVO,
  required: Object.keys(DeviceOpsSessionVO),
  additionalProperties: false,
} as const satisfies JSONSchema;

/** Get one operations session. */
const getApi = {
  req: sessionIdReq,
  res: sessionRes,
  pathInfo: {
    path: '/session/get',
    method: 'post',
    summary: '查询设备运维会话',
  },
  adapter: bodyUserAdapter,
  service: async (params: FromSchema<typeof sessionIdReq>) =>
    sessionView(await deviceOpsRepository.getSession(params.sessionId)),
  permission: { action: 'read' },
} satisfies API;

const listReq = {
  type: 'object',
  properties: { ...listReqBase, clientId: DeviceOpsSessionVO.clientId },
  additionalProperties: false,
} as const satisfies JSONSchema;
const listRes = listResponseWrapper(DeviceOpsSessionVO, Object.keys(DeviceOpsSessionVO));

/** List operations sessions. */
const listApi = {
  req: listReq,
  res: listRes,
  pathInfo: {
    path: '/session/list',
    method: 'post',
    summary: '分页查询设备运维会话',
  },
  adapter: bodyUserAdapter,
  service: async (params: FromSchema<typeof listReq>) => {
    const pageNo = params.pageNo || 1;
    const pageSize = params.pageSize || 20;
    const result = await deviceOpsRepository.listSessions({
      clientId: params.clientId,
      pageNo,
      pageSize,
    });
    return { ...result, pageNo, pageSize };
  },
  permission: { action: 'read' },
} satisfies API;

/** Ensure only the creating operator or a super administrator controls a session. */
async function requireSessionOwner(sessionId: string, user: UserObj) {
  const row = await deviceOpsRepository.getSession(sessionId);
  if (!row) throw new BusinessError('运维会话不存在');
  assertDeviceOwned(row.clientId);
  if (row.actorId !== user.userId && !user.isSuperAdmin) {
    throw new BusinessError('只能管理自己创建的运维会话');
  }
  return row;
}

/** Issue a new one-time browser reconnect ticket. */
const reconnectApi = {
  req: sessionIdReq,
  res: ticketRes,
  pathInfo: {
    path: '/session/reconnect',
    method: 'post',
    summary: '刷新运维会话浏览器票据',
  },
  adapter: bodyUserContextAdapter,
  service: async (params: FromSchema<typeof sessionIdReq>, user: UserObj, context: Context) => {
    const row = await requireSessionOwner(params.sessionId, user);
    if (!row.activeClientId || row.expiresAtUtc <= Date.now()) {
      throw new BusinessError('运维会话已结束');
    }
    const operatorTicket = randomToken();
    const issued = await controlSession(context, row.sessionId).issueTicket(
      row.sessionId,
      await hashDeviceToken(operatorTicket),
      user.userId,
    );
    if (!issued) throw new BusinessError('运维会话票据刷新失败');
    return {
      sessionId: row.sessionId,
      status: row.status,
      wsUrl: sessionWebsocketUrl(context, row.sessionId),
      operatorTicket,
      expiresAtUtc: row.expiresAtUtc,
    };
  },
  permission: { action: 'write' },
} satisfies API;

/** Close an operations session immediately. */
const closeApi = {
  req: sessionIdReq,
  res: { type: 'boolean' } as const,
  pathInfo: {
    path: '/session/close',
    method: 'post',
    summary: '关闭设备运维会话',
  },
  adapter: bodyUserContextAdapter,
  service: async (params: FromSchema<typeof sessionIdReq>, user: UserObj, context: Context) => {
    await requireSessionOwner(params.sessionId, user);
    await controlSession(context, params.sessionId).revoke(params.sessionId);
    await deviceOpsRepository.updateSession(params.sessionId, {
      status: 'CLOSED',
      code: 'OPS_OPERATOR_CLOSED',
      message: 'Operations session was closed by its operator',
      terminal: true,
    });
    return true;
  },
  permission: { action: 'write' },
} satisfies API;

const auditListReq = {
  type: 'object',
  properties: {
    ...listReqBase,
    clientId: DeviceOpsSessionVO.clientId,
    sessionId: DeviceOpsSessionVO.sessionId,
  },
  additionalProperties: false,
} as const satisfies JSONSchema;
const auditListRes = listResponseWrapper(DeviceOpsAuditVO, Object.keys(DeviceOpsAuditVO));

/** List non-sensitive operation audit indexes. */
const auditListApi = {
  req: auditListReq,
  res: auditListRes,
  pathInfo: {
    path: '/audit/list',
    method: 'post',
    summary: '分页查询设备运维审计',
  },
  adapter: bodyUserAdapter,
  service: async (params: FromSchema<typeof auditListReq>) => {
    const pageNo = params.pageNo || 1;
    const pageSize = params.pageSize || 20;
    const result = await deviceOpsRepository.listAudits({
      clientId: params.clientId,
      sessionId: params.sessionId,
      pageNo,
      pageSize,
    });
    return {
      list: result.list.map(auditView),
      total: result.total,
      pageNo,
      pageSize,
    };
  },
  permission: { action: 'read' },
} satisfies API;

const revealReq = {
  type: 'object',
  properties: { id: { type: 'integer', minimum: 1 } },
  required: ['id'],
  additionalProperties: false,
} as const satisfies JSONSchema;

/** Reveal encrypted request and result to super administrators only. */
const revealApi = {
  req: revealReq,
  res: {
    type: 'object',
    properties: { request: {}, response: {} },
    required: ['request', 'response'],
    additionalProperties: false,
  } as const,
  pathInfo: {
    path: '/audit/reveal',
    method: 'post',
    summary: '解密查看设备运维审计内容',
  },
  adapter: bodyUserAdapter,
  service: async (params: FromSchema<typeof revealReq>, user: UserObj) => {
    if (!user.isSuperAdmin) throw new BusinessError('仅超级管理员可查看完整运维审计');
    const row = await deviceOpsRepository.getAudit(params.id);
    if (!row) throw new BusinessError('运维审计不存在');
    assertDeviceOwned(row.clientId);
    const request = JSON.parse(
      await decryptSensitiveText(
        row.requestCiphertext,
        `mobile-ops:${row.sessionId}:${row.requestId}:request`,
      ),
    ) as unknown;
    const response = row.responseCiphertext
      ? (JSON.parse(
          await decryptSensitiveText(
            row.responseCiphertext,
            `mobile-ops:${row.sessionId}:${row.requestId}:response`,
          ),
        ) as unknown)
      : null;
    await baseLogService.biz.add({
      namespace: 'mobile.device_ops.reveal',
      status: true,
      payloadType: 'json',
      remark: `超级管理员查看了设备运维审计 ${row.id}`,
      creatorId: user.userId,
      creatorName: user.username,
      logValue: {
        auditId: row.id,
        sessionId: row.sessionId,
        requestId: row.requestId,
      },
    });
    return { request, response };
  },
  permission: { action: 'read' },
} satisfies API;

export default {
  open: openApi,
  get: getApi,
  list: listApi,
  reconnect: reconnectApi,
  close: closeApi,
  auditList: auditListApi,
  auditReveal: revealApi,
};
