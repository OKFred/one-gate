import { describe, expect, it, vi } from 'vitest';
import { BusinessError } from '@hodor/core/middleware/errorHandler/businessError';
import type { Context, UserObj } from '@hodor/core/types/app';
import type { StorageProvider } from '@hodor/core/utils/storage/types';

import {
  createClientDeploymentService,
  type ClientDeploymentCommandPublishInput,
  type ClientDeploymentPorts,
} from '../../client-deployment/deployment-service.js';
import type { MobileClientDeployment, MobileClientRelease } from '../../client-deployment/model.js';
import type { EnvironmentRevisionView } from '../../client-deployment/repository.js';
import {
  classifyDispatchFailure,
  DispatchOutcomeUnknownError,
  executeTrackedDispatchUnitOfWork,
  type TrackedDispatchAuditEvent,
} from '../dispatch-uow.js';

describe('executeTrackedDispatchUnitOfWork 移动端指令可靠投递工作单元', () => {
  it('正常完成前置持久化与单次外发后返回结果并触发脱敏 DISPATCHED 审计', async () => {
    const steps: string[] = [];
    const audits: TrackedDispatchAuditEvent[] = [];
    let clock = 1_000;

    const result = await executeTrackedDispatchUnitOfWork({
      operation: 'mobile.test.dispatch',
      clientId: 'phone-01',
      resolveEntityId: (record) => record.id,
      now: () => {
        clock += 25;
        return clock;
      },
      onAudit: (event) => {
        audits.push(event);
      },
      persist: async () => {
        steps.push('persist');
        return { id: 'cmd-101', status: 'PENDING' as const };
      },
      publish: async (record) => {
        steps.push(`publish:${record.id}`);
        return { traceId: 'mqtt-trace-1' };
      },
      finalize: async (record, published) => {
        steps.push(`finalize:${published.traceId}`);
        return { ...record, traceId: published.traceId };
      },
      onDeterministicFailure: async () => {
        steps.push('compensate');
      },
    });

    expect(result).toEqual({
      id: 'cmd-101',
      status: 'PENDING',
      traceId: 'mqtt-trace-1',
    });
    expect(steps).toEqual(['persist', 'publish:cmd-101', 'finalize:mqtt-trace-1']);
    expect(audits).toEqual([
      {
        operation: 'mobile.test.dispatch',
        entityId: 'cmd-101',
        clientId: 'phone-01',
        outcome: 'DISPATCHED',
        durationMs: 25,
        timestampUtc: 1_050,
        compensationApplied: false,
      },
    ]);
  });

  it('前置持久化失败时立即中断，绝不触发外部发布或失败补偿', async () => {
    const publish = vi.fn(async () => undefined);
    const compensate = vi.fn(async () => undefined);
    const audits: TrackedDispatchAuditEvent[] = [];

    await expect(
      executeTrackedDispatchUnitOfWork({
        operation: 'mobile.test.persist_fail',
        clientId: 'phone-01',
        resolveEntityId: () => 'never',
        onAudit: (event) => void audits.push(event),
        persist: async () => {
          throw new Error('UNIQUE constraint failed: active_client_id');
        },
        publish,
        onDeterministicFailure: compensate,
      }),
    ).rejects.toThrow('UNIQUE constraint failed: active_client_id');

    expect(publish).not.toHaveBeenCalled();
    expect(compensate).not.toHaveBeenCalled();
    expect(audits).toHaveLength(0);
  });

  it('确定性发布失败时单次调用补偿钩子归并终态，且不自动重发外部指令', async () => {
    const publish = vi.fn(async () => {
      throw new Error('MQTT 连接失败: ECONNREFUSED');
    });
    const compensate = vi.fn(async () => undefined);
    const onOutcomeUnknown = vi.fn(async () => undefined);
    const audits: TrackedDispatchAuditEvent[] = [];

    await expect(
      executeTrackedDispatchUnitOfWork({
        operation: 'mobile.test.deterministic_fail',
        clientId: 'phone-02',
        resolveEntityId: (record) => record.taskId,
        deterministicFailureCode: 'MQTT_PUBLISH_FAILED',
        now: () => 5_000,
        onAudit: (event) => void audits.push(event),
        persist: async () => ({ taskId: 'task-002' }),
        publish,
        onDeterministicFailure: compensate,
        onOutcomeUnknown,
      }),
    ).rejects.toThrow('MQTT 连接失败: ECONNREFUSED');

    expect(publish).toHaveBeenCalledTimes(1);
    expect(onOutcomeUnknown).not.toHaveBeenCalled();
    expect(compensate).toHaveBeenCalledExactlyOnceWith(
      { taskId: 'task-002' },
      expect.objectContaining({
        kind: 'DETERMINISTIC_FAILURE',
        errorCode: 'MQTT_PUBLISH_FAILED',
        errorMessage: 'MQTT 连接失败: ECONNREFUSED',
        occurredAtUtc: 5_000,
      }),
    );
    expect(audits).toEqual([
      {
        operation: 'mobile.test.deterministic_fail',
        entityId: 'task-002',
        clientId: 'phone-02',
        outcome: 'DETERMINISTIC_FAILURE',
        durationMs: 0,
        timestampUtc: 5_000,
        errorCode: 'MQTT_PUBLISH_FAILED',
        errorMessage: 'MQTT 连接失败: ECONNREFUSED',
        compensationApplied: true,
      },
    ]);
  });

  it('补偿写入自身失败或审计接收器异常时不掩盖主异常并标记 compensationFailed', async () => {
    const audits: TrackedDispatchAuditEvent[] = [];

    await expect(
      executeTrackedDispatchUnitOfWork({
        operation: 'mobile.test.compensate_error',
        clientId: 'phone-03',
        resolveEntityId: (record) => record.id,
        now: () => 9_000,
        onAudit: (event) => {
          audits.push(event);
          throw new Error('audit sink offline');
        },
        persist: async () => ({ id: 'dep-03' }),
        publish: async () => {
          throw new Error('broker rejected credentials');
        },
        onDeterministicFailure: async () => {
          throw new Error('db connection dropped during rollback');
        },
      }),
    ).rejects.toThrow('broker rejected credentials');

    expect(audits[0]).toMatchObject({
      entityId: 'dep-03',
      outcome: 'DETERMINISTIC_FAILURE',
      compensationApplied: false,
      compensationFailed: true,
    });
  });

  it('PUBACK 超时或 OUTCOME_UNKNOWN 时禁止自动重发且禁止执行失败归并补偿', async () => {
    expect(classifyDispatchFailure(new DispatchOutcomeUnknownError('ack lost'))).toBe(
      'OUTCOME_UNKNOWN',
    );
    expect(
      classifyDispatchFailure(new BusinessError('设备管理命令发布失败: MQTT PUBACK timeout')),
    ).toBe('OUTCOME_UNKNOWN');
    expect(
      classifyDispatchFailure(
        Object.assign(new Error('cancel uncertain'), {
          code: 'MOBILE_TASK_CANCEL_OUTCOME_UNKNOWN',
        }),
      ),
    ).toBe('OUTCOME_UNKNOWN');
    expect(classifyDispatchFailure(new Error('MQTT 连接超时(5s)'))).toBe('DETERMINISTIC_FAILURE');

    const publish = vi.fn(async () => {
      throw new DispatchOutcomeUnknownError('MQTT PUBACK timeout after socket write', {
        code: 'MQTT_PUBACK_TIMEOUT',
      });
    });
    const compensate = vi.fn(async () => undefined);
    const unknownHook = vi.fn(async () => undefined);
    const audits: TrackedDispatchAuditEvent[] = [];

    await expect(
      executeTrackedDispatchUnitOfWork({
        operation: 'mobile.test.outcome_unknown',
        clientId: 'phone-04',
        resolveEntityId: (record) => record.deploymentId,
        now: () => 12_000,
        onAudit: (event) => void audits.push(event),
        persist: async () => ({ deploymentId: 'dep-unknown-01' }),
        publish,
        onDeterministicFailure: compensate,
        onOutcomeUnknown: unknownHook,
      }),
    ).rejects.toBeInstanceOf(DispatchOutcomeUnknownError);

    // 物理禁止重发 publish，也禁止把已可能送达手机的单据误置为 FAILED
    expect(publish).toHaveBeenCalledTimes(1);
    expect(compensate).not.toHaveBeenCalled();
    expect(unknownHook).toHaveBeenCalledExactlyOnceWith(
      { deploymentId: 'dep-unknown-01' },
      expect.objectContaining({
        kind: 'OUTCOME_UNKNOWN',
        errorCode: 'MQTT_PUBACK_TIMEOUT',
      }),
    );
    expect(audits[0]).toMatchObject({
      entityId: 'dep-unknown-01',
      outcome: 'OUTCOME_UNKNOWN',
      errorCode: 'MQTT_PUBACK_TIMEOUT',
      compensationApplied: false,
    });
  });

  it('集成客户端部署窄端口：确定性失败释放设备并发锁，PUBACK 超时保留 PENDING 互斥锁防并发重入', async () => {
    const release: MobileClientRelease = {
      id: 1,
      releaseVersion: 'v2.3.0',
      artifactKey: 'mobile-client/releases/v2.3.0/pkg.tar.gz',
      artifactSha256: 'a'.repeat(64),
      artifactSize: 2048,
      manifestJson: '{}',
      status: 'PUBLISHED',
      releaseNotes: null,
      creatorId: 1,
      updaterId: null,
      createTimeUtc: 1_000,
      updateTimeUtc: null,
    };
    const envRevision: EnvironmentRevisionView = {
      environment: {
        id: 1,
        name: 'production',
        activeRevisionId: 10,
        isEnabled: true,
        creatorId: 1,
        updaterId: null,
        createTimeUtc: 1_000,
        updateTimeUtc: null,
      },
      revision: {
        id: 10,
        environmentId: 1,
        revision: 1,
        configJson: '{}',
        requiredSecretKeysJson: '[]',
        creatorId: 1,
        createTimeUtc: 1_000,
      },
      config: {},
      requiredSecretKeys: [],
    };

    const storedDeployments: MobileClientDeployment[] = [];
    const publishedCommands: ClientDeploymentCommandPublishInput[] = [];
    const audits: TrackedDispatchAuditEvent[] = [];
    let nextPublishError: Error | undefined;
    let idSeq = 0;

    const fakeStorage: StorageProvider = {
      getPresignedPutUrl: async () => 'https://r2.invalid/put',
      getPresignedGetUrl: async (key) => `https://r2.invalid/get/${key}`,
      get: async () => null,
      put: async () => undefined,
      delete: async () => undefined,
      head: async () => null,
      list: async () => ({ objects: [], isTruncated: false }),
    };

    const ports: ClientDeploymentPorts = {
      repository: {
        getDevice: async () => ({ isEnabled: true, reportedExtraJson: '{}' }),
        getReleaseByVersion: async () => release,
        ensureEnvironments: async () => undefined,
        getActiveEnvironmentRevision: async () => envRevision,
        getActiveDeploymentByClientId: async (clientId) =>
          storedDeployments.find((item) => item.activeClientId === clientId),
        addDeployment: async (row) => {
          const created: MobileClientDeployment = {
            id: storedDeployments.length + 1,
            updaterId: null,
            createTimeUtc: 50_000,
            updateTimeUtc: null,
            ...row,
          };
          storedDeployments.push(created);
          return created;
        },
        failDeployment: async (id, code, message) => {
          const found = storedDeployments.find((item) => item.id === id);
          if (found) {
            found.phase = 'FAILED';
            found.activeClientId = null;
            found.resultCode = code;
            found.resultMessage = message;
          }
        },
        getDeployment: async (deploymentId) =>
          storedDeployments.find((item) => item.deploymentId === deploymentId),
        getEnvironment: async () => envRevision.environment,
        getEnvironmentRevision: async () => envRevision,
        listDeployments: async ({ pageNo, pageSize }) => ({
          list: storedDeployments,
          total: storedDeployments.length,
          totalPage: 1,
          currentPage: pageNo,
          pageNo,
          pageSize,
        }),
      },
      resolveStorage: async () => fakeStorage,
      publishCommand: async (command) => {
        publishedCommands.push(command);
        if (nextPublishError) throw nextPublishError;
        return { traceId: 'trace-ok' };
      },
      clock: { now: () => 50_000 },
      ids: {
        next: () => {
          idSeq += 1;
          return `00000000-0000-4000-8000-00000000000${String(idSeq)}`;
        },
      },
      onDispatchAudit: (event) => void audits.push(event),
    };

    const service = createClientDeploymentService(ports);
    const operator = { id: 1, userId: 1, username: 'ops-admin' } as UserObj;
    const ctx = { env: {} as Env } as Context;

    // 1) 确定性连接失败：自动归并为 FAILED 并清空 activeClientId，允许修复后重新下发
    nextPublishError = new BusinessError('设备管理命令发布失败: broker unreachable');
    await expect(
      service.apply.service(
        { clientId: 'phone-09', releaseVersion: 'v2.3.0', environment: 'production' },
        operator,
        ctx,
      ),
    ).rejects.toThrow('broker unreachable');

    expect(storedDeployments[0]).toMatchObject({
      phase: 'FAILED',
      activeClientId: null,
      resultCode: 'MQTT_PUBLISH_FAILED',
    });

    // 2) 发送后 PUBACK 超时（OUTCOME_UNKNOWN）：保留 PENDING 与 activeClientId 互斥锁，阻止并发重入双发
    nextPublishError = new BusinessError('设备管理命令发布失败: MQTT PUBACK timeout');
    await expect(
      service.apply.service(
        { clientId: 'phone-09', releaseVersion: 'v2.3.0', environment: 'production' },
        operator,
        ctx,
      ),
    ).rejects.toThrow('MQTT PUBACK timeout');

    expect(storedDeployments[1]).toMatchObject({
      phase: 'PENDING',
      activeClientId: 'phone-09',
      resultCode: null,
    });
    expect(publishedCommands).toHaveLength(2);
    expect(audits.map((item) => item.outcome)).toEqual([
      'DETERMINISTIC_FAILURE',
      'OUTCOME_UNKNOWN',
    ]);

    // 并发第二次 apply 因 activeClientId 仍锁定而被安全拦截，不会向手机双发部署指令
    nextPublishError = undefined;
    await expect(
      service.apply.service(
        { clientId: 'phone-09', releaseVersion: 'v2.3.0', environment: 'production' },
        operator,
        ctx,
      ),
    ).rejects.toMatchObject({
      meta: { message: '目标设备已有未终结部署' },
    });
    expect(publishedCommands).toHaveLength(2);
  });
});
