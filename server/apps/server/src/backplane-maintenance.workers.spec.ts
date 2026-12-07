import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import backplane from "./backplane.js";
import { MobileOpsSession } from "./mobile-ops-session.js";

describe("realtime maintenance freeze", () => {
  it("rejects controls and upgrades before consuming bodies or opening PostgreSQL", async () => {
    const bindings = {
      ...env,
      BACKPLANE_TOKEN: "synthetic-maintenance-backplane-token",
      MOBILE_OPS_ALLOWED_ORIGINS: "https://example.com" as const,
      ONE_GATE_MAINTENANCE: "1",
    };
    const control = new Request(
      "https://backplane.example.com/internal/totp/verify",
      { method: "POST", body: "{}" }
    );
    const response = await backplane.fetch(control, bindings);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      code: "SERVICE_MAINTENANCE",
    });
    expect(control.bodyUsed).toBe(false);
    expect(
      (
        await backplane.fetch(
          new Request(
            "https://backplane.example.com/api/v1/admin/mobile/device-ops/ws/ops_fixture12345678",
            { headers: { upgrade: "websocket" } }
          ),
          bindings
        )
      ).status
    ).toBe(503);
  });

  it("closes socket messages with 1013, preserves state and reschedules alarms without business persistence", async () => {
    const stub = env.MOBILE_OPS.getByName(`maintenance-${crypto.randomUUID()}`);
    await runInDurableObject(stub, async (_instance, state) => {
      const metadata = {
        sessionId: "ops_maintenance12345678",
        clientId: "fixture-phone",
        actorId: 1,
        expiresAt: Date.now() + 30000,
      };
      await state.storage.put({
        metadata,
        operatorTicketHash: "retained-ticket-hash",
      });
      const coordinator = new MobileOpsSession(state, {
        MOBILE_SENSITIVE_DATA_KEY: "unused-maintenance-fixture",
        DATABASE_BACKEND: "postgresql",
        ONE_GATE_MAINTENANCE: "1",
        HYPERDRIVE: {
          get connectionString(): string {
            throw new Error(
              "Maintenance must not read PostgreSQL configuration"
            );
          },
        },
      });
      expect(
        (
          await coordinator.fetch(
            new Request("https://mobile-ops.internal/init", {
              method: "POST",
              headers: { "x-ops-internal": "1" },
              body: "{}",
            })
          )
        ).status
      ).toBe(503);
      const pair = new WebSocketPair();
      state.acceptWebSocket(pair[1], ["operator"]);
      pair[0].accept();
      const closed = new Promise<number>((resolve) =>
        pair[0].addEventListener("close", (event) => resolve(event.code), {
          once: true,
        })
      );
      await coordinator.webSocketMessage(
        pair[1],
        "not parsed during maintenance"
      );
      expect(await closed).toBe(1013);
      await coordinator.webSocketClose(pair[1], 1013, "maintenance", true);
      const before = Date.now();
      await coordinator.alarm();
      expect(await state.storage.getAlarm()).toBeGreaterThanOrEqual(
        before + 60000
      );
      expect(await state.storage.get("metadata")).toEqual(metadata);
      expect(await state.storage.get("operatorTicketHash")).toBe(
        "retained-ticket-hash"
      );
    });
  });
});
