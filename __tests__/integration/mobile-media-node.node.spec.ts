import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'undici';
import { it, expect, vi } from 'vitest';
import type { UserObj } from '@hodor/core/types/app.js';
import { getEnv, setEnv } from '@hodor/core/utils/env.js';
import * as auth from '@hodor/core/middleware/auth/permission.js';
import { tokenUtils } from '@hodor/core/utils/token.js';
import * as device from '@hodor/admin/mobile/device/facade.js';
import * as tasks from '@hodor/admin/mobile/async-task/facade.js';
import { TaskRuntimeRepository } from '@hodor/admin/mobile/async-task/runtime/repository.js';
import { taskMediaAccess } from '@hodor/admin/mobile/async-task/media.js';
import { attachLocalMobileOps } from '../../apps/api/src/mobile-ops-node.js';
import { parseSignal } from '../../apps/api/src/mobile-media-policy.js';

it('rejects multiple video tracks, audio, inbound control and non-relay candidates', () => {
  const video = 'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 107\r\na=recvonly\r\n';
  const parse = (sdp: string) => parseSignal(JSON.stringify({ type: 'offer', sdp }), true, true);
  expect(parse(video).type).toBe('offer');
  for (const sdp of [
    video + video,
    video.replace('video', 'audio'),
    video.replace('recvonly', 'sendrecv'),
    video + 'a=candidate:1 1 udp 1 127.0.0.1 443 typ host\r\n',
  ])
    expect(() => parse(sdp)).toThrow();
});

it('keeps only the terminal picture for a failed task that never had a viewer', () =>
  exerciseMediaSession('unattended'));

it(
  'consumes one viewer grant, revokes access and accepts a terminal picture after revocation',
  () => exerciseMediaSession('revoked'),
  12000,
);

async function exerciseMediaSession(mode: 'unattended' | 'revoked') {
  const root = await mkdtemp(join(tmpdir(), 'task-gateway-'));
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('No server');
  const origin = 'https://127.0.0.1:' + address.port;
  const taskId = 'task-lab-1234',
    traceId = 'trace-lab-1234',
    clientId = 'fixture-phone',
    sessionId = 'test-session',
    scriptId = 'acme.demo';
  const env = {
    ONE_GATE_PROFILE: 'personal',
    APP_PUBLIC_ORIGIN: origin,
    BASE_API_PATH: '/api/v1',
    ONE_GATE_DEVICE_IDS: clientId,
    ONE_GATE_MEDIA_ROOT: root,
    ONE_GATE_MEDIA_LAN: '1',
    ONE_GATE_MEDIA_TURN_URL: '',
    ONE_GATE_MEDIA_TURN_SECRET: '',
    MOBILE_SENSITIVE_DATA_KEY: Buffer.alloc(32, 7).toString('base64url'),
  };
  const original = Object.fromEntries(Object.keys(env).map((k) => [k, getEnv(k)]));
  setEnv(env);
  const user = { id: 17, principal: { kind: 'user', userId: 17 }, token: 'test' } as UserObj;
  const now = Date.now();
  const snapshot = {
    protocolVersion: 2,
    deviceId: clientId,
    timestamp: now,
    sessionId,
    sessionStartedAt: now - 1000,
    revision: 1,
    running: {
      taskId,
      scriptId,
      priority: 'LOW',
      createdAt: now - 1000,
      startedAt: now - 500,
      position: null,
      phase: 'RUNNING',
      cancellable: true,
    },
    queued: [],
  };
  vi.spyOn(tasks, 'getDeviceTask').mockResolvedValue({
    taskId,
    traceId,
    clientId,
    protocolVersion: 2,
    scriptId,
    script: JSON.stringify({ scenario: { bundleId: 'fixture' }, sessionId }),
    status: 'PENDING',
    expiresAtUtc: now + 60_000,
    finishedAtUtc: null,
  } as Awaited<ReturnType<typeof tasks.getDeviceTask>>);
  vi.spyOn(device, 'verifyDeviceReportToken').mockImplementation(async (id, token) => {
    if (id !== clientId || token !== 'test') throw Error('Bad device');
  });
  vi.spyOn(TaskRuntimeRepository.prototype, 'get').mockResolvedValue({
    clientId,
    sessionId,
    sessionStartedAt: now - 1000,
    revision: 1,
    deviceTimeUtc: now,
    receivedTimeUtc: now,
    snapshotJson: JSON.stringify(snapshot),
  });
  vi.spyOn(tokenUtils, 'verifyToken').mockReturnValue({
    userId: 17,
    username: 'fixture',
    exp: now + 60000,
  });
  const permission = vi.spyOn(auth, 'assertPostgresAuthority').mockResolvedValue(undefined);
  const host = attachLocalMobileOps(server, { run: (fn) => fn() });
  const connect = (role: string, protocol: string, headers: Record<string, string>) => {
    const ws = new WebSocket(
      origin.replace('https:', 'ws:') + '/api/v1/mobile-media/' + role + '/' + taskId,
      { headers, protocols: [protocol] },
    );
    const events: Record<string, unknown>[] = [];
    ws.onmessage = (e) => events.push(JSON.parse(String(e.data)));
    return new Promise<{ ws: WebSocket; events: typeof events }>((resolve, reject) => {
      ws.onopen = () => resolve({ ws, events });
      ws.onerror = () => reject(Error('denied'));
    });
  };
  try {
    const headers = {
      Authorization: 'Device test',
      'X-Device-Id': clientId,
      'X-Trace-Id': traceId,
      'X-Session-Id': sessionId,
    };
    await expect(
      connect('control', 'gate.media.v1', { ...headers, 'X-Session-Id': 'wrong' }),
    ).rejects.toThrow();
    const control = await connect('control', 'gate.media.v1', headers);
    const { task, controller } = await taskMediaAccess(taskId, user);
    const image = 'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA';
    const frame = { type: 'frame', step: 'check', seq: 1, elapsedMs: 200, image };
    control.ws.send(JSON.stringify(frame));
    await vi.waitFor(() =>
      expect(control.events.some((e) => e.type === 'ack' && e.seq === 1)).toBe(true),
    );
    expect((await controller.replay(task)).events).toHaveLength(0);
    if (mode === 'unattended') {
      const step = { type: 'step', step: 'check', seq: 2, elapsedMs: 300 };
      const stop = { type: 'exception', step: 'controlled_stop', seq: 3, elapsedMs: 400 };
      control.ws.send(JSON.stringify(step));
      control.ws.send(JSON.stringify({ ...stop, image }));
      await vi.waitFor(() => expect(control.ws.readyState).toBe(WebSocket.CLOSED));
      expect(control.events).toContainEqual({ type: 'ack', seq: stop.seq });
      expect(control.events).toContainEqual({ type: 'lease', live: false });
      expect(control.events.some((e) => e.live === true || e.type === 'start')).toBe(false);
      expect(permission).not.toHaveBeenCalled();
      const finished = { ...task, status: 'FAILURE' as const, finishedAtUtc: Date.now() };
      const replay = await controller.replay(finished);
      expect(replay.events).toEqual([step, stop]);
      expect(replay.image).toBeUndefined();
      expect(replay.expiresAt).toBe(finished.finishedAtUtc + 7 * 86_400_000);
      expect((await readdir(join(root, taskId))).sort()).toEqual([String(stop.seq), 'events']);
      await expect(controller.replay(finished, frame.seq)).rejects.toThrow('MEDIA_MISSING');
      for (let read = 0; read < 2; read++) {
        expect((await controller.replay(finished, stop.seq)).image).toBe(
          'data:image/webp;base64,' + image,
        );
      }
      return;
    }
    permission.mockRejectedValueOnce(Error('denied'));
    await expect(controller.watch(task, user)).rejects.toThrow();
    const grant = await controller.watch(task, user);
    const ticket = 'ticket.' + grant.ticket;
    await expect(connect('view', ticket, { Origin: 'https://wrong.example' })).rejects.toThrow();
    const view = await connect('view', ticket, { Origin: origin });
    await expect(connect('view', ticket, { Origin: origin })).rejects.toThrow();
    await vi.waitFor(() => expect(control.events.some((e) => e.type === 'start')).toBe(true));
    const publisher = await connect(
      'publish',
      'ticket.' + control.events.find((e) => e.type === 'start')?.ticket,
      {},
    );
    view.ws.send(
      JSON.stringify({
        type: 'offer',
        sdp: 'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 107\r\na=recvonly\r\n',
      }),
    );
    await vi.waitFor(() => expect(publisher.events.some((e) => e.type === 'offer')).toBe(true));
    publisher.ws.close();
    await vi.waitFor(() => expect(view.events.some((e) => e.type === 'frames')).toBe(true));
    control.ws.send(JSON.stringify({ ...frame, seq: 2 }));
    await vi.waitFor(() => expect(view.events.some((e) => e.type === 'frame')).toBe(true));
    expect((await controller.replay(task, 2)).image).toBe('data:image/webp;base64,' + image);
    permission.mockRejectedValue(Error('revoked'));
    await vi.waitFor(() => expect(view.ws.readyState).toBe(WebSocket.CLOSED), { timeout: 4000 });
    expect(control.events.some((e) => e.type === 'stop')).toBe(true);
    control.ws.send(
      JSON.stringify({
        type: 'exception',
        step: 'controlled_stop',
        seq: 3,
        elapsedMs: 1200,
        image,
      }),
    );
    await vi.waitFor(() =>
      expect(control.events.some((e) => e.type === 'ack' && e.seq === 3)).toBe(true),
    );
    expect((await controller.replay(task)).events.map((e) => e.type)).toEqual([
      'frame',
      'exception',
    ]);
  } finally {
    await host.close();
    server.close();
    vi.restoreAllMocks();
    setEnv(original);
    await rm(root, { recursive: true, force: true });
  }
}
