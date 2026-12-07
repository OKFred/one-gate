import { timingSafeEqual } from "node:crypto";

const MAX_JSON_BYTES = 16 * 1024;
const TIMEOUT_MS = 5_000;
const encoder = new TextEncoder();
const sessionPattern = /^ops_[A-Za-z0-9_-]{8,96}$/;

export type BackplaneControlPath =
  | "/internal/totp/verify"
  | `/internal/mobile/${string}/${"init" | "ticket" | "close"}`;

export interface BackplaneConfiguration {
  readonly origin: string;
  readonly token: string;
  readonly appOrigin?: string;
}

export function isMobileOpsSessionId(value: unknown): value is string {
  return typeof value === "string" && sessionPattern.test(value);
}

/** Reject public application origins so a DNS failover cannot recurse into itself. */
export function readBackplaneConfiguration(env: {
  readonly BACKPLANE_ORIGIN?: string;
  readonly BACKPLANE_TOKEN?: string;
  readonly APP_PUBLIC_ORIGIN?: string;
}): Readonly<BackplaneConfiguration> | undefined {
  if (!env.BACKPLANE_ORIGIN && !env.BACKPLANE_TOKEN) return undefined;
  try {
    const origin = new URL(env.BACKPLANE_ORIGIN || "");
    if (
      origin.protocol !== "https:" ||
      origin.username ||
      origin.password ||
      origin.search ||
      origin.hash ||
      origin.pathname !== "/" ||
      origin.port ||
      !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(origin.hostname) ||
      /^[\d.]+$/.test(origin.hostname) ||
      origin.hostname.endsWith(".localhost") ||
      (env.APP_PUBLIC_ORIGIN &&
        origin.hostname === new URL(env.APP_PUBLIC_ORIGIN).hostname) ||
      !env.BACKPLANE_TOKEN ||
      !/^[\x21-\x7e]{32,512}$/.test(env.BACKPLANE_TOKEN)
    )
      throw new Error();
    return Object.freeze({
      origin: origin.origin,
      token: env.BACKPLANE_TOKEN,
      appOrigin: env.APP_PUBLIC_ORIGIN,
    });
  } catch {
    throw new Error("BACKPLANE_UNAVAILABLE");
  }
}

/** Bound both streamed bytes and stalled bodies before parsing trusted control JSON. */
export async function readBackplaneJson(
  message: Request | Response
): Promise<unknown> {
  if (
    !message.headers
      .get("content-type")
      ?.toLowerCase()
      .includes("application/json") ||
    Number(message.headers.get("content-length") || 0) > MAX_JSON_BYTES ||
    !message.body
  ) {
    throw new Error("BACKPLANE_INVALID_BODY");
  }
  const reader = message.body.getReader();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      (async () => {
        const decoder = new TextDecoder();
        let size = 0;
        let text = "";
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          size += chunk.value.byteLength;
          if (size > MAX_JSON_BYTES) throw new Error("BACKPLANE_INVALID_BODY");
          text += decoder.decode(chunk.value, { stream: true });
        }
        return JSON.parse(text + decoder.decode()) as unknown;
      })(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error("BACKPLANE_INVALID_BODY")),
          TIMEOUT_MS
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
    void reader.cancel().catch(() => undefined);
  }
}

/** Compare private control credentials without exposing their content or timing. */
export function authenticateBackplaneRequest(
  request: Request,
  token: string
): boolean {
  if (!/^[\x21-\x7e]{32,512}$/.test(token)) return false;
  const expected = encoder.encode(`Bearer ${token}`);
  const supplied = encoder.encode(request.headers.get("authorization") || "");
  return (
    supplied.byteLength === expected.byteLength &&
    timingSafeEqual(supplied, expected)
  );
}

export function createBackplaneClient(
  configuration: BackplaneConfiguration,
  transport: typeof fetch = fetch
) {
  const config = readBackplaneConfiguration({
    BACKPLANE_ORIGIN: configuration.origin,
    BACKPLANE_TOKEN: configuration.token,
    APP_PUBLIC_ORIGIN: configuration.appOrigin,
  });
  if (!config) throw new Error("BACKPLANE_UNAVAILABLE");
  return Object.freeze({
    origin: config.origin,
    async post(path: BackplaneControlPath, body: unknown): Promise<unknown> {
      if (
        path !== "/internal/totp/verify" &&
        !/^\/internal\/mobile\/ops_[A-Za-z0-9_-]{8,96}\/(init|ticket|close)$/.test(
          path
        )
      ) {
        throw new Error("BACKPLANE_UNAVAILABLE");
      }
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const serialized = JSON.stringify(body);
        if (
          typeof serialized !== "string" ||
          encoder.encode(serialized).byteLength > MAX_JSON_BYTES
        )
          throw new Error();
        return await Promise.race([
          (async () => {
            const response = await transport(new URL(path, config.origin), {
              method: "POST",
              headers: {
                "content-type": "application/json",
                authorization: `Bearer ${config.token}`,
              },
              body: serialized,
              redirect: "manual",
              signal: controller.signal,
            });
            if (response.status !== 200) {
              await response.body?.cancel();
              throw new Error();
            }
            return readBackplaneJson(response);
          })(),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => {
              controller.abort();
              reject(new Error());
            }, TIMEOUT_MS);
          }),
        ]);
      } catch {
        throw new Error("BACKPLANE_UNAVAILABLE");
      } finally {
        clearTimeout(timer);
      }
    },
    websocketUrl(sessionId: string): string {
      if (!isMobileOpsSessionId(sessionId))
        throw new Error("BACKPLANE_UNAVAILABLE");
      const url = new URL(
        `/api/v1/admin/mobile/device-ops/ws/${sessionId}`,
        config.origin
      );
      url.protocol = "wss:";
      return url.href;
    },
  });
}

export type BackplaneClient = ReturnType<typeof createBackplaneClient>;
