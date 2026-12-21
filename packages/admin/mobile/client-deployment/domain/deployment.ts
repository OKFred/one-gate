import { parseScenarioBundleReference } from '@this-time-tech/rpa-mobile-protocol';

/** 客户端部署切换模式。 */
export const CLIENT_DEPLOYMENT_ACTIVATION_MODES = ['GRACEFUL', 'FORCE'] as const;
export type ClientDeploymentActivationMode = (typeof CLIENT_DEPLOYMENT_ACTIVATION_MODES)[number];

/** 客户端部署阶段。 */
export const CLIENT_DEPLOYMENT_PHASES = [
  'PENDING',
  'STAGING',
  'DRAINING',
  'PREEMPTING',
  'ACTIVATING',
  'VERIFYING',
  'SUCCEEDED',
  'FAILED',
  'ROLLED_BACK',
  'TIMED_OUT',
  'CANCELLED',
] as const;
export type ClientDeploymentPhase = (typeof CLIENT_DEPLOYMENT_PHASES)[number];

/** 客户端部署终态。 */
export const CLIENT_DEPLOYMENT_TERMINAL_PHASES = [
  'SUCCEEDED',
  'FAILED',
  'ROLLED_BACK',
  'TIMED_OUT',
  'CANCELLED',
] as const satisfies readonly ClientDeploymentPhase[];

/** 固定支持的环境。 */
export const CLIENT_ENVIRONMENT_NAMES = ['development', 'staging', 'production'] as const;
export type ClientEnvironmentName = (typeof CLIENT_ENVIRONMENT_NAMES)[number];

/** 手机端部署进度事件。 */
export interface DeviceDeploymentEvent {
  protocolVersion: 1;
  deploymentId: string;
  deviceId: string;
  phase: ClientDeploymentPhase;
  code: string;
  message: string;
  releaseVersion: string;
  environment: ClientEnvironmentName;
  environmentRevision: number;
  timestamp: number;
}

/** Node Server 下发的部署命令。 */
export interface DeviceDeploymentCommand {
  protocolVersion: 1;
  deploymentId: string;
  deviceId: string;
  release: {
    version: string;
    artifactUrl: string;
    artifactSha256: string;
    artifactSize: number;
  };
  environment: {
    name: ClientEnvironmentName;
    revision: number;
    config: Record<string, unknown>;
    requiredSecretKeys: string[];
  };
  activationMode: ClientDeploymentActivationMode;
  drainTimeoutMs: number;
  createdAt: number;
  expiresAt: number;
}

/** 部署状态转换规则异常。 */
export class ClientDeploymentRuleViolation extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ClientDeploymentRuleViolation';
  }
}

/** 判断未知值是否为普通对象。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 判断部署阶段是否为终态。 */
export function isTerminalDeploymentPhase(phase: ClientDeploymentPhase): boolean {
  return (CLIENT_DEPLOYMENT_TERMINAL_PHASES as readonly string[]).includes(phase);
}

/** 校验不可变发布版本。 */
export function assertReleaseVersion(value: string): void {
  if (!/^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/.test(value)) {
    throw new ClientDeploymentRuleViolation('客户端版本必须为 vX.Y.Z');
  }
}

/** 校验环境模板不包含管理通道或敏感字段。 */
export function assertEnvironmentConfig(value: Record<string, unknown>): void {
  for (const key of ['deviceId', 'mqtt', 'report']) {
    if (Object.hasOwn(value, key)) {
      throw new ClientDeploymentRuleViolation(`环境模板不能覆盖管理字段 ${key}`);
    }
  }
  if (Object.hasOwn(value, 'scenarioBundles') && value.scenarioBundles !== undefined) {
    if (!Array.isArray(value.scenarioBundles)) {
      throw new ClientDeploymentRuleViolation('环境模板 scenarioBundles 必须是数组');
    }
    for (const item of value.scenarioBundles) {
      let ref;
      try {
        ref = parseScenarioBundleReference(item);
      } catch (error: unknown) {
        throw new ClientDeploymentRuleViolation(
          error instanceof Error ? error.message : '环境模板 scenarioBundles 引用无效',
        );
      }
      if (ref.artifactUrl !== undefined) {
        throw new ClientDeploymentRuleViolation('环境模板不能持久化临时预签名 artifactUrl');
      }
      const expectedArtifactKey = `mobile-client/scenarios/${ref.bundleId}/${ref.bundleVersion}/${ref.artifactSha256}.tar.gz`;
      if (ref.artifactKey !== undefined && ref.artifactKey !== expectedArtifactKey) {
        throw new ClientDeploymentRuleViolation('环境模板场景包 artifactKey 与版本或摘要不匹配');
      }
    }
  }
  const visit = (candidate: unknown, depth: number): void => {
    if (depth > 8) {
      throw new ClientDeploymentRuleViolation('环境模板嵌套层级不能超过8层');
    }
    if (Array.isArray(candidate)) {
      candidate.forEach((item) => visit(item, depth + 1));
      return;
    }
    if (!isRecord(candidate)) return;
    for (const [key, child] of Object.entries(candidate)) {
      if (/(password|token|secret|credential)/i.test(key)) {
        throw new ClientDeploymentRuleViolation(`环境模板包含敏感字段 ${key}`);
      }
      visit(child, depth + 1);
    }
  };
  visit(value, 0);
}

/** 校验环境声明的设备本地密钥键。 */
export function normalizeRequiredSecretKeys(value: string[]): string[] {
  const managementKeys = new Set([
    'EMQX_PROTOCOL',
    'EMQX_USERNAME',
    'EMQX_PASSWORD',
    'EMQX_HOST',
    'EMQX_PORT',
    'AUTOJS6_REPORT_URL',
    'AUTOJS6_REPORT_TOKEN',
  ]);
  if (
    value.length > 100 ||
    value.some((key) => !/^[A-Z][A-Z0-9_]{0,99}$/.test(key) || managementKeys.has(key))
  ) {
    throw new ClientDeploymentRuleViolation('环境本地密钥声明无效');
  }
  return [...new Set(value)].sort();
}

/** 解析 MQTT 部署事件。 */
export function parseDeviceDeploymentEvent(value: unknown): DeviceDeploymentEvent | null {
  if (
    !isRecord(value) ||
    value.protocolVersion !== 1 ||
    typeof value.deploymentId !== 'string' ||
    !/^[0-9a-fA-F-]{36}$/.test(value.deploymentId) ||
    typeof value.deviceId !== 'string' ||
    typeof value.phase !== 'string' ||
    !(CLIENT_DEPLOYMENT_PHASES as readonly string[]).includes(value.phase) ||
    typeof value.code !== 'string' ||
    typeof value.message !== 'string' ||
    typeof value.releaseVersion !== 'string' ||
    typeof value.environment !== 'string' ||
    !(CLIENT_ENVIRONMENT_NAMES as readonly string[]).includes(value.environment) ||
    typeof value.environmentRevision !== 'number' ||
    !Number.isInteger(value.environmentRevision) ||
    typeof value.timestamp !== 'number' ||
    !Number.isFinite(value.timestamp)
  ) {
    return null;
  }
  return {
    protocolVersion: 1,
    deploymentId: value.deploymentId,
    deviceId: value.deviceId,
    phase: value.phase as ClientDeploymentPhase,
    code: value.code,
    message: value.message,
    releaseVersion: value.releaseVersion,
    environment: value.environment as ClientEnvironmentName,
    environmentRevision: value.environmentRevision,
    timestamp: value.timestamp,
  };
}

const DEPLOYMENT_PHASE_RANK: Partial<Record<ClientDeploymentPhase, number>> = {
  PENDING: 0,
  STAGING: 1,
  DRAINING: 2,
  PREEMPTING: 2,
  ACTIVATING: 3,
  VERIFYING: 4,
};

/** 判断阶段是否属于当前切换模式的合法执行分支。 */
function phaseMatchesActivationMode(
  phase: ClientDeploymentPhase,
  activationMode: ClientDeploymentActivationMode,
): boolean {
  if (phase === 'DRAINING') return activationMode === 'GRACEFUL';
  if (phase === 'PREEMPTING') return activationMode === 'FORCE';
  return true;
}

/**
 * 判断同一部署的晚到事件是否已被服务端当前阶段覆盖。
 *
 * MQTT 与 HTTPS 会并行上报同一阶段，较慢通道可能在服务端已经推进后才到达。
 * 仅合法执行分支中的较早非终态可作为幂等重复；冲突终态和错误分支仍拒绝。
 */
export function isStaleDeploymentPhase(
  current: ClientDeploymentPhase,
  incoming: ClientDeploymentPhase,
  activationMode: ClientDeploymentActivationMode,
): boolean {
  if (
    isTerminalDeploymentPhase(incoming) ||
    !phaseMatchesActivationMode(incoming, activationMode)
  ) {
    return false;
  }
  if (isTerminalDeploymentPhase(current)) return true;
  const currentRank = DEPLOYMENT_PHASE_RANK[current];
  const incomingRank = DEPLOYMENT_PHASE_RANK[incoming];
  return currentRank !== undefined && incomingRank !== undefined && incomingRank < currentRank;
}

/** 确认设备事件可推进当前部署状态。 */
export function canApplyDeploymentEvent(
  current: ClientDeploymentPhase,
  event: DeviceDeploymentEvent,
  identity: {
    deploymentId: string;
    clientId: string;
    releaseVersion: string;
    environment: ClientEnvironmentName;
    environmentRevision: number;
  },
): boolean {
  if (
    identity.deploymentId !== event.deploymentId ||
    identity.clientId !== event.deviceId ||
    identity.releaseVersion !== event.releaseVersion ||
    identity.environment !== event.environment ||
    identity.environmentRevision !== event.environmentRevision ||
    isTerminalDeploymentPhase(current)
  ) {
    return false;
  }
  if (isTerminalDeploymentPhase(event.phase)) return true;
  const currentRank = DEPLOYMENT_PHASE_RANK[current];
  const incomingRank = DEPLOYMENT_PHASE_RANK[event.phase];
  return currentRank !== undefined && incomingRank !== undefined && incomingRank > currentRank;
}
