export const IPHONE_PREFLIGHT_SCRIPT = "iph-order.preflight";
export const IPHONE_PREVIEW_SCRIPT = "iph-order.preview";
export type IPhoneScriptId =
  typeof IPHONE_PREFLIGHT_SCRIPT | typeof IPHONE_PREVIEW_SCRIPT;

export function isIPhoneTask(
  scriptId: string | null
): scriptId is IPhoneScriptId {
  return (
    scriptId === IPHONE_PREFLIGHT_SCRIPT || scriptId === IPHONE_PREVIEW_SCRIPT
  );
}

const IPHONE_DISPATCH_ERROR_STATUS = {
  INVALID_REQUEST: 422,
  DEVICE_UNAVAILABLE: 409,
  CAPABILITY_MISSING: 409,
  RUNTIME_STALE: 409,
  CALLBACK_UNAVAILABLE: 503,
  DISPATCH_OUTCOME_UNKNOWN: 503,
  ALREADY_REQUESTED: 409,
} as const;

export class IPhoneTaskDispatchError extends Error {
  readonly code: string;
  readonly status: (typeof IPHONE_DISPATCH_ERROR_STATUS)[keyof typeof IPHONE_DISPATCH_ERROR_STATUS];

  constructor(
    scriptId: IPhoneScriptId,
    reason: keyof typeof IPHONE_DISPATCH_ERROR_STATUS
  ) {
    const kind = scriptId === IPHONE_PREFLIGHT_SCRIPT ? "PREFLIGHT" : "PREVIEW";
    super(`IPH_${kind}_${reason}`);
    this.name = "IPhoneTaskDispatchError";
    this.code = this.message;
    this.status = IPHONE_DISPATCH_ERROR_STATUS[reason];
  }
}

const CALLBACK_PATH = "/api/v1/admin/mobile/async-task/callback";

export function requireIPhoneTaskCallback(
  scriptId: IPhoneScriptId,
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
  throw new IPhoneTaskDispatchError(scriptId, "CALLBACK_UNAVAILABLE");
}
