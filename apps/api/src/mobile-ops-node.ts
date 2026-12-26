import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { ServerType } from '@hono/node-server';
import { WebSocket, WebSocketServer } from 'ws';
import { getEnv } from '@hodor/core/utils/env.js';
import { isMobileOpsSessionId } from '@hodor/core/runtime/backplane.js';
import { isDeviceOwned } from '@hodor/admin/mobile/common/device-scope.js';
import { verifyDeviceReportToken } from '@hodor/admin/mobile/device/facade.js';
import { hashDeviceToken } from '@hodor/admin/mobile/device/infrastructure/crypto.js';
import { bindLocalOpsControl } from '@hodor/admin/mobile/device-ops/local-control.js';
import { postgresDeviceOpsRepository } from '@hodor/admin/mobile/device-ops/repository.pg.js';
import { OPS_MAX_ARTIFACT_BYTES, OPS_MAX_ARTIFACT_HEADER_BYTES } from './mobile-ops-artifact.js';
import { postgresPersistence, type SessionMetadata } from './mobile-ops-persistence.js';
import { relayMobileOpsFrame, type OpsRole } from './mobile-ops-relay.js';
import { createTaskMediaGateway } from './mobile-media-node.js';

interface ScopedDatabase {
  run<T>(operation: () => Promise<T>): Promise<T>;
}

const protocol = 'autojs6-ops-v1';
const maxBytes = OPS_MAX_ARTIFACT_BYTES + OPS_MAX_ARTIFACT_HEADER_BYTES + 4;

interface LocalSession {
  metadata: SessionMetadata;
  reportTokenHash: string;
  operatorId: number;
  ticket?: { hash: string; expiresAt: number; operatorId: number };
  peers: Partial<Record<OpsRole, WebSocket>>;
  tail: Promise<void>;
  checking?: boolean;
}

/** Serialize ticket use, relay and disconnect even when individual database operations await I/O. */
function enqueue<T>(session: LocalSession, operation: () => Promise<T>): Promise<T> {
  const next = session.tail.then(operation);
  session.tail = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

function reject(socket: Duplex, status: number) {
  if (!socket.destroyed)
    socket.end(`HTTP/1.1 ${status} Rejected\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

/** Mount a personal session relay behind the LAN TLS terminator. Tokens never travel in query strings. */
export function attachLocalMobileOps(server: ServerType, database: ScopedDatabase) {
  const origin = new URL(getEnv('APP_PUBLIC_ORIGIN') || '');
  if (origin.protocol !== 'https:' || origin.origin !== getEnv('APP_PUBLIC_ORIGIN'))
    throw new Error('OPS_LOCAL_ORIGIN_INVALID');
  const prefix = (getEnv('BASE_API_PATH') || '/api/v1') + '/admin/mobile/device-ops/ws/';
  const sessions = new Map<string, LocalSession>();
  const media = createTaskMediaGateway(database, origin);
  const ws = new WebSocketServer({
    noServer: true,
    maxPayload: maxBytes,
    perMessageDeflate: false,
    handleProtocols: () => protocol,
  });
  let closed = false;
  const disabled = () => closed || getEnv('ONE_GATE_MAINTENANCE') === '1';

  let startup: Promise<void> | undefined;

  function revoke(session: LocalSession, reason: string) {
    if (sessions.get(session.metadata.sessionId) !== session) return;
    sessions.delete(session.metadata.sessionId);
    session.ticket = undefined;
    for (const peer of Object.values(session.peers)) peer.close(1000, reason);
  }

  function markRevoked(metadata: SessionMetadata) {
    return postgresPersistence.updateSession(metadata, {
      status: 'CLOSED',
      terminal: true,
      code: 'OPS_ACCESS_REVOKED',
      message: 'Operations access revoked',
    });
  }

  async function active(session: LocalSession) {
    const { sessionId, clientId, expiresAt } = session.metadata;
    if (
      sessions.get(sessionId) !== session ||
      disabled() ||
      expiresAt <= Date.now() ||
      !isDeviceOwned(clientId)
    )
      return false;
    const hash = await postgresDeviceOpsRepository.liveSessionTokenHash(
      session.metadata,
      session.operatorId,
    );
    if (sessions.get(sessionId) !== session || disabled() || expiresAt <= Date.now()) return false;
    if (hash === session.reportTokenHash) return true;
    revoke(session, 'OPS_ACCESS_REVOKED');
    await markRevoked(session.metadata);
    return false;
  }

  const unbind = bindLocalOpsControl({
    async ready() {
      if (disabled()) throw new Error('OPS_LOCAL_CLOSED');
      startup ??= postgresDeviceOpsRepository.closeOrphanedSessions();
      try {
        await startup;
      } catch (error) {
        startup = undefined;
        throw error;
      }
    },
    websocketUrl: (id) => `wss://${origin.host}${prefix}${id}`,
    async init(metadata, hash) {
      if (disabled() || sessions.has(metadata.sessionId) || !isDeviceOwned(metadata.clientId)) {
        throw new Error('OPS_LOCAL_SESSION_INVALID');
      }
      const reportTokenHash = await postgresDeviceOpsRepository.liveSessionTokenHash(
        metadata,
        metadata.actorId,
      );
      if (!reportTokenHash || disabled()) {
        await markRevoked(metadata);
        throw new Error('OPS_LOCAL_SESSION_INVALID');
      }
      sessions.set(metadata.sessionId, {
        metadata,
        reportTokenHash,
        operatorId: metadata.actorId,
        ticket: { hash, expiresAt: Date.now() + 60_000, operatorId: metadata.actorId },
        peers: {},
        tail: Promise.resolve(),
      });
    },
    async issueTicket(sessionId, hash, operatorId) {
      const session = sessions.get(sessionId);
      if (!session) return false;
      return enqueue(session, async () => {
        if (!(await active(session))) return false;
        session.ticket = { hash, expiresAt: Date.now() + 60_000, operatorId };
        return true;
      });
    },
    async revoke(sessionId) {
      const session = sessions.get(sessionId);
      if (!session) return;
      revoke(session, 'OPS_SESSION_CLOSED');
      await session.tail;
    },
  });

  // Confirm exclusive personal ownership before touching any database rows. If the
  // database is still starting, ready() will retry inside the next HTTP request.
  startup = database.run(() => postgresDeviceOpsRepository.closeOrphanedSessions());
  void startup.catch(() => {
    startup = undefined;
  });

  function connect(session: LocalSession, role: OpsRole, peer: WebSocket) {
    session.peers[role] = peer;
    peer.binaryType = 'arraybuffer';
    peer.on('error', () => peer.terminate());
    peer.on('close', () => {
      if (session.peers[role] === peer) delete session.peers[role];
    });
    peer.on('message', (raw, binary) => {
      // Do not accumulate a queue of unbounded screenshots while the database is busy.
      peer.pause();
      void enqueue(session, () =>
        database.run(async () => {
          if (session.peers[role] !== peer || peer.readyState !== WebSocket.OPEN) return;
          const canRelay = async () => {
            if (await active(session)) return true;
            revoke(session, 'OPS_SESSION_INVALID');
            return false;
          };
          if (!(await canRelay())) return;
          const other = session.peers[role === 'device' ? 'operator' : 'device'];
          // Never retain an operation for a phone which is not yet connected. Devices
          // send their capabilities in hello when the browser wins the connection race.
          if (role === 'operator' && other?.readyState !== WebSocket.OPEN) return;
          if (binary && !(raw instanceof ArrayBuffer)) {
            peer.close(1008, 'OPS_FRAME_INVALID');
            return;
          }
          await relayMobileOpsFrame(
            {
              role,
              active: canRelay,
              close: (code, reason) => peer.close(code, reason),
              send: (data) => {
                if (other?.readyState !== WebSocket.OPEN) return;
                if (other.bufferedAmount > maxBytes) other.close(1013, 'OPS_PEER_BUSY');
                else other.send(data);
              },
            },
            session.metadata,
            raw instanceof ArrayBuffer ? raw : raw.toString(),
            postgresPersistence,
          );
        }),
      )
        .catch(() => peer.close(1011, 'OPS_SOCKET_ERROR'))
        .finally(() => peer.resume());
    });
  }

  async function authorize(
    request: IncomingMessage,
    session: LocalSession,
    role: OpsRole,
    ticket: string,
  ) {
    if (!(await active(session))) return 410;
    if (session.peers[role]) return 409;
    if (role === 'device') {
      const token = request.headers.authorization?.match(/^Device (\S+)$/)?.[1];
      if (!token) return 401;
      try {
        await verifyDeviceReportToken(session.metadata.clientId, token);
      } catch {
        return 401;
      }
    } else {
      if (request.headers.origin !== origin.origin) return 403;
      const expected = session.ticket;
      if (
        !ticket ||
        !expected ||
        (await hashDeviceToken(ticket)) !== expected.hash ||
        expected.expiresAt <= Date.now()
      )
        return 401;
      session.operatorId = expected.operatorId;
      session.ticket = undefined;
    }
    return (await active(session)) ? 101 : 410;
  }

  function upgrade(request: IncomingMessage, socket: Duplex, head: Buffer) {
    const onError = () => socket.destroy();
    socket.on('error', onError);
    if (media?.upgrade(request, socket, head)) return;
    const path = request.url || '';
    const id = path.slice(prefix.length);
    if (disabled()) return reject(socket, 503);
    if (
      request.method !== 'GET' ||
      request.headers.host !== origin.host ||
      !path.startsWith(prefix) ||
      !isMobileOpsSessionId(id)
    )
      return reject(socket, 404);
    const protocols = (request.headers['sec-websocket-protocol'] || '')
      .split(',')
      .map((s) => s.trim());
    if (!protocols.includes(protocol)) return reject(socket, 401);
    const role: OpsRole = request.headers.authorization ? 'device' : 'operator';
    const ticket = protocols.find((s) => s.startsWith('ticket.'))?.slice(7) || '';
    const session = sessions.get(id);
    if (!session) return reject(socket, 410);
    void enqueue(session, async () => {
      const status = await database.run(() => authorize(request, session, role, ticket));
      if (socket.destroyed) return;
      if (status !== 101) return reject(socket, status);
      if (disabled() || sessions.get(id) !== session) return reject(socket, 410);
      ws.handleUpgrade(request, socket, head, (peer) => {
        socket.off('error', onError);
        connect(session, role, peer);
      });
    }).catch(() => reject(socket, 503));
  }

  server.on('upgrade', upgrade);
  // This timer belongs to the host. Creating it inside a request would inherit a closed SQL scope.
  let ticks = 0;
  const sweep = setInterval(() => {
    const revalidate = ++ticks % 5 === 0;
    for (const session of sessions.values()) {
      if (session.metadata.expiresAt <= Date.now()) {
        revoke(session, 'OPS_SESSION_EXPIRED');
        continue;
      }
      if (session.ticket && session.ticket.expiresAt <= Date.now()) session.ticket = undefined;
      // Idle sockets receive no frames. Only one background check may wait on a slow database.
      if (!revalidate || session.checking) continue;
      session.checking = true;
      void enqueue(session, () => database.run(() => active(session)))
        .then((valid) => {
          if (!valid) revoke(session, 'OPS_SESSION_INVALID');
        })
        .catch(() => revoke(session, 'OPS_SOCKET_ERROR'))
        .finally(() => {
          session.checking = false;
        });
    }
  }, 1000);
  sweep.unref();
  let stopping: Promise<void> | undefined;
  return {
    close() {
      return (stopping ??= (async () => {
        closed = true;
        clearInterval(sweep);
        server.off('upgrade', upgrade);
        await media?.close();
        unbind();
        const pending = [...sessions.values()];
        for (const session of pending) revoke(session, 'OPS_HOST_CLOSED');
        for (const peer of ws.clients) peer.terminate();
        ws.close();
        await Promise.allSettled([...pending.map((session) => session.tail), startup]);
      })());
    },
  };
}
