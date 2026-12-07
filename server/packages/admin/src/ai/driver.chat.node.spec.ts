import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { registry } from "../common/registry";
import type { SafeFetchOptions } from "@hodor/core/utils/safeFetch";
import { runAiChat } from "./driver";
import {
  CF_TEXT_MODEL,
  CF_VISION_MODEL,
  loadChatCatalog,
  selectChatDescriptor,
} from "./chat/catalog";
import { ErrorCodes } from "./chat/prevention";
import chatService from "./chat/service";

type Row = Awaited<
  ReturnType<typeof registry.base.sysConfig.list>
>["list"][number];
type NativeRun = (
  model: string,
  input: Record<string, unknown>
) => Promise<unknown>;
const mocks = vi.hoisted(() => ({
  environment: {} as Record<string, unknown>,
  list: vi.fn<typeof registry.base.sysConfig.list>(),
  fetch:
    vi.fn<
      (url: string | URL, options?: SafeFetchOptions) => Promise<Response>
    >(),
}));
vi.mock("@hodor/core/utils/env", () => ({
  getAllEnv: () => mocks.environment,
  getEnv: (key: string) => mocks.environment[key],
}));
vi.mock("../common/registry", () => ({
  registry: {
    base: {
      sysConfig: { list: mocks.list },
      httpFetch: { fetch: mocks.fetch },
    },
  },
}));

const usage = { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 };
const messages = [
  { role: "user", content: "synthetic private prompt" },
] as const;
function rows(configurations: Row[]) {
  mocks.list.mockResolvedValue({
    list: configurations,
    total: configurations.length,
    totalPage: 1,
    currentPage: 1,
    pageSize: 1000,
  });
}
function configured(
  id: number,
  model: string,
  primary = true,
  revision = 1000
): Row {
  return {
    id,
    namespace: "ai",
    configKey: `Model ${id}`,
    isEnabled: true,
    isPrimary: primary,
    configValue: {
      provider: "OpenAI",
      baseUrl: `https://provider${id}.example.com/v1`,
      apiKey: "synthetic-private-key",
      model,
      capabilities: ["text"],
    },
    remark: null,
    creatorId: 1,
    updaterId: null,
    createTimeUtc: 1000,
    updateTimeUtc: revision,
  };
}
function rest() {
  mocks.environment.CLOUDFLARE_ACCOUNT_ID = "00000000000000000000000000000000";
  mocks.environment.CLOUDFLARE_API_TOKEN = "synthetic-private-inference-token";
}
function native() {
  const run = vi
    .fn<NativeRun>()
    .mockResolvedValue({ response: "answer", usage });
  mocks.environment.AI = { run };
  return run;
}
beforeEach(() => {
  vi.clearAllMocks();
  for (const key of Object.keys(mocks.environment))
    delete mocks.environment[key];
  rows([]);
  mocks.fetch.mockResolvedValue(
    Response.json({ success: true, result: { response: "answer", usage } })
  );
});
afterEach(() => vi.restoreAllMocks());

describe("stable AI model selection across runtimes", () => {
  it("selects the same primary UI default on both runtimes", async () => {
    rest();
    const run = native();
    rows([configured(1, "primary-model"), configured(2, "other-model", false)]);
    mocks.fetch.mockImplementation(async () =>
      Response.json({
        choices: [{ message: { content: "configured answer" } }],
      })
    );
    const worker = await chatService.models.service({});
    expect(worker.defaultModelKey).toMatch(/^config:1:/);
    expect(await chatService.ask.service({ q: "hello" })).toBe(
      "configured answer"
    );
    delete mocks.environment.AI;
    const node = await chatService.models.service({});
    expect(node).toEqual(worker);
    expect(await chatService.ask.service({ q: "hello" })).toBe(
      "configured answer"
    );
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    for (const [url, options] of mocks.fetch.mock.calls) {
      expect(url).toBe("https://provider1.example.com/v1/chat/completions");
      expect(JSON.parse(String(options?.body)).model).toBe("primary-model");
    }
    expect(run).not.toHaveBeenCalled();
  });

  it("uses the same CF default when no enabled primary exists", async () => {
    rows([
      { ...configured(1, "disabled-primary"), isEnabled: false },
      configured(2, "other-model", false),
    ]);
    rest();
    const run = native();
    const worker = await chatService.models.service({});
    expect(worker.defaultModelKey).toBe(`cf:${CF_TEXT_MODEL}`);
    expect(await chatService.ask.service({ q: "hello" })).toBe("answer");
    delete mocks.environment.AI;
    expect(await chatService.models.service({})).toEqual(worker);
    expect(await chatService.ask.service({ q: "hello" })).toBe("answer");
    expect(run).toHaveBeenCalledOnce();
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });

  it("keeps the CF default identity when that runtime lacks inference credentials", async () => {
    native();
    const worker = await chatService.models.service({});
    delete mocks.environment.AI;
    const node = await chatService.models.service({});
    expect(node.defaultModelKey).toBe(worker.defaultModelKey);
    expect(node.defaultModelKey).toBe(`cf:${CF_TEXT_MODEL}`);
    expect(node.models[0].available).toBe(false);
    await expect(chatService.ask.service({ q: "hello" })).rejects.toMatchObject(
      { code: ErrorCodes.MODEL_UNAVAILABLE }
    );
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "rejects an unavailable default on either runtime while respecting another explicit model (binding=%s)",
    async (binding) => {
      rest();
      const run = binding ? native() : vi.fn();
      const primary = configured(1, "unavailable-primary");
      primary.configValue = { ...primary.configValue, apiKey: "" };
      rows([primary, configured(2, "explicit-model", false)]);
      const catalog = await chatService.models.service({});
      expect(catalog.defaultModelKey).toMatch(/^config:1:/);
      await expect(
        chatService.ask.service({ q: "hello" })
      ).rejects.toMatchObject({ code: ErrorCodes.MODEL_UNAVAILABLE });
      expect(mocks.fetch).not.toHaveBeenCalled();
      mocks.fetch.mockResolvedValue(
        Response.json({
          choices: [{ message: { content: "explicit answer" } }],
        })
      );
      const explicit = catalog.models.find((model) =>
        model.modelKey.startsWith("config:2:")
      )?.modelKey;
      expect(
        await chatService.ask.service({ q: "hello", modelKey: explicit })
      ).toBe("explicit answer");
      expect(mocks.fetch).toHaveBeenCalledOnce();
      expect(run).not.toHaveBeenCalled();
    }
  );

  it.each([false, true])(
    "rejects conflicting defaults on either runtime while allowing an explicit choice (binding=%s)",
    async (binding) => {
      rest();
      const run = binding ? native() : vi.fn();
      rows([configured(1, "first-model"), configured(2, "second-model")]);
      const catalog = await chatService.models.service({});
      expect(catalog.defaultModelKey).toBeNull();
      await expect(
        chatService.ask.service({ q: "hello" })
      ).rejects.toMatchObject({ code: ErrorCodes.MODEL_AMBIGUOUS });
      expect(mocks.fetch).not.toHaveBeenCalled();
      mocks.fetch.mockResolvedValue(
        Response.json({
          choices: [{ message: { content: "explicit answer" } }],
        })
      );
      const explicit = catalog.models.find((model) =>
        model.modelKey.startsWith("config:2:")
      )?.modelKey;
      expect(
        await chatService.ask.service({ q: "hello", modelKey: explicit })
      ).toBe("explicit answer");
      expect(mocks.fetch).toHaveBeenCalledOnce();
      expect(mocks.fetch.mock.calls[0][0]).toBe(
        "https://provider2.example.com/v1/chat/completions"
      );
      expect(run).not.toHaveBeenCalled();
    }
  );

  it("does not silently replace an unsupported primary with CF", async () => {
    const run = native();
    const primary = configured(1, "unsupported-model");
    primary.configValue = { ...primary.configValue, provider: "Anthropic" };
    rows([primary]);
    await expect(chatService.ask.service({ q: "hello" })).rejects.toMatchObject(
      { code: ErrorCodes.MODEL_UNAVAILABLE }
    );
    expect(run).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(
      await chatService.ask.service({
        q: "hello",
        modelKey: `cf:${CF_TEXT_MODEL}`,
      })
    ).toBe("answer");
    expect(run).toHaveBeenCalledOnce();
  });

  it("sends identical text-part messages through both CF transports", async () => {
    rest();
    const run = native();
    const messages = [
      {
        role: "user",
        content: [
          { type: "text", text: "first" },
          { type: "text", text: "second" },
        ],
      },
    ] as const;
    const options = {
      messages: messages.map((message) => ({
        ...message,
        content: [...message.content],
      })),
    };
    await runAiChat(options);
    delete mocks.environment.AI;
    await runAiChat(options);
    expect(run.mock.calls[0][1]).toEqual(
      JSON.parse(String(mocks.fetch.mock.calls[0][1]?.body))
    );
    expect(run.mock.calls[0][1].messages).toEqual([
      { role: "user", content: "first\nsecond" },
    ]);
  });

  it("publishes the same CF identity and accepts both old transport aliases on either runtime", async () => {
    const run = native();
    const worker = await loadChatCatalog();
    delete mocks.environment.AI;
    rest();
    const node = await loadChatCatalog();
    expect(worker.catalog).toEqual(node.catalog);
    for (const [variant, model] of [
      ["text", CF_TEXT_MODEL],
      ["vision", CF_VISION_MODEL],
    ]) {
      for (const transport of ["binding", "rest"]) {
        for (const descriptors of [worker.descriptors, node.descriptors]) {
          expect(
            selectChatDescriptor(
              descriptors,
              null,
              `cf:${transport}:${variant}`
            ).model
          ).toBe(model);
          expect(
            selectChatDescriptor(descriptors, null, `cf:${model}`).model
          ).toBe(model);
        }
      }
    }
    expect(() =>
      selectChatDescriptor(node.descriptors, null, "cf:rest:text:changed")
    ).toThrow(ErrorCodes.MODEL_CHANGED);
    expect(run).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each([
    undefined,
    CF_TEXT_MODEL,
    "@cf/meta/llama-3.3-70b-instruct",
    "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b",
    "@cf/qwen/qwen2.5-7b-instruct",
  ])(
    "executes the same explicit/default CF model on Node and Worker despite a different primary configuration: %s",
    async (model) => {
      rows([configured(1, "configured-different-model")]);
      rest();
      const run = native();
      const options = {
        model,
        messages: [...messages],
        temperature: 0.1,
        max_tokens: 321,
      };
      const workerResult = await runAiChat(options);
      delete mocks.environment.AI;
      const nodeResult = await runAiChat(options);
      expect(workerResult).toEqual(nodeResult);
      expect(nodeResult).toEqual({
        content: "answer",
        model: model ?? CF_TEXT_MODEL,
        usage,
      });
      expect(run).toHaveBeenCalledOnce();
      expect(run).toHaveBeenCalledWith(model ?? CF_TEXT_MODEL, {
        messages: [...messages],
        temperature: 0.1,
        max_tokens: 321,
        stream: false,
      });
      expect(mocks.fetch).toHaveBeenCalledOnce();
      expect(String(mocks.fetch.mock.calls[0][0])).toBe(
        `https://api.cloudflare.com/client/v4/accounts/00000000000000000000000000000000/ai/run/${model ?? CF_TEXT_MODEL}`
      );
      expect(JSON.parse(String(mocks.fetch.mock.calls[0][1]?.body))).toEqual({
        messages: [...messages],
        temperature: 0.1,
        max_tokens: 321,
        stream: false,
      });
      expect(mocks.fetch.mock.calls[0][1]).toMatchObject({
        auditMode: "metadata-only",
        redirect: "manual",
      });
      expect(mocks.list).not.toHaveBeenCalled();
    }
  );

  it("retains legacy default generation options, explicit zero temperature, and the string chat contract", async () => {
    const run = native();
    expect((await runAiChat({ messages: [...messages] })).content).toBe(
      "answer"
    );
    expect(run.mock.calls[0][1]).toMatchObject({
      max_tokens: 2048,
      temperature: 0.6,
      stream: false,
    });
    await runAiChat({
      messages: [...messages],
      temperature: 0,
      max_tokens: 1,
      stream: true,
    });
    expect(run.mock.calls[1][1]).toMatchObject({
      max_tokens: 1,
      temperature: 0,
      stream: false,
    });
  });

  it("selects one matching configured model even when another model is primary and the binding is available", async () => {
    const run = native();
    rows([
      configured(1, "primary-model"),
      configured(2, "requested-model", false),
    ]);
    mocks.fetch.mockResolvedValue(
      Response.json({
        choices: [{ message: { content: "configured answer" } }],
        usage,
      })
    );
    expect(
      await runAiChat({
        model: "requested-model",
        messages: [...messages],
        max_tokens: 89,
        temperature: 0,
      })
    ).toEqual({
      content: "configured answer",
      model: "requested-model",
      usage,
    });
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(mocks.fetch.mock.calls[0][0]).toBe(
      "https://provider2.example.com/v1/chat/completions"
    );
    expect(
      JSON.parse(String(mocks.fetch.mock.calls[0][1]?.body))
    ).toMatchObject({
      model: "requested-model",
      max_tokens: 89,
      temperature: 0,
    });
    expect(run).not.toHaveBeenCalled();
  });

  it("rejects absent or ambiguous raw model matches instead of choosing a default", async () => {
    native();
    rows([configured(1, "shared-model"), configured(2, "shared-model", false)]);
    await expect(
      runAiChat({ model: "shared-model", messages: [...messages] })
    ).rejects.toMatchObject({
      code: ErrorCodes.MODEL_AMBIGUOUS,
      meta: undefined,
    });
    await expect(
      runAiChat({ model: "unknown-model", messages: [...messages] })
    ).rejects.toMatchObject({
      code: ErrorCodes.MODEL_CHANGED,
      meta: undefined,
    });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("keeps explicit configuration revisions exact and never normalizes them as CF aliases", async () => {
    rows([configured(1, "shared-model"), configured(2, "shared-model", false)]);
    const { catalog } = await loadChatCatalog();
    const key = catalog.models.find((item) =>
      item.modelKey.startsWith("config:2:")
    )?.modelKey;
    if (!key) throw new Error("Missing fixture model key");
    mocks.fetch.mockResolvedValue(
      Response.json({
        choices: [{ message: { content: "configured answer" } }],
      })
    );
    expect(
      (await runAiChat({ model: key, messages: [...messages] })).model
    ).toBe("shared-model");
    rows([configured(2, "shared-model", false, 2000)]);
    await expect(
      runAiChat({ model: key, messages: [...messages] })
    ).rejects.toMatchObject({ code: ErrorCodes.MODEL_CHANGED });
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });

  it("never falls back after binding failure and never logs provider payloads", async () => {
    const run = native().mockRejectedValue(
      new Error("synthetic-private-key synthetic private prompt")
    );
    rest();
    rows([configured(1, "fallback-model")]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const error = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    await expect(runAiChat({ messages: [...messages] })).rejects.toMatchObject({
      code: ErrorCodes.UPSTREAM_ERROR,
      message: ErrorCodes.UPSTREAM_ERROR,
      meta: undefined,
    });
    expect(run).toHaveBeenCalledOnce();
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.list).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it("fails closed without CF credentials even when a system primary exists", async () => {
    rows([configured(1, "fallback-model")]);
    await expect(runAiChat({ messages: [...messages] })).rejects.toMatchObject({
      code: ErrorCodes.MODEL_UNAVAILABLE,
    });
    expect(mocks.list).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each([401, 429, 500])(
    "makes one REST request for HTTP %i without a configured fallback",
    async (status) => {
      rest();
      rows([configured(1, "fallback-model")]);
      mocks.fetch.mockResolvedValue(
        new Response("synthetic-private-key synthetic private prompt", {
          status,
        })
      );
      await expect(
        runAiChat({ messages: [...messages] })
      ).rejects.toMatchObject({
        code: ErrorCodes.UPSTREAM_ERROR,
        meta: undefined,
      });
      expect(mocks.fetch).toHaveBeenCalledOnce();
      expect(mocks.list).not.toHaveBeenCalled();
    }
  );

  it.each([
    "@cf/baai/bge-base-en-v1.5",
    "@cf/../other",
    "cf:binding:text:changed",
  ])(
    "rejects invalid chat model selection before inference: %s",
    async (model) => {
      const run = native();
      await expect(
        runAiChat({ model, messages: [...messages] })
      ).rejects.toBeInstanceOf(Error);
      expect(run).not.toHaveBeenCalled();
      expect(mocks.fetch).not.toHaveBeenCalled();
    }
  );

  it("does not fabricate an answer from malformed inference content or usage", async () => {
    const run = native();
    for (const response of [
      { unexpected: "private payload" },
      { response: "answer", usage: { total_tokens: Infinity } },
    ]) {
      run.mockResolvedValue(response);
      await expect(
        runAiChat({ messages: [...messages] })
      ).rejects.toMatchObject({
        code: ErrorCodes.UPSTREAM_INVALID,
        meta: undefined,
      });
    }
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});
