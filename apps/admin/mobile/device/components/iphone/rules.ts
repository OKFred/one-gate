import type { DeviceTaskDetail } from '@/api/admin/mobile/async-task';

export type Fields = { shop: string; items: string; pref: string; budget: string };
export type PreviewParams = {
  previewId: string;
  shop: string;
  items: string[];
  pref?: string;
  budgetFen: number;
};

type Result = Pick<DeviceTaskDetail, 'status' | 'resultCode' | 'resultDataJson'>;
type Selection = {
  name: string | null;
  quantity: number;
  required: boolean;
  source: 'requested' | 'preference' | 'automatic';
};

function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function boundedText(value: string, max: number) {
  return (
    value.length > 0 &&
    value.length <= max &&
    value === value.trim() &&
    !/[\p{Cc}\p{Cf}]/u.test(value)
  );
}

export function validate(
  fields: Fields,
):
  | { ok: true; value: Omit<PreviewParams, 'previewId'> }
  | { ok: false; errors: Partial<Record<keyof Fields, boolean>> } {
  const shop = fields.shop.trim();
  const items = fields.items
    .trim()
    .split(/\r?\n/)
    .map((item) => item.trim());
  const pref = fields.pref.trim();
  const budget = fields.budget.trim();
  const [whole, fraction = ''] = budget.split('.');
  const budgetFen = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  const errors: Partial<Record<keyof Fields, boolean>> = {};
  if (!boundedText(shop, 48)) errors.shop = true;
  if (items.length > 8 || items.some((item) => !boundedText(item, 48))) errors.items = true;
  if (pref && !boundedText(pref, 32)) errors.pref = true;
  if (!/^(?:0|[1-9]\d{0,2})(?:\.\d{1,2})?$/.test(budget) || !integer(budgetFen, 1, 50_000)) {
    errors.budget = true;
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { shop, items, ...(pref ? { pref } : {}), budgetFen } };
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readObject(json: string | null) {
  if (!json) return null;
  try {
    const value: unknown = JSON.parse(json);
    return record(value) ? value : null;
  } catch {
    return null;
  }
}

const previewIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const previewKeys = new Set(['previewId', 'shop', 'items', 'pref', 'budgetFen']);

/** The server task ID and the confirmed preview ID are independent. */
export function matchesPreview(paramsJson: string | null, expected: PreviewParams): boolean {
  const params = readObject(paramsJson);
  return (
    params !== null &&
    Object.keys(params).every((key) => previewKeys.has(key)) &&
    params.previewId === expected.previewId &&
    previewIdPattern.test(expected.previewId) &&
    params.shop === expected.shop &&
    boundedText(expected.shop, 48) &&
    params.pref === expected.pref &&
    (expected.pref === undefined || boundedText(expected.pref, 32)) &&
    params.budgetFen === expected.budgetFen &&
    integer(expected.budgetFen, 1, 50_000) &&
    Array.isArray(params.items) &&
    params.items.length === expected.items.length &&
    integer(params.items.length, 1, 8) &&
    params.items.every((item, index) => item === expected.items[index] && boundedText(item, 48))
  );
}

const wrapperStatuses = ['not_checked', 'missing', 'unsafe', 'unusable', 'executable'];
const diagnosticFailures = new Set([
  'IPH_UNSUPPORTED_HOST',
  'IPH_NODE_VERSION_UNSUPPORTED',
  'IPH_NOT_INSTALLED',
  'IPH_UNSAFE_INSTALLATION',
  'IPH_NOT_EXECUTABLE',
  'IPH_EXEC_FAILED',
  'IPH_INVALID_OUTPUT',
  'IPH_OUTPUT_TOO_LARGE',
]);

export function preflightResult(task: Result): {
  readyCount: number | null;
  nodeVersion: string | null;
  wrapperStatus: string | null;
  nodeSupported: boolean | null;
} {
  const unknown = { readyCount: null, nodeVersion: null, wrapperStatus: null, nodeSupported: null };
  const data = readObject(task.resultDataJson);
  if (!data) return unknown;
  const { nodeVersion, nodeSupported, wrapperStatus, readyCount } = data;
  const version =
    typeof nodeVersion === 'string' ? /^v(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(nodeVersion) : null;
  if (
    !(nodeVersion === null || (typeof nodeVersion === 'string' && version)) ||
    nodeSupported !== (version !== null && Number(version[1]) >= 22) ||
    typeof wrapperStatus !== 'string' ||
    !wrapperStatuses.includes(wrapperStatus) ||
    (readyCount !== null && !integer(readyCount, 0, 128))
  )
    return unknown;

  const summary = { nodeVersion, nodeSupported, wrapperStatus };
  const { status, resultCode } = task;
  if (
    nodeSupported &&
    wrapperStatus === 'executable' &&
    ((status === 'SUCCESS' && resultCode === 'OK' && readyCount !== null && readyCount > 0) ||
      (status === 'FAILURE' && resultCode === 'IPH_NO_READY_DEVICE' && readyCount === 0))
  )
    return { ...summary, readyCount };
  if (
    (status === 'FAILURE' && diagnosticFailures.has(resultCode ?? '')) ||
    (status === 'TIMEOUT' && resultCode === 'IPH_PREFLIGHT_TIMEOUT')
  ) {
    return { ...summary, readyCount: null };
  }
  return unknown;
}

const sensitiveName =
  /[\p{Cc}\p{Cf}@:/\\]|[0-9][\d .-]{6,}|地址|联系人|电话|密码|支付|订单号|收货|手机尾号|token|secret|bearer|https?/iu;

/** Dropping only a malformed row could hide a mandatory item from the receipt. */
function selections(rows: unknown): Selection[] {
  if (!Array.isArray(rows) || !integer(rows.length, 1, 13)) return [];
  const result: Selection[] = [];
  for (const row of rows) {
    if (!record(row)) return [];
    const { name, quantity, required, source } = row;
    if (
      typeof name !== 'string' ||
      !integer(quantity, 1, 99) ||
      typeof required !== 'boolean' ||
      !(source === 'requested' || source === 'preference' || (source === 'automatic' && required))
    )
      return [];
    const label = name.trim();
    const hidden = !label || label === '名称已隐藏' || name.length > 80 || sensitiveName.test(name);
    result.push({ name: hidden ? null : label, quantity, required, source });
  }
  return result;
}

const previewFailures = new Set([
  'IPH_PREVIEW_ACTION_UNCERTAIN',
  'IPH_PREVIEW_ADD_UNCONFIRMED',
  'IPH_PREVIEW_ALREADY_AT_CHECKOUT',
  'IPH_PREVIEW_ALREADY_ATTEMPTED',
  'IPH_PREVIEW_BAD_REPLY',
  'IPH_PREVIEW_BUDGET_EXCEEDED',
  'IPH_PREVIEW_CART_CHANGED',
  'IPH_PREVIEW_CART_NOT_PROVEN_EMPTY',
  'IPH_PREVIEW_CHECKOUT_UNVERIFIED',
  'IPH_PREVIEW_ENTRY_NOT_FOUND',
  'IPH_PREVIEW_EXEC_FAILED',
  'IPH_PREVIEW_FAILED',
  'IPH_PREVIEW_HOST_UNSUPPORTED',
  'IPH_PREVIEW_INVALID_PARAMS',
  'IPH_PREVIEW_LEDGER_UNSAFE',
  'IPH_PREVIEW_MAGPIE_AUTH_REJECTED',
  'IPH_PREVIEW_MAGPIE_CONFIG_MISSING',
  'IPH_PREVIEW_MAGPIE_CONFIG_UNSAFE',
  'IPH_PREVIEW_MAGPIE_UNAVAILABLE',
  'IPH_PREVIEW_MERCHANT_UNCONFIRMED',
  'IPH_PREVIEW_ONE_READY_REQUIRED',
  'IPH_PREVIEW_PREFERENCE_UNVERIFIED',
  'IPH_PREVIEW_PREFERENCE_PANEL_UNCONFIRMED',
  'IPH_PREVIEW_BELOW_MINIMUM',
  'IPH_PREVIEW_COUPON_CONFIRM_REQUIRED',
  'IPH_PREVIEW_SKU_MISMATCH',
  'IPH_PREVIEW_SEARCH_UNCONFIRMED',
  'IPH_PREVIEW_OUTPUT_LIMIT',
  'IPH_PREVIEW_READ_FAILED',
  'IPH_PREVIEW_STAGE_UNCONFIRMED',
  'IPH_PREVIEW_STALE_SCREEN',
  'IPH_PREVIEW_START_STATE',
  'IPH_PREVIEW_TARGET_UNCONFIRMED',
  'IPH_PREVIEW_WRAPPER_UNSAFE',
]);

export function checkoutResult(
  task: Result,
  expected: PreviewParams,
): {
  ready: boolean;
  totalFen: number | null;
  mayHaveChangedCart: boolean | null;
  selectedItems: Selection[];
} {
  const unknown = { ready: false, totalFen: null, mayHaveChangedCart: null, selectedItems: [] };
  const data = readObject(task.resultDataJson);
  if (!data || data.submitted !== false || data.paid !== false) return unknown;
  const { status, resultCode } = task;
  if (
    status === 'SUCCESS' &&
    resultCode === 'IPH_PREVIEW_CHECKOUT_READY' &&
    data.checkoutReached === true &&
    data.itemCount === expected.items.length &&
    integer(data.totalFen, 0, expected.budgetFen)
  ) {
    return {
      ready: true,
      totalFen: data.totalFen,
      mayHaveChangedCart: null,
      selectedItems: selections(data.selectedItems),
    };
  }
  if (
    typeof data.mayHaveChangedCart === 'boolean' &&
    ((status === 'FAILURE' && previewFailures.has(resultCode ?? '')) ||
      (status === 'TIMEOUT' && resultCode === 'IPH_PREVIEW_TIMEOUT') ||
      (status === 'CANCELLED' && resultCode === 'IPH_PREVIEW_CANCELLED'))
  ) {
    return {
      ...unknown,
      mayHaveChangedCart: data.mayHaveChangedCart,
      selectedItems: selections(data.selectedItems),
    };
  }
  return unknown;
}
