import { findWorkflowById, onLogInsert, onLogUpdate } from "./repository";
import { registry } from "@hodor/admin/common/registry.js";
import { SUPER_ADMIN_ID } from "@hodor/core/db/init";
import { openCdpSession, type CDPClient } from "./engine/cdp-client";
import { executeCdpAction } from "./engine/cdp-actions";
import { executeDockerNode } from "./engine/docker-task";
import {
  getErrorMessage,
  type LogStep,
  type WorkflowEdge,
  type WorkflowGraph,
  type WorkflowNode,
} from "./engine/types";

export type { LogStep };

export async function runWorkflow(
  workflowId: number,
  triggerType: "manual" | "cron" = "manual"
) {
  const workflow = await findWorkflowById(workflowId);
  if (!workflow || !workflow.isEnabled) {
    console.warn(
      `[Workflow Engine] Workflow ${workflowId} not found or disabled.`
    );
    return;
  }

  const startTime = Date.now();
  const stepLogs: LogStep[] = [];

  // 1. 初始化日志记录
  const logId = await onLogInsert({
    workflowId,
    status: "running",
    triggerType,
    startTimeUtc: startTime,
    endTimeUtc: null,
    logs: JSON.stringify(stepLogs),
    creatorId: SUPER_ADMIN_ID,
  });

  const appendStepLog = async (step: Omit<LogStep, "time">) => {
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
    // 解析 nodes 与 edges
    const flow = JSON.parse(workflow.flowData) as WorkflowGraph;
    const nodes: WorkflowNode[] = flow.nodes || [];
    const edges: WorkflowEdge[] = flow.edges || [];

    // 拓扑/执行排序：找出起点节点 (即没有输入连接的节点，或者触发器节点)
    const triggerNodes = nodes.filter(
      (n: WorkflowNode) =>
        n.type === "start" ||
        !edges.some((e: WorkflowEdge) => e.target === n.id)
    );
    if (triggerNodes.length === 0) {
      throw new Error("工作流缺乏起点节点(Start Node)。");
    }

    // 依次执行节点链：从起点出发，每次寻找出度 edge 的下一个节点，线性串行执行
    let currentNode: WorkflowNode | null = triggerNodes[0] ?? null;
    const visited = new Set<string>();

    // 获取激活的默认配置，用于 CDP 浏览器连接
    const activeConfig = await registry.rpa.findDefaultActiveConfig();

    while (currentNode && !visited.has(currentNode.id)) {
      visited.add(currentNode.id);
      const { id: nodeId, data = {}, type: nodeType = "" } = currentNode;
      const nodeName = data.label || nodeType;

      let normalizedType = nodeType;
      if (nodeId.includes("start") || nodeType === "input") {
        normalizedType = "start";
      } else if (nodeId.includes("cdp")) {
        normalizedType = "cdp";
      } else if (nodeId.includes("docker")) {
        normalizedType = "docker";
      }

      await appendStepLog({
        nodeId,
        nodeName,
        type: normalizedType,
        status: "success",
        message: `开始执行节点: ${nodeName}`,
      });

      // 2. 根据节点类型执行相应逻辑
      if (normalizedType === "start") {
        await appendStepLog({
          nodeId,
          nodeName,
          type: normalizedType,
          status: "success",
          message: `流程正常触发，触发方式: ${triggerType}`,
        });
      } else if (normalizedType === "cdp") {
        if (!activeConfig) {
          throw new Error(
            "未找到启用且默认的工作流 CDP 连接配置。请先在工作流配置中添加。"
          );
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
      } else if (normalizedType === "docker") {
        await executeDockerNode({
          nodeId,
          nodeName,
          normalizedType,
          data,
          appendStepLog,
        });
      }

      // 寻下一节点
      const nextEdge = edges.find(
        (e: WorkflowEdge) => e.source === currentNode?.id
      );
      if (nextEdge) {
        currentNode =
          nodes.find((n: WorkflowNode) => n.id === nextEdge.target) ?? null;
      } else {
        currentNode = null;
      }
    }

    // 运行成功，标志日志
    if (logId) {
      await onLogUpdate(logId, {
        status: "success",
        endTimeUtc: Date.now(),
      });
    }
  } catch (err: unknown) {
    console.error(`[Workflow Engine] Execute error:`, err);
    const errMsg = getErrorMessage(err);
    await appendStepLog({
      nodeId: "error",
      nodeName: "引擎异常捕获",
      type: "system",
      status: "failed",
      message: `工作流执行被中断并异常退出。错误信息: ${errMsg}`,
    });

    if (logId) {
      await onLogUpdate(logId, {
        status: "failed",
        endTimeUtc: Date.now(),
      });
    }
  } finally {
    // 垃圾回收，关闭 CDP 连接
    if (cdpClient) {
      if (targetId) {
        try {
          await cdpClient.send("Target.closeTarget", { targetId });
        } catch {}
      }
      cdpClient.close();
    }
  }
}
