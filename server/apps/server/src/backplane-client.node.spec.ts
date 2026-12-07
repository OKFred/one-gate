import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createBackplaneClient,
  readBackplaneConfiguration,
  type BackplaneControlPath,
} from "@hodor/core/runtime/backplane.js";
import { HttpTotpAttemptCoordinator } from "@hodor/admin/system/auth/totp-gate/infrastructure/http-coordinator.js";
import { InMemoryTotpAttemptCoordinator } from "@hodor/admin/system/auth/totp-gate/infrastructure/node-coordinator.js";
import type { TotpAttemptInput } from "@hodor/admin/system/auth/totp-gate/application/ports.js";

const configuration = {
  origin: "https://backplane.example.com",
  token: "synthetic-private-backplane-fixture-token",
  appOrigin: "https://app.example.com",
};
const attempt: TotpAttemptInput = {
  gateId: "fixture-gate",
  clientKey: "fixture-client",
  nowMs: 90000,
  submittedCode: "123456",
  candidates: [{ step: 3, code: "123456" }],
  clientLimit: 5,
  globalLimit: 50,
  windowMs: 60000,
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("private backplane HTTP adapters", () => {
  it("captures immutable configuration and permits only fixed HTTPS control paths", async () => {
    const mutable = { ...configuration };
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ ok: true }));
    const client = createBackplaneClient(mutable, transport);
    mutable.origin = "https://changed.example.com";
    mutable.token = "changed-token";
    await client.post("/internal/mobile/ops_fixture12345678/close", {});
    expect(String(transport.mock.calls[0][0])).toBe(
      "https://backplane.example.com/internal/mobile/ops_fixture12345678/close"
    );
    expect(
      new Headers(transport.mock.calls[0][1]?.headers).get("authorization")
    ).toBe(`Bearer ${configuration.token}`);
    expect(client.websocketUrl("ops_fixture12345678")).toBe(
      "wss://backplane.example.com/api/v1/admin/mobile/device-ops/ws/ops_fixture12345678"
    );
    expect(Object.isFrozen(client)).toBe(true);
    expect(transport.mock.calls[0][1]?.redirect).toBe("manual");
    await expect(
      client.post("https://attacker.example.com/" as BackplaneControlPath, {})
    ).rejects.toThrow("BACKPLANE_UNAVAILABLE");
    expect(transport).toHaveBeenCalledTimes(1);
    for (const origin of [
      "http://backplane.example.com",
      "https://user:pass@backplane.example.com",
      "https://backplane.example.com/path",
      "https://127.0.0.1",
      configuration.appOrigin,
    ]) {
      expect(() => createBackplaneClient({ ...configuration, origin })).toThrow(
        "BACKPLANE_UNAVAILABLE"
      );
    }
    expect(() =>
      readBackplaneConfiguration({ BACKPLANE_ORIGIN: configuration.origin })
    ).toThrow("BACKPLANE_UNAVAILABLE");
  });

  it("bounds request and response bodies and sanitizes upstream errors without logging credentials", async () => {
    const logged = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const transport = vi
      .fn<typeof fetch>()
      .mockRejectedValue(
        new Error(`${configuration.origin} ${configuration.token}`)
      );
    const client = createBackplaneClient(configuration, transport);
    await expect(client.post("/internal/totp/verify", {})).rejects.toThrow(
      /^BACKPLANE_UNAVAILABLE$/
    );
    await expect(
      client.post("/internal/totp/verify", "x".repeat(16385))
    ).rejects.toThrow(/^BACKPLANE_UNAVAILABLE$/);
    expect(transport).toHaveBeenCalledTimes(1);
    const large = createBackplaneClient(configuration, async () =>
      Response.json("x".repeat(16385))
    );
    await expect(large.post("/internal/totp/verify", {})).rejects.toThrow(
      /^BACKPLANE_UNAVAILABLE$/
    );
    const redirect = createBackplaneClient(
      configuration,
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://attacker.example.com" },
        })
    );
    await expect(redirect.post("/internal/totp/verify", {})).rejects.toThrow(
      /^BACKPLANE_UNAVAILABLE$/
    );
    expect(logged).not.toHaveBeenCalled();
  });

  it("times out a stalled fetch and a stalled streamed response", async () => {
    vi.useFakeTimers();
    for (const transport of [
      vi.fn<typeof fetch>(() => new Promise<Response>(() => undefined)),
      vi.fn<typeof fetch>(
        async () =>
          new Response(new ReadableStream(), {
            headers: { "content-type": "application/json" },
          })
      ),
    ]) {
      const promise = createBackplaneClient(configuration, transport).post(
        "/internal/totp/verify",
        {}
      );
      const rejected = expect(promise).rejects.toThrow(
        /^BACKPLANE_UNAVAILABLE$/
      );
      await vi.advanceTimersByTimeAsync(5001);
      await rejected;
      expect(transport.mock.calls[0][1]?.signal?.aborted).toBe(true);
    }
  });

  it("shares replay and invalid-attempt accounting across independent HTTP clients", async () => {
    const coordinator = new InMemoryTotpAttemptCoordinator();
    const transport: typeof fetch = async (_request, init) =>
      Response.json(
        await coordinator.verifyAttempt(
          JSON.parse(String(init?.body)) as TotpAttemptInput
        )
      );
    const first = new HttpTotpAttemptCoordinator(
      createBackplaneClient(configuration, transport)
    );
    const second = new HttpTotpAttemptCoordinator(
      createBackplaneClient(configuration, transport)
    );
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
    const invalid = new HttpTotpAttemptCoordinator(
      createBackplaneClient(configuration, async () =>
        Response.json({ outcome: "accepted" })
      )
    );
    await expect(invalid.verifyAttempt(attempt)).rejects.toThrow(
      "BACKPLANE_UNAVAILABLE"
    );
  });
});
