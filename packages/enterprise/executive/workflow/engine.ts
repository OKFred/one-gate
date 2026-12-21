import {
  createRpaClient,
  type RpaClientConfig,
  type RpaPlatformClient,
  type RpaServiceBindingFetcher,
} from '@this-time-tech/rpa-sdk';
import type { AuthClient } from '@this-time-tech/auth-sdk';
import { registry } from '@hodor/admin/common/registry.js';
import { SUPER_ADMIN_ID } from '@hodor/core/db/init';
import { createInfraAuthClient, getAllEnv, getInfraEnv } from '@hodor/core/utils/env';
import { executeCdpAction } from './engine/cdp-actions';
import { openCdpSession, type CDPClient } from './engine/cdp-client';
import { executeDockerNode } from './engine/docker-task';
import {
  getErrorMessage,
  type LogStep,
  type WorkflowEdge,
  type WorkflowGraph,
  type WorkflowNode,
} from './engine/types';
import { findWorkflowById, onLogInsert, onLogUpdate } from './repository';

export type { LogStep };

/**
 * 构建桥接 `@this-time-tech/rpa-sdk` 的统一 RPA 服务客户端（自动识别 Cloudflare Service Binding 或环境变量 URL）。
 */
export function createWorkflowRpaClient(
  overrides: Partial<RpaClientConfig> = {},
): RpaPlatformClient {
  const envBag = getAllEnv();
  const browserBinding = envBag.BROWSER_RPA_SERVICE as RpaServiceBindingFetcher | undefined;
  const mobileBinding = envBag.MOBILE_RPA_SERVICE as RpaServiceBindingFetcher | undefined;
  const browserUrl = getInfraEnv('BROWSER_RPA_URL', { source: envBag });
  const mobileUrl = getInfraEnv('MOBILE_RPA_URL', { source: envBag });
  const defaultApiToken = getInfraEnv('RPA_API_TOKEN', { source: envBag });

  return createRpaClient({
    ...(browserBinding || browserUrl
      ? {
          browser: {
            ...(browserBinding && typeof browserBinding.fetch === 'function'
              ? { fetcher: browserBinding }
              : {}),
            ...(browserUrl ? { baseUrl: browserUrl } : {}),
          },
        }
      : {}),
    ...(mobileBinding || mobileUrl
      ? {
          mobile: {
            ...(mobileBinding && typeof mobileBinding.fetch === 'function'
              ? { fetcher: mobileBinding }
              : {}),
            ...(mobileUrl ? { baseUrl: mobileUrl } : {}),
          },
        }
      : {}),
    ...(defaultApiToken ? { defaultApiToken } : {}),
    ...overrides,
  });
}

/**
 * 构建桥接 `@this-time-tech/auth-sdk` 的统一认证服务客户端。
 */
export function createWorkflowAuthClient(): AuthClient {
  return createInfraAuthClient();
}

export async function runWorkflow(workflowId: number, triggerType: 'manual' | 'cron' = 'manual') {
  const workflow = await findWorkflowById(workflowId);
  if (!workflow || !workflow.isEnabled) {
    console.warn(`[Workflow Engine] Workflow ${workflowId} not found or disabled.`);
    return;
  }

  const startTime = Date.now();
  const stepLogs: LogStep[] = [];

  const logId = await onLogInsert({
    workflowId,
    status: 'running',
    triggerType,
    startTimeUtc: startTime,
    endTimeUtc: null,
    logs: JSON.stringify(stepLogs),
    creatorId: SUPER_ADMIN_ID,
  });

  const appendStepLog = async (step: Omit<LogStep, 'time'>) => {
    const fullStep: LogStep = { ...step, time: Date.now() };
    stepLogs.push(fullStep);
    if (logId) {
      await onLogUpdate(logId, {
        logs: JSON.stringify(stepLogs),
      });
    }
  };

  let cdpClient: CDPClient | null = null;
  let targetId: string | null = null;
  let sessionId: string | null = null;

  try {
    const flow = JSON.parse(workflow.flowData) as WorkflowGraph;
    const nodes: WorkflowNode[] = flow.nodes || [];
    const edges: WorkflowEdge[] = flow.edges || [];

    const triggerNodes = nodes.filter(
      (n: WorkflowNode) =>
        n.type === 'start' || !edges.some((e: WorkflowEdge) => e.target === n.id),
    );
    if (triggerNodes.length === 0) {
      throw new Error('工作流缺乏起点节点(Start Node)。');
    }

    let currentNode: WorkflowNode | null = triggerNodes[0] ?? null;
    const visited = new Set<string>();
    const activeConfig = await registry.rpa.findDefaultActiveConfig();

    while (currentNode && !visited.has(currentNode.id)) {
      visited.add(currentNode.id);
      const { id: nodeId, data = {}, type: nodeType = '' } = currentNode;
      const nodeName = data.label || nodeType;

      let normalizedType = nodeType;
      if (nodeId.includes('start') || nodeType === 'input') {
        normalizedType = 'start';
      } else if (nodeId.includes('cdp')) {
        normalizedType = 'cdp';
      } else if (nodeId.includes('docker')) {
        normalizedType = 'docker';
      }

      await appendStepLog({
        nodeId,
        nodeName,
        type: normalizedType,
        status: 'success',
        message: `开始执行节点: ${nodeName}`,
      });

      if (normalizedType === 'start') {
        await appendStepLog({
          nodeId,
          nodeName,
          type: normalizedType,
          status: 'success',
          message: `流程正常触发，触发方式: ${triggerType}`,
        });
      } else if (normalizedType === 'cdp') {
        if (!activeConfig) {
          throw new Error('未找到启用且默认的工作流 CDP 连接配置。请先在工作流配置中添加。');
        }

        if (!cdpClient) {
          const session = await openCdpSession({
            cdpUrl: activeConfig.cdpUrl as string,
            authToken: activeConfig.authToken as string | null | undefined,
          });
          cdpClient = session.client;
          targetId = session.targetId;
          sessionId = session.sessionId;
        }

        await executeCdpAction({
          cdpClient,
          sessionId: sessionId as string,
          nodeId,
          nodeName,
          normalizedType,
          data,
          appendStepLog,
        });
      } else if (normalizedType === 'docker') {
        await executeDockerNode({
          nodeId,
          nodeName,
          normalizedType,
          data,
          appendStepLog,
        });
      }

      const nextEdge = edges.find((e: WorkflowEdge) => e.source === currentNode?.id);
      if (nextEdge) {
        currentNode = nodes.find((n: WorkflowNode) => n.id === nextEdge.target) ?? null;
      } else {
        currentNode = null;
      }
    }

    if (logId) {
      await onLogUpdate(logId, {
        status: 'success',
        endTimeUtc: Date.now(),
      });
    }
  } catch (err: unknown) {
    console.error(`[Workflow Engine] Execute error:`, err);
    const errMsg = getErrorMessage(err);
    await appendStepLog({
      nodeId: 'error',
      nodeName: '引擎异常捕获',
      type: 'system',
      status: 'failed',
      message: `工作流执行被中断并异常退出。错误信息: ${errMsg}`,
    });

    if (logId) {
      await onLogUpdate(logId, {
        status: 'failed',
        endTimeUtc: Date.now(),
      });
    }
  } finally {
    if (cdpClient) {
      if (targetId) {
        try {
          await cdpClient.send('Target.closeTarget', { targetId });
        } catch {}
      }
      cdpClient.close();
    }
  }
}
