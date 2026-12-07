import { getRuntimeKey } from "hono/adapter";
import { env } from "cloudflare:workers";
import {
  createExecutionContext,
  waitOnExecutionContext,
} from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DockerClient } from "@hodor/admin/swarm/docker/client";
import { setEnv } from "@hodor/core/utils/env";
import { CDPClient } from "@hodor/enterprise/executive/workflow/engine/cdp-client";
import worker from "./worker";

describe("native provider transports in workerd", () => {
  afterEach(() => {
    setEnv({ FIXTURE_MTLS: undefined });
    vi.restoreAllMocks();
  });

  it("boots the actual main Worker and serves its health endpoint", async () => {
    const context = createExecutionContext();
    const response = await worker.fetch(
      new Request("https://app.example.com/healthCheck"),
      { ...env, DATABASE_BACKEND: "d1" },
      context
    );
    await waitOnExecutionContext(context);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      message: "I am OK!",
    });
  });

  it("uses the native mTLS binding with Node compatibility enabled", async () => {
    expect(getRuntimeKey()).toBe("workerd");
    const native = vi.fn(async () => new Response("OK"));
    setEnv({ FIXTURE_MTLS: { fetch: native } });
    const globalFetch = vi.spyOn(globalThis, "fetch");
    expect(
      await new DockerClient().testRawConnection({
        host: "https://docker.example.com",
        apiVersion: "v1.47",
        tlsVerify: true,
        cfMtlsBinding: "FIXTURE_MTLS",
      })
    ).toBe(true);
    expect(native).toHaveBeenCalledOnce();
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it("uses native fetch upgrade for an authenticated CDP WebSocket", async () => {
    expect(getRuntimeKey()).toBe("workerd");
    const pair = new WebSocketPair();
    pair[1].accept();
    const native = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(null, { status: 101, webSocket: pair[0] })
      );
    const client = new CDPClient(
      "wss://browser.example.com/devtools/browser/fixture",
      "synthetic-worker-token"
    );
    try {
      await client.connect();
      expect(native).toHaveBeenCalledWith(
        "https://browser.example.com/devtools/browser/fixture",
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: "Bearer synthetic-worker-token",
            Upgrade: "websocket",
          }),
        })
      );
    } finally {
      client.close();
      pair[1].close(1000);
    }
  });
});
