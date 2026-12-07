import { getAllEnv, getEnv } from "@hodor/core/utils/env";
import { BusinessError } from "@hodor/core/middleware/errorHandler/businessError";
import {
  CF_TEXT_MODEL,
  loadChatCatalog,
  selectChatDescriptorByModel,
} from "./chat/catalog";
import {
  runSelectedChatResult,
  type ChatMessage,
  type SelectedChatResult,
} from "./chat/provider";
import { ErrorCodes } from "./chat/prevention";

/**
 * Message object structure conforming to OpenAI/Workers AI chat standard.
 */
export type AiChatMessage = ChatMessage;

/**
 * Options for AI text generation / chat completions.
 */
export interface AiRunChatOptions {
  model?: string;
  messages: AiChatMessage[];
  max_tokens?: number;
  temperature?: number;
  stream?: boolean;
}

/**
 * Result structure returned by AI chat completion driver.
 */
export type AiRunChatResult = SelectedChatResult;

/**
 * Result structure returned by AI text embedding driver.
 */
export interface AiEmbeddingResult {
  shape: number[];
  data: number[][];
}

interface WorkersAiBinding {
  run(
    model: string,
    input: Record<string, unknown>,
    options?: { signal?: AbortSignal }
  ): Promise<unknown>;
}

function isWorkersAiBinding(value: unknown): value is WorkersAiBinding {
  return (
    typeof value === "object" &&
    value !== null &&
    "run" in value &&
    typeof (value as { run?: unknown }).run === "function"
  );
}

/**
 * Get Cloudflare Workers AI binding if available in current environment.
 */
function getAiBinding(): WorkersAiBinding | undefined {
  const env = getAllEnv();
  if (env && isWorkersAiBinding(env.AI)) return env.AI;
  if (typeof process !== "undefined" && process.env) {
    const procAi = (process.env as Record<string, unknown>).AI;
    if (isWorkersAiBinding(procAi)) return procAi;
  }
  return undefined;
}

/** Resolve one explicit model and preserve the legacy response contract. */
export async function runAiChat(
  options: AiRunChatOptions
): Promise<AiRunChatResult> {
  const model = options.model ?? CF_TEXT_MODEL;
  try {
    const { descriptors } = await loadChatCatalog({
      includeConfigurations:
        !model.startsWith("@cf/") && !model.startsWith("cf:"),
    });
    const selected = selectChatDescriptorByModel(descriptors, model);
    if (
      !selected.item.capabilities.includes("image") &&
      options.messages.some(
        (message) =>
          Array.isArray(message.content) &&
          message.content.some((part) => part.type === "image_url")
      )
    )
      throw new BusinessError(ErrorCodes.IMAGE_UNSUPPORTED);
    return await runSelectedChatResult(selected, options.messages, {
      max_tokens: options.max_tokens ?? 2048,
      temperature: options.temperature ?? 0.6,
    });
  } catch (error) {
    if (
      error instanceof BusinessError &&
      Object.values(ErrorCodes).some((code) => code === error.code)
    )
      throw error;
    throw new BusinessError(ErrorCodes.UPSTREAM_ERROR);
  }
}

/**
 * Generate text embeddings using Cloudflare Workers AI.
 *
 * @param text Array of text strings or a single string to embed.
 * @param model Model name for embedding.
 * @returns Text embedding vectors.
 */
export async function runAiEmbedding(
  text: string | string[],
  model = "@cf/baai/bge-base-en-v1.5"
): Promise<AiEmbeddingResult> {
  const textArray = Array.isArray(text) ? [...text] : [text];
  const aiBinding = getAiBinding();
  const accountId = aiBinding ? undefined : getEnv("CLOUDFLARE_ACCOUNT_ID");
  const apiToken = aiBinding ? undefined : getEnv("CLOUDFLARE_API_TOKEN");
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let restResponse: Response | undefined;
  try {
    if (
      !textArray.length ||
      textArray.some((value) => typeof value !== "string" || !value.trim()) ||
      !/^@[A-Za-z0-9_-]+\/[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(
        model
      ) ||
      (!aiBinding &&
        (!accountId || !/^[a-f0-9]{32}$/i.test(accountId) || !apiToken))
    )
      throw new Error();
    const response = await Promise.race([
      aiBinding
        ? aiBinding.run(
            model,
            { text: textArray },
            { signal: controller.signal }
          )
        : (async () => {
            restResponse = await fetch(
              `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`,
              {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${apiToken}`,
                },
                body: JSON.stringify({ text: textArray }),
                signal: controller.signal,
                redirect: "manual",
              }
            );
            if (restResponse.status !== 200) throw new Error();
            const raw = await readEmbeddingResponse(
              restResponse,
              controller.signal
            );
            if (
              !raw ||
              typeof raw !== "object" ||
              !("success" in raw) ||
              raw.success !== true ||
              !("result" in raw)
            )
              throw new Error();
            return raw.result;
          })(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error());
        }, 30000);
      }),
    ]);
    return validateEmbeddingResult(response, textArray.length);
  } catch {
    throw new BusinessError("errorHandler.ai.search.embeddingUnavailable");
  } finally {
    clearTimeout(timer);
    if (restResponse?.body && !restResponse.bodyUsed)
      void restResponse.body.cancel().catch(() => undefined);
  }
}

function validateEmbeddingResult(
  value: unknown,
  rows: number
): AiEmbeddingResult {
  if (
    !value ||
    typeof value !== "object" ||
    !("data" in value) ||
    !Array.isArray(value.data)
  )
    throw new Error();
  const data: unknown[] = value.data;
  const columns = Array.isArray(data[0]) ? data[0].length : 0;
  if (
    data.length !== rows ||
    !columns ||
    !data.every(
      (vector) =>
        Array.isArray(vector) &&
        vector.length === columns &&
        vector.every(
          (item: unknown) => typeof item === "number" && Number.isFinite(item)
        )
    )
  )
    throw new Error();
  if (
    "shape" in value &&
    value.shape !== undefined &&
    (!Array.isArray(value.shape) ||
      value.shape.length !== 2 ||
      value.shape[0] !== rows ||
      value.shape[1] !== columns)
  )
    throw new Error();
  return { shape: [rows, columns], data: data as number[][] };
}

async function readEmbeddingResponse(
  response: Response,
  signal: AbortSignal
): Promise<unknown> {
  const limit = 16 * 1024 * 1024;
  if (
    !response.body ||
    Number(response.headers.get("content-length") || 0) > limit
  )
    throw new Error();
  const reader = response.body.getReader();
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > limit) throw new Error();
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode()) as unknown;
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
  }
}
