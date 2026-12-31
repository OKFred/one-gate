import { createHash } from 'node:crypto';
import { requireThat } from './protocol.mjs';
import { canUse, stationControl, stationView } from './stations.mjs';

const tiers = ['local', 'free', 'subscription', 'paid'];
const queueWindow = 300_000;
const defaultProject = 'default';
export function initialState() {
  return {
    version: 1,
    project: null,
    config: null,
    stations: { gpu: { mode: 'normal' }, mac: { mode: 'normal' } },
    tasks: [],
    quotas: {},
    clock: 0,
  };
}

// Modern Beijing civil time has a fixed UTC+8 offset. Charge the reservation month even after rollover.
function monthAt(now) {
  return new Date(now + 8 * 3600000).toISOString().slice(0, 7);
}
const bucket = (limit) => ({ limit, spent: 0, reserved: 0 });
const holds = (a) => a.outcome === 'assigned' || a.outcome === 'unknown';
const amount = (a) => (holds(a) ? a.reserve : a.actual);
const tasksAt = (state, id) => state.tasks.find((t) => t.taskId === id);
const taskCap = (cfg, task) => Math.min(cfg.taskLimit, task.limit);

// A repeated configuration is not proof that an externally metered quota was renewed.
function updateQuota(state, m, patch) {
  const tracked = state.quotas[m.id];
  const epoch = patch.quotaEpoch ?? tracked?.epoch ?? 0;
  if (patch.quotaEpoch !== undefined) requireThat(patch.freeRemaining !== undefined);
  if (tracked) requireThat(epoch >= tracked.epoch, 'STALE_QUOTA');
  if (patch.freeRemaining !== undefined) {
    const left =
      tracked && epoch === tracked.epoch
        ? Math.min(tracked.left, patch.freeRemaining)
        : patch.freeRemaining;
    state.quotas[m.id] = { epoch, left };
  }
  const quota = state.quotas[m.id];
  if (quota) {
    m.freeRemaining = quota.left;
    m.quotaEpoch = quota.epoch;
  }
}
function configure(state, r) {
  const { profile } = r;
  requireThat(!state.config || profile === state.config.profile, 'PROFILE_MISMATCH');
  if (profile !== 'personal') {
    state.config = { profile, mode: 'off', models: [], projectLimit: 0, taskLimit: 0 };
    return { profile, mode: 'off' };
  }
  const models = r.models.map((m) => ({
    enabled: true,
    busy: false,
    waitMs: 0,
    limit: 0,
    reserve: 0,
    ...m,
  }));
  for (const m of models) if (m.tier === 'free') updateQuota(state, m, m);
  for (const old of state.config?.models ?? []) {
    const next = models.find((m) => m.id === old.id);
    if (state.tasks.some((t) => t.attempts.some((a) => a.modelId === old.id && holds(a)))) {
      requireThat(
        next &&
          ['tier', 'provider', 'device', 'small', 'independent'].every((k) => next[k] === old[k]),
        'MODEL_IN_USE',
      );
    }
  }
  state.config = {
    profile,
    mode: r.mode,
    projectLimit: r.projectLimit ?? 0,
    taskLimit: r.taskLimit ?? 0,
    models,
  };
  if (r.mode === 'off') {
    for (const t of state.tasks) {
      expire(t, r.now);
      if (t.state === 'queued') t.state = 'disabled';
    }
  }
  return { profile, mode: r.mode };
}

// Attempts are the single source of truth. Views are projections, never three independent debits.
function ledger(state, month) {
  const cfg = state.config;
  const project = bucket(cfg.projectLimit);
  const models = Object.fromEntries(cfg.models.map((m) => [m.id, bucket(m.limit)]));
  const tasks = Object.create(null);
  for (const t of state.tasks) {
    const line = bucket(taskCap(cfg, t));
    if (t.createdMonth === month) tasks[t.taskId] = line;
    for (const a of t.attempts) {
      if (a.month !== month) continue;
      tasks[t.taskId] = line;
      const model = (models[a.modelId] ??= bucket(a.modelLimit));
      const key = holds(a) ? 'reserved' : 'spent';
      for (const b of [project, model, line]) b[key] += amount(a);
    }
  }
  return { month, project, models, tasks };
}
function view(t) {
  const a = t.attempts.at(-1);
  return {
    taskId: t.taskId,
    state: t.state,
    modelId: a && t.state !== 'queued' ? a.modelId : null,
    attempt: t.attempts.length,
    reserved: a && holds(a) ? a.reserve : 0,
    deadline: t.deadline,
    ...(t.cancelRequested ? { cancelRequested: true } : {}),
  };
}

function affordable(state, t, m, month) {
  if (m.tier !== 'paid') return true;
  if (m.reserve === 0) return false;
  const cap = taskCap(state.config, t);
  // Unlike the project and model accounts the per-task cap does not reset at midnight.
  const used = t.attempts.reduce((sum, a) => sum + amount(a), 0);
  if (cap - used < m.reserve) return false;
  const { project, models } = ledger(state, month);
  return [project, models[m.id]].every((b) => b.limit - b.spent - b.reserved >= m.reserve);
}
function eligible(state, t, m) {
  if (!m.enabled || !t.allowed.includes(m.id) || t.attempts.some((a) => a.modelId === m.id))
    return false;
  if (m.tier !== 'local' && (!t.allowExternal || state.config.mode !== 'auto')) return false;
  if (m.provider?.toLowerCase() === 'cloudflare' && m.tier !== 'free') return false;
  if (m.tier === 'free' && (!m.guaranteedFree || m.freeRemaining === 0)) return false;
  return canUse(state.stations, m);
}
function select(state, t, now) {
  if (state.config.mode === 'off') {
    t.state = 'disabled';
    return;
  }
  const month = monthAt(now);
  const available = state.config.models
    .filter((m) => eligible(state, t, m))
    .sort(
      (a, b) =>
        tiers.indexOf(a.tier) - tiers.indexOf(b.tier) ||
        (a.tier === 'local' ? a.waitMs - b.waitMs : 0),
    );
  let blocked = false,
    busy = false;
  for (const m of available) {
    if (!affordable(state, t, m, month)) {
      blocked = true;
      continue;
    }
    if (m.busy) {
      busy = true;
      continue;
    }
    if (m.freeRemaining !== undefined) {
      const quota = state.quotas[m.id];
      quota.left -= 1;
      m.freeRemaining = quota.left;
    }
    t.attempts.push({
      modelId: m.id,
      month,
      started: now,
      modelLimit: m.limit,
      reserve: m.reserve,
      outcome: 'assigned',
    });
    t.state = 'assigned';
    return;
  }
  if (busy) t.state = now >= t.deadline ? 'timed_out' : 'queued';
  else t.state = blocked ? 'budget_exhausted' : 'unavailable';
}
function expire(t, now) {
  if (t.state === 'queued' && now >= t.deadline) t.state = 'timed_out';
}
function refresh(state, now) {
  const changes = [];
  for (const t of state.tasks) {
    if (t.state !== 'queued') continue;
    expire(t, now);
    if (t.state === 'queued') select(state, t, now);
    if (t.state !== 'queued') changes.push(view(t));
  }
  return changes;
}

function updatePermission(t, r) {
  if (r.allowed === undefined && r.allowExternal === undefined) return;
  if (t.authorizedAt !== r.sentAt) t.permissionIds = [];
  t.authorizedAt = r.sentAt;
  (t.permissionIds ??= []).push(r.id);
  t.allowed = r.allowed ?? t.allowed;
  t.allowExternal = r.allowExternal ?? t.allowExternal;
}
function submit(state, r) {
  const found = tasksAt(state, r.taskId);
  if (found) {
    expire(found, r.now);
    return { ...view(found), duplicate: true };
  }
  const t = {
    taskId: r.taskId,
    deadline: r.now + queueWindow,
    createdMonth: monthAt(r.now),
    authorizedAt: r.sentAt,
    permissionIds: [],
    attempts: [],
    limit: Math.min(state.config.taskLimit, r.taskLimit ?? state.config.taskLimit),
    reroute: r.reroute ?? false,
    allowed: r.allowed,
    allowExternal: r.allowExternal ?? false,
  };
  state.tasks.push(t);
  select(state, t, r.now);
  return view(t);
}
function finish(state, t, r) {
  let attempt = r.attempt ?? t.attempts.length;
  if (r.op === 'stop' && r.attempt === undefined && t.attempts.length > 1) {
    const index = t.attempts.findIndex((item) => item.stopId === r.id);
    requireThat(index >= 0, 'ATTEMPT_REQUIRED');
    attempt = index + 1;
  }
  const a = t.attempts[attempt - 1];
  requireThat(a, 'UNKNOWN_ATTEMPT');
  const outcome = r.op === 'receipt' ? r.outcome : r.op;
  if (!holds(a)) {
    // Stop confirmations and late receipts must not affect a replacement attempt.
    if (a.outcome === outcome) requireThat(a.actual === (r.actual ?? 0), 'RECEIPT_CONFLICT');
    else requireThat(a.outcome === 'stop' || a.outcome === 'cancel', 'RECEIPT_CONFLICT');
    return { ...view(t), duplicate: true };
  }
  requireThat(attempt === t.attempts.length, 'STALE_ATTEMPT');
  if (a.outcome === 'unknown') {
    if (r.op === 'cancel') {
      requireThat(r.actual === undefined, 'UNKNOWN_PENDING');
      t.cancelRequested = true;
      return view(t);
    }
    requireThat(r.op === 'receipt', 'UNKNOWN_PENDING');
    if (outcome === 'unknown') return { ...view(t), duplicate: true };
  }
  if (outcome === 'unknown') {
    t.state = a.outcome = 'unknown';
    return view(t);
  }
  const actual = r.actual ?? 0;
  requireThat(actual <= a.reserve, 'OVER_RESERVATION');
  a.outcome = outcome;
  a.actual = actual;
  t.state = { success: 'succeeded', failed: 'failed', cancel: 'cancelled', stop: 'stopped' }[
    outcome
  ];
  if (t.cancelRequested) {
    t.state = 'cancelled';
    return view(t);
  }
  if (outcome === 'stop') {
    a.stopId = r.id;
    updatePermission(t, r);
  }
  if ((outcome === 'stop' || outcome === 'failed') && t.reroute) {
    select(state, t, r.now);
    if (t.state === 'unavailable') t.state = outcome === 'stop' ? 'stopped' : 'failed';
  }
  return view(t);
}

const configOps = new Set(['configure', 'model', 'station']);
// Distinguish numeric and string IDs so 1 and "1" never collide in JSON-serialized objects.
const commandIdKey = (id) => (typeof id === 'number' ? `n:${id}` : `s:${id}`);

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

function commandFingerprint(request) {
  return createHash('sha256').update(canonicalJson(request)).digest('hex');
}

// Project current state on same-millisecond replay instead of mutating state or storing task batches.
function replayConfig(state, r) {
  if (r.op === 'configure') {
    return { profile: state.config.profile, mode: state.config.mode, duplicate: true };
  }
  if (r.op === 'model') {
    const model = state.config.models.find((item) => item.id === r.modelId) ?? null;
    return { model, tasks: [], duplicate: true };
  }
  return { ...stationView(state, r.device, r.now), tasks: [], duplicate: true };
}

// One directory owns one ledger. Never relabel an existing, previously unnamed ledger.
function resolveProject(state, request) {
  let project = state.project ?? (state.tasks.length > 0 ? defaultProject : null);
  if (request.op === 'configure' || request.op === 'submit') {
    project ??= request.project ?? (request.op === 'submit' ? defaultProject : null);
  }
  if (request.project !== undefined) {
    requireThat(request.project === project, 'PROJECT_MISMATCH');
  }
  return project;
}

export function dispatch(state, request) {
  const project = resolveProject(state, request);
  // A delayed receipt may settle an older month, but may never open a new attempt using a past budget.
  const r = { ...request, sentAt: request.now, now: Math.max(state.clock ?? 0, request.now) };
  if (!configOps.has(request.op)) {
    const result = execute(state, r);
    state.project = project;
    return result;
  }
  const legacyTimestamp = state.configuredAt != null && state.configuredCommands == null;
  const minNow = state.configuredAt ?? 0;
  const fresh = legacyTimestamp ? request.now > minNow : request.now >= minNow;
  requireThat(fresh, 'STALE_CONFIGURATION');
  const commands = request.now === state.configuredAt ? state.configuredCommands : {};
  const key = commandIdKey(request.id);
  const fingerprint = commandFingerprint(request);
  if (Object.hasOwn(commands, key)) {
    requireThat(commands[key] === fingerprint, 'CONFIGURATION_CONFLICT');
    return replayConfig(state, r);
  }
  const result = execute(state, r);
  state.project = project;
  state.configuredAt = request.now;
  commands[key] = fingerprint;
  state.configuredCommands = commands;
  return result;
}

function execute(state, r) {
  if (!state.quotas) {
    state.quotas = {};
    for (const m of state.config?.models ?? []) if (m.tier === 'free') updateQuota(state, m, m);
  }
  state.clock = r.now;
  if (r.op === 'configure') return configure(state, r);
  const cfg = state.config;
  requireThat(cfg, 'NOT_CONFIGURED');
  if (cfg.profile !== 'personal') {
    requireThat(r.op === 'submit', 'PROFILE_DISABLED');
    return view({
      taskId: r.taskId,
      state: 'disabled',
      deadline: r.now + queueWindow,
      attempts: [],
    });
  }
  switch (r.op) {
    case 'ledger':
      return ledger(state, r.month ?? monthAt(r.now));
    case 'submit':
      return submit(state, r);
    case 'tick':
      return { tasks: refresh(state, r.now) };
    case 'station':
      return { ...stationControl(state, r), tasks: refresh(state, r.now) };
    case 'model': {
      const m = cfg.models.find((item) => item.id === r.modelId);
      requireThat(m, 'UNKNOWN_MODEL');
      if (r.freeRemaining !== undefined || r.quotaEpoch !== undefined) {
        requireThat(m.tier === 'free');
        updateQuota(state, m, r);
      }
      for (const k of ['enabled', 'waitMs', 'busy', 'guaranteedFree']) {
        if (r[k] !== undefined) {
          if (k === 'guaranteedFree') requireThat(m.tier === 'free');
          m[k] = r[k];
        }
      }
      return { model: m, tasks: refresh(state, r.now) };
    }
  }
  const t = tasksAt(state, r.taskId);
  requireThat(t, 'UNKNOWN_TASK');
  expire(t, r.now);
  if (
    (r.op === 'stop' || r.op === 'retry') &&
    (r.allowed !== undefined || r.allowExternal !== undefined)
  ) {
    requireThat(r.sentAt >= (t.authorizedAt ?? 0), 'STALE_PERMISSION');
    if (r.op === 'retry' && r.sentAt === t.authorizedAt && t.permissionIds?.includes(r.id))
      return { ...view(t), duplicate: true };
  }
  if (r.op === 'status') return view(t);
  if (r.op === 'retry') {
    if (t.state === 'queued') {
      updatePermission(t, r);
      select(state, t, r.now);
    }
    return view(t);
  }
  if (r.op === 'cancel' && t.state === 'queued') {
    requireThat(r.attempt === undefined && !(r.actual > 0), 'STALE_ATTEMPT');
    t.state = 'cancelled';
    return view(t);
  }
  if (r.op === 'cancel' && !['assigned', 'unknown'].includes(t.state)) {
    const a = t.attempts[(r.attempt ?? t.attempts.length) - 1];
    // A recovery notice without an attempt or amount is not a new settlement.
    if (a?.outcome === 'cancel' && (r.attempt !== undefined || r.actual !== undefined))
      return finish(state, t, r);
    return { ...view(t), duplicate: true };
  }
  return finish(state, t, r);
}
