import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppBindings, UserObj } from "@hodor/core/types/app.js";
import { getEnv, setEnv } from "@hodor/core/utils/env.js";
import * as devices from "@hodor/admin/mobile/device/facade.js";
import * as mqtt from "@hodor/admin/mqtt/service.js";
import { deviceOpsRepository } from "@hodor/admin/mobile/device-ops/repository.js";
import service from "@hodor/admin/mobile/device-ops/service.js";

const token = "synthetic-node-backplane-service-token";
const original = Object.fromEntries(
  [
    "BACKPLANE_ORIGIN",
    "BACKPLANE_TOKEN",
    "APP_PUBLIC_ORIGIN",
    "DATABASE_BACKEND",
  ].map((key) => [key, getEnv(key)])
);
afterEach(() => {
  setEnv(original);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Node device operations backplane adapter", () => {
  it("uses fixed authenticated HTTP controls and an independent WSS origin without a DO binding", async () => {
    setEnv({
      BACKPLANE_ORIGIN: "https://backplane.example.com",
      BACKPLANE_TOKEN: token,
      APP_PUBLIC_ORIGIN: "https://app.example.com",
      DATABASE_BACKEND: "postgresql",
    });
    vi.spyOn(devices, "findDeviceTaskTarget").mockResolvedValue({
      isEnabled: true,
    });
    vi.spyOn(mqtt, "publishDeviceManagementCommand").mockResolvedValue(
      undefined
    );
    let row: Awaited<ReturnType<typeof deviceOpsRepository.createSession>>;
    vi.spyOn(deviceOpsRepository, "createSession").mockImplementation(
      async (input) => {
        row = {
          ...input,
          id: 1,
          activeClientId: input.clientId,
          status: "PENDING_DEVICE",
          connectedAtUtc: null,
          lastActiveAtUtc: null,
          closedAtUtc: null,
          closeCode: null,
          closeMessage: null,
          createTimeUtc: Date.now(),
          updateTimeUtc: null,
        };
        return row;
      }
    );
    vi.spyOn(deviceOpsRepository, "getSession").mockImplementation(
      async () => row
    );
    vi.spyOn(deviceOpsRepository, "updateSession").mockResolvedValue(undefined);
    const transport = vi.fn<typeof fetch>(async () =>
      Response.json({ ok: true })
    );
    vi.stubGlobal("fetch", transport);
    const user: UserObj = {
      principal: { kind: "user", userId: 1 },
      id: 1,
      userId: 1,
      username: "fixture",
      langCode: "en-US",
      isEnabled: true,
      token: "fixture-user-token",
      isSuperAdmin: false,
      roleIds: [],
      permissions: [],
      dataScope: "all",
      customDeptIds: [],
      ensureLoaded: async () => undefined,
    };
    const app = new Hono<AppBindings>();
    app.post("/open", async (context) =>
      context.json(
        await service.open.service(
          { clientId: "fixture-phone", durationMinutes: 10 },
          user,
          context
        )
      )
    );
    app.post("/reconnect", async (context) =>
      context.json(
        await service.reconnect.service(
          { sessionId: row.sessionId },
          user,
          context
        )
      )
    );
    app.post("/close", async (context) =>
      context.json(
        await service.close.service({ sessionId: row.sessionId }, user, context)
      )
    );
    const open = await app.request("https://untrusted-host.example.com/open", {
      method: "POST",
    });
    expect(open.status).toBe(200);
    const opened = (await open.json()) as { sessionId: string; wsUrl: string };
    expect(opened.wsUrl).toBe(
      `wss://backplane.example.com/api/v1/admin/mobile/device-ops/ws/${opened.sessionId}`
    );
    const reconnect = await app.request(
      "https://untrusted-host.example.com/reconnect",
      { method: "POST" }
    );
    expect(await reconnect.json()).toMatchObject({
      sessionId: opened.sessionId,
      wsUrl: opened.wsUrl,
    });
    expect(
      (
        await app.request("https://untrusted-host.example.com/close", {
          method: "POST",
        })
      ).status
    ).toBe(200);
    expect(
      transport.mock.calls.map(([url]) => new URL(String(url)).pathname)
    ).toEqual([
      `/internal/mobile/${opened.sessionId}/init`,
      `/internal/mobile/${opened.sessionId}/ticket`,
      `/internal/mobile/${opened.sessionId}/close`,
    ]);
    for (const [url, init] of transport.mock.calls) {
      expect(new URL(String(url)).origin).toBe("https://backplane.example.com");
      expect(new Headers(init?.headers).get("authorization")).toBe(
        `Bearer ${token}`
      );
      expect(new Headers(init?.headers).has("x-ops-internal")).toBe(false);
    }
  });
});
