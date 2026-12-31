import {
  isPlainObject,
  matchesScenarioBinding,
  matchesScenarioConditions,
  parseScenarioControl,
  type ScenarioBinding,
  type ScenarioControl,
} from '@this-time-tech/rpa-mobile-protocol';
import type {
  PublishedScenarioBundle,
  ScenarioScriptItem,
} from '@/api/admin/mobile/client-deployment';
import type { DeviceTaskDetail } from '@/api/admin/mobile/async-task';

export type ScenarioTask = Pick<
  DeviceTaskDetail,
  | 'taskId'
  | 'traceId'
  | 'protocolVersion'
  | 'clientId'
  | 'script'
  | 'scriptId'
  | 'scriptVersion'
  | 'paramsJson'
  | 'resultDataJson'
  | 'status'
  | 'finishedAtUtc'
>;
export interface ReportedScript {
  scriptId: string;
  version: number;
  scenario?: unknown;
}
export interface ScenarioOption {
  key: string;
  binding: ScenarioBinding;
  script: ScenarioScriptItem;
  control: ScenarioControl;
  active: boolean;
}
export type TaskIdentity = { taskId: string; traceId: string };
export interface PendingScenario {
  startedAt: number;
  revision: number;
  sessionId: string;
  key: string;
  check: boolean;
  optionKey: string;
  params: Record<string, unknown>;
  identity: TaskIdentity | null;
}
export type ScenarioPhase =
  | 'accepted'
  | 'running'
  | 'unknown'
  | 'succeeded'
  | 'failed'
  | 'rejected'
  | 'cancelled'
  | 'timeout';

export function collectScenarioOptions(
  bundles: readonly PublishedScenarioBundle[],
  reported: readonly ReportedScript[],
) {
  const options: ScenarioOption[] = [];
  for (const bundle of bundles) {
    if (
      bundle.bundleId !== bundle.manifest.bundleId ||
      bundle.bundleVersion !== bundle.manifest.bundleVersion ||
      !matchesScenarioBinding(bundle, bundle)
    )
      continue;
    const { bundleId, bundleVersion, artifactSha256 } = bundle;
    const binding = { bundleId, bundleVersion, artifactSha256 };
    for (const script of bundle.manifest.scripts) {
      let control: ScenarioControl;
      try {
        control = parseScenarioControl(script.control);
      } catch {
        continue;
      }
      if (control.mode !== 'remote') continue;
      const ads = reported.filter((rep) => rep.scriptId === script.scriptId);
      const active =
        ads.length === 1 &&
        ads[0].version === script.version &&
        matchesScenarioBinding(ads[0].scenario, binding);
      const key = [bundleId, bundleVersion, artifactSha256, script.scriptId, script.version].join(
        '/',
      );
      options.push({ key, binding, script, control, active });
    }
  }
  return options;
}

export function parseTaskObject(value: string | null | undefined): Record<string, unknown> | null {
  try {
    const object: unknown = JSON.parse(value ?? 'null');
    return isPlainObject(object) ? object : null;
  } catch {
    return null;
  }
}
export function identityOf(
  value: { taskId: string; traceId: string | null } | undefined,
): TaskIdentity | null {
  const valid = (id: unknown): id is string =>
    typeof id === 'string' && /^[a-zA-Z0-9_-]{8,100}$/.test(id);
  return valid(value?.taskId) && valid(value?.traceId)
    ? { taskId: value.taskId, traceId: value.traceId }
    : null;
}

export function matchesTask(
  task: ScenarioTask,
  clientId: string,
  option: ScenarioOption,
  pending?: PendingScenario,
) {
  if (
    !identityOf(task) ||
    task.protocolVersion !== 2 ||
    task.clientId !== clientId ||
    task.scriptId !== option.script.scriptId ||
    task.scriptVersion !== option.script.version
  )
    return false;
  const ref = parseTaskObject(task.script);
  if (!ref || !matchesScenarioBinding(ref.scenario, option.binding)) return false;
  if (!pending) return true;
  if (ref.sessionId !== pending.sessionId || option.key !== pending.key) return false;
  if (
    pending.identity &&
    (task.taskId !== pending.identity.taskId || task.traceId !== pending.identity.traceId)
  )
    return false;
  const params = parseTaskObject(task.paramsJson);
  return params !== null && JSON.stringify(params) === JSON.stringify(pending.params);
}

export function scenarioPhase(task: ScenarioTask, option: ScenarioOption): ScenarioPhase {
  switch (task.status) {
    case 'PENDING':
      return 'accepted';
    case 'RUNNING':
      return 'running';
    case 'FAILURE':
      return 'failed';
    case 'CANCELLED':
      return 'cancelled';
    case 'TIMEOUT':
      return 'timeout';
    case 'REJECTED':
      return 'rejected';
    case 'SUCCESS': {
      if (!task.finishedAtUtc || !Number.isSafeInteger(task.finishedAtUtc)) return 'unknown';
      const conditions = option.control.success;
      if (
        conditions &&
        !matchesScenarioConditions(parseTaskObject(task.resultDataJson), conditions)
      )
        return 'unknown';
      return 'succeeded';
    }
    default:
      return 'unknown';
  }
}

/** Only display declared, bounded scalar values. Raw logs and object dumps are never receipts. */
export function receiptValue(value: unknown, minorUnits = false): string {
  if (minorUnits)
    return typeof value === 'number' && Number.isSafeInteger(value)
      ? (value / 100).toFixed(2)
      : '—';
  if (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 10_000_000)
    return String(value);
  if (
    typeof value !== 'string' ||
    value.length > 128 ||
    /[\p{Cc}\p{Cf}]|https?:\/\/|(?:token|secret|password|bearer|cookie|authorization)|\d{7,}|[\w.+-]+@[\w.-]+/iu.test(
      value,
    )
  )
    return '—';
  return value;
}
