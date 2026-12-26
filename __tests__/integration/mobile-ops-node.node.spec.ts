import { once } from 'node:events';
import { createServer } from 'node:http';
import { WebSocket } from 'undici';
import { Context, Hono } from 'hono';
import type { AppBindings, UserObj } from '@hodor/core/types/app.js';
import db from '@hodor/core/db';
import { setupTestDb } from '@hodor/core/db/__tests__/testHelper';
import * as mqtt from '@hodor/admin/mqtt/service.js';
import service from '@hodor/admin/mobile/device-ops/service.js';
import { deviceOpsRepository as repo } from '@hodor/admin/mobile/device-ops/repository.js';
import { processDeviceOpsSessionEvent } from '@hodor/admin/mobile/device-ops/facade.js';
import { mobileDeviceOpsAuditTable } from '@hodor/admin/mobile/device-ops/model.js';
import operationsDdl from '../../apps/api/d1-migrations/0003_mobile_device_ops.sql?raw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getEnv, setEnv } from '@hodor/core/utils/env.js';
import { hashDeviceToken } from '@hodor/admin/mobile/device/infrastructure/crypto.js';
import * as device from '@hodor/admin/mobile/device/facade.js';
import { localOpsControl } from '@hodor/admin/mobile/device-ops/local-control.js';
import { postgresDeviceOpsRepository } from '@hodor/admin/mobile/device-ops/repository.pg.js';
import { attachLocalMobileOps } from '../../apps/api/src/mobile-ops-node.js';
import { postgresPersistence as store } from '../../apps/api/src/mobile-ops-persistence.js';

const clientId = 'ops-fixture-phone';
const sessionId = 'ops_localtest12345678';
const protocol = 'autojs6-ops-v1';
const ticket = 'test-ticket';
const settings = [
  'APP_PUBLIC_ORIGIN',
  'ONE_GATE_PROFILE',
  'ONE_GATE_DEVICE_IDS',
  'MOBILE_SENSITIVE_DATA_KEY',
  'BASE_API_PATH',
  'ONE_GATE_MAINTENANCE',
];
const original = Object.fromEntries(settings.map((key) => [key, getEnv(key)]));
const operations = [
  'device.ops.capabilities',
  'device.audio.get',
  'device.audio.set',
  'device.audio.mute',
  'device.audio.unmute',
  'device.storage.stat',
  'device.files.list',
  'device.foreground.get',
  'device.network.get',
  'device.screen.capture',
];

function connect(url: string, options: { token?: string; origin?: string; ticket?: string }) {
  const client = new WebSocket(url, {
    protocols: options.ticket ? [protocol, 'ticket.' + options.ticket] : [protocol],
    headers: options.token
      ? { Authorization: 'Device ' + options.token }
      : { Origin: options.origin || '' },
  });
  client.binaryType = 'arraybuffer';
  return new Promise<WebSocket>((resolve, reject) => {
    client.onopen = () => resolve(client);
    client.onerror = () => reject(new Error('upgrade rejected'));
  });
}

function next(client: WebSocket) {
  return new Promise<unknown>((resolve) =>
    client.addEventListener('message', (event) => resolve(event.data), { once: true }),
  );
}
function disconnected(client: WebSocket) {
  return new Promise<number>((resolve) =>
    client.addEventListener('close', (event) => resolve(event.code), { once: true }),
  );
}

/** Build one valid screenshot artifact frame. */
function screenshotFrame(input: { sessionId: string; requestId: string }): ArrayBuffer {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  const header = new TextEncoder().encode(
    JSON.stringify({
      protocolVersion: 1,
      type: 'artifact',
      sessionId: input.sessionId,
      requestId: input.requestId,
      operation: 'device.screen.capture',
      artifactId: 'artifact_test12345678',
      mimeType: 'image/png',
      sizeBytes: png.byteLength,
      sha256: 'a'.repeat(64),
      width: 1080,
      height: 2340,
      capturedAt: Date.now(),
    }),
  );
  const frame = new Uint8Array(4 + header.byteLength + png.byteLength);
  new DataView(frame.buffer).setUint32(0, header.byteLength, false);
  frame.set(header, 4);
  frame.set(png, 4 + header.byteLength);
  return frame.buffer;
}

describe('personal Node device sessions behind the LAN TLS proxy', () => {
  let server: ReturnType<typeof createServer>;
  let host: ReturnType<typeof attachLocalMobileOps>;
  let origin: string;
  let url: string;
  const phone = () => connect(url, { token: 'valid-fixture' });
  const browser = (value = ticket) => connect(url, { origin, ticket: value });
  beforeEach(async () => {
    server = createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('loopback unavailable');
    origin = 'https://127.0.0.1:' + address.port;
    setEnv({
      APP_PUBLIC_ORIGIN: origin,
      ONE_GATE_PROFILE: 'personal',
      ONE_GATE_DEVICE_IDS: clientId,
      MOBILE_SENSITIVE_DATA_KEY: Buffer.alloc(32, 7).toString('base64url'),
      BASE_API_PATH: '/api/v1',
      ONE_GATE_MAINTENANCE: '0',
    });
    vi.spyOn(postgresDeviceOpsRepository, 'closeOrphanedSessions').mockResolvedValue(undefined);
    vi.spyOn(device, 'verifyDeviceReportToken').mockImplementation(async (id, token) => {
      if (id !== clientId || token !== 'valid-fixture') throw new Error('invalid');
    });
    const expiresAt = Date.now() + 600_000;
    vi.spyOn(postgresDeviceOpsRepository, 'liveSessionTokenHash').mockResolvedValue(
      'original-hash',
    );
    vi.spyOn(store, 'updateSession').mockResolvedValue(undefined);
    host = attachLocalMobileOps(server, { run: (run) => run() });
    const control = localOpsControl()!;
    await control.ready();
    await control.init(
      { sessionId, clientId, expiresAt, actorId: 1 },
      await hashDeviceToken(ticket),
    );
    expect(postgresDeviceOpsRepository.closeOrphanedSessions).toHaveBeenCalledTimes(1);
    url = control.websocketUrl(sessionId);
    expect(url).toBe(
      origin.replace('https:', 'wss:') + '/api/v1/admin/mobile/device-ops/ws/' + sessionId,
    );
    url = url.replace('wss:', 'ws:');
  });
  afterEach(async () => {
    await host?.close();
    server.close();
    vi.restoreAllMocks();
    setEnv(original);
  });
  it('opens locally without leaking the ticket to MQTT and scopes history after a late connected event', async () => {
    await setupTestDb(db, [operationsDdl]);
    vi.spyOn(device, 'findDeviceTaskTarget').mockResolvedValue({ isEnabled: true });
    const publish = vi.spyOn(mqtt, 'publishDeviceManagementCommand').mockResolvedValue(undefined);
    const user: UserObj = {
      principal: { kind: 'user', userId: 1 },
      id: 1,
      userId: 1,
      username: 'tester',
      langCode: 'en-US',
      isEnabled: true,
      token: 'test-fixture',
      isSuperAdmin: true,
      roleIds: [],
      permissions: [],
      dataScope: 'all',
      customDeptIds: [],
      ensureLoaded: async () => undefined,
    };
    const app = new Hono<AppBindings>();
    app.post('/open', async (c) =>
      c.json(await service.open.service({ clientId, durationMinutes: 10 }, user, c)),
    );
    const response = await app.request('https://other.example/open', { method: 'POST' });
    const opened = (await response.json()) as {
      sessionId: string;
      wsUrl: string;
      operatorTicket: string;
    };
    expect(response.status).toBe(200);
    expect(opened.wsUrl).toBe(
      origin.replace('https:', 'wss:') + '/api/v1/admin/mobile/device-ops/ws/' + opened.sessionId,
    );
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls[0][0].payload).toMatchObject({
      type: 'OPEN_SESSION',
      wsUrl: opened.wsUrl,
      deviceId: clientId,
    });
    expect(JSON.stringify(publish.mock.calls)).not.toContain(opened.operatorTicket);
    const id = opened.sessionId;
    const appContext = new Context<AppBindings>(new Request('https://other.example/reconnect'));
    const issue = () => service.reconnect.service({ sessionId: id }, user, appContext);
    const reconnected = await issue();
    expect(reconnected.operatorTicket).not.toBe(opened.operatorTicket);
    expect(reconnected.wsUrl).toBe(opened.wsUrl);
    await service.close.service({ sessionId: id }, user, appContext);
    await processDeviceOpsSessionEvent({
      protocolVersion: 1,
      sessionId: id,
      deviceId: clientId,
      status: 'CONNECTED',
      code: 'CONNECTED',
      message: 'late',
      timestamp: Date.now(),
    });
    expect(await repo.getSession(id)).toMatchObject({ activeClientId: null, status: 'CLOSED' });
    await db.insert(mobileDeviceOpsAuditTable).values({
      sessionId: id,
      clientId,
      actorId: 1,
      requestId: 'req_audit',
      operation: 'device.audio.get',
      status: 'SUCCESS',
      requestBytes: 8,
      requestCiphertext: 'test-ciphertext',
    });
    const page = { pageNo: 1, pageSize: 10 };
    expect((await repo.listAudits(page)).total).toBe(1);
    const pending = await repo.createSession({
      clientId,
      actorId: 1,
      actorName: user.username,
      expiresAtUtc: Date.now() + 60_000,
      sessionId: 'ops_retention12345678',
    });
    setEnv({ ONE_GATE_PROFILE: 'business', ONE_GATE_DEVICE_IDS: 'other-device' });
    expect((await repo.listAudits(page)).total).toBe(0);
    expect((await repo.listSessions(page)).total).toBe(0);
    expect(await repo.getSession(id)).toBeUndefined();
    expect(await repo.getAudit(1)).toBeUndefined();
    await expect(issue()).rejects.toThrow();
    expect(publish).toHaveBeenCalledTimes(1);
    await repo.expireSessions(pending.expiresAtUtc);
    await repo.cleanupAudits(pending.expiresAtUtc);
    setEnv({ ONE_GATE_PROFILE: 'personal', ONE_GATE_DEVICE_IDS: clientId });
    expect((await repo.getSession(pending.sessionId))?.status).toBe('PENDING_DEVICE');
    expect((await repo.listAudits(page)).total).toBe(1);
    await repo.expireSessions(pending.expiresAtUtc);
    await repo.cleanupAudits(pending.expiresAtUtc);
    expect((await repo.getSession(pending.sessionId))?.status).toBe('EXPIRED');
    expect((await repo.listAudits(page)).total).toBe(0);
  });
  it('rejects an invalid device or origin, consumes tickets once, reconnects and revokes both sockets', async () => {
    await expect(connect(url, { token: 'wrong' })).rejects.toThrow('upgrade rejected');
    await expect(connect(url, { origin: 'https://business.example', ticket })).rejects.toThrow(
      'upgrade rejected',
    );
    const operator = await browser();
    const mobile = await phone();
    expect(mobile.protocol).toBe(protocol);
    const hello = JSON.stringify({
      protocolVersion: 1,
      type: 'hello',
      sessionId,
      deviceId: clientId,
      capabilities: { operations },
    });
    const received = next(operator);
    mobile.send(hello);
    expect(await received).toBe(hello);
    const ended = disconnected(operator);
    operator.close(1000);
    await ended;
    await expect(browser()).rejects.toThrow('upgrade rejected');
    const hostControl = localOpsControl()!;
    expect(await hostControl.issueTicket(sessionId, await hashDeviceToken('second'), 2)).toBe(true);
    const second = await browser('second');
    expect(postgresDeviceOpsRepository.liveSessionTokenHash).toHaveBeenLastCalledWith(
      expect.objectContaining({ actorId: 1 }),
      2,
    );
    const closing = Promise.all([disconnected(second), disconnected(mobile)]);
    await hostControl.revoke(sessionId);
    expect(await closing).toEqual([1000, 1000]);
    await expect(phone()).rejects.toThrow('upgrade rejected');
    expect(await hostControl.issueTicket(sessionId, 'unused', 1)).toBe(false);
  });

  it('relays all ten fixed operations with encrypted audits and ordered, transient screenshot data', async () => {
    const mobile = await phone();
    const operator = await browser();
    const inserted = vi.spyOn(store, 'insertRequest').mockResolvedValue(true);
    const finished = vi.spyOn(store, 'finishResponse').mockResolvedValue(undefined);
    vi.spyOn(store, 'findAudit').mockResolvedValue({
      status: 'EXECUTING',
      operation: 'device.screen.capture',
      responseBytes: null,
    });
    vi.spyOn(store, 'claimArtifact').mockResolvedValue(true);
    for (const [i, operation] of operations.entries()) {
      const requestId = 'req_localtest12345' + i;
      const frame = { sessionId, requestId, operation, protocolVersion: 1 };
      const request = JSON.stringify({ ...frame, type: 'request', params: {} });
      const incoming = next(mobile);
      operator.send(request);
      expect(await incoming).toBe(request);
      const result = JSON.stringify({
        ...frame,
        type: 'response',
        status: 'SUCCESS',
        data: { result: 'test-fixture-data' },
      });
      const received = next(operator);
      if (operation === 'device.screen.capture') {
        const image = screenshotFrame(frame);
        mobile.send(image);
        mobile.send(result);
        expect(await received).toEqual(image);
        expect(await next(operator)).toBe(result);
      } else {
        mobile.send(result);
        expect(await received).toBe(result);
      }
    }
    expect(inserted).toHaveBeenCalledTimes(10);
    expect(finished).toHaveBeenCalledTimes(10);
    expect(store.claimArtifact).toHaveBeenCalledTimes(1);
    expect(inserted.mock.calls[0][0].ciphertext).not.toContain('device.ops.capabilities');
    expect(finished.mock.calls[0][0].ciphertext).not.toContain('test-fixture-data');
    const ended = disconnected(operator);
    operator.send(
      JSON.stringify({
        protocolVersion: 1,
        sessionId,
        requestId: 'req_denied',
        type: 'request',
        operation: 'unknown',
      }),
    );
    expect(await ended).toBe(1008);
    expect(inserted).toHaveBeenCalledTimes(10);
  });
  it('denies expired tickets, revoked scope, and requests after a terminal database event', async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 61_000);
    await expect(browser()).rejects.toThrow('upgrade rejected');
    clock.mockRestore();
    setEnv({ ONE_GATE_DEVICE_IDS: 'another-phone' });
    await expect(phone()).rejects.toThrow('upgrade rejected');
    setEnv({ ONE_GATE_DEVICE_IDS: clientId });
    const mobile = await phone();
    const operator = await browser();
    const closed = Promise.all([disconnected(mobile), disconnected(operator)]);
    vi.mocked(postgresDeviceOpsRepository.liveSessionTokenHash).mockResolvedValue(null);
    operator.send(
      JSON.stringify({
        protocolVersion: 1,
        sessionId,
        requestId: 'req_valid',
        type: 'request',
        operation: 'device.network.get',
      }),
    );
    await closed;
    await expect(phone()).rejects.toThrow('upgrade rejected');
  });

  it('revokes both sockets when a token rotates during an audit and never forwards the command', async () => {
    const mobile = await phone();
    const operator = await browser();
    const received = vi.fn();
    mobile.addEventListener('message', received);
    const closed = Promise.all([disconnected(mobile), disconnected(operator)]);
    const check = vi.mocked(postgresDeviceOpsRepository.liveSessionTokenHash);
    const insert = vi.spyOn(store, 'insertRequest').mockImplementation(async () => {
      check.mockResolvedValue('rotated-hash');
      return true;
    });
    operator.send(
      JSON.stringify({
        protocolVersion: 1,
        sessionId,
        requestId: 'req_revocation',
        type: 'request',
        operation: 'device.audio.get',
      }),
    );
    await closed;
    expect(insert).toHaveBeenCalledTimes(1);
    expect(received).not.toHaveBeenCalled();
    expect(store.updateSession).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId }),
      expect.objectContaining({ status: 'CLOSED', terminal: true, code: 'OPS_ACCESS_REVOKED' }),
    );
    check.mockResolvedValue('original-hash');
    expect(await localOpsControl()!.issueTicket(sessionId, 'new', 1)).toBe(false);
    await expect(phone()).rejects.toThrow('upgrade rejected');
  });

  it('disconnects idle sockets when the device or operator loses access', async () => {
    await host.close();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      host = attachLocalMobileOps(server, { run: (run) => run() });
      const control = localOpsControl()!;
      await control.ready();
      await control.init(
        { sessionId, clientId, expiresAt: Date.now() + 60_000, actorId: 1 },
        await hashDeviceToken(ticket),
      );
      const mobile = await phone();
      const operator = await browser();
      const closed = Promise.all([disconnected(mobile), disconnected(operator)]);
      vi.mocked(postgresDeviceOpsRepository.liveSessionTokenHash).mockResolvedValue(null);
      await vi.advanceTimersByTimeAsync(5000);
      await closed;
      expect(store.updateSession).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId }),
        expect.objectContaining({ code: 'OPS_ACCESS_REVOKED', terminal: true }),
      );
      expect(await control.issueTicket(sessionId, 'new', 1)).toBe(false);
    } finally {
      await host.close();
      vi.useRealTimers();
    }
  });
});
