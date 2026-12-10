import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  DeviceTaskCompletion,
  DeviceTaskDispatchMessage,
  DeviceTaskResultPayload,
} from "../domain/task.js";
import type {
  Clock,
  DeviceReader,
  DeviceTaskActor,
  DeviceTaskCreateRecord,
  DeviceTaskListParams,
  DeviceTaskPage,
  DeviceTaskPublisher,
  DeviceTaskRecord,
  DeviceTaskRepository,
  DeviceTaskSettings,
  DeviceTaskTarget,
  IdGenerator,
} from "./ports.js";
import { DeviceTaskResultHandlerRegistry } from "./result-handler-registry.js";
import { DeviceTaskCenter } from "./task-center.js";
import {
  IPHONE_PREFLIGHT_SCRIPT,
  IPHONE_PREVIEW_SCRIPT,
} from "../domain/iphone-task.js";

const actor: DeviceTaskActor = {
  id: 42,
  userId: 42,
  username: "tester",
};

function createTask(
  overrides: Partial<DeviceTaskRecord> = {}
): DeviceTaskRecord {
  return {
    id: 1,
    taskId: "task-12345678",
    clientId: "device-01",
    cat: "autojs6-v2",
    script: "device.apps.list",
    protocolVersion: 2,
    scriptId: "device.apps.list",
    scriptVersion: 1,
    paramsJson: "{}",
    timeoutMs: 120_000,
    traceId: "trace-12345678",
    priority: "NORMAL",
    preemptRunning: false,
    preemptedByTaskId: null,
    status: "PENDING",
    resultMessage: null,
    resultCode: null,
    resultDataJson: null,
    startedAtUtc: null,
    finishedAtUtc: null,
    expiresAtUtc: 130_000,
    remark: null,
    creatorId: 42,
    updaterId: null,
    createTimeUtc: 10_000,
    updateTimeUtc: null,
    ...overrides,
  };
}

function createResult(
  overrides: Partial<DeviceTaskResultPayload> = {}
): DeviceTaskResultPayload {
  return {
    protocolVersion: 2,
    taskId: "task-12345678",
    deviceId: "device-01",
    scriptId: "device.apps.list",
    status: "SUCCESS",
    code: "OK",
    message: "done",
    data: { packages: [] },
    startedAt: 10_100,
    finishedAt: 10_200,
    durationMs: 100,
    traceId: "trace-12345678",
    ...overrides,
  };
}

interface CompleteCall {
  taskId: string;
  clientId: string;
  data: DeviceTaskCompletion;
}

class FakeRepository implements DeviceTaskRepository {
  readonly tasks = new Map<string, DeviceTaskRecord>();
  readonly addCalls: DeviceTaskCreateRecord[] = [];
  readonly completeCalls: CompleteCall[] = [];
  readonly legacyCalls: Array<{
    taskId: string;
    data: {
      status: "SUCCESS" | "FAILURE";
      resultMessage: string | null;
      updaterId: number;
    };
  }> = [];
  timeoutResult = 0;
  timeoutDeadlineCutoff: number | undefined;
  timeoutFinishedAtUtc: number | undefined;

  async add(data: DeviceTaskCreateRecord): Promise<number> {
    this.addCalls.push(data);
    return 1;
  }

  async completeByTaskId(
    taskId: string,
    clientId: string,
    data: DeviceTaskCompletion
  ): Promise<boolean> {
    this.completeCalls.push({ taskId, clientId, data });
    return true;
  }

  async getByTaskId(taskId: string): Promise<DeviceTaskRecord | undefined> {
    return this.tasks.get(taskId);
  }

  async list(params: DeviceTaskListParams): Promise<DeviceTaskPage> {
    return {
      list: [],
      total: 0,
      totalPage: 0,
      currentPage: params.pageNo,
      pageNo: params.pageNo,
      pageSize: params.pageSize,
    };
  }

  async timeoutPendingTasks(
    deadlineCutoff: number,
    finishedAtUtc: number
  ): Promise<number> {
    this.timeoutDeadlineCutoff = deadlineCutoff;
    this.timeoutFinishedAtUtc = finishedAtUtc;
    return this.timeoutResult;
  }

  async updateLegacyResult(
    taskId: string,
    data: {
      status: "SUCCESS" | "FAILURE";
      resultMessage: string | null;
      updaterId: number;
    }
  ): Promise<void> {
    this.legacyCalls.push({ taskId, data });
  }
}

class FakeDeviceReader implements DeviceReader {
  readonly devices = new Map<string, DeviceTaskTarget>();

  async getByClientId(clientId: string): Promise<DeviceTaskTarget | undefined> {
    return this.devices.get(clientId);
  }
}

class FakePublisher implements DeviceTaskPublisher {
  readonly messages: DeviceTaskDispatchMessage[] = [];
  error: Error | undefined;

  async publish(message: DeviceTaskDispatchMessage): Promise<void> {
    this.messages.push(message);
    if (this.error) throw this.error;
  }
}

class FakeClock implements Clock {
  value = 10_000;

  now(): number {
    return this.value;
  }
}

class FakeIds implements IdGenerator {
  values = ["task-12345678", "trace-12345678"];

  next(): string {
    const value = this.values.shift();
    if (!value) throw new Error("测试 ID 已耗尽");
    return value;
  }
}

class FakeSettings implements DeviceTaskSettings {
  callbackUrl: string | undefined = "https://api.example.com/callback";
  resultGraceMs: unknown = 30_000;

  getCallbackUrl(): string | undefined {
    return this.callbackUrl;
  }

  getResultGraceMs(): unknown {
    return this.resultGraceMs;
  }
}

interface TestContext {
  center: DeviceTaskCenter;
  repository: FakeRepository;
  devices: FakeDeviceReader;
  publisher: FakePublisher;
  clock: FakeClock;
  settings: FakeSettings;
  handlers: DeviceTaskResultHandlerRegistry;
  runtime: { receivedTimeUtc?: number };
}

function createTestContext(): TestContext {
  const repository = new FakeRepository();
  const devices = new FakeDeviceReader();
  const publisher = new FakePublisher();
  const clock = new FakeClock();
  const settings = new FakeSettings();
  const handlers = new DeviceTaskResultHandlerRegistry();
  const runtime: TestContext["runtime"] = {};
  const center = new DeviceTaskCenter({
    repository,
    devices,
    getRuntimeReceivedTimeUtc: async () => runtime.receivedTimeUtc,
    publisher,
    clock,
    ids: new FakeIds(),
    settings,
    resultHandlers: handlers,
  });
  return {
    center,
    repository,
    devices,
    publisher,
    clock,
    settings,
    handlers,
    runtime,
  };
}

describe("DeviceTaskCenter 应用服务", () => {
  let context: TestContext;

  beforeEach(() => {
    context = createTestContext();
    context.devices.devices.set("device-01", {
      isEnabled: true,
      isOnline: true,
      trustedScripts: [],
    });
  });

  it("先持久化任务，再发布协议 v2 消息并返回任务身份", async () => {
    const result = await context.center.dispatchTrustedTask(
      {
        clientId: "device-01",
        scriptId: "device.apps.list",
        params: { type: "third" },
        remark: "同步应用",
      },
      actor
    );

    expect(result).toEqual({
      taskId: "task-12345678",
      status: "PENDING",
      traceId: "trace-12345678",
      expiresAtUtc: 130_000,
    });
    expect(context.repository.addCalls).toHaveLength(1);
    expect(context.repository.addCalls[0]).toMatchObject({
      taskId: "task-12345678",
      clientId: "device-01",
      protocolVersion: 2,
      scriptId: "device.apps.list",
      paramsJson: JSON.stringify({ type: "third" }),
      timeoutMs: 120_000,
      traceId: "trace-12345678",
      priority: "NORMAL",
      preemptRunning: false,
      status: "PENDING",
      expiresAtUtc: 130_000,
      creatorId: actor.id,
    });
    expect(context.publisher.messages).toEqual([
      {
        protocolVersion: 2,
        taskId: "task-12345678",
        deviceId: "device-01",
        scriptId: "device.apps.list",
        scriptVersion: 1,
        params: { type: "third" },
        timeoutMs: 120_000,
        createdAt: 10_000,
        expiresAt: 130_000,
        traceId: "trace-12345678",
        priority: "NORMAL",
        preemptRunning: false,
        callbackUrl: "https://api.example.com/callback",
      },
    ]);
  });

  it("设备不存在或停用时拒绝下发且不创建任务", async () => {
    await expect(
      context.center.dispatchTrustedTask(
        { clientId: "missing", scriptId: "device.apps.list", params: {} },
        actor
      )
    ).rejects.toThrow("设备不存在: missing");

    context.devices.devices.set("disabled", {
      isEnabled: false,
      isOnline: false,
      trustedScripts: [],
    });
    await expect(
      context.center.dispatchTrustedTask(
        { clientId: "disabled", scriptId: "device.apps.list", params: {} },
        actor
      )
    ).rejects.toThrow("设备已停用: disabled");

    expect(context.repository.addCalls).toHaveLength(0);
    expect(context.publisher.messages).toHaveLength(0);
  });

  it("MQTT 发布失败时将已创建任务补偿为 FAILURE", async () => {
    context.publisher.error = new Error("broker unavailable");
    context.clock.value = 20_000;

    await expect(
      context.center.dispatchTrustedTask(
        { clientId: "device-01", scriptId: "device.apps.list", params: {} },
        actor
      )
    ).rejects.toThrow("broker unavailable");

    expect(context.repository.addCalls).toHaveLength(1);
    expect(context.repository.completeCalls).toEqual([
      {
        taskId: "task-12345678",
        clientId: "device-01",
        data: {
          status: "FAILURE",
          resultCode: "MQTT_PUBLISH_FAILED",
          resultMessage: "broker unavailable",
          resultDataJson: null,
          startedAtUtc: null,
          preemptedByTaskId: null,
          finishedAtUtc: 20_000,
          updaterId: actor.id,
        },
      },
    ]);
  });

  it("四项结果身份不匹配或任务已超时时保持幂等并跳过处理器", async () => {
    const handler = vi.fn(async (): Promise<void> => undefined);
    context.handlers.register("device.apps.list", handler);
    const cases = [
      {
        result: createResult({ taskId: "incoming-task" }),
        task: createTask({ taskId: "stored-task" }),
      },
      {
        result: createResult(),
        task: createTask({ clientId: "different-device" }),
      },
      {
        result: createResult(),
        task: createTask({ scriptId: "app.install" }),
      },
      {
        result: createResult(),
        task: createTask({ traceId: "different-trace" }),
      },
      {
        result: createResult(),
        task: createTask({ status: "TIMEOUT" }),
      },
    ];

    for (const testCase of cases) {
      context.repository.tasks.clear();
      context.repository.tasks.set(testCase.result.taskId, testCase.task);
      await expect(
        context.center.processIncomingDeviceTaskResult(testCase.result)
      ).resolves.toBe(false);
    }

    expect(handler).not.toHaveBeenCalled();
    expect(context.repository.completeCalls).toHaveLength(0);
  });

  it("超大结果转换为明确失败且不执行脚本后处理器", async () => {
    const handler = vi.fn(async (): Promise<void> => undefined);
    context.handlers.register("device.apps.list", handler);
    context.repository.tasks.set("task-12345678", createTask());

    await expect(
      context.center.processIncomingDeviceTaskResult(
        createResult({ data: "中".repeat(350_000) })
      )
    ).resolves.toBe(true);

    expect(handler).not.toHaveBeenCalled();
    expect(context.repository.completeCalls[0]?.data).toMatchObject({
      status: "FAILURE",
      resultCode: "RESULT_TOO_LARGE",
      resultMessage: "设备任务结果超过 1048576 字节",
      resultDataJson: "null",
    });
  });

  it("先执行匹配脚本的结果处理器，再持久化原始终态", async () => {
    const handler = vi.fn(async (): Promise<void> => undefined);
    context.center.registerResultHandler("device.apps.list", handler);
    context.repository.tasks.set("task-12345678", createTask());
    const result = createResult();

    await expect(
      context.center.processIncomingDeviceTaskResult(result)
    ).resolves.toBe(true);

    expect(handler).toHaveBeenCalledOnce();
    expect(handler).toHaveBeenCalledWith(result);
    expect(context.repository.completeCalls[0]?.data).toMatchObject({
      status: "SUCCESS",
      resultCode: "OK",
      resultDataJson: JSON.stringify({ packages: [] }),
    });
  });

  it("重复注册处理器时幂等替换，未知脚本结果保持无操作", async () => {
    const firstHandler = vi.fn(async (): Promise<void> => undefined);
    const replacementHandler = vi.fn(async (): Promise<void> => undefined);
    context.handlers.register("device.apps.list", firstHandler);
    context.handlers.register("device.apps.list", replacementHandler);

    await context.handlers.handle(createResult());
    await context.handlers.handle(createResult({ scriptId: "unknown.script" }));

    expect(firstHandler).not.toHaveBeenCalled();
    expect(replacementHandler).toHaveBeenCalledOnce();
  });

  it("结果处理器失败时保存 SERVER_RESULT_PROCESSING_FAILED", async () => {
    context.handlers.register("device.apps.list", async () => {
      throw new Error("invalid app result");
    });
    context.repository.tasks.set("task-12345678", createTask());

    await expect(
      context.center.processIncomingDeviceTaskResult(createResult())
    ).resolves.toBe(true);

    expect(context.repository.completeCalls[0]?.data).toMatchObject({
      status: "FAILURE",
      resultCode: "SERVER_RESULT_PROCESSING_FAILED",
      resultMessage: "invalid app result",
      resultDataJson: JSON.stringify({ packages: [] }),
    });
  });

  it("持久化抢占取消结果中的发起任务 ID", async () => {
    context.repository.tasks.set("task-12345678", createTask());

    await context.center.handleDeviceTaskResult(
      createResult({
        status: "CANCELLED",
        code: "PREEMPTED",
        data: { preemptedByTaskId: "task-preemptor" },
      })
    );

    expect(context.repository.completeCalls[0]?.data.preemptedByTaskId).toBe(
      "task-preemptor"
    );
  });

  it.each([
    { configured: -10, expected: 0 },
    { configured: 45_678.9, expected: 45_678 },
    { configured: 900_000, expected: 300_000 },
    { configured: "invalid", expected: 30_000 },
  ])(
    "扫描超时时将宽限值 $configured 归一化为 $expected",
    async ({ configured, expected }) => {
      context.settings.resultGraceMs = configured;
      context.repository.timeoutResult = 3;

      await expect(context.center.timeoutExpiredDeviceTasks()).resolves.toBe(3);
      expect(context.repository.timeoutDeadlineCutoff).toBe(
        context.clock.value - expected
      );
      expect(context.repository.timeoutFinishedAtUtc).toBe(context.clock.value);
    }
  );

  it("兼容旧回调：进度不落终态，首次成功结果执行更新", async () => {
    context.repository.tasks.set("task-12345678", createTask());

    await expect(
      context.center.completeLegacyDeviceTask({
        taskId: "task-12345678",
        status: "PROGRESS",
        message: "half",
      })
    ).resolves.toMatchObject({ completed: false });
    await expect(
      context.center.completeLegacyDeviceTask({
        taskId: "task-12345678",
        status: "SUCCESS",
        message: "done",
      })
    ).resolves.toMatchObject({ completed: true });

    expect(context.repository.legacyCalls).toEqual([
      {
        taskId: "task-12345678",
        data: {
          status: "SUCCESS",
          resultMessage: "done",
          updaterId: 0,
        },
      },
    ]);
  });

  it("兼容旧回调：未知任务报错，已终结任务忽略重复结果", async () => {
    await expect(
      context.center.completeLegacyDeviceTask({
        taskId: "missing-task",
        status: "FAILURE",
      })
    ).rejects.toThrow("Task not found");

    context.repository.tasks.set(
      "task-12345678",
      createTask({ status: "SUCCESS" })
    );
    await expect(
      context.center.completeLegacyDeviceTask({
        taskId: "task-12345678",
        status: "FAILURE",
      })
    ).resolves.toMatchObject({ completed: false });
    expect(context.repository.legacyCalls).toHaveLength(0);
  });
});

describe("iPhone 预检调度与终态", () => {
  const input = {
    clientId: "device-01",
    scriptId: IPHONE_PREFLIGHT_SCRIPT,
    params: {},
  };
  const callback =
    "https://api.example.com/api/v1/admin/mobile/async-task/callback";
  const summary = {
    nodeVersion: "v24.18.0",
    nodeSupported: true,
    wrapperStatus: "executable",
    readyCount: 1,
  };
  let context: TestContext;
  let target: DeviceTaskTarget;

  beforeEach(() => {
    context = createTestContext();
    context.clock.value = 100_000;
    context.runtime.receivedTimeUtc = 40_000;
    context.settings.callbackUrl = callback;
    target = {
      isEnabled: true,
      isOnline: true,
      trustedScripts: [{ scriptId: IPHONE_PREFLIGHT_SCRIPT, version: 1 }],
    };
    context.devices.devices.set(input.clientId, target);
  });

  it("固定版本、策略和部署回调，并允许正好 60 秒的设备报告", async () => {
    await expect(
      context.center.dispatchTrustedTask(
        { ...input, callbackUrl: "https://request.example.com/callback" },
        actor
      )
    ).resolves.toMatchObject({
      status: "PENDING",
      expiresAtUtc: 130_000,
    });
    expect(context.repository.addCalls[0]).toMatchObject({
      scriptVersion: 1,
      paramsJson: "{}",
      timeoutMs: 30_000,
      priority: "LOW",
      preemptRunning: false,
    });
    expect(context.publisher.messages[0]).toMatchObject({
      scriptVersion: 1,
      params: {},
      timeoutMs: 30_000,
      priority: "LOW",
      preemptRunning: false,
      callbackUrl: callback,
    });
  });

  it.each([
    { params: { extra: true } },
    { timeoutMs: 29_999 },
    { timeoutMs: 30_001 },
    { priority: "NORMAL" },
    { priority: "HIGH" },
    { preemptRunning: true },
  ] as const)("拒绝固定策略之外的请求 %j", async (override) => {
    await expect(
      context.center.dispatchTrustedTask({ ...input, ...override }, actor)
    ).rejects.toThrow("IPH_PREFLIGHT_INVALID_REQUEST");
    expect(context.repository.addCalls).toHaveLength(0);
    expect(context.publisher.messages).toHaveLength(0);
  });

  it.each([undefined, 39_999, 100_001])(
    "拒绝缺失、陈旧或未来设备报告 %s",
    async (receivedTimeUtc) => {
      context.runtime.receivedTimeUtc = receivedTimeUtc;
      await expect(
        context.center.dispatchTrustedTask(input, actor)
      ).rejects.toThrow("IPH_PREFLIGHT_RUNTIME_STALE");
      expect(context.repository.addCalls).toHaveLength(0);
      expect(context.publisher.messages).toHaveLength(0);
    }
  );

  it.each([
    undefined,
    "invalid",
    "http://api.example.com/api/v1/admin/mobile/async-task/callback",
    "https://api.example.com/callback",
    `${callback}?key=test`,
    callback.replace("https://", "https://user@"),
  ])("拒绝缺失或不合规的部署回调 %s", async (callbackUrl) => {
    context.settings.callbackUrl = callbackUrl;
    await expect(
      context.center.dispatchTrustedTask(
        { ...input, callbackUrl: callback },
        actor
      )
    ).rejects.toThrow("IPH_PREFLIGHT_CALLBACK_UNAVAILABLE");
    expect(context.repository.addCalls).toHaveLength(0);
    expect(context.publisher.messages).toHaveLength(0);
  });

  it("拒绝停用、离线和缺少准确脚本版本的设备", async () => {
    target.isEnabled = false;
    await expect(
      context.center.dispatchTrustedTask(input, actor)
    ).rejects.toThrow("IPH_PREFLIGHT_DEVICE_UNAVAILABLE");
    target.isEnabled = true;
    target.isOnline = false;
    await expect(
      context.center.dispatchTrustedTask(input, actor)
    ).rejects.toThrow("IPH_PREFLIGHT_DEVICE_UNAVAILABLE");
    target.isOnline = true;
    target.trustedScripts = [{ scriptId: IPHONE_PREFLIGHT_SCRIPT, version: 2 }];
    await expect(
      context.center.dispatchTrustedTask(input, actor)
    ).rejects.toThrow("IPH_PREFLIGHT_CAPABILITY_MISSING");
    expect(context.repository.addCalls).toHaveLength(0);
    expect(context.publisher.messages).toHaveLength(0);
  });

  it("发布结果不明时保留已提交任务，允许设备补回终态", async () => {
    context.publisher.error = new Error("Private broker detail");
    await expect(
      context.center.dispatchTrustedTask(input, actor)
    ).rejects.toThrow("IPH_PREFLIGHT_DISPATCH_OUTCOME_UNKNOWN");
    expect(context.repository.addCalls[0]?.status).toBe("PENDING");
    expect(context.repository.completeCalls).toHaveLength(0);
    expect(context.publisher.messages).toHaveLength(1);
  });

  it("可信回调只保存白名单摘要，旧回调和错误关联不能写入", async () => {
    const task = createTask({ scriptId: IPHONE_PREFLIGHT_SCRIPT });
    context.repository.tasks.set(task.taskId, task);
    const result = createResult({
      scriptId: IPHONE_PREFLIGHT_SCRIPT,
      message: "private-message",
      data: { ...summary, privateField: "private-value" },
    });
    await expect(
      context.center.completeLegacyDeviceTask({
        taskId: task.taskId,
        status: "SUCCESS",
        message: "private-legacy",
      })
    ).resolves.toMatchObject({ completed: false });
    await expect(
      context.center.processIncomingDeviceTaskResult({
        ...result,
        traceId: "wrong-trace",
      })
    ).resolves.toBe(false);
    expect(context.repository.legacyCalls).toHaveLength(0);
    expect(context.repository.completeCalls).toHaveLength(0);
    await expect(
      context.center.processIncomingDeviceTaskResult(result)
    ).resolves.toBe(true);
    expect(context.repository.completeCalls[0]?.data).toMatchObject({
      status: "SUCCESS",
      resultCode: "OK",
      resultMessage: "OK",
      resultDataJson: JSON.stringify(summary),
    });
  });

  it.each([
    {
      code: "OK",
      status: "SUCCESS",
      readyCount: 0,
      safeCode: "IPH_PREFLIGHT_INVALID_RESULT",
      safeReadyCount: undefined,
    },
    {
      code: "IPH_NO_READY_DEVICE",
      status: "FAILURE",
      readyCount: 0,
      safeCode: "IPH_NO_READY_DEVICE",
      safeReadyCount: 0,
    },
    {
      code: "IPH_UNSAFE_INSTALLATION",
      status: "FAILURE",
      readyCount: 12,
      safeCode: "IPH_UNSAFE_INSTALLATION",
      safeReadyCount: null,
    },
    {
      code: "private-code",
      status: "FAILURE",
      readyCount: 1,
      safeCode: "IPH_PREFLIGHT_FAILED",
      safeReadyCount: undefined,
    },
  ] as const)(
    "分类并净化终态 $code",
    async ({ code, status, readyCount, safeCode, safeReadyCount }) => {
      const task = createTask({ scriptId: IPHONE_PREFLIGHT_SCRIPT });
      context.repository.tasks.set(task.taskId, task);
      await context.center.handleDeviceTaskResult(
        createResult({
          scriptId: IPHONE_PREFLIGHT_SCRIPT,
          code,
          status,
          data: { ...summary, readyCount },
        })
      );
      expect(context.repository.completeCalls[0]?.data).toMatchObject({
        status: "FAILURE",
        resultCode: safeCode,
        resultMessage: safeCode,
        resultDataJson:
          safeReadyCount === undefined
            ? "null"
            : JSON.stringify({ ...summary, readyCount: safeReadyCount }),
      });
    }
  );
});

describe("iPhone 结算预览", () => {
  const params = {
    previewId: "11111111-1111-4111-8111-111111111111",
    shop: "店铺",
    items: ["产品"],
    budgetFen: 100,
  };
  const input = {
    clientId: "device-01",
    scriptId: IPHONE_PREVIEW_SCRIPT,
    params,
  };
  const summary = {
    checkoutReached: true,
    totalFen: 100,
    itemCount: 1,
    paid: false,
    submitted: false,
  };
  let context: TestContext;

  beforeEach(() => {
    context = createTestContext();
    context.settings.callbackUrl =
      "https://api.example.com/api/v1/admin/mobile/async-task/callback";
    context.runtime.receivedTimeUtc = context.clock.now();
    context.devices.devices.set(input.clientId, {
      isEnabled: true,
      isOnline: true,
      trustedScripts: [{ scriptId: IPHONE_PREVIEW_SCRIPT, version: 1 }],
    });
  });

  it.each([
    { params: { ...params, payment: true } },
    {
      params: { ...params, previewId: "11111111-1111-5111-8111-111111111111" },
    },
    { params: { ...params, shop: " 店铺" } },
    { params: { ...params, items: ["产\n品"] } },
    { params: { ...params, items: [] } },
    { params: { ...params, items: Array(9).fill("产品") } },
    { params: { ...params, shop: "A".repeat(49) } },
    { params: { ...params, pref: "A".repeat(33) } },
    { params: { ...params, pref: "" } },
    { params: { ...params, budgetFen: 0 } },
    { params: { ...params, budgetFen: 50_001 } },
    { timeoutMs: 29_999 },
    { priority: "HIGH" },
    { preemptRunning: true },
  ] as const)("拒绝超出手机协议的请求", async (override) => {
    await expect(
      context.center.dispatchTrustedTask({ ...input, ...override }, actor)
    ).rejects.toThrow("IPH_PREVIEW_INVALID_REQUEST");
    expect(context.repository.addCalls).toHaveLength(0);
    expect(context.publisher.messages).toHaveLength(0);
  });

  it.each([
    { ...summary, itemCount: 2 },
    { ...summary, totalFen: 101 },
    { ...summary, totalFen: -1 },
    { ...summary, checkoutReached: false },
    { ...summary, paid: true },
    { ...summary, submitted: true },
  ])("拒绝不符合原请求、已付款或未确认的成功结果 %j", async (data) => {
    const task = createTask({
      scriptId: IPHONE_PREVIEW_SCRIPT,
      paramsJson: JSON.stringify(params),
    });
    context.repository.tasks.set(task.taskId, task);
    await expect(
      context.center.completeLegacyDeviceTask({
        taskId: task.taskId,
        status: "SUCCESS",
        message: "private-legacy",
      })
    ).resolves.toMatchObject({ completed: false });
    await expect(
      context.center.processIncomingDeviceTaskResult(
        createResult({
          scriptId: IPHONE_PREVIEW_SCRIPT,
          code: "IPH_PREVIEW_CHECKOUT_READY",
          data,
        })
      )
    ).resolves.toBe(true);
    expect(context.repository.legacyCalls).toHaveLength(0);
    expect(context.repository.completeCalls[0]?.data).toMatchObject({
      status: "FAILURE",
      resultCode: "IPH_PREVIEW_INVALID_RESULT",
      resultMessage: "IPH_PREVIEW_INVALID_RESULT",
      resultDataJson: "null",
    });
  });

  it("保留已知失败类型和明确的购物车风险提示，移除原始响应", async () => {
    const task = createTask({
      scriptId: IPHONE_PREVIEW_SCRIPT,
      paramsJson: JSON.stringify(params),
    });
    context.repository.tasks.set(task.taskId, task);
    const data = {
      submitted: false,
      paid: false,
      mayHaveChangedCart: true,
      privateField: "redacted",
    };
    const result = createResult({
      scriptId: IPHONE_PREVIEW_SCRIPT,
      status: "FAILURE",
      code: "IPH_PREVIEW_STAGE_UNCONFIRMED",
      data,
      message: "redacted",
    });
    await expect(
      context.center.processIncomingDeviceTaskResult(result)
    ).resolves.toBe(true);
    expect(context.repository.completeCalls[0]?.data).toMatchObject({
      status: "FAILURE",
      resultCode: result.code,
      resultMessage: result.code,
      resultDataJson: JSON.stringify({
        submitted: false,
        paid: false,
        mayHaveChangedCart: true,
      }),
    });
  });
});
