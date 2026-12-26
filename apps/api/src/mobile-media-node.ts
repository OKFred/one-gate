import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { isAbsolute } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { withPostgresTransaction } from '@hodor/core/db/postgresql/runtime.js';
import { getEnv } from '@hodor/core/utils/env.js';
import { tokenUtils } from '@hodor/core/utils/token.js';
import { assertPostgresAuthority } from '@hodor/core/middleware/auth/permission.js';
import { BusinessError } from '@hodor/core/middleware/errorHandler/businessError/index.js';
import type { UserObj } from '@hodor/core/types/app.js';
import { bindTaskMedia } from '@hodor/admin/mobile/async-task/media.js';
import { getDeviceTask } from '@hodor/admin/mobile/async-task/facade.js';
import { TaskRuntimeRepository } from '@hodor/admin/mobile/async-task/runtime/repository.js';
import {
  parseTaskRuntimeSnapshot,
  TASK_RUNTIME_TTL_MS,
} from '@hodor/admin/mobile/async-task/runtime/domain.js';
import { isDeviceOwned } from '@hodor/admin/mobile/common/device-scope.js';
import { verifyDeviceReportToken } from '@hodor/admin/mobile/device/facade.js';
import { TaskMediaStore, parseMediaEvent } from './mobile-media-store.js';
import { mediaPolicy, mediaTicket, parseSignal } from './mobile-media-policy.js';

type Database = { run<T>(fn: () => Promise<T>): Promise<T> };
type Task = NonNullable<Awaited<ReturnType<typeof getDeviceTask>>>;
type Room = {
  task: Task;
  sessionId: string;
  token: string;
  control: WebSocket;
  viewer?: WebSocket;
  publisher?: WebSocket;
  user?: UserObj;
  policy?: ReturnType<typeof mediaPolicy>;
  ticket?: { value: string; user: UserObj; until: number };
  publishTicket?: { value: string; until: number };
  offer?: ReturnType<typeof parseSignal>;
  answered?: boolean;
  tail: Promise<void>;
  checking?: boolean;
  until: number;
};
const protocol = 'gate.media.v1';
const send = (peer: WebSocket | undefined, data: unknown) => {
  if (!peer || peer.readyState !== WebSocket.OPEN) return;
  if (peer.bufferedAmount > 512 * 1024) return peer.terminate();
  peer.send(JSON.stringify(data));
};

/** Only the current device execution can create a room. A viewer cannot dispatch a task. */
export function createTaskMediaGateway(database: Database, origin: URL) {
  const root = getEnv('ONE_GATE_MEDIA_ROOT');
  if (!root) return;
  if (!isAbsolute(root)) throw Error('MEDIA_ROOT_INVALID');
  const store = new TaskMediaStore(root, Number(getEnv('ONE_GATE_MEDIA_DAYS') || 7));
  const rooms = new Map<string, Room>();
  const runtime = new TaskRuntimeRepository();
  const prefix = (getEnv('BASE_API_PATH') || '/api/v1') + '/mobile-media/';
  const ws = new WebSocketServer({
    noServer: true,
    maxPayload: 360 * 1024,
    perMessageDeflate: false,
  });
  let closed = false;
  const enabled = () => !closed && getEnv('ONE_GATE_MAINTENANCE') !== '1';
  const attached = (r: Room) => enabled() && rooms.get(r.task.taskId) === r;
  const granted = (r: Room) => attached(r) && r.until > Date.now();

  async function current(task: Task, token: string, sessionId: string, terminalWindow = false) {
    if (
      !enabled() ||
      !isDeviceOwned(task.clientId) ||
      task.protocolVersion !== 2 ||
      task.finishedAtUtc !== null ||
      !task.traceId ||
      !task.scriptId ||
      !['PENDING', 'RUNNING'].includes(task.status) ||
      task.expiresAtUtc + (terminalWindow ? 4000 : 0) <= Date.now()
    )
      return false;
    // The same task ID must never grant observation of a subsequent device process.
    const reference = JSON.parse(task.script) as { sessionId?: unknown; scenario?: unknown };
    if (!reference?.scenario || reference.sessionId !== sessionId) return false;
    await verifyDeviceReportToken(task.clientId, token);
    const snapshot = await runtime.get(task.clientId);
    if (
      !snapshot ||
      snapshot.sessionId !== sessionId ||
      snapshot.receivedTimeUtc > Date.now() ||
      Date.now() - snapshot.receivedTimeUtc > TASK_RUNTIME_TTL_MS
    )
      return false;
    const state = parseTaskRuntimeSnapshot(JSON.parse(snapshot.snapshotJson));
    return (
      state.deviceId === task.clientId &&
      state.sessionId === sessionId &&
      state.running?.taskId === task.taskId &&
      state.running.scriptId === task.scriptId
    );
  }
  async function stillRunning(r: Room, terminal = false) {
    const currentTask = await getDeviceTask(r.task.taskId);
    return (
      !!currentTask &&
      currentTask.traceId === r.task.traceId &&
      currentTask.clientId === r.task.clientId &&
      currentTask.script === r.task.script &&
      current(currentTask, r.token, r.sessionId, terminal)
    );
  }
  async function allowed(user: UserObj) {
    if (user.principal.kind !== 'user' || tokenUtils.verifyToken(user.token)?.userId !== user.id)
      return false;
    await withPostgresTransaction(
      () => assertPostgresAuthority(user, 'watch', 'admin.mobile.async_task'),
      { readOnly: true },
    );
    return true;
  }
  function stop(r: Room) {
    const { viewer, publisher } = r;
    r.viewer = r.publisher = r.publishTicket = r.ticket = r.offer = r.user = undefined;
    r.answered = false;
    if (viewer) send(r.control, { type: 'stop' });
    viewer?.close(1000);
    publisher?.close(1000);
  }
  function end(r: Room) {
    if (rooms.get(r.task.taskId) !== r) return;
    rooms.delete(r.task.taskId);
    stop(r);
    r.control.close(1000);
  }
  function enqueue(r: Room, fn: () => Promise<void>) {
    r.tail = r.tail
      .then(async () => {
        if (granted(r)) await fn();
        else end(r);
      })
      .catch(() => end(r));
    return r.tail;
  }
  const unbind = bindTaskMedia({
    async watch(task, user) {
      const r = rooms.get(task.taskId);
      if (
        !r ||
        !granted(r) ||
        r.task.clientId !== task.clientId ||
        r.task.traceId !== task.traceId ||
        task.expiresAtUtc <= Date.now() ||
        r.viewer ||
        task.finishedAtUtc !== null ||
        !(await allowed(user)) ||
        !granted(r) ||
        r.viewer
      )
        throw new BusinessError('MEDIA_UNAVAILABLE');
      const value = mediaTicket();
      r.ticket = { value, user, until: Date.now() + 15000 };
      return { ticket: value, url: 'wss://' + origin.host + prefix + 'view/' + task.taskId };
    },
    replay: (task, seq) => store.replay(task, seq),
    erase: (task) => store.erase(task.taskId),
  });

  function connect(r: Room, peer: WebSocket, role: 'control' | 'publish' | 'view') {
    const view = role === 'view';
    if (role === 'control') {
      rooms.set(r.task.taskId, r);
      send(peer, { type: 'lease', live: false });
    } else if (view) {
      r.viewer = peer;
      r.policy = mediaPolicy();
      send(r.control, { type: 'lease', live: true });
      if (r.policy) {
        r.publishTicket = { value: mediaTicket(), until: Date.now() + 15000 };
        send(peer, r.policy);
        send(r.control, { type: 'start', ticket: r.publishTicket.value });
      } else send(peer, { type: 'frames' });
    } else {
      r.publisher = peer;
      send(peer, r.policy);
      if (r.offer) send(peer, r.offer);
    }
    peer.on('error', () => peer.terminate());
    peer.once('close', () => {
      if (role === 'control') end(r);
      else if (peer === r.viewer) stop(r);
      else if (peer === r.publisher) {
        r.publisher = undefined;
        send(r.viewer, { type: 'frames' });
      }
    });
    peer.on('message', (data, binary) => {
      if (binary || !granted(r)) return peer.close(1008);
      peer.pause();
      void enqueue(r, async () => {
        if (role === 'control') {
          const { event, image } = parseMediaEvent(data.toString());
          const terminal = event.type === 'missed' || event.type === 'exception';
          if (
            !terminal &&
            ((event.type === 'frame' && !r.viewer) || r.task.expiresAtUtc <= Date.now())
          ) {
            send(peer, { type: 'ack', seq: event.seq });
            return;
          }
          const viewer = r.viewer;
          if ((terminal || image) && !(await database.run(() => stillRunning(r, true))))
            return end(r);
          if (!granted(r)) return;
          if (!terminal && image && (r.viewer !== viewer || r.task.expiresAtUtc <= Date.now())) {
            send(peer, { type: 'ack', seq: event.seq });
            return;
          }
          const saved = await store.append(r.task, event, image);
          if (!granted(r)) return;
          send(peer, { type: 'ack', seq: event.seq });
          if (terminal) return end(r);
          if (!saved || !viewer || r.viewer !== viewer) return;
          if (event.type === 'frame') send(viewer, { type: 'frame', image, event });
          else send(r.viewer, { type: 'step', event });
          return;
        }
        if (peer !== (view ? r.viewer : r.publisher) || !r.policy) return;
        const signal = parseSignal(data.toString(), view, r.policy.relay);
        if (signal.type === 'ended') {
          peer.close(1000);
          return;
        }
        if (view) {
          if (r.offer) return peer.close(1008);
          r.offer = signal;
          send(r.publisher, signal);
        } else {
          if (!r.offer || r.answered) return peer.close(1008);
          r.answered = true;
          send(r.viewer, signal);
        }
      }).finally(() => peer.resume());
    });
  }
  async function authorize(request: IncomingMessage, socket: Duplex, head: Buffer) {
    const path = (request.url ?? '').slice(prefix.length);
    const match = /^(control|publish|view)\/([a-zA-Z0-9_-]{8,100})$/.exec(path);
    const headers = request.headers;
    if (!match || !enabled() || request.method !== 'GET' || headers.host !== origin.host)
      throw Error();
    const [, role, id] = match;
    const sub = headers['sec-websocket-protocol'];
    const upgrade = (fn: (peer: WebSocket) => void) => {
      if (socket.destroyed || !enabled()) throw Error();
      ws.handleUpgrade(request, socket, head, fn);
    };
    if (role === 'control') {
      const token = headers.authorization?.match(/^Device (\S+)$/)?.[1];
      const sessionId = headers['x-session-id'];
      if (
        !token ||
        typeof sessionId !== 'string' ||
        headers.origin ||
        sub !== protocol ||
        rooms.has(id)
      )
        throw Error();
      const task = await getDeviceTask(id);
      if (
        !task ||
        task.clientId !== headers['x-device-id'] ||
        task.traceId !== headers['x-trace-id'] ||
        !(await current(task, token, sessionId)) ||
        rooms.has(id)
      )
        throw Error();
      upgrade((control) =>
        connect(
          { task, token, sessionId, control, until: Date.now() + 5000, tail: Promise.resolve() },
          control,
          'control',
        ),
      );
      return;
    }
    const r = rooms.get(id);
    if (!r || !granted(r) || r.task.expiresAtUtc <= Date.now()) throw Error();
    if (role === 'view') {
      const ticket = r.ticket;
      if (
        !ticket ||
        headers.origin !== origin.origin ||
        sub !== 'ticket.' + ticket.value ||
        r.viewer ||
        !(await allowed(ticket.user)) ||
        !(await stillRunning(r)) ||
        !granted(r) ||
        r.ticket !== ticket ||
        ticket.until <= Date.now()
      )
        throw Error();
      r.ticket = undefined;
      r.user = ticket.user;
      upgrade((peer) => connect(r, peer, 'view'));
    } else {
      if (
        headers.origin ||
        !r.viewer ||
        r.publisher ||
        !r.publishTicket ||
        r.publishTicket.until <= Date.now() ||
        sub !== 'ticket.' + r.publishTicket.value
      )
        throw Error();
      r.publishTicket = undefined;
      upgrade((peer) => connect(r, peer, 'publish'));
    }
  }
  async function renew(r: Room) {
    if (!(await stillRunning(r, true))) return end(r);
    if (r.task.expiresAtUtc <= Date.now()) stop(r);
    const user = r.user;
    if (user && !(await allowed(user).catch(() => false)) && r.user === user) stop(r);
    if (!granted(r)) return end(r);
    r.until = Date.now() + 5000;
    send(r.control, { type: 'lease', live: !!r.viewer });
    send(r.viewer, { type: 'lease' });
    send(r.publisher, { type: 'lease' });
  }
  const sweep = setInterval(() => {
    for (const r of rooms.values()) {
      if (!granted(r)) {
        end(r);
        continue;
      }
      if (r.checking) continue;
      r.checking = true;
      void database
        .run(() => renew(r))
        .catch(() => end(r))
        .finally(() => {
          r.checking = false;
        });
    }
  }, 2000);
  const cleanup = () =>
    store
      .cleanup((id) => database.run(() => getDeviceTask(id)))
      .catch(() => console.error('MEDIA_CLEANUP_FAILED'));
  const purge = setInterval(() => void cleanup(), 3600000);
  purge.unref();
  sweep.unref();
  void cleanup();
  return {
    upgrade(request: IncomingMessage, socket: Duplex, head: Buffer) {
      if (!request.url?.startsWith(prefix)) return false;
      void database.run(() => authorize(request, socket, head)).catch(() => socket.destroy());
      return true;
    },
    async close() {
      closed = true;
      unbind();
      clearInterval(purge);
      clearInterval(sweep);
      const active = [...rooms.values()];
      for (const r of active) end(r);
      for (const peer of ws.clients) peer.terminate();
      ws.close();
      await Promise.allSettled(active.map((r) => r.tail));
    },
  };
}
