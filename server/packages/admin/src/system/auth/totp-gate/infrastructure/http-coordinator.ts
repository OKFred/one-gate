import type { BackplaneClient } from "@hodor/core/runtime/backplane.js";
import type {
  TotpAttemptCoordinator,
  TotpAttemptInput,
  TotpAttemptResult,
} from "../application/ports.js";

export function isTotpAttemptInput(value: unknown): value is TotpAttemptInput {
  if (!value || typeof value !== "object") return false;
  const input = value as Record<string, unknown>;
  return (
    typeof input.gateId === "string" &&
    /^[A-Za-z0-9:_-]{1,256}$/.test(input.gateId) &&
    typeof input.clientKey === "string" &&
    /^[A-Za-z0-9:_-]{1,256}$/.test(input.clientKey) &&
    Number.isSafeInteger(input.nowMs) &&
    Number(input.nowMs) >= 0 &&
    typeof input.submittedCode === "string" &&
    /^(?:\d{6})?$/.test(input.submittedCode) &&
    Array.isArray(input.candidates) &&
    input.candidates.length > 0 &&
    input.candidates.length <= 5 &&
    input.candidates.every((candidate: unknown) => {
      if (!candidate || typeof candidate !== "object") return false;
      const item = candidate as Record<string, unknown>;
      return (
        Number.isSafeInteger(item.step) &&
        Number(item.step) >= 0 &&
        typeof item.code === "string" &&
        /^\d{6}$/.test(item.code)
      );
    }) &&
    Number.isSafeInteger(input.clientLimit) &&
    Number(input.clientLimit) > 0 &&
    Number(input.clientLimit) <= 1000 &&
    Number.isSafeInteger(input.globalLimit) &&
    Number(input.globalLimit) > 0 &&
    Number(input.globalLimit) <= 100000 &&
    Number.isSafeInteger(input.windowMs) &&
    Number(input.windowMs) > 0 &&
    Number(input.windowMs) <= 3600000
  );
}

export function isTotpAttemptResult(
  value: unknown
): value is TotpAttemptResult {
  if (!value || typeof value !== "object") return false;
  const result = value as Record<string, unknown>;
  return (
    [
      "accepted",
      "invalid",
      "replayed",
      "client_rate_limited",
      "global_rate_limited",
    ].includes(String(result.outcome)) &&
    (result.matchedStep === undefined ||
      (Number.isSafeInteger(result.matchedStep) &&
        Number(result.matchedStep) >= 0)) &&
    (result.outcome !== "accepted" || result.matchedStep !== undefined)
  );
}

/** Both core runtimes consume the same deployed rate and replay coordinator. */
export class HttpTotpAttemptCoordinator implements TotpAttemptCoordinator {
  constructor(private readonly backplane: BackplaneClient) {}

  async verifyAttempt(input: TotpAttemptInput): Promise<TotpAttemptResult> {
    if (!isTotpAttemptInput(input)) throw new Error("BACKPLANE_UNAVAILABLE");
    const result = await this.backplane.post("/internal/totp/verify", input);
    if (!isTotpAttemptResult(result)) throw new Error("BACKPLANE_UNAVAILABLE");
    return result.matchedStep === undefined
      ? { outcome: result.outcome }
      : { outcome: result.outcome, matchedStep: result.matchedStep };
  }
}
