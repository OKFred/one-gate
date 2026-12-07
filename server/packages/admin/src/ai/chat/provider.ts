import { BusinessError } from "@hodor/core/middleware/errorHandler/businessError";
import { registry } from "../../common/registry";
import { type ChatDescriptor } from "./catalog";
import { ErrorCodes } from "./prevention";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content:
    | string
    | Array<{ type: string; text?: string; image_url?: { url: string } }>;
}

export interface SelectedChatResult {
  content: string;
  model: string;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

function readContent(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  if ("response" in value && typeof value.response === "string")
    return value.response;
  if ("result" in value) return readContent(value.result);
  if (!("choices" in value) || !Array.isArray(value.choices)) return null;
  const first: unknown = value.choices[0];
  if (!first || typeof first !== "object" || !("message" in first)) return null;
  const message = first.message;
  return message &&
    typeof message === "object" &&
    "content" in message &&
    typeof message.content === "string"
    ? message.content
    : null;
}

function readUsage(value: unknown): SelectedChatResult["usage"] {
  if (!value || typeof value !== "object") return undefined;
  if (!("usage" in value) || value.usage === undefined) {
    return "result" in value ? readUsage(value.result) : undefined;
  }
  const usage = value.usage;
  if (!usage || typeof usage !== "object" || Array.isArray(usage))
    throw new BusinessError(ErrorCodes.UPSTREAM_INVALID);
  const count = (key: string): number => {
    const value = key in usage ? usage[key as keyof typeof usage] : 0;
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
      throw new BusinessError(ErrorCodes.UPSTREAM_INVALID);
    return value;
  };
  return {
    prompt_tokens: count("prompt_tokens"),
    completion_tokens: count("completion_tokens"),
    total_tokens: count("total_tokens"),
  };
}

/** A selected request makes exactly one inference call and never falls back. */
export async function runSelectedChatResult(
  descriptor: ChatDescriptor,
  messages: ChatMessage[],
  parameters: { max_tokens?: number; temperature?: number } = {}
): Promise<SelectedChatResult> {
  const options = {
    messages:
      descriptor.kind !== "openai_compatible" &&
      !descriptor.item.capabilities.includes("image")
        ? messages.map((message) => ({
            role: message.role,
            content:
              typeof message.content === "string"
                ? message.content
                : message.content
                    .map((part) => (part.type === "text" ? part.text : ""))
                    .join("\n"),
          }))
        : messages,
    max_tokens: parameters.max_tokens ?? 2048,
    temperature: parameters.temperature ?? 0.3,
    stream: false,
  };
  let response: unknown;
  try {
    if (descriptor.kind === "cloudflare_binding") {
      response = await descriptor.binding.run(descriptor.model, options);
    } else if (
      descriptor.kind === "openai_compatible" ||
      descriptor.kind === "cloudflare_rest"
    ) {
      const url =
        descriptor.kind === "openai_compatible"
          ? `${descriptor.baseUrl}/chat/completions`
          : `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(descriptor.accountId)}/ai/run/${descriptor.model}`;
      const result = await registry.base.httpFetch.fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${descriptor.apiKey}`,
        },
        body: JSON.stringify(
          descriptor.kind === "openai_compatible"
            ? { ...options, model: descriptor.model }
            : options
        ),
        namespace: "ai.chat.inference",
        auditMode: "metadata-only",
        remark: "AI chat inference",
        timeoutMs: 60000,
        redirect: "manual",
      });
      if (!result.ok) throw new BusinessError(ErrorCodes.UPSTREAM_ERROR);
      response = await result.json();
      if (
        response &&
        typeof response === "object" &&
        "success" in response &&
        response.success === false
      ) {
        throw new BusinessError(ErrorCodes.UPSTREAM_ERROR);
      }
    } else {
      throw new BusinessError(ErrorCodes.MODEL_UNAVAILABLE);
    }
  } catch (error) {
    if (
      error instanceof BusinessError &&
      [ErrorCodes.UPSTREAM_ERROR, ErrorCodes.MODEL_UNAVAILABLE].some(
        (code) => code === error.code
      )
    )
      throw error;
    // Provider payloads, URLs, credentials, prompts and attachments never escape.
    throw new BusinessError(ErrorCodes.UPSTREAM_ERROR);
  }
  const content = readContent(response);
  if (content === null || !content.trim())
    throw new BusinessError(ErrorCodes.UPSTREAM_INVALID);
  return { content, model: descriptor.model, usage: readUsage(response) };
}

/** Keep the public chat endpoint's existing string response. */
export async function runSelectedChat(
  descriptor: ChatDescriptor,
  messages: ChatMessage[]
): Promise<string> {
  return (await runSelectedChatResult(descriptor, messages)).content;
}
