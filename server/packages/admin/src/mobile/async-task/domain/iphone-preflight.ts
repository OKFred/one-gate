import type { DeviceTaskResultPayload } from "./task.js";

export const IPHONE_PREFLIGHT_SCRIPT = "iph-order.preflight";
export const IPHONE_PREFLIGHT_TIMEOUT_MS = 30_000;

export type IPhonePreflightDispatchErrorCode =
  | "IPH_PREFLIGHT_INVALID_REQUEST"
  | "IPH_PREFLIGHT_DEVICE_UNAVAILABLE"
  | "IPH_PREFLIGHT_CAPABILITY_MISSING"
  | "IPH_PREFLIGHT_RUNTIME_STALE"
  | "IPH_PREFLIGHT_CALLBACK_UNAVAILABLE"
  | "IPH_PREFLIGHT_DISPATCH_OUTCOME_UNKNOWN";

export class IPhonePreflightDispatchError extends Error {
  constructor(readonly code: IPhonePreflightDispatchErrorCode) {
    super(code);
    this.name = "IPhonePreflightDispatchError";
  }
}

const CALLBACK_PATH = "/api/v1/admin/mobile/async-task/callback";

export function requireIPhonePreflightCallback(
  configuredUrl: string | undefined
): string {
  if (configuredUrl) {
    try {
      const url = new URL(configuredUrl);
      if (
        url.protocol === "https:" &&
        url.href === `${url.origin}${CALLBACK_PATH}`
      ) {
        return url.href;
      }
    } catch {
      // Keep the private callback configuration out of the error response.
    }
  }
  throw new IPhonePreflightDispatchError("IPH_PREFLIGHT_CALLBACK_UNAVAILABLE");
}

const WRAPPER_STATUSES = [
  "not_checked",
  "missing",
  "unsafe",
  "unusable",
  "executable",
] as const;

const DIAGNOSTIC_FAILURES = new Set([
  "IPH_UNSUPPORTED_HOST",
  "IPH_NODE_VERSION_UNSUPPORTED",
  "IPH_NOT_INSTALLED",
  "IPH_UNSAFE_INSTALLATION",
  "IPH_NOT_EXECUTABLE",
  "IPH_EXEC_FAILED",
  "IPH_INVALID_OUTPUT",
  "IPH_OUTPUT_TOO_LARGE",
]);

const QUEUE_RESULTS: ReadonlyMap<string, DeviceTaskResultPayload["status"]> =
  new Map([
    ["SCRIPT_NOT_ALLOWED", "REJECTED"],
    ["SCRIPT_VERSION_MISMATCH", "REJECTED"],
    ["QUEUE_FULL", "REJECTED"],
    ["TASK_EXPIRED", "TIMEOUT"],
    ["QUEUE_EVICTED", "CANCELLED"],
    ["OPERATOR_CANCELLED", "CANCELLED"],
  ]);

function readSummary(data: unknown) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const candidate = data as Record<string, unknown>;
  const { nodeVersion, nodeSupported, readyCount } = candidate;
  const wrapperStatus = WRAPPER_STATUSES.find(
    (status) => status === candidate.wrapperStatus
  );
  const version =
    typeof nodeVersion === "string" && nodeVersion === nodeVersion.trim()
      ? /^v(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(nodeVersion)
      : null;
  if (
    (nodeVersion !== null && !version) ||
    nodeSupported !== (version !== null && Number(version[1]) >= 22) ||
    !wrapperStatus ||
    (readyCount !== null &&
      (typeof readyCount !== "number" ||
        !Number.isInteger(readyCount) ||
        readyCount < 0 ||
        readyCount > 128))
  ) {
    return null;
  }
  return { nodeVersion, nodeSupported, wrapperStatus, readyCount };
}

/** Project only fixed, bounded diagnostics from the untrusted device result. */
export function sanitizeIPhonePreflightResult(
  result: DeviceTaskResultPayload
): DeviceTaskResultPayload {
  const summary = readSummary(result.data);
  const { code, status } = result;
  const finish = (
    safeStatus: DeviceTaskResultPayload["status"],
    safeCode: string,
    data: ReturnType<typeof readSummary> = null
  ): DeviceTaskResultPayload => ({
    ...result,
    status: safeStatus,
    code: safeCode,
    message: safeCode,
    data,
  });

  if (status === "SUCCESS" || code === "IPH_NO_READY_DEVICE") {
    if (summary?.nodeSupported && summary.wrapperStatus === "executable") {
      if (
        status === "SUCCESS" &&
        code === "OK" &&
        typeof summary.readyCount === "number" &&
        summary.readyCount > 0
      ) {
        return finish(status, code, summary);
      }
      if (
        status === "FAILURE" &&
        code === "IPH_NO_READY_DEVICE" &&
        summary.readyCount === 0
      ) {
        return finish(status, code, summary);
      }
    }
    return finish("FAILURE", "IPH_PREFLIGHT_INVALID_RESULT");
  }
  if (
    (status === "FAILURE" && DIAGNOSTIC_FAILURES.has(code)) ||
    (status === "TIMEOUT" && code === "IPH_PREFLIGHT_TIMEOUT")
  ) {
    return finish(
      status,
      code,
      summary ? { ...summary, readyCount: null } : null
    );
  }
  if (
    QUEUE_RESULTS.get(code) === status ||
    (code === "DEPLOYMENT_DRAINING" &&
      (status === "REJECTED" || status === "CANCELLED"))
  ) {
    return finish(status, code);
  }
  return finish("FAILURE", "IPH_PREFLIGHT_FAILED");
}
