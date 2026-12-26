import {
  matchesScenarioBinding,
  matchesScenarioConditions,
  parseScenarioBinding,
  type ScenarioBinding,
} from '@this-time-tech/rpa-mobile-protocol';
import {
  executeTrackedDispatchUnitOfWork,
  type TrackedDispatchAuditEvent,
} from '../../common/dispatch-uow.js';
import {
  AUTOJS6_PROTOCOL_VERSION,
  DeviceTask,
  isResultPayloadWithinLimit,
  type DeviceTaskDispatchMessage,
  type DeviceTaskResultPayload,
  type MobileTaskPriority,
} from '../domain/task.js';
import {
  DeviceTaskRuleViolation,
  isSafeMobileScriptId,
  isTrustedScriptId,
  normalizeResultGraceMs,
  prepareScenarioTask,
  prepareTrustedTask,
  validateDeviceClientId,
  type PreparedTrustedTask,
  type TrustedScriptId,
} from '../domain/trusted-script.js';
import { TASK_RUNTIME_TTL_MS } from '../runtime/domain.js';
import { DeviceTaskApplicationError, DeviceTaskValidationError } from './error.js';
import type {
  Clock,
  DeviceReader,
  DeviceTaskActor,
  DeviceTaskListParams,
  DeviceTaskPage,
  DeviceTaskPublisher,
  DeviceTaskRecord,
  DeviceTaskRepository,
  DeviceTaskResultHandler,
  DeviceTaskSettings,
  IdGenerator,
  ScenarioScriptResolver,
} from './ports.js';
import { DeviceTaskResultHandlerRegistry } from './result-handler-registry.js';

/** 创建可信手机脚本任务所需参数。 */
export interface DispatchTrustedTaskParams {
  clientId: string;
  scriptId: TrustedScriptId | (string & {});
  params: Record<string, unknown>;
  scenario?: ScenarioBinding;
  confirmed?: boolean;
  preflightTaskId?: string;
  timeoutMs?: number;
  remark?: string | null;
  callbackUrl?: string;
  priority?: MobileTaskPriority;
  preemptRunning?: boolean;
  env?: unknown;
}

/** 可信任务下发结果。 */
export interface DispatchTrustedTaskResult {
  taskId: string;
  status: 'PENDING';
  traceId: string;
  expiresAtUtc: number;
}

/** 旧手机客户端回调参数。 */
export interface LegacyDeviceTaskResult {
  taskId: string;
  status: 'SUCCESS' | 'FAILURE' | 'PROGRESS';
  message?: string;
}

/** 旧回调处理结果及原任务快照。 */
export interface LegacyDeviceTaskCompletion {
  completed: boolean;
  task: DeviceTaskRecord;
}

/** 设备任务中心的依赖集合。 */
export interface DeviceTaskCenterDependencies {
  repository: DeviceTaskRepository;
  devices: DeviceReader;
  getRuntime(clientId: string): Promise<{ receivedTimeUtc: number; sessionId: string } | undefined>;
  publisher: DeviceTaskPublisher;
  clock: Clock;
  ids: IdGenerator;
  settings: DeviceTaskSettings;
  resultHandlers: DeviceTaskResultHandlerRegistry;
  scenarioScripts?: ScenarioScriptResolver;
  onDispatchAudit?: (event: TrackedDispatchAuditEvent) => void | Promise<void>;
}

/** 设备任务应用服务，编排领域规则与外部端口。 */
export class DeviceTaskCenter {
  constructor(private readonly dependencies: DeviceTaskCenterDependencies) {}

  /** 注册或替换一个可信脚本结果后处理器。 */
  registerResultHandler(scriptId: TrustedScriptId, handler: DeviceTaskResultHandler): void {
    this.dependencies.resultHandlers.register(scriptId, handler);
  }

  /** 分页查询设备任务。 */
  listTasks(params: DeviceTaskListParams): Promise<DeviceTaskPage> {
    return this.dependencies.repository.list(params);
  }

  /** 按业务任务标识读取任务。 */
  getTask(taskId: string): Promise<DeviceTaskRecord | undefined> {
    return this.dependencies.repository.getByTaskId(taskId);
  }

  /** 创建数据库任务并发布到单台设备的隔离 Topic。 */
  async dispatchTrustedTask(
    input: DispatchTrustedTaskParams,
    actor: DeviceTaskActor,
  ): Promise<DispatchTrustedTaskResult> {
    try {
      validateDeviceClientId(input.clientId);
      const { scriptId } = input;
      if (!isSafeMobileScriptId(scriptId)) {
        throw new DeviceTaskValidationError(`脚本标识格式无效: ${scriptId}`);
      }

      const device = await this.dependencies.devices.getByClientId(input.clientId);
      if (!device) {
        throw new DeviceTaskApplicationError(`设备不存在: ${input.clientId}`);
      }
      if (!device.isEnabled) {
        throw new DeviceTaskApplicationError(`设备已停用: ${input.clientId}`);
      }

      let createdAt: number;
      const callbackUrl = input.callbackUrl ?? this.dependencies.settings.getCallbackUrl();
      let prepared: PreparedTrustedTask;
      let binding: ScenarioBinding | undefined;
      let scriptReference = scriptId;
      let requestKey: string | undefined;

      if (isTrustedScriptId(scriptId)) {
        createdAt = this.dependencies.clock.now();
        if (input.scenario || input.confirmed !== undefined || input.preflightTaskId)
          throw new DeviceTaskValidationError('内置任务不接受场景授权');
        prepared = prepareTrustedTask({
          scriptId,
          params: input.params,
          timeoutMs: input.timeoutMs,
          priority: input.priority,
          preemptRunning: input.preemptRunning,
          callbackUrl,
        });
      } else {
        try {
          binding = parseScenarioBinding(input.scenario);
        } catch {
          throw new DeviceTaskValidationError('场景包引用无效');
        }
        const scriptDef = await this.dependencies.scenarioScripts?.resolve(scriptId, {
          env: input.env,
          scenario: binding,
        });
        if (!scriptDef || scriptDef.scriptId !== scriptId) {
          throw new DeviceTaskValidationError(`未注册的场景脚本: ${scriptId}`);
        }
        const control = scriptDef.control;
        if (
          control?.mode !== 'remote' ||
          input.preemptRunning ||
          (input.priority && input.priority !== 'LOW') ||
          (control.confirm && input.confirmed !== true) ||
          Boolean(control.preflight) !== Boolean(input.preflightTaskId)
        ) {
          throw new DeviceTaskValidationError('场景不允许远程执行或缺少确认');
        }
        try {
          prepared = prepareScenarioTask({
            scriptDef,
            params: input.params,
            timeoutMs: input.timeoutMs ?? control.timeoutMs,
            priority: 'LOW',
            preemptRunning: false,
            callbackUrl,
          });
        } catch (error) {
          if (error instanceof DeviceTaskRuleViolation) {
            throw new DeviceTaskValidationError(error.message);
          }
          throw error;
        }
        if (!device.isOnline) {
          throw new DeviceTaskValidationError(`目标设备当前离线: ${input.clientId}`);
        }
        if (prepared.timeoutMs !== (control.timeoutMs ?? scriptDef.defaultTimeoutMs))
          throw new DeviceTaskValidationError('场景超时配置不匹配');
        const reported = device.trustedScripts.filter(
          ({ scriptId: advertisedId }) => advertisedId === scriptId,
        );
        if (
          reported.length !== 1 ||
          reported[0].version !== scriptDef.version ||
          !matchesScenarioBinding(reported[0].scenario, binding)
        ) {
          throw new DeviceTaskValidationError(
            `目标设备未上报场景脚本能力: ${scriptId}@v${String(scriptDef.version)}`,
          );
        }
        const [check, checkDef] =
          control.preflight && input.preflightTaskId
            ? await Promise.all([
                this.getTask(input.preflightTaskId),
                this.dependencies.scenarioScripts?.resolve(control.preflight.scriptId, {
                  env: input.env,
                  scenario: binding,
                }),
              ])
            : [];
        // Fetch the latest session after catalog I/O. A heartbeat can arrive during either lookup.
        const runtime = await this.dependencies.getRuntime(input.clientId);
        createdAt = this.dependencies.clock.now();
        if (
          !runtime?.sessionId ||
          runtime.receivedTimeUtc > createdAt ||
          createdAt - runtime.receivedTimeUtc > TASK_RUNTIME_TTL_MS
        ) {
          throw new DeviceTaskValidationError(`目标设备任务运行态快照已过期: ${input.clientId}`);
        }
        // Pin the original manifest and device process in the existing non-executable reference.
        scriptReference = JSON.stringify({ scenario: binding, sessionId: runtime.sessionId });
        if (control.requestIdField) {
          const key = input.params[control.requestIdField];
          if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(key))
            throw new DeviceTaskValidationError('缺少有效场景请求编号');
          requestKey = key;
        }
        if (control.preflight && input.preflightTaskId) {
          let result: unknown;
          try {
            result = JSON.parse(check?.resultDataJson ?? 'null');
          } catch {
            result = null;
          }
          if (
            checkDef?.control?.mode !== 'remote' ||
            checkDef.scriptId !== control.preflight.scriptId ||
            !check ||
            check.protocolVersion !== AUTOJS6_PROTOCOL_VERSION ||
            check.clientId !== input.clientId ||
            check.creatorId !== actor.id ||
            check.status !== 'SUCCESS' ||
            check.scriptId !== checkDef.scriptId ||
            check.scriptVersion !== checkDef.version ||
            check.script !== scriptReference ||
            !check.finishedAtUtc ||
            check.finishedAtUtc > createdAt ||
            createdAt - check.finishedAtUtc > 120_000 ||
            !matchesScenarioConditions(result, [
              control.preflight,
              ...(checkDef.control.success ?? []),
            ])
          ) {
            throw new DeviceTaskValidationError('场景预检未通过或已失效');
          }
          requestKey = input.preflightTaskId;
        }
      }

      // The unique task index consumes a preflight once, even on concurrent confirmations.
      const taskId = requestKey ? 'sc_' + requestKey : this.dependencies.ids.next();
      if (requestKey && (await this.getTask(taskId)))
        throw new DeviceTaskValidationError('请求已接收，请查询原任务');
      const traceId = this.dependencies.ids.next();
      const expiresAtUtc = createdAt + prepared.timeoutMs;

      const message: DeviceTaskDispatchMessage = {
        protocolVersion: AUTOJS6_PROTOCOL_VERSION,
        taskId,
        deviceId: input.clientId,
        scriptId,
        scriptVersion: prepared.definition.version,
        ...(binding ? { scenario: binding } : {}),
        params: input.params,
        timeoutMs: prepared.timeoutMs,
        createdAt,
        expiresAt: expiresAtUtc,
        traceId,
        priority: prepared.priority,
        preemptRunning: prepared.preemptRunning,
        ...(prepared.callbackUrl ? { callbackUrl: prepared.callbackUrl } : {}),
      };

      return await executeTrackedDispatchUnitOfWork({
        operation: 'mobile.async_task.dispatch',
        clientId: input.clientId,
        resolveEntityId: (record) => record.taskId,
        deterministicFailureCode: 'MQTT_PUBLISH_FAILED',
        now: () => this.dependencies.clock.now(),
        onAudit: this.dependencies.onDispatchAudit,
        persist: async (): Promise<DispatchTrustedTaskResult> => {
          await this.dependencies.repository.add({
            taskId,
            clientId: input.clientId,
            cat: 'autojs6-v2',
            script: scriptReference,
            protocolVersion: AUTOJS6_PROTOCOL_VERSION,
            scriptId,
            scriptVersion: prepared.definition.version,
            paramsJson: prepared.paramsJson,
            timeoutMs: prepared.timeoutMs,
            traceId,
            priority: prepared.priority,
            preemptRunning: prepared.preemptRunning,
            preemptedByTaskId: null,
            status: 'PENDING',
            resultMessage: null,
            resultCode: null,
            resultDataJson: null,
            startedAtUtc: null,
            finishedAtUtc: null,
            expiresAtUtc,
            remark: input.remark ?? null,
            creatorId: actor.id,
          });
          return { taskId, status: 'PENDING', traceId, expiresAtUtc };
        },
        publish: () => this.dependencies.publisher.publish(message, actor),
        onDeterministicFailure: async (_record, failure) => {
          await this.dependencies.repository.completeByTaskId(taskId, input.clientId, {
            status: 'FAILURE',
            resultCode: failure.errorCode,
            resultMessage: failure.errorMessage,
            resultDataJson: null,
            startedAtUtc: null,
            preemptedByTaskId: null,
            finishedAtUtc: failure.occurredAtUtc,
            updaterId: actor.id,
          });
        },
      });
    } catch (error) {
      if (error instanceof DeviceTaskRuleViolation) {
        throw new DeviceTaskApplicationError(error.message);
      }
      throw error;
    }
  }

  /** 幂等保存一条设备任务终态结果。 */
  async handleDeviceTaskResult(result: DeviceTaskResultPayload): Promise<boolean> {
    const task = await this.dependencies.repository.getByTaskId(result.taskId);
    if (!task) return false;
    return this.persistResult(task, result);
  }

  private async persistResult(
    task: DeviceTaskRecord,
    result: DeviceTaskResultPayload,
  ): Promise<boolean> {
    const completion = DeviceTask.rehydrate(task).complete(result, this.dependencies.clock.now());
    if (!completion) return false;
    return this.dependencies.repository.completeByTaskId(
      result.taskId,
      result.deviceId,
      completion,
    );
  }

  /** 执行领域后处理并幂等保存设备结果。 */
  async processIncomingDeviceTaskResult(result: DeviceTaskResultPayload): Promise<boolean> {
    const task = await this.dependencies.repository.getByTaskId(result.taskId);
    if (!task || !DeviceTask.rehydrate(task).canAcceptResult(result)) {
      return false;
    }

    let resultToPersist = result;
    if (!isResultPayloadWithinLimit(result)) {
      resultToPersist = {
        ...result,
        status: 'FAILURE',
        code: 'RESULT_TOO_LARGE',
        message: '设备任务结果超过 1048576 字节',
        data: null,
      };
    } else {
      try {
        await this.dependencies.resultHandlers.handle(result);
      } catch (error) {
        resultToPersist = {
          ...result,
          status: 'FAILURE',
          code: 'SERVER_RESULT_PROCESSING_FAILED',
          message: error instanceof Error ? error.message : String(error),
        };
      }
    }

    return this.persistResult(task, resultToPersist);
  }

  /** 兼容旧手机客户端的设备任务结果写入。 */
  async completeLegacyDeviceTask(
    result: LegacyDeviceTaskResult,
  ): Promise<LegacyDeviceTaskCompletion> {
    const task = await this.dependencies.repository.getByTaskId(result.taskId);
    if (!task) throw new DeviceTaskApplicationError('Task not found');
    if (task.status !== 'PENDING' && result.status !== 'PROGRESS') {
      return { completed: false, task };
    }
    if (result.status === 'PROGRESS') {
      return { completed: false, task };
    }
    await this.dependencies.repository.updateLegacyResult(result.taskId, {
      status: result.status,
      resultMessage: result.message || null,
      updaterId: 0,
    });
    return { completed: true, task };
  }

  /** 将已超过服务端等待时间的任务统一置为超时。 */
  timeoutExpiredDeviceTasks(): Promise<number> {
    const resultGraceMs = normalizeResultGraceMs(this.dependencies.settings.getResultGraceMs());
    const now = this.dependencies.clock.now();
    return this.dependencies.repository.timeoutPendingTasks(now - resultGraceMs, now);
  }
}
