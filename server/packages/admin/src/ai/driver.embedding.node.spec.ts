import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runAiEmbedding } from "./driver.js";

type NativeRun = (
  model: string,
  input: Record<string, unknown>,
  options?: { signal?: AbortSignal }
) => Promise<unknown>;
const mocks = vi.hoisted(() => ({
  environment: {} as Record<string, unknown>,
  configuredChat: vi.fn(),
  registryFetch: vi.fn(),
}));
vi.mock("@hodor/core/utils/env", () => ({
  getAllEnv: () => mocks.environment,
  getEnv: (key: string) => mocks.environment[key],
}));
vi.mock("./config/service", () => ({ getDefaultConfig: mocks.configuredChat }));
vi.mock("../common/registry", () => ({
  registry: { base: { httpFetch: { fetch: mocks.registryFetch } } },
}));

const model = "@cf/baai/bge-base-en-v1.5";
const code = "errorHandler.ai.search.embeddingUnavailable";
const vectors = { shape: [1, 3], data: [[0.5, 0, -0.5]] };
const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  for (const key of Object.keys(mocks.environment))
    delete mocks.environment[key];
  vi.clearAllMocks();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function restCredentials() {
  mocks.environment.CLOUDFLARE_ACCOUNT_ID = "00000000000000000000000000000000";
  mocks.environment.CLOUDFLARE_API_TOKEN = "synthetic-private-inference-token";
}

describe("Workers AI embedding driver", () => {
  it("returns validated native vectors and chooses the native binding once", async () => {
    restCredentials();
    const run = vi.fn<NativeRun>().mockResolvedValue(vectors);
    mocks.environment.AI = { run };
    expect(await runAiEmbedding("synthetic private text")).toEqual(vectors);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0].slice(0, 2)).toEqual([
      model,
      { text: ["synthetic private text"] },
    ]);
    expect(run.mock.calls[0][2]?.signal?.aborted).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.configuredChat).not.toHaveBeenCalled();
  });

  it("uses the same requested model on the fixed official REST endpoint", async () => {
    restCredentials();
    const requested = "@cf/baai/bge-small-en-v1.5";
    fetchMock.mockResolvedValue(
      Response.json({ success: true, result: { data: vectors.data } })
    );
    expect(await runAiEmbedding("synthetic text", requested)).toEqual(vectors);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe(
      `https://api.cloudflare.com/client/v4/accounts/00000000000000000000000000000000/ai/run/${requested}`
    );
    expect(options?.redirect).toBe("manual");
    expect(JSON.parse(String(options?.body))).toEqual({
      text: ["synthetic text"],
    });
    expect(new Headers(options?.headers).get("authorization")).toBe(
      "Bearer synthetic-private-inference-token"
    );
    expect(mocks.registryFetch).not.toHaveBeenCalled();
    expect(mocks.configuredChat).not.toHaveBeenCalled();
  });

  it("fails closed without configuration or valid input instead of returning pseudo-vectors", async () => {
    await expect(runAiEmbedding("text")).rejects.toMatchObject({ code });
    restCredentials();
    await expect(runAiEmbedding([])).rejects.toMatchObject({ code });
    await expect(runAiEmbedding(" ")).rejects.toMatchObject({ code });
    await expect(
      runAiEmbedding("text", "../other-service")
    ).rejects.toMatchObject({ code });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    null,
    {},
    { data: [] },
    { data: [[Number.NaN]] },
    { data: [[Infinity]] },
    { data: [["1"]] },
    { shape: [1, 4], data: [[1, 2, 3]] },
    { data: [[1], [2]] },
    { data: [[]] },
  ])("rejects malformed or non-finite native vectors: %j", async (response) => {
    const run = vi.fn<NativeRun>().mockResolvedValue(response);
    mocks.environment.AI = { run };
    await expect(runAiEmbedding("text")).rejects.toMatchObject({ code });
    expect(run).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never retries native failures or logs provider messages, credentials or text", async () => {
    restCredentials();
    const warned = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    const logged = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const run = vi
      .fn<NativeRun>()
      .mockRejectedValue(
        new Error("synthetic-private-inference-token synthetic private text")
      );
    mocks.environment.AI = { run };
    await expect(
      runAiEmbedding("synthetic private text")
    ).rejects.toMatchObject({ code, message: code, meta: undefined });
    expect(run).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(warned).not.toHaveBeenCalled();
    expect(logged).not.toHaveBeenCalled();
  });

  it.each([
    Response.json({
      success: false,
      errors: ["private provider detail"],
      result: vectors,
    }),
    new Response("private provider detail", { status: 503 }),
    new Response(null, {
      status: 302,
      headers: { location: "https://attacker.example.com" },
    }),
    new Response("{}", {
      headers: { "content-length": String(16 * 1024 * 1024 + 1) },
    }),
  ])(
    "sanitizes rejected REST responses without another inference call",
    async (response) => {
      restCredentials();
      fetchMock.mockResolvedValue(response);
      await expect(runAiEmbedding("private text")).rejects.toMatchObject({
        code,
        message: code,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  );

  it.each(["native", "rest-fetch", "rest-body"])(
    "bounds the complete inference deadline: %s",
    async (path) => {
      vi.useFakeTimers();
      restCredentials();
      const run = vi.fn<NativeRun>(() => new Promise<unknown>(() => undefined));
      if (path === "native") mocks.environment.AI = { run };
      else if (path === "rest-fetch")
        fetchMock.mockImplementation(
          () => new Promise<Response>(() => undefined)
        );
      else
        fetchMock.mockResolvedValue(
          new Response(new ReadableStream(), {
            headers: { "content-type": "application/json" },
          })
        );
      const promise = runAiEmbedding("synthetic private text");
      const rejected = expect(promise).rejects.toMatchObject({ code });
      await vi.advanceTimersByTimeAsync(30001);
      await rejected;
      const signal =
        path === "native"
          ? run.mock.calls[0][2]?.signal
          : fetchMock.mock.calls[0][1]?.signal;
      expect(signal?.aborted).toBe(true);
      expect(
        path === "native" ? run.mock.calls.length : fetchMock.mock.calls.length
      ).toBe(1);
    }
  );
});
