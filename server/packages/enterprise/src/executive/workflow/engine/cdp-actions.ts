import type { CDPClient } from "./cdp-client";
import type {
  AppendStepLog,
  CdpEvaluateResult,
  WorkflowNodeData,
} from "./types";

interface ExecuteCdpActionParams {
  cdpClient: CDPClient;
  sessionId: string;
  nodeId: string;
  nodeName: string;
  normalizedType: string;
  data: WorkflowNodeData;
  appendStepLog: AppendStepLog;
}

export async function executeCdpAction({
  cdpClient,
  sessionId,
  nodeId,
  nodeName,
  normalizedType,
  data,
  appendStepLog,
}: ExecuteCdpActionParams) {
  const action = data.action; // 'navigate' | 'click' | 'input' | 'screenshot' | 'extract' | 'evaluate'
  const selector = data.selector || "";
  const value = data.value || "";

  if (action === "navigate") {
    await cdpClient.send("Page.navigate", { url: value }, sessionId);
    // 等待页面完全加载
    let loaded = false;
    for (let i = 0; i < 30; i++) {
      const stateRes = await cdpClient.send<CdpEvaluateResult>(
        "Runtime.evaluate",
        { expression: "document.readyState" },
        sessionId
      );
      if (stateRes?.result?.value === "complete") {
        loaded = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    await appendStepLog({
      nodeId,
      nodeName,
      type: normalizedType,
      status: "success",
      message: `成功导航到页面: ${value} (加载状态: ${loaded ? "完毕" : "超时"})`,
    });
  } else if (action === "click") {
    const evalRes = await cdpClient.send<CdpEvaluateResult>(
      "Runtime.evaluate",
      {
        expression: `(() => {
              const el = document.querySelector("${selector}");
              if (!el) return "NOT_FOUND";
              el.click();
              return "OK";
            })()`,
      },
      sessionId
    );
    if (evalRes?.result?.value === "NOT_FOUND") {
      throw new Error(`点击目标未找到 Selector: ${selector}`);
    }
    await appendStepLog({
      nodeId,
      nodeName,
      type: normalizedType,
      status: "success",
      message: `成功模拟点击选择器: ${selector}`,
    });
  } else if (action === "input") {
    const escapedVal = value
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      .replace(/\n/g, "\\n");
    const evalRes = await cdpClient.send<CdpEvaluateResult>(
      "Runtime.evaluate",
      {
        expression: `(() => {
              const el = document.querySelector("${selector}");
              if (!el) return "NOT_FOUND";
              el.value = "${escapedVal}";
              el.dispatchEvent(new Event('input', { bubbles: true }));
              el.dispatchEvent(new Event('change', { bubbles: true }));
              return "OK";
            })()`,
      },
      sessionId
    );
    if (evalRes?.result?.value === "NOT_FOUND") {
      throw new Error(`输入目标未找到 Selector: ${selector}`);
    }
    await appendStepLog({
      nodeId,
      nodeName,
      type: normalizedType,
      status: "success",
      message: `成功向输入框 ${selector} 填入内容`,
    });
  } else if (action === "screenshot") {
    const shotRes = await cdpClient.send<{ data?: string }>(
      "Page.captureScreenshot",
      { format: "png" },
      sessionId
    );
    await appendStepLog({
      nodeId,
      nodeName,
      type: normalizedType,
      status: "success",
      message: "页面抓图成功",
      screenshot: shotRes.data, // base64
    });
  } else if (action === "extract") {
    const evalRes = await cdpClient.send<CdpEvaluateResult>(
      "Runtime.evaluate",
      {
        expression: selector
          ? `document.querySelector("${selector}")?.innerText || ""`
          : `document.body.innerText`,
      },
      sessionId
    );
    const rawValue = evalRes?.result?.value;
    const extractedText =
      typeof rawValue === "string" ? rawValue : String(rawValue ?? "");
    await appendStepLog({
      nodeId,
      nodeName,
      type: normalizedType,
      status: "success",
      message: `提取内容成功，提取数据前100字符: "${extractedText.substring(0, 100)}..."`,
    });
  } else if (action === "evaluate") {
    // 在浏览器页面上执行自定义 JS（通过 CDP Runtime.evaluate，不在服务端运行）
    const code = (data.code || "").trim();
    let expression = code;
    if (
      expression.includes("return") ||
      expression.includes("\n") ||
      expression.includes(";")
    ) {
      expression = `(async () => {
${expression}
})()`;
    }

    const evalRes = await cdpClient.send<CdpEvaluateResult>(
      "Runtime.evaluate",
      {
        expression,
        returnByValue: true,
        awaitPromise: true,
      },
      sessionId
    );

    if (evalRes?.exceptionDetails) {
      const exceptionMsg =
        evalRes.exceptionDetails.exception?.description ||
        evalRes.exceptionDetails.text ||
        JSON.stringify(evalRes.exceptionDetails);
      throw new Error(`页面脚本运行异常: ${exceptionMsg}`);
    }
    const returnVal = evalRes?.result?.value;
    await appendStepLog({
      nodeId,
      nodeName,
      type: normalizedType,
      status: "success",
      message: `页面脚本执行成功。`,
      result: returnVal,
    });
  }
}
