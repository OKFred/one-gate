import { registry } from "@hodor/admin/common/registry.js";
import type { AppendStepLog, WorkflowNodeData } from "./types";

interface ExecuteDockerNodeParams {
  nodeId: string;
  nodeName: string;
  normalizedType: string;
  data: WorkflowNodeData;
  appendStepLog: AppendStepLog;
}

export async function executeDockerNode({
  nodeId,
  nodeName,
  normalizedType,
  data,
  appendStepLog,
}: ExecuteDockerNodeParams) {
  const image = data.image || "alpine";
  const cmdString = data.command || "";
  const args = cmdString ? cmdString.split(" ") : [];

  const serviceName = `workflow-task-${nodeId}-${Date.now()}`;

  await appendStepLog({
    nodeId,
    nodeName,
    type: normalizedType,
    status: "success",
    message: `正在 Docker 集群中拉起任务容器 (镜像: ${image}, 任务名: ${serviceName})...`,
  });

  // 构造 Docker Swarm 任务 spec
  const spec = {
    Name: serviceName,
    TaskTemplate: {
      ContainerSpec: {
        Image: image,
        Args: args.length > 0 ? args : undefined,
      },
      RestartPolicy: {
        Condition: "none", // 任务节点只跑一次
      },
    },
  };

  // 创建服务
  const createRes = await registry.swarm_docker.createService(spec);
  const serviceId = createRes.ID;

  // 轮询服务运行状态，最大等待 5 分钟
  let isDone = false;
  let finalStatus = "unknown";
  for (let i = 0; i < 150; i++) {
    // 2s * 150 = 300s
    await new Promise((r) => setTimeout(r, 2000));
    try {
      // 获取任务详情
      const tasks = await registry.swarm_docker.listTasks({
        service: [serviceName],
      });
      if (tasks.length > 0) {
        const task = tasks[0];
        const state = task.Status?.State; // 'new' | 'running' | 'complete' | 'failed'
        if (
          state === "complete" ||
          state === "failed" ||
          state === "rejected" ||
          state === "shutdown"
        ) {
          isDone = true;
          finalStatus = state;
          break;
        }
      }
    } catch {
      // 静默处理，可能是服务刚建好还没分配任务
    }
  }

  if (!isDone) {
    // 超时处理
    await registry.swarm_docker.removeService(serviceId);
    throw new Error("Docker Swarm 任务运行超时(5分钟)。");
  }

  // 获取输出日志
  let taskLogs = "无日志输出。";
  try {
    taskLogs = await registry.swarm_docker.getServiceLogs(serviceName, 200);
  } catch {}

  // 删除服务释放资源
  await registry.swarm_docker.removeService(serviceId);

  if (finalStatus === "failed" || finalStatus === "rejected") {
    throw new Error(
      `Docker 任务运行失败，最终状态: ${finalStatus}。日志: ${taskLogs}`
    );
  }

  await appendStepLog({
    nodeId,
    nodeName,
    type: normalizedType,
    status: "success",
    message: `Docker 任务执行成功。容器日志:\n${taskLogs}`,
  });
}
