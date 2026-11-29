/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { describe, vi } from "vitest";
import { env } from "cloudflare:workers";
import {
  runMailActionIntegrationTests,
  type MailTestEnv,
} from "./action.integration.shared";

interface WorkerMailerTransport {
  credentials: {
    username?: string;
  };
}

interface WorkerMailerModule {
  WorkerMailer: {
    send: (
      transport: WorkerMailerTransport,
      message: unknown
    ) => Promise<unknown>;
    connect: (transport: WorkerMailerTransport) => Promise<unknown>;
  };
}

vi.mock("nodemailer", () => {
  return {
    default: {
      createTransport: () => ({
        sendMail: async () => ({ accepted: [], rejected: [] }),
        verify: async () => true,
      }),
    },
  };
});

// 拦截并 Mock worker-mailer，实现条件透传
vi.mock("worker-mailer", async (importOriginal) => {
  const actual = await importOriginal<WorkerMailerModule>();
  return {
    WorkerMailer: {
      send: async (transport: WorkerMailerTransport, message: unknown) => {
        const hasCredentials = !!(
          transport.credentials.username &&
          !transport.credentials.username.includes("example.com")
        );
        if (hasCredentials) {
          return await actual.WorkerMailer.send(transport, message);
        }
        return true;
      },
      connect: async (transport: WorkerMailerTransport) => {
        const hasCredentials = !!(
          transport.credentials.username &&
          !transport.credentials.username.includes("example.com")
        );
        if (hasCredentials) {
          return await actual.WorkerMailer.connect(transport);
        }
        return true;
      },
    },
  };
});

describe("Mail Action Workers 全链路集成测试", () => {
  runMailActionIntegrationTests({
    runtime: "Workers",
    getEnv: () => env as unknown as MailTestEnv,
  });
});
