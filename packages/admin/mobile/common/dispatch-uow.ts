/**
 * 移动端异步指令下发工作单元（Tracked Dispatch Unit of Work）：
 * 统一编排“前置持久化建单 -> 单次外部 MQTT/通道发布 -> 确定性失败补偿 vs 未知投递结果保护 -> 结构化审计钩子”。
 *
 * 核心安全不变量：
 * 1. 前置持久化失败时，绝不触发外部指令发布，也绝不执行失败补偿。
 * 2. 确定性投递失败（如连接拒绝、鉴权失败、配置缺失）时，立即执行失败状态归并并释放设备并发互斥锁。
 * 3. 超时或确认丢失（如 MQTT PUBACK 超时、`OUTCOME_UNKNOWN`）时，物理禁止自动重发指令，且禁止将
 *    `PENDING` 记录误判归并为终态 `FAILED`，保留并发锁交由终端幂等回报或服务端期限超时扫描收敛。
 */

/** 外部投递异常分类结果。 */
export type DispatchFailureKind = 'DETERMINISTIC_FAILURE' | 'OUTCOME_UNKNOWN';

/** 工作单元最终审计结局。 */
export type TrackedDispatchOutcome = 'DISPATCHED' | 'DETERMINISTIC_FAILURE' | 'OUTCOME_UNKNOWN';

/** 显式声明外部指令投递结果未知的受控异常（例如 PUBACK 超时或写后断连）。 */
export class DispatchOutcomeUnknownError extends Error {
  readonly code: string;
  readonly outcomeUnknown = true as const;

  constructor(message: string, options?: { readonly code?: string; readonly cause?: unknown }) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'DispatchOutcomeUnknownError';
    this.code = options?.code ?? 'DISPATCH_OUTCOME_UNKNOWN';
  }
}

/** 失败补偿与未知结果保护钩子接收的归一化上下文。 */
export interface DispatchFailureContext {
  readonly kind: DispatchFailureKind;
  readonly error: unknown;
  readonly errorCode: string;
  readonly errorMessage: string;
  readonly occurredAtUtc: number;
}

/** 不含任何业务敏感载荷或凭据的结构化投递审计事件。 */
export interface TrackedDispatchAuditEvent {
  readonly operation: string;
  readonly entityId: string;
  readonly clientId: string;
  readonly outcome: TrackedDispatchOutcome;
  readonly durationMs: number;
  readonly timestampUtc: number;
  readonly errorCode?: string;
  readonly errorMessage?: string;
  readonly compensationApplied: boolean;
  readonly compensationFailed?: boolean;
}

/** 从未知异常中提取稳定的可读错误摘要。 */
export function extractDispatchErrorMessage(error: unknown, fallbackMessage?: string): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  if (typeof error === 'string' && error.length > 0) {
    return error;
  }
  if (typeof error === 'object' && error !== null) {
    const record = error as Record<string, unknown>;
    const meta = record.meta;
    if (typeof meta === 'object' && meta !== null) {
      const metaMessage = (meta as Record<string, unknown>).message;
      if (typeof metaMessage === 'string' && metaMessage.length > 0) {
        return metaMessage;
      }
    }
  }
  if (fallbackMessage !== undefined) {
    return fallbackMessage;
  }
  return String(error);
}

function extractErrorCodeProperty(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  const code = (error as Record<string, unknown>).code;
  return typeof code === 'string' && code.length > 0 ? code : undefined;
}

const OUTCOME_UNKNOWN_MESSAGE_RE =
  /\b(?:PUBACK\s+timeout|OUTCOME_UNKNOWN|ACK_TIMEOUT|PUBLISH_ACK_LOST)\b/i;

/**
 * 默认投递异常分类器：
 * 将 `DispatchOutcomeUnknownError`、`outcomeUnknown: true`、`*_OUTCOME_UNKNOWN` 错误码
 * 以及发送后确认超时（如 `MQTT PUBACK timeout`）识别为 `OUTCOME_UNKNOWN`；
 * 其余连接前/校验前异常识别为 `DETERMINISTIC_FAILURE`。
 */
export function classifyDispatchFailure(error: unknown): DispatchFailureKind {
  if (error instanceof DispatchOutcomeUnknownError) {
    return 'OUTCOME_UNKNOWN';
  }
  if (typeof error === 'object' && error !== null) {
    const record = error as Record<string, unknown>;
    if (record.outcomeUnknown === true) {
      return 'OUTCOME_UNKNOWN';
    }
    const code = extractErrorCodeProperty(error);
    if (
      code === 'OUTCOME_UNKNOWN' ||
      code === 'DISPATCH_OUTCOME_UNKNOWN' ||
      code === 'MQTT_PUBACK_TIMEOUT' ||
      (code !== undefined && code.endsWith('_OUTCOME_UNKNOWN'))
    ) {
      return 'OUTCOME_UNKNOWN';
    }
  }
  const message = extractDispatchErrorMessage(error, '');
  if (OUTCOME_UNKNOWN_MESSAGE_RE.test(message)) {
    return 'OUTCOME_UNKNOWN';
  }
  return 'DETERMINISTIC_FAILURE';
}

/** 移动端指令下发工作单元基础配置。 */
export interface TrackedDispatchUnitOfWorkBaseOptions<TRecord, TPublishResult = void> {
  /** 业务操作标识，例如 `mobile.client_deployment.dispatch`。 */
  readonly operation: string;
  /** 目标设备标识。 */
  readonly clientId: string;
  /** 从前置持久化记录提取唯一单据标识（如 `deploymentId` / `taskId` / `sessionId`）。 */
  readonly resolveEntityId: (record: TRecord) => string;
  /** 第一阶段：前置持久化，创建待执行单据并占用设备并发槽位。 */
  readonly persist: () => Promise<TRecord>;
  /** 第二阶段：执行单次外部消息发布（禁止自动重试）。 */
  readonly publish: (record: TRecord) => Promise<TPublishResult>;
  /** 确定性发布失败时的状态归并补偿钩子。 */
  readonly onDeterministicFailure: (
    record: TRecord,
    failure: DispatchFailureContext,
  ) => Promise<void>;
  /** 投递结果未知（如 PUBACK 超时）时的受控保护钩子（不解除并发锁、不盲目归并失败）。 */
  readonly onOutcomeUnknown?: (record: TRecord, failure: DispatchFailureContext) => Promise<void>;
  /** 自定义错误分类策略。 */
  readonly classifyError?: (error: unknown) => DispatchFailureKind;
  /** 确定性失败默认错误码（默认 `'MQTT_PUBLISH_FAILED'`）。 */
  readonly deterministicFailureCode?: string;
  /** 未知结果默认错误码（默认 `'DISPATCH_OUTCOME_UNKNOWN'`）。 */
  readonly outcomeUnknownCode?: string;
  /** 非 Error 对象的兜底错误文案。 */
  readonly fallbackErrorMessage?: string;
  /** 可注入时钟函数。 */
  readonly now?: () => number;
  /** 结构化审计钩子（异常安全，不会遮蔽主链路结果或业务错误）。 */
  readonly onAudit?: (event: TrackedDispatchAuditEvent) => void | Promise<void>;
}

/** 含发布后结果映射的工作单元配置。 */
export interface TrackedDispatchUnitOfWorkWithFinalizeOptions<
  TRecord,
  TPublishResult,
  TResult,
> extends TrackedDispatchUnitOfWorkBaseOptions<TRecord, TPublishResult> {
  readonly finalize: (record: TRecord, publishResult: TPublishResult) => Promise<TResult> | TResult;
}

/** 无自定义 `finalize`、直接返回持久化记录的工作单元配置。 */
export interface TrackedDispatchUnitOfWorkWithoutFinalizeOptions<
  TRecord,
  TPublishResult = unknown,
> extends TrackedDispatchUnitOfWorkBaseOptions<TRecord, TPublishResult> {
  readonly finalize?: undefined;
}

async function emitAuditSafely(
  onAudit: ((event: TrackedDispatchAuditEvent) => void | Promise<void>) | undefined,
  event: TrackedDispatchAuditEvent,
): Promise<void> {
  if (!onAudit) return;
  try {
    await onAudit(event);
  } catch {
    // 审计接收器异常不得污染主业务工作单元结果或掩盖原始投递异常。
  }
}

/** 执行受追踪的“先写库建单、再单次外发指令”工作单元。 */
export async function executeTrackedDispatchUnitOfWork<TRecord, TPublishResult = unknown>(
  options: TrackedDispatchUnitOfWorkWithoutFinalizeOptions<TRecord, TPublishResult>,
): Promise<TRecord>;
export async function executeTrackedDispatchUnitOfWork<TRecord, TPublishResult, TResult>(
  options: TrackedDispatchUnitOfWorkWithFinalizeOptions<TRecord, TPublishResult, TResult>,
): Promise<TResult>;
export async function executeTrackedDispatchUnitOfWork<
  TRecord,
  TPublishResult = unknown,
  TResult = TRecord,
>(
  options:
    | TrackedDispatchUnitOfWorkWithoutFinalizeOptions<TRecord, TPublishResult>
    | TrackedDispatchUnitOfWorkWithFinalizeOptions<TRecord, TPublishResult, TResult>,
): Promise<TRecord | TResult> {
  const now = options.now ?? (() => Date.now());
  const startedAt = now();

  // 第一阶段：前置持久化；若持久化抛错则直接中断，绝不触发外部副作用或补偿。
  const record = await options.persist();
  const entityId = options.resolveEntityId(record);

  // 第二阶段：单次外部发布（不自动重试）。
  let publishResult: TPublishResult;
  try {
    publishResult = await options.publish(record);
  } catch (error: unknown) {
    const occurredAtUtc = now();
    const classify = options.classifyError ?? classifyDispatchFailure;
    const kind = classify(error);
    const errorMessage = extractDispatchErrorMessage(error, options.fallbackErrorMessage);

    if (kind === 'OUTCOME_UNKNOWN') {
      const errorCode =
        extractErrorCodeProperty(error) ?? options.outcomeUnknownCode ?? 'DISPATCH_OUTCOME_UNKNOWN';
      const failure: DispatchFailureContext = {
        kind,
        error,
        errorCode,
        errorMessage,
        occurredAtUtc,
      };
      if (options.onOutcomeUnknown) {
        await options.onOutcomeUnknown(record, failure);
      }
      await emitAuditSafely(options.onAudit, {
        operation: options.operation,
        entityId,
        clientId: options.clientId,
        outcome: 'OUTCOME_UNKNOWN',
        durationMs: Math.max(0, occurredAtUtc - startedAt),
        timestampUtc: occurredAtUtc,
        errorCode,
        errorMessage,
        compensationApplied: false,
      });
      throw error;
    }

    const errorCode = options.deterministicFailureCode ?? 'MQTT_PUBLISH_FAILED';
    const failure: DispatchFailureContext = {
      kind,
      error,
      errorCode,
      errorMessage,
      occurredAtUtc,
    };
    let compensationApplied = false;
    let compensationFailed = false;
    try {
      await options.onDeterministicFailure(record, failure);
      compensationApplied = true;
    } catch {
      compensationFailed = true;
    }
    await emitAuditSafely(options.onAudit, {
      operation: options.operation,
      entityId,
      clientId: options.clientId,
      outcome: 'DETERMINISTIC_FAILURE',
      durationMs: Math.max(0, occurredAtUtc - startedAt),
      timestampUtc: occurredAtUtc,
      errorCode,
      errorMessage,
      compensationApplied,
      ...(compensationFailed ? { compensationFailed: true } : {}),
    });
    throw error;
  }

  // 第三阶段：发布已获外部通道确认，执行可选的结果关联或视图映射并记录成功审计。
  const finalResult = options.finalize ? await options.finalize(record, publishResult) : record;
  const finishedAtUtc = now();
  await emitAuditSafely(options.onAudit, {
    operation: options.operation,
    entityId,
    clientId: options.clientId,
    outcome: 'DISPATCHED',
    durationMs: Math.max(0, finishedAtUtc - startedAt),
    timestampUtc: finishedAtUtc,
    compensationApplied: false,
  });
  return finalResult;
}
