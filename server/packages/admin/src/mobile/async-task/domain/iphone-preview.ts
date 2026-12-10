import type { DeviceTaskResultPayload } from "./task.js";

export const IPHONE_PREVIEW_TIMEOUT_MS = 300_000;

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const PARAM_KEYS = new Set(["previewId", "shop", "items", "pref", "budgetFen"]);

function boundedText(value: unknown, maxLength: number): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= maxLength &&
    value === value.trim() &&
    Array.from(value).every(
      (char) => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127
    )
  );
}

function object(value: unknown): Record<string, unknown> | null {
  return value &&
    typeof value === "object" &&
    Object.getPrototypeOf(value) === Object.prototype
    ? (value as Record<string, unknown>)
    : null;
}

function integerBetween(
  value: unknown,
  min: number,
  max: number
): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
  );
}

export function parseIPhonePreviewParams(input: unknown) {
  const params = object(input);
  if (
    !params ||
    Reflect.ownKeys(params).some(
      (key) => typeof key !== "string" || !PARAM_KEYS.has(key)
    )
  )
    return null;
  const { previewId, shop, items, pref, budgetFen } = params;
  if (
    typeof previewId !== "string" ||
    !UUID_V4.test(previewId) ||
    previewId.length !== 36 ||
    !boundedText(shop, 48) ||
    !Array.isArray(items) ||
    !integerBetween(items.length, 1, 8) ||
    !Array.from(items).every((item) => boundedText(item, 48)) ||
    (pref !== undefined && !boundedText(pref, 32)) ||
    !integerBetween(budgetFen, 1, 50_000)
  )
    return null;
  return {
    previewId,
    shop,
    items: [...items],
    ...(pref === undefined ? {} : { pref }),
    budgetFen,
  };
}

const PREVIEW_FAILURES = new Set([
  "IPH_PREVIEW_ACTION_UNCERTAIN",
  "IPH_PREVIEW_ADD_UNCONFIRMED",
  "IPH_PREVIEW_ALREADY_AT_CHECKOUT",
  "IPH_PREVIEW_ALREADY_ATTEMPTED",
  "IPH_PREVIEW_BAD_REPLY",
  "IPH_PREVIEW_BUDGET_EXCEEDED",
  "IPH_PREVIEW_CART_CHANGED",
  "IPH_PREVIEW_CART_NOT_PROVEN_EMPTY",
  "IPH_PREVIEW_CHECKOUT_UNVERIFIED",
  "IPH_PREVIEW_ENTRY_NOT_FOUND",
  "IPH_PREVIEW_EXEC_FAILED",
  "IPH_PREVIEW_FAILED",
  "IPH_PREVIEW_HOST_UNSUPPORTED",
  "IPH_PREVIEW_INVALID_PARAMS",
  "IPH_PREVIEW_LEDGER_UNSAFE",
  "IPH_PREVIEW_MAGPIE_AUTH_REJECTED",
  "IPH_PREVIEW_MAGPIE_CONFIG_MISSING",
  "IPH_PREVIEW_MAGPIE_CONFIG_UNSAFE",
  "IPH_PREVIEW_MAGPIE_UNAVAILABLE",
  "IPH_PREVIEW_MERCHANT_UNCONFIRMED",
  "IPH_PREVIEW_ONE_READY_REQUIRED",
  "IPH_PREVIEW_OUTPUT_LIMIT",
  "IPH_PREVIEW_READ_FAILED",
  "IPH_PREVIEW_STAGE_UNCONFIRMED",
  "IPH_PREVIEW_STALE_SCREEN",
  "IPH_PREVIEW_START_STATE",
  "IPH_PREVIEW_TARGET_UNCONFIRMED",
  "IPH_PREVIEW_WRAPPER_UNSAFE",
]);

const QUEUE_RESULT_STATUSES: ReadonlyMap<
  string,
  DeviceTaskResultPayload["status"]
> = new Map([
  ["IPH_PREVIEW_CONTROL_BUSY", "REJECTED"],
  ["SCRIPT_NOT_ALLOWED", "REJECTED"],
  ["SCRIPT_VERSION_MISMATCH", "REJECTED"],
  ["QUEUE_FULL", "REJECTED"],
  ["TASK_EXPIRED", "TIMEOUT"],
  ["QUEUE_EVICTED", "CANCELLED"],
  ["OPERATOR_CANCELLED", "CANCELLED"],
]);

function readStoredParams(paramsJson: string | null) {
  try {
    return parseIPhonePreviewParams(JSON.parse(paramsJson ?? "null"));
  } catch {
    return null;
  }
}

export function sanitizeIPhonePreviewResult(
  result: DeviceTaskResultPayload,
  paramsJson: string | null
): DeviceTaskResultPayload {
  const summary = object(result.data);
  const { code, status } = result;
  const noPurchase = summary?.submitted === false && summary.paid === false;
  const finish = (
    safeStatus: DeviceTaskResultPayload["status"],
    safeCode: string,
    data: DeviceTaskResultPayload["data"] = null
  ): DeviceTaskResultPayload => ({
    ...result,
    status: safeStatus,
    code: safeCode,
    message: safeCode,
    data,
  });

  if (status === "SUCCESS" || code === "IPH_PREVIEW_CHECKOUT_READY") {
    const params = readStoredParams(paramsJson);
    if (
      status === "SUCCESS" &&
      code === "IPH_PREVIEW_CHECKOUT_READY" &&
      noPurchase &&
      summary.checkoutReached === true &&
      params &&
      summary.itemCount === params.items.length &&
      integerBetween(summary.totalFen, 0, params.budgetFen)
    ) {
      return finish(status, code, {
        checkoutReached: true,
        totalFen: summary.totalFen,
        itemCount: summary.itemCount,
        submitted: false,
        paid: false,
      });
    }
    return finish("FAILURE", "IPH_PREVIEW_INVALID_RESULT");
  }
  if (
    (status === "FAILURE" && PREVIEW_FAILURES.has(code)) ||
    (status === "TIMEOUT" && code === "IPH_PREVIEW_TIMEOUT") ||
    (status === "CANCELLED" && code === "IPH_PREVIEW_CANCELLED")
  ) {
    return finish(
      status,
      code,
      noPurchase && typeof summary.mayHaveChangedCart === "boolean"
        ? {
            submitted: false,
            paid: false,
            mayHaveChangedCart: summary.mayHaveChangedCart,
          }
        : null
    );
  }
  if (
    QUEUE_RESULT_STATUSES.get(code) === status ||
    (code === "DEPLOYMENT_DRAINING" &&
      (status === "REJECTED" || status === "CANCELLED"))
  ) {
    return finish(status, code);
  }
  return finish("FAILURE", "IPH_PREVIEW_FAILED");
}
