import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createBackplaneClient } from "@hodor/core/runtime/backplane.js";
import { HttpTotpAttemptCoordinator } from "@hodor/admin/system/auth/totp-gate/infrastructure/http-coordinator.js";
import type { TotpAttemptInput } from "@hodor/admin/system/auth/totp-gate/application/ports.js";
import { hashDeviceToken } from "@hodor/admin/mobile/device/infrastructure/crypto.js";
import * as devices from "@hodor/admin/mobile/device/facade.js";
import backplane from "./backplane.js";

const token = "synthetic-private-backplane-worker-fixture-token";
const bindings = {
  ...env,
  BACKPLANE_TOKEN: token,
  MOBILE_OPS_ALLOWED_ORIGINS: "https://example.com" as const,
};
let sessionId = "";
const ticket = "synthetic-operator-one-time-ticket";
const control = (
  path: string,
  body: unknown,
  authorization = `Bearer ${token}`
) =>
  backplane.fetch(
    new Request(`https://backplane.example.com${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization },
      body: JSON.stringify(body),
    }),
    bindings
  );

beforeEach(async () => {
  vi.restoreAllMocks();
  sessionId = `ops_${crypto.randomUUID().replaceAll("-", "")}`;
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS admin_mobile_device_ops_session (id integer PRIMARY KEY AUTOINCREMENT, session_id text NOT NULL UNIQUE, active_client_id text, client_id text NOT NULL, actor_id integer NOT NULL, actor_name text NOT NULL, status text NOT NULL, connected_at_utc integer, last_active_at_utc integer, expires_at_utc integer NOT NULL, closed_at_utc integer, close_code text, close_message text, create_time_utc integer NOT NULL, update_time_utc integer)"
  ).run();
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS admin_mobile_device_ops_audit (id integer PRIMARY KEY AUTOINCREMENT, session_id text NOT NULL, request_id text NOT NULL, client_id text NOT NULL, actor_id integer NOT NULL, operation text NOT NULL, status text NOT NULL, result_code text, duration_ms integer, request_bytes integer NOT NULL, response_bytes integer, request_ciphertext text NOT NULL, response_ciphertext text, create_time_utc integer NOT NULL, finish_time_utc integer, UNIQUE(session_id, request_id))"
  ).run();
  await env.DB.prepare(
    "INSERT INTO admin_mobile_device_ops_session(session_id,active_client_id,client_id,actor_id,actor_name,status,expires_at_utc,create_time_utc) VALUES (?, 'fixture-phone', 'fixture-phone', 1, 'fixture', 'PENDING_DEVICE', ?, ?)"
  )
    .bind(sessionId, Date.now() + 60000, Date.now())
    .run();
});

async function initialize(): Promise<void> {
  expect(
    (
      await control(`/internal/mobile/${sessionId}/init`, {
        sessionId,
        clientId: "fixture-phone",
        actorId: 1,
        expiresAt: Date.now() + 60000,
        ticketHash: await hashDeviceToken(ticket),
      })
    ).status
  ).toBe(200);
}

function upgrade(headers: HeadersInit) {
  return backplane.fetch(
    new Request(
      `https://backplane.example.com/api/v1/admin/mobile/device-ops/ws/${sessionId}`,
      {
        headers: { upgrade: "websocket", ...headers },
      }
    ),
    bindings
  );
}

function close(response: Response): void {
  if (response.webSocket) {
    response.webSocket.accept();
    response.webSocket.close(1000, "fixture complete");
  }
}

describe("independent backplane Worker", () => {
  it("authenticates before reading control bodies and rejects invalid or spoofed control requests", async () => {
    const logged = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const request = new Request(
      `https://backplane.example.com/internal/mobile/${sessionId}/init`,
      {
        method: "POST",
        body: "not-json",
        headers: { "x-ops-internal": "1", "x-ops-role": "device" },
      }
    );
    expect((await backplane.fetch(request, bindings)).status).toBe(401);
    expect(request.bodyUsed).toBe(false);
    expect((await control("/internal/totp/verify", { nowMs: -1 })).status).toBe(
      400
    );
    expect(
      (
        await control(`/internal/mobile/${sessionId}/init`, {
          sessionId: "ops_otherfixture",
          ticketHash: "bad",
        })
      ).status
    ).toBe(400);
    expect(
      (
        await control("/internal/proxy", {
          url: "https://attacker.example.com",
        })
      ).status
    ).toBe(404);
    expect(
      (
        await control(
          `/internal/mobile/${sessionId}/close`,
          {},
          "Bearer wrong-token"
        )
      ).status
    ).toBe(401);
    expect(logged).not.toHaveBeenCalled();
  });

  it("shares the native TOTP namespace across independent HTTP clients", async () => {
    const transport: typeof fetch = async (request, init) =>
      backplane.fetch(new Request(request, init), bindings);
    const first = new HttpTotpAttemptCoordinator(
      createBackplaneClient(
        { origin: "https://backplane.example.com", token },
        transport
      )
    );
    const second = new HttpTotpAttemptCoordinator(
      createBackplaneClient(
        { origin: "https://backplane.example.com", token },
        transport
      )
    );
    const attempt: TotpAttemptInput = {
      gateId: `http-${crypto.randomUUID()}`,
      clientKey: "fixture-client",
      nowMs: 90000,
      submittedCode: "123456",
      candidates: [{ step: 3, code: "123456" }],
      clientLimit: 5,
      globalLimit: 50,
      windowMs: 60000,
    };
    const results = await Promise.all([
      first.verifyAttempt(attempt),
      second.verifyAttempt(attempt),
    ]);
    expect(results.map((result) => result.outcome).sort()).toEqual([
      "accepted",
      "replayed",
    ]);
    expect(
      await first.verifyAttempt({ ...attempt, submittedCode: "" })
    ).toEqual({ outcome: "invalid" });
  });

  it("checks Origin and one-time tickets, and strips externally supplied internal headers", async () => {
    await initialize();
    expect(
      (
        await upgrade({
          origin: "https://attacker.example.com",
          "sec-websocket-protocol": `autojs6-ops-v1,ticket.${ticket}`,
        })
      ).status
    ).toBe(403);
    expect((await upgrade({ origin: "https://example.com" })).status).toBe(401);
    const responses = await Promise.all(
      [1, 2].map(() =>
        upgrade({
          origin: "https://example.com",
          "sec-websocket-protocol": `autojs6-ops-v1,ticket.${ticket}`,
          "x-ops-internal": "1",
          "x-ops-role": "device",
          "x-ops-client-id": "attacker",
        })
      )
    );
    expect(
      responses.filter((response) => response.status === 101)
    ).toHaveLength(1);
    expect(
      responses.filter((response) => [401, 409].includes(response.status))
    ).toHaveLength(1);
    for (const response of responses) close(response);
  });

  it("validates Device authorization against the session device before constructing trusted headers", async () => {
    await initialize();
    const verified = vi
      .spyOn(devices, "verifyDeviceReportToken")
      .mockResolvedValue(undefined);
    const connected = await upgrade({
      authorization: "Device synthetic-device-token",
      "x-ops-internal": "1",
      "x-ops-role": "operator",
      "x-ops-ticket": "spoofed",
    });
    expect(verified).toHaveBeenCalledWith(
      "fixture-phone",
      "synthetic-device-token"
    );
    expect(connected.status).toBe(101);
    close(connected);
    verified.mockRejectedValue(new Error("private credential detail"));
    const denied = await upgrade({ authorization: "Device invalid-token" });
    expect(denied.status).toBe(401);
    expect(await denied.text()).not.toContain("private credential detail");
  });
});
