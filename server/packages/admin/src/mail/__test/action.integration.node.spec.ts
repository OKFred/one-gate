import { describe, vi } from "vitest";
import {
  runMailActionIntegrationTests,
  type MailTestEnv,
} from "./action.integration.shared";

interface MockTransportConfig {
  auth?: {
    user?: string;
  };
}

interface MockSendMailOptions {
  to: Array<string | { address: string }>;
}

interface NodemailerModule {
  default: {
    createTransport: (config: MockTransportConfig) => unknown;
  };
}

// 拦截并 Mock nodemailer，实现条件透传
vi.mock("nodemailer", async (importOriginal) => {
  const actual = await importOriginal<NodemailerModule>();
  return {
    ...actual,
    default: {
      ...actual.default,
      createTransport: (config: MockTransportConfig) => {
        const hasCredentials = !!(
          config.auth?.user && !config.auth.user.includes("example.com")
        );
        if (hasCredentials) {
          return actual.default.createTransport(config);
        }
        // 返回 mock 的 transporter
        return {
          sendMail: async (options: MockSendMailOptions) => {
            return {
              accepted: options.to.map((t) =>
                typeof t === "string" ? t : t.address
              ),
              rejected: [],
              messageId: "mock-message-id",
            };
          },
          verify: async () => true,
        };
      },
    },
  };
});

describe("Mail Action Node.js 全链路集成测试", () => {
  runMailActionIntegrationTests({
    runtime: "Node.js",
    getEnv: () => process.env as MailTestEnv,
  });
});
