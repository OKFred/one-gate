import { setEnv } from "@hodor/core/utils/env.js";
import {
  encryptSensitiveText,
  hashDeviceToken,
} from "@hodor/admin/mobile/device/infrastructure/crypto.js";
import {
  MobileOpsArtifactError,
  parseMobileOpsArtifactFrame,
} from "./mobile-ops-artifact.js";
import {
  withMobileOpsPersistence,
  type MobileOpsEnvironment,
  type MobileOpsPersistence,
  type SessionMetadata,
} from "./mobile-ops-persistence.js";

const MAX_FRAME_BYTES = 64 * 1024;
const ALLOWED_OPERATIONS = new Set([
  "device.ops.capabilities",
  "device.audio.get",
  "device.audio.set",
  "device.audio.mute",
  "device.audio.unmute",
  "device.storage.stat",
  "device.files.list",
  "device.foreground.get",
  "device.network.get",
  "device.screen.capture",
]);

interface SocketAttachment {
  role: "device" | "operator";
  sessionId: string;
}

/** Return a JSON response for internal Durable Object control calls. */
function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** Per-session WebSocket coordinator with hibernation support. */
export class MobileOpsSession implements DurableObject {
  private operationTail: Promise<void> = Promise.resolve();

  /** Create a session Durable Object. */
  constructor(
    private readonly state: DurableObjectState,
    private readonly env: MobileOpsEnvironment
  ) {}

  /** Load required session metadata. */
  private async metadata(): Promise<SessionMetadata | null> {
    return (await this.state.storage.get<SessionMetadata>("metadata")) || null;
  }

  /** Order control calls and frames before opening their database scope. */
  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.operationTail.then(operation);
    this.operationTail = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  private async isActive(
    persistence: MobileOpsPersistence,
    metadata: SessionMetadata
  ): Promise<boolean> {
    const session = await persistence.findSession(metadata.sessionId);
    return (
      metadata.expiresAt > Date.now() &&
      session?.clientId === metadata.clientId &&
      session.activeClientId === metadata.clientId &&
      session.expiresAtUtc > Date.now()
    );
  }

  private async canRelay(
    persistence: MobileOpsPersistence,
    metadata: SessionMetadata
  ): Promise<boolean> {
    if (await this.isActive(persistence, metadata)) return true;
    this.closeSockets(1008, "OPS_SESSION_INVALID");
    return false;
  }

  /** Close every connected socket with a stable reason. */
  private closeSockets(code: number, reason: string): void {
    for (const socket of this.state.getWebSockets()) {
      try {
        socket.close(code, reason.slice(0, 100));
      } catch {
        // Socket may already be gone while hibernating.
      }
    }
  }

  /** Update the session lifecycle without storing frame bodies in logs. */
  private async updateSession(
    persistence: MobileOpsPersistence,
    metadata: SessionMetadata,
    input: {
      status: string;
      terminal?: boolean;
      code?: string;
      message?: string;
      connected?: boolean;
    }
  ): Promise<void> {
    await persistence.updateSession(metadata, input);
  }

  /** Handle internal setup and external WebSocket upgrade requests. */
  async fetch(request: Request): Promise<Response> {
    if (this.env.ONE_GATE_MAINTENANCE === "1")
      return new Response("Maintenance", {
        status: 503,
        headers: { "retry-after": "60", "cache-control": "no-store" },
      });
    return this.enqueue(() =>
      withMobileOpsPersistence(this.env, (persistence) =>
        this.handleFetch(request, persistence)
      )
    );
  }

  private async handleFetch(
    request: Request,
    persistence: MobileOpsPersistence
  ): Promise<Response> {
    if (this.env.ONE_GATE_MAINTENANCE === "1")
      return new Response("Maintenance", {
        status: 503,
        headers: { "retry-after": "60", "cache-control": "no-store" },
      });
    setEnv(this.env);
    const url = new URL(request.url);
    if (request.headers.get("x-ops-internal") === "1") {
      if (url.pathname === "/init" && request.method === "POST") {
        const body = (await request.json()) as SessionMetadata & {
          ticketHash: string;
        };
        if (
          !body.sessionId ||
          !body.clientId ||
          !body.ticketHash ||
          !Number.isInteger(body.actorId) ||
          body.expiresAt <= Date.now()
        ) {
          return json({ ok: false }, 400);
        }
        await this.state.storage.put({
          metadata: {
            sessionId: body.sessionId,
            clientId: body.clientId,
            actorId: body.actorId,
            expiresAt: body.expiresAt,
          } satisfies SessionMetadata,
          operatorTicketHash: body.ticketHash,
          operatorTicketExpiresAt: Date.now() + 60_000,
        });
        await this.state.storage.setAlarm(body.expiresAt);
        return json({ ok: true });
      }
      if (url.pathname === "/ticket" && request.method === "POST") {
        const metadata = await this.metadata();
        const body = (await request.json()) as { ticketHash?: string };
        if (
          !metadata ||
          !body.ticketHash ||
          !(await this.isActive(persistence, metadata))
        ) {
          return json({ ok: false }, 409);
        }
        await this.state.storage.put({
          operatorTicketHash: body.ticketHash,
          operatorTicketExpiresAt: Date.now() + 60_000,
        });
        return json({ ok: true });
      }
      if (url.pathname === "/close" && request.method === "POST") {
        const metadata = await this.metadata();
        this.closeSockets(1000, "OPS_SESSION_CLOSED");
        if (metadata) {
          await this.updateSession(persistence, metadata, {
            status: "CLOSED",
            terminal: true,
            code: "OPS_SESSION_CLOSED",
            message: "Operations session was closed",
          });
        }
        await this.state.storage.deleteAlarm();
        return json({ ok: true });
      }
      return json({ ok: false }, 404);
    }

    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }
    const metadata = await this.metadata();
    if (!metadata || !(await this.isActive(persistence, metadata))) {
      return new Response("Session expired", { status: 410 });
    }
    const role = request.headers.get("x-ops-role");
    if (role !== "device" && role !== "operator") {
      return new Response("Invalid role", { status: 401 });
    }
    if (this.state.getWebSockets(role).length > 0) {
      return new Response("Role already connected", { status: 409 });
    }
    if (role === "device") {
      if (request.headers.get("x-ops-client-id") !== metadata.clientId) {
        return new Response("Device mismatch", { status: 403 });
      }
    } else {
      const ticket = request.headers.get("x-ops-ticket") || "";
      const submittedHash = await hashDeviceToken(ticket);
      const consumed = await this.state.storage.transaction(async (storage) => {
        const expectedHash = await storage.get<string>("operatorTicketHash");
        const expiresAt =
          (await storage.get<number>("operatorTicketExpiresAt")) || 0;
        if (
          !ticket ||
          !expectedHash ||
          expiresAt <= Date.now() ||
          submittedHash !== expectedHash
        )
          return false;
        await storage.delete(["operatorTicketHash", "operatorTicketExpiresAt"]);
        return true;
      });
      if (!consumed) {
        return new Response("Invalid or expired ticket", { status: 401 });
      }
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.serializeAttachment({
      role,
      sessionId: metadata.sessionId,
    } satisfies SocketAttachment);
    this.state.acceptWebSocket(server, [role]);
    if (role === "device") {
      await this.updateSession(persistence, metadata, {
        status: "CONNECTED",
        connected: true,
      });
    }
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { "sec-websocket-protocol": "autojs6-ops-v1" },
    });
  }

  /** Preserve device frame order while asynchronous audit writes are in flight. */
  webSocketMessage(
    socket: WebSocket,
    message: string | ArrayBuffer
  ): Promise<void> {
    if (this.env.ONE_GATE_MAINTENANCE === "1") {
      this.closeSockets(1013, "OPS_MAINTENANCE");
      return Promise.resolve();
    }
    return this.enqueue(() => {
      if (this.env.ONE_GATE_MAINTENANCE === "1") {
        this.closeSockets(1013, "OPS_MAINTENANCE");
        return;
      }
      return withMobileOpsPersistence(this.env, (persistence) =>
        this.relayWebSocketMessage(socket, message, persistence)
      );
    });
  }

  /** Relay and audit one structured WebSocket frame. */
  private async relayWebSocketMessage(
    socket: WebSocket,
    message: string | ArrayBuffer,
    persistence: MobileOpsPersistence
  ): Promise<void> {
    setEnv(this.env);
    const attachment =
      socket.deserializeAttachment() as SocketAttachment | null;
    const metadata = await this.metadata();
    if (
      !attachment ||
      !metadata ||
      attachment.sessionId !== metadata.sessionId ||
      !(await this.canRelay(persistence, metadata))
    ) {
      socket.close(1008, "OPS_SESSION_INVALID");
      return;
    }
    if (typeof message !== "string") {
      if (attachment.role !== "device") {
        socket.close(1008, "OPS_BINARY_NOT_ALLOWED");
        return;
      }
      try {
        const header = parseMobileOpsArtifactFrame(message, metadata.sessionId);
        const audit = await persistence.findAudit(
          metadata.sessionId,
          header.requestId
        );
        if (
          audit?.operation !== "device.screen.capture" ||
          audit.status !== "EXECUTING" ||
          (audit.responseBytes ?? 0) > 0
        ) {
          socket.close(1008, "OPS_ARTIFACT_NOT_EXPECTED");
          return;
        }
        const artifactClaimed = await persistence.claimArtifact(
          metadata.sessionId,
          header.requestId,
          message.byteLength
        );
        if (!artifactClaimed) {
          socket.close(1008, "OPS_ARTIFACT_NOT_EXPECTED");
          return;
        }
        if (!(await this.canRelay(persistence, metadata))) return;
        for (const peer of this.state.getWebSockets("operator")) {
          peer.send(message);
        }
        await this.updateSession(persistence, metadata, {
          status: "CONNECTED",
        });
      } catch (error) {
        const artifactError =
          error instanceof MobileOpsArtifactError
            ? error
            : new MobileOpsArtifactError("OPS_ARTIFACT_INVALID");
        socket.close(artifactError.closeCode, artifactError.message);
      }
      return;
    }
    if (new TextEncoder().encode(message).byteLength > MAX_FRAME_BYTES) {
      socket.close(1009, "OPS_FRAME_TOO_LARGE");
      return;
    }
    let frame: Record<string, unknown>;
    try {
      frame = JSON.parse(message) as Record<string, unknown>;
    } catch {
      socket.close(1008, "OPS_FRAME_INVALID");
      return;
    }
    if (frame.protocolVersion !== 1 || frame.sessionId !== metadata.sessionId) {
      socket.close(1008, "OPS_FRAME_INVALID");
      return;
    }
    const now = Date.now();
    if (attachment.role === "operator") {
      if (
        frame.type !== "request" ||
        typeof frame.requestId !== "string" ||
        typeof frame.operation !== "string" ||
        !ALLOWED_OPERATIONS.has(frame.operation)
      ) {
        socket.close(1008, "OPS_REQUEST_NOT_ALLOWED");
        return;
      }
      const requestId = frame.requestId;
      const ciphertext = await encryptSensitiveText(
        message,
        `mobile-ops:${metadata.sessionId}:${requestId}:request`
      );
      const inserted = await persistence.insertRequest({
        metadata,
        requestId,
        operation: frame.operation,
        bytes: new TextEncoder().encode(message).byteLength,
        ciphertext,
        now,
      });
      if (!inserted || !(await this.canRelay(persistence, metadata))) return;
      for (const peer of this.state.getWebSockets("device")) peer.send(message);
    } else {
      if (frame.type === "response" && typeof frame.requestId === "string") {
        const ciphertext = await encryptSensitiveText(
          message,
          `mobile-ops:${metadata.sessionId}:${frame.requestId}:response`
        );
        await persistence.finishResponse({
          sessionId: metadata.sessionId,
          requestId: frame.requestId,
          status: typeof frame.status === "string" ? frame.status : "FAILURE",
          code: typeof frame.code === "string" ? frame.code : null,
          durationMs:
            typeof frame.durationMs === "number" ? frame.durationMs : null,
          bytes: new TextEncoder().encode(message).byteLength,
          ciphertext,
          now,
        });
      }
      if (!(await this.canRelay(persistence, metadata))) return;
      for (const peer of this.state.getWebSockets("operator"))
        peer.send(message);
    }
    await this.updateSession(persistence, metadata, {
      status: "CONNECTED",
      connected: attachment.role === "device",
    });
  }

  /** Keep the session available for the 30-second browser/device reconnect window. */
  async webSocketClose(
    _socket: WebSocket,
    _code: number,
    _reason: string,
    _wasClean: boolean
  ): Promise<void> {
    if (this.env.ONE_GATE_MAINTENANCE === "1") return;
    return this.enqueue(() =>
      withMobileOpsPersistence(this.env, (persistence) =>
        this.handleClose(persistence)
      )
    );
  }

  private async handleClose(persistence: MobileOpsPersistence): Promise<void> {
    const metadata = await this.metadata();
    if (metadata && metadata.expiresAt <= Date.now()) {
      await this.updateSession(persistence, metadata, {
        status: "EXPIRED",
        terminal: true,
        code: "OPS_SESSION_EXPIRED",
        message: "Operations session expired",
      });
    }
  }

  /** Close a failed socket without exposing error details. */
  webSocketError(socket: WebSocket): void {
    try {
      socket.close(1011, "OPS_SOCKET_ERROR");
    } catch {
      // Socket already closed.
    }
  }

  /** Expire the session at its configured deadline. */
  async alarm(): Promise<void> {
    if (this.env.ONE_GATE_MAINTENANCE === "1") {
      await this.state.storage.setAlarm(Date.now() + 60_000);
      return;
    }
    return this.enqueue(() =>
      withMobileOpsPersistence(this.env, (persistence) =>
        this.handleAlarm(persistence)
      )
    );
  }

  private async handleAlarm(persistence: MobileOpsPersistence): Promise<void> {
    const metadata = await this.metadata();
    this.closeSockets(1000, "OPS_SESSION_EXPIRED");
    if (metadata) {
      await this.updateSession(persistence, metadata, {
        status: "EXPIRED",
        terminal: true,
        code: "OPS_SESSION_EXPIRED",
        message: "Operations session expired",
      });
    }
  }
}
