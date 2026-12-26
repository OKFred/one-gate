import type { FromSchema, JSONSchema } from 'json-schema-to-ts';
import { assertDeviceOwned } from '../common/device-scope.js';

import { bodyAdapter, bodyUserContextAdapter } from '@hodor/core/middleware/encapsulation/adapter';
import { listReqBase } from '@hodor/core/middleware/encapsulation/common.schema';
import type { API } from '@hodor/core/middleware/encapsulation';
import type { Context, UserObj } from '@hodor/core/types/app';
import type { StorageProvider } from '@hodor/core/utils/storage/types';
import * as ossFileService from '../../oss/file/service.js';
import * as mqttService from '../../mqtt/service.js';
import {
  executeTrackedDispatchUnitOfWork,
  type TrackedDispatchAuditEvent,
} from '../common/dispatch-uow.js';
import {
  CLIENT_DEPLOYMENT_ACTIVATION_MODES,
  CLIENT_ENVIRONMENT_NAMES,
  type ClientDeploymentActivationMode,
  type ClientEnvironmentName,
  type DeviceDeploymentCommand,
} from './domain/deployment.js';
import {
  ClientDeploymentVO,
  type MobileClientDeployment,
  type MobileClientRelease,
} from './model.js';
import { clientDeploymentRepository, type EnvironmentRevisionView } from './repository.js';
import { environmentNameSchema } from './environment-service.js';
import { releaseVersionSchema } from './release-service.js';
import { resolveDeploymentEnvironmentConfig } from './scenario-storage.js';
import { MOBILE_CLIENT_RELEASE_STORAGE_CONFIG_KEY, invalid } from './storage-validation.js';

export { resolveDeploymentEnvironmentConfig };

const deploymentIdSchema = {
  type: 'string',
  minLength: 36,
  maxLength: 36,
} as const satisfies JSONSchema;

export interface ClientDeploymentCombination {
  releaseVersion: string | null;
  releaseDigest: string | null;
  environment: ClientEnvironmentName | null;
  environmentRevision: number | null;
}

/** 部署命令发布输入端口。 */
export interface ClientDeploymentCommandPublishInput {
  readonly topic: string;
  readonly payload: Record<string, unknown>;
  readonly actor: {
    readonly userId: number;
    readonly username: string;
  };
  readonly sessionId: string;
  readonly clientId: string;
  readonly commandType: 'CLIENT_DEPLOYMENT_APPLY';
}

/** 客户端部署应用服务的窄依赖端口（支持组合根装配与纯内存单测）。 */
export interface ClientDeploymentPorts {
  readonly repository: Pick<
    typeof clientDeploymentRepository,
    | 'getDevice'
    | 'getReleaseByVersion'
    | 'ensureEnvironments'
    | 'getActiveEnvironmentRevision'
    | 'getActiveDeploymentByClientId'
    | 'addDeployment'
    | 'failDeployment'
    | 'getDeployment'
    | 'getEnvironment'
    | 'getEnvironmentRevision'
    | 'listDeployments'
  >;
  readonly resolveStorage: (env: unknown) => Promise<StorageProvider>;
  readonly publishCommand: (
    input: ClientDeploymentCommandPublishInput,
  ) => Promise<{ traceId: string }>;
  readonly clock: { readonly now: () => number };
  readonly ids: { readonly next: () => string };
  readonly onDispatchAudit?: (event: TrackedDispatchAuditEvent) => void | Promise<void>;
}

const defaultClientDeploymentPorts: ClientDeploymentPorts = {
  repository: clientDeploymentRepository,
  resolveStorage: (env) =>
    ossFileService.getStorageByConfigKey(env, MOBILE_CLIENT_RELEASE_STORAGE_CONFIG_KEY),
  publishCommand: (input) =>
    mqttService.publishDeviceManagementCommand({
      topic: input.topic,
      payload: input.payload,
      actor: { userId: input.actor.userId, username: input.actor.username },
      sessionId: input.sessionId,
      clientId: input.clientId,
      commandType: input.commandType,
    }),
  clock: { now: () => Date.now() },
  ids: { next: () => crypto.randomUUID() },
};

/** 将部署数据库行收敛为公开响应字段。 */
function deploymentView(row: MobileClientDeployment) {
  return {
    id: row.id,
    deploymentId: row.deploymentId,
    clientId: row.clientId,
    releaseVersion: row.releaseVersion,
    releaseDigest: row.releaseDigest,
    environment: row.environment,
    environmentRevision: row.environmentRevision,
    activationMode: row.activationMode,
    drainTimeoutMs: row.drainTimeoutMs,
    phase: row.phase,
    previousReleaseVersion: row.previousReleaseVersion,
    previousReleaseDigest: row.previousReleaseDigest,
    previousEnvironment: row.previousEnvironment,
    previousEnvironmentRevision: row.previousEnvironmentRevision,
    resultCode: row.resultCode,
    resultMessage: row.resultMessage,
    expiresAtUtc: row.expiresAtUtc,
    startedAtUtc: row.startedAtUtc,
    finishedAtUtc: row.finishedAtUtc,
    creatorId: row.creatorId,
    createTimeUtc: row.createTimeUtc,
    updateTimeUtc: row.updateTimeUtc,
  };
}

/** 从设备上报中读取当前健康组合；非法或不完整字段按未知处理。 */
export function parseReportedDeployment(
  reportedExtraJson: string | null,
): ClientDeploymentCombination {
  try {
    const root = JSON.parse(reportedExtraJson || '{}') as {
      deployment?: Record<string, unknown>;
    };
    const value = root.deployment || {};
    const environment = CLIENT_ENVIRONMENT_NAMES.includes(
      value.environment as ClientEnvironmentName,
    )
      ? (value.environment as ClientEnvironmentName)
      : null;
    return {
      releaseVersion: typeof value.releaseVersion === 'string' ? value.releaseVersion : null,
      releaseDigest: typeof value.releaseDigest === 'string' ? value.releaseDigest : null,
      environment,
      environmentRevision:
        typeof value.environmentRevision === 'number' ? value.environmentRevision : null,
    };
  } catch {
    return {
      releaseVersion: null,
      releaseDigest: null,
      environment: null,
      environmentRevision: null,
    };
  }
}

/** 判断设备当前组合是否与部署目标完全一致。 */
export function isSameDeploymentCombination(
  current: ClientDeploymentCombination,
  target: {
    releaseVersion: string;
    releaseDigest: string;
    environment: ClientEnvironmentName;
    environmentRevision: number;
  },
): boolean {
  return (
    current.releaseVersion === target.releaseVersion &&
    current.releaseDigest === target.releaseDigest &&
    current.environment === target.environment &&
    current.environmentRevision === target.environmentRevision
  );
}

/** 创建部署记录并通过受追踪工作单元在独立管理主题异步下发。 */
async function createDeploymentWithPorts(
  ports: ClientDeploymentPorts,
  input: {
    clientId: string;
    release: MobileClientRelease;
    environment: EnvironmentRevisionView;
    activationMode: ClientDeploymentActivationMode;
    drainTimeoutMs: number;
    previous: ClientDeploymentCombination;
  },
  user: UserObj,
  context: Context,
): Promise<MobileClientDeployment> {
  const now = ports.clock.now();
  const deploymentId = ports.ids.next();
  const commandExpiresAt = now + 60 * 60 * 1000;
  const storage = await ports.resolveStorage(context.env);
  if (await ports.repository.getActiveDeploymentByClientId(input.clientId)) {
    invalid('目标设备已有未终结部署');
  }
  const commandEnvironmentConfig = await resolveDeploymentEnvironmentConfig(
    input.environment.config,
    storage,
  );
  const artifactUrl = await storage.getPresignedGetUrl(input.release.artifactKey, {
    expiresIn: 3600,
  });
  const command: DeviceDeploymentCommand = {
    protocolVersion: 1,
    deploymentId,
    deviceId: input.clientId,
    release: {
      version: input.release.releaseVersion,
      artifactUrl,
      artifactSha256: input.release.artifactSha256,
      artifactSize: input.release.artifactSize,
    },
    environment: {
      name: input.environment.environment.name,
      revision: input.environment.revision.revision,
      config: commandEnvironmentConfig,
      requiredSecretKeys: input.environment.requiredSecretKeys,
    },
    activationMode: input.activationMode,
    drainTimeoutMs: input.drainTimeoutMs,
    createdAt: now,
    expiresAt: commandExpiresAt,
  };

  return executeTrackedDispatchUnitOfWork({
    operation: 'mobile.client_deployment.dispatch',
    clientId: input.clientId,
    resolveEntityId: (deployment) => deployment.deploymentId,
    deterministicFailureCode: 'MQTT_PUBLISH_FAILED',
    fallbackErrorMessage: 'MQTT publish failed',
    now: ports.clock.now,
    onAudit: ports.onDispatchAudit,
    persist: () =>
      ports.repository.addDeployment({
        deploymentId,
        clientId: input.clientId,
        activeClientId: input.clientId,
        releaseId: input.release.id,
        releaseVersion: input.release.releaseVersion,
        releaseDigest: input.release.artifactSha256,
        environmentRevisionId: input.environment.revision.id,
        environment: input.environment.environment.name,
        environmentRevision: input.environment.revision.revision,
        activationMode: input.activationMode,
        drainTimeoutMs: input.drainTimeoutMs,
        phase: 'PENDING',
        previousReleaseVersion: input.previous.releaseVersion,
        previousReleaseDigest: input.previous.releaseDigest,
        previousEnvironment: input.previous.environment,
        previousEnvironmentRevision: input.previous.environmentRevision,
        resultCode: null,
        resultMessage: null,
        expiresAtUtc: now + input.drainTimeoutMs + 15 * 60 * 1000,
        startedAtUtc: null,
        finishedAtUtc: null,
        creatorId: user.id,
      }),
    publish: (deployment) =>
      ports.publishCommand({
        topic: `autojs6/deploy/v1/devices/${input.clientId}/commands`,
        payload: { ...command },
        actor: { userId: user.userId, username: user.username },
        sessionId: deployment.deploymentId,
        clientId: input.clientId,
        commandType: 'CLIENT_DEPLOYMENT_APPLY',
      }),
    onDeterministicFailure: (deployment, failure) =>
      ports.repository.failDeployment(deployment.id, failure.errorCode, failure.errorMessage),
  });
}

const deploymentApplyReq = {
  type: 'object',
  properties: {
    clientId: { type: 'string', minLength: 1, maxLength: 100 },
    releaseVersion: releaseVersionSchema,
    environment: environmentNameSchema,
    activationMode: {
      type: 'string',
      enum: [...CLIENT_DEPLOYMENT_ACTIVATION_MODES],
      default: 'GRACEFUL',
    },
    drainTimeoutMs: {
      type: 'integer',
      minimum: 1000,
      maximum: 1800000,
      default: 900000,
    },
    forceConfirmed: { type: 'boolean', default: false },
  },
  required: ['clientId', 'releaseVersion', 'environment'],
  additionalProperties: false,
} as const satisfies JSONSchema;
const deploymentRes = {
  type: 'object',
  properties: ClientDeploymentVO,
  required: Object.keys(ClientDeploymentVO),
  additionalProperties: false,
} as const satisfies JSONSchema;
const deploymentGetReq = {
  type: 'object',
  properties: { deploymentId: deploymentIdSchema },
  required: ['deploymentId'],
  additionalProperties: false,
} as const satisfies JSONSchema;
const deploymentListReq = {
  type: 'object',
  properties: {
    ...listReqBase,
    clientId: { type: 'string', maxLength: 100 },
  },
  required: ['pageNo', 'pageSize'],
  additionalProperties: false,
} as const satisfies JSONSchema;
const deploymentRollbackReq = {
  type: 'object',
  properties: {
    deploymentId: deploymentIdSchema,
    activationMode: {
      type: 'string',
      enum: [...CLIENT_DEPLOYMENT_ACTIVATION_MODES],
      default: 'GRACEFUL',
    },
    forceConfirmed: { type: 'boolean', default: false },
  },
  required: ['deploymentId'],
  additionalProperties: false,
} as const satisfies JSONSchema;

/** 按窄依赖端口装配客户端部署 HTTP 服务（默认绑定生产组合根端口）。 */
export function createClientDeploymentService(overrides?: Partial<ClientDeploymentPorts>) {
  const ports: ClientDeploymentPorts = {
    ...defaultClientDeploymentPorts,
    ...overrides,
  };

  const deploymentApplyApi = {
    req: deploymentApplyReq,
    res: deploymentRes,
    pathInfo: {
      path: '/apply',
      method: 'post',
      summary: '异步部署客户端版本和环境',
    },
    adapter: bodyUserContextAdapter,
    service: async (
      params: FromSchema<typeof deploymentApplyReq>,
      user: UserObj,
      context: Context,
    ) => {
      assertDeviceOwned(params.clientId);
      const device = await ports.repository.getDevice(params.clientId);
      if (!device?.isEnabled) invalid('目标设备不存在或已停用');
      const release = await ports.repository.getReleaseByVersion(params.releaseVersion);
      if (!release || release.status !== 'PUBLISHED') invalid('目标版本不存在或已撤销');
      await ports.repository.ensureEnvironments();
      const environment = await ports.repository.getActiveEnvironmentRevision(
        params.environment as ClientEnvironmentName,
      );
      if (!environment?.environment.isEnabled) invalid('目标环境不存在或已停用');
      const current = parseReportedDeployment(device.reportedExtraJson);
      if (
        isSameDeploymentCombination(current, {
          releaseVersion: release.releaseVersion,
          releaseDigest: release.artifactSha256,
          environment: environment.environment.name,
          environmentRevision: environment.revision.revision,
        })
      ) {
        invalid('设备已运行目标版本和环境修订');
      }
      const activationMode = (params.activationMode ||
        'GRACEFUL') as ClientDeploymentActivationMode;
      if (activationMode === 'FORCE' && params.forceConfirmed !== true) {
        invalid('强制切换必须二次确认');
      }
      return deploymentView(
        await createDeploymentWithPorts(
          ports,
          {
            clientId: params.clientId,
            release,
            environment,
            activationMode,
            drainTimeoutMs: params.drainTimeoutMs || 900000,
            previous: current,
          },
          user,
          context,
        ),
      );
    },
    permission: { action: 'dispatch' },
  } satisfies API;

  const deploymentGetApi = {
    req: deploymentGetReq,
    res: deploymentRes,
    pathInfo: { path: '/get', method: 'post', summary: '查询客户端部署状态' },
    adapter: bodyAdapter,
    service: async (params: FromSchema<typeof deploymentGetReq>) => {
      const deployment = await ports.repository.getDeployment(params.deploymentId);
      if (!deployment) invalid('部署记录不存在');
      return deploymentView(deployment);
    },
    permission: { action: 'read' },
  } satisfies API;

  const deploymentListApi = {
    req: deploymentListReq,
    res: {
      type: 'object',
      properties: {
        total: { type: 'integer' },
        totalPage: { type: 'integer' },
        currentPage: { type: 'integer' },
        pageNo: { type: 'integer' },
        pageSize: { type: 'integer' },
        list: { type: 'array', items: deploymentRes },
      },
      required: ['total', 'totalPage', 'currentPage', 'pageNo', 'pageSize', 'list'],
      additionalProperties: false,
    } as const satisfies JSONSchema,
    pathInfo: {
      path: '/list',
      method: 'post',
      summary: '分页查询客户端部署历史',
    },
    adapter: bodyAdapter,
    service: async (params: FromSchema<typeof deploymentListReq>) => {
      const result = await ports.repository.listDeployments(params);
      return { ...result, list: result.list.map(deploymentView) };
    },
    permission: { action: 'read' },
  } satisfies API;

  const deploymentRollbackApi = {
    req: deploymentRollbackReq,
    res: deploymentRes,
    pathInfo: {
      path: '/rollback',
      method: 'post',
      summary: '回滚到部署前健康组合',
    },
    adapter: bodyUserContextAdapter,
    service: async (
      params: {
        deploymentId: string;
        activationMode?: string;
        forceConfirmed?: boolean;
      },
      user: UserObj,
      context: Context,
    ) => {
      const source = await ports.repository.getDeployment(params.deploymentId);
      if (
        !source ||
        !source.previousReleaseVersion ||
        !source.previousEnvironment ||
        !source.previousEnvironmentRevision
      ) {
        invalid('部署记录没有可回滚的健康组合');
      }
      assertDeviceOwned(source.clientId);
      const release = await ports.repository.getReleaseByVersion(source.previousReleaseVersion);
      if (!release) invalid('回滚制品记录不存在');
      const environmentRow = await ports.repository.getEnvironment(source.previousEnvironment);
      const environment = environmentRow
        ? await ports.repository.getEnvironmentRevision(
            environmentRow.id,
            source.previousEnvironmentRevision,
          )
        : undefined;
      if (!environment) invalid('回滚环境修订不存在');
      const activationMode = (params.activationMode ||
        'GRACEFUL') as ClientDeploymentActivationMode;
      if (activationMode === 'FORCE' && params.forceConfirmed !== true) {
        invalid('强制回滚必须二次确认');
      }
      const device = await ports.repository.getDevice(source.clientId);
      if (!device?.isEnabled) invalid('目标设备不存在或已停用');
      const current = parseReportedDeployment(device.reportedExtraJson);
      if (
        isSameDeploymentCombination(current, {
          releaseVersion: release.releaseVersion,
          releaseDigest: release.artifactSha256,
          environment: environment.environment.name,
          environmentRevision: environment.revision.revision,
        })
      ) {
        invalid('设备已运行回滚目标版本和环境修订');
      }
      return deploymentView(
        await createDeploymentWithPorts(
          ports,
          {
            clientId: source.clientId,
            release,
            environment,
            activationMode,
            drainTimeoutMs: 900000,
            previous: current,
          },
          user,
          context,
        ),
      );
    },
    permission: { action: 'dispatch' },
  } satisfies API;

  return {
    apply: deploymentApplyApi,
    rollback: deploymentRollbackApi,
    get: deploymentGetApi,
    list: deploymentListApi,
  };
}

export const clientDeploymentService = createClientDeploymentService();
