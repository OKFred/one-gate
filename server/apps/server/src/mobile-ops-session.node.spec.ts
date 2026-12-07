import { describe, expect, it, vi } from "vitest";
import { MobileOpsSession } from "./mobile-ops-session.js";
import type {
  MobileOpsPersistence,
  SessionMetadata,
  withMobileOpsPersistence,
} from "./mobile-ops-persistence.js";

const fixture = vi.hoisted(() => ({
  run: vi.fn<typeof withMobileOpsPersistence>(),
}));
vi.mock("./mobile-ops-persistence.js", () => ({
  withMobileOpsPersistence: fixture.run,
}));
vi.mock("@hodor/core/utils/env.js", () => ({ setEnv: () => {} }));
vi.mock("@hodor/admin/mobile/device/infrastructure/crypto.js", () => ({
  encryptSensitiveText: async () => "v1.encrypted-fixture",
  hashDeviceToken: async () => "fixture-hash",
}));

describe("MobileOpsSession control ordering", () => {
  it("drains an in-flight request before closing and rejects the next queued frame", async () => {
    const metadata: SessionMetadata = {
      sessionId: "ops_ordering12345678",
      clientId: "fixture-phone",
      actorId: 1,
      expiresAt: Date.now() + 60_000,
    };
    let active = true;
    let finishInsert: (inserted: boolean) => void = () => {};
    const insertion = new Promise<boolean>((resolve) => {
      finishInsert = resolve;
    });
    let markInserting: () => void = () => {};
    const inserting = new Promise<void>((resolve) => {
      markInserting = resolve;
    });
    const insertRequest = vi
      .fn<MobileOpsPersistence["insertRequest"]>()
      .mockImplementation(() => {
        markInserting();
        return insertion;
      });
    const updateSession = vi
      .fn<MobileOpsPersistence["updateSession"]>()
      .mockImplementation(async (_metadata, input) => {
        active = !input.terminal;
      });
    const persistence: MobileOpsPersistence = {
      findSession: async () => ({
        clientId: metadata.clientId,
        activeClientId: active ? metadata.clientId : null,
        expiresAtUtc: metadata.expiresAt,
      }),
      updateSession,
      insertRequest,
      findAudit: async () => null,
      claimArtifact: async () => false,
      finishResponse: async () => {},
    };
    fixture.run.mockImplementation((_env, operation) => operation(persistence));
    const operator = {
      deserializeAttachment: () => ({
        role: "operator",
        sessionId: metadata.sessionId,
      }),
      send: vi.fn(),
      close: vi.fn(),
    };
    const device = { send: vi.fn(), close: vi.fn() };
    const deleteAlarm = vi.fn(async () => {});
    const state = {
      storage: {
        get: async () => metadata,
        deleteAlarm,
      },
      getWebSockets: (role?: string) =>
        role === "device"
          ? [device]
          : role === "operator"
            ? [operator]
            : [operator, device],
    } as unknown as DurableObjectState;
    const coordinator = new MobileOpsSession(state, {
      MOBILE_SENSITIVE_DATA_KEY: "unused-fixture-key",
    });
    const frame = (requestId: string) =>
      JSON.stringify({
        protocolVersion: 1,
        type: "request",
        sessionId: metadata.sessionId,
        requestId,
        operation: "device.network.get",
      });
    const firstFrame = frame("request_before_close");
    const socket = operator as unknown as WebSocket;
    const inFlight = coordinator.webSocketMessage(socket, firstFrame);
    await inserting;

    let closed = false;
    const closing = coordinator
      .fetch(
        new Request("https://mobile-ops.internal/close", {
          method: "POST",
          headers: { "x-ops-internal": "1" },
        })
      )
      .then((response) => {
        closed = true;
        return response;
      });
    const queued = coordinator.webSocketMessage(
      socket,
      frame("request_after_close")
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(closed).toBe(false);
    expect(updateSession).not.toHaveBeenCalled();
    expect(deleteAlarm).not.toHaveBeenCalled();
    expect(device.send).not.toHaveBeenCalled();

    finishInsert(true);
    await inFlight;
    expect((await closing).status).toBe(200);
    await queued;
    expect(insertRequest).toHaveBeenCalledTimes(1);
    expect(device.send).toHaveBeenCalledExactlyOnceWith(firstFrame);
    expect(updateSession.mock.calls.map(([, input]) => input.status)).toEqual([
      "CONNECTED",
      "CLOSED",
    ]);
    expect(active).toBe(false);
    expect(deleteAlarm).toHaveBeenCalledTimes(1);
    expect(operator.close).toHaveBeenCalledWith(1000, "OPS_SESSION_CLOSED");
    expect(operator.close).toHaveBeenCalledWith(1008, "OPS_SESSION_INVALID");
  });
});
