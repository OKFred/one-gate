// This transport accepts routing metadata only. Never echo rejected input or provider errors.
export class GateError extends Error {}
export function requireThat(condition, code = 'INVALID_REQUEST') {
  if (!condition) throw new GateError(code);
}

const integer = (value) => Number.isSafeInteger(value) && value >= 0;
const bool = (value) => typeof value === 'boolean';
const identifier = (value) =>
  typeof value === 'string' &&
  /^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,95}$/.test(value) &&
  !Object.hasOwn(Object.prototype, value);
const oneOf =
  (...choices) =>
  (value) =>
    choices.includes(value);
const ids = (values) =>
  Array.isArray(values) &&
  values.length <= 128 &&
  values.every(identifier) &&
  new Set(values).size === values.length;
const device = oneOf('gpu', 'mac');
const stationMode = oneOf('normal', 'small', 'game', 'image', 'paused');
const admission = { allowed: ids, allowExternal: bool };
const options = {
  enabled: bool,
  busy: bool,
  waitMs: integer,
  guaranteedFree: bool,
  freeRemaining: integer,
  quotaEpoch: integer,
};
const modelFields = {
  id: identifier,
  tier: oneOf('local', 'free', 'subscription', 'paid'),
  device,
  provider: identifier,
  small: bool,
  independent: bool,
  limit: integer,
  reserve: integer,
  ...options,
};
function fields(obj, validators, required) {
  requireThat(obj && typeof obj === 'object' && !Array.isArray(obj));
  for (const [key, value] of Object.entries(obj)) {
    requireThat(Object.hasOwn(validators, key) && validators[key](value));
  }
  requireThat(required.every((key) => Object.hasOwn(obj, key)));
}
function models(items) {
  if (!Array.isArray(items) || items.length > 128) return false;
  for (const m of items) {
    fields(m, modelFields, ['id', 'tier']);
    if (m.tier === 'local') requireThat(device(m.device));
    if (m.tier !== 'paid') requireThat(!m.reserve);
    if (m.tier !== 'free') requireThat(m.freeRemaining === undefined && m.quotaEpoch === undefined);
  }
  return ids(items.map((m) => m.id));
}
const attempt = (value) => integer(value) && value > 0;
const routes = {
  configure: [
    {
      profile: oneOf('personal', 'enterprise', 'business'),
      mode: oneOf('auto', 'local', 'off'),
      projectLimit: integer,
      taskLimit: integer,
      models,
    },
    ['profile', 'mode', 'models'],
  ],
  submit: [
    { taskId: identifier, ...admission, reroute: bool, taskLimit: integer },
    ['taskId', 'allowed'],
  ],
  receipt: [
    {
      taskId: identifier,
      attempt,
      outcome: oneOf('success', 'failed', 'unknown'),
      actual: integer,
    },
    ['taskId', 'attempt', 'outcome'],
  ],
  stop: [{ taskId: identifier, attempt, actual: integer, ...admission }, ['taskId']],
  cancel: [
    {
      taskId: identifier,
      attempt,
      actual: integer,
      reason: oneOf('recovered', 'cancelled', 'revoked'),
    },
    ['taskId'],
  ],
  retry: [{ taskId: identifier, ...admission }, ['taskId']],
  status: [{ taskId: identifier }, ['taskId']],
  model: [{ modelId: identifier, ...options }, ['modelId']],
  station: [
    {
      device,
      mode: stationMode,
      action: oneOf('wait', 'cancel', 'force', 'confirm'),
      released: bool,
    },
    ['device', 'action'],
  ],
  ledger: [
    { month: (value) => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) },
    [],
  ],
  tick: [{}, []],
};
export const validId = (id) => identifier(id) || Number.isSafeInteger(id);
export function validate(r) {
  requireThat(r && typeof r.op === 'string' && Object.hasOwn(routes, r.op));
  const [validators, required] = routes[r.op];
  fields(
    r,
    {
      id: validId,
      op: oneOf(r.op),
      now: (ms) => integer(ms) && ms <= 253402271999999,
      project: identifier,
      ...validators,
    },
    ['id', 'now', 'op', ...required],
  );
  if (r.op === 'receipt') requireThat((r.outcome === 'unknown') === (r.actual === undefined));
  if (r.op === 'station') {
    requireThat(['wait', 'force'].includes(r.action) === (r.mode !== undefined));
    requireThat(r.action !== 'cancel' || r.released === undefined);
    if (r.action === 'confirm') requireThat(r.released !== undefined);
  }
}
