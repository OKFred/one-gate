/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { createMailTransport } from "../action/transport";
import {
  runMailActionIntegrationTests,
  type MailTestEnv,
} from "./action.integration.shared";

interface WorkerMailerTransport {
  host: string;
  port: number;
  authType: string;
  secure: boolean;
  startTls: boolean;
  credentials: { username: string; password?: string };
}

interface WorkerMailerMessage {
  from: { name: string; email: string };
  to: Array<{ name: string; email: string }>;
  subject: string;
  html: string;
}

interface WorkerMailerModule {
  WorkerMailer: {
    send: (
      transport: WorkerMailerTransport,
      message: WorkerMailerMessage
    ) => Promise<unknown>;
    connect: (transport: WorkerMailerTransport) => Promise<unknown>;
  };
}

const sdk = vi.hoisted(() => ({
  send: vi.fn<WorkerMailerModule["WorkerMailer"]["send"]>(),
  connect: vi.fn<WorkerMailerModule["WorkerMailer"]["connect"]>(),
}));

vi.mock("nodemailer", () => ({
  default: {
    createTransport: () => {
      throw new Error("Workers must not use nodemailer");
    },
  },
}));

vi.mock("worker-mailer", async (importOriginal) => {
  const actual =
    process.env.RUN_REAL_MAIL_TESTS === "true"
      ? await importOriginal<WorkerMailerModule>()
      : undefined;
  function useRealTransport(transport: WorkerMailerTransport) {
    return (
      process.env.RUN_REAL_MAIL_TESTS === "true" &&
      transport.credentials.username &&
      !transport.credentials.username.includes("example.com")
    );
  }
  return {
    WorkerMailer: {
      send: async (
        transport: WorkerMailerTransport,
        message: WorkerMailerMessage
      ) =>
        useRealTransport(transport)
          ? actual!.WorkerMailer.send(transport, message)
          : sdk.send(transport, message),
      connect: async (transport: WorkerMailerTransport) =>
        useRealTransport(transport)
          ? actual!.WorkerMailer.connect(transport)
          : sdk.connect(transport),
    },
  };
});

beforeEach(() => {
  sdk.send.mockReset().mockResolvedValue(true);
  sdk.connect.mockReset().mockResolvedValue(true);
});

describe("Mail Action Workers 全链路集成测试", () => {
  runMailActionIntegrationTests({
    runtime: "Workers",
    getEnv: () => env as unknown as MailTestEnv,
    mock: {
      failSend: (error) => {
        sdk.send.mockRejectedValueOnce(error);
      },
      failVerify: (error) => {
        sdk.connect.mockRejectedValueOnce(error);
      },
      sendCount: () => sdk.send.mock.calls.length,
    },
  });
});

describe("Workers mail transport", () => {
  const account = {
    host: "smtp.example.com",
    port: 465,
    mailAddress: "sender@example.com",
    nickname: "Sender",
    password: "secret",
  };
  const message = {
    receiverArr: [{ name: "Receiver", address: "receiver@example.com" }],
    subject: "Subject",
    html: "<p>Body</p>",
  };

  it.each([465, 587, 25])(
    "preserves TLS settings for port %i in send and verify",
    async (port) => {
      const transport = await createMailTransport({ ...account, port });
      await expect(transport.send(message)).resolves.toEqual({
        sendStatus: true,
        accepted: message.receiverArr,
        rejected: [],
      });
      await transport.verify();
      const config = {
        host: account.host,
        port,
        authType: "plain",
        secure: [465, 587].includes(port),
        startTls: port === 587,
        credentials: {
          username: account.mailAddress,
          password: account.password,
        },
      };
      expect(sdk.send).toHaveBeenCalledExactlyOnceWith(config, {
        from: { name: account.nickname, email: account.mailAddress },
        to: [{ name: "Receiver", email: "receiver@example.com" }],
        subject: message.subject,
        html: message.html,
      });
      expect(sdk.connect).toHaveBeenCalledExactlyOnceWith(config);
    }
  );

  it("keeps the existing acceptance behavior for a resolved SDK result", async () => {
    sdk.send.mockResolvedValueOnce(false);
    const transport = await createMailTransport(account);
    await expect(transport.send(message)).resolves.toEqual({
      sendStatus: true,
      accepted: message.receiverArr,
      rejected: [],
    });
  });

  it("preserves nickname and missing password fallbacks", async () => {
    const transport = await createMailTransport({
      ...account,
      nickname: null,
      password: undefined,
    });
    await transport.send(message);
    await transport.verify();
    expect(sdk.send.mock.calls[0][1].from.name).toBe(account.mailAddress);
    expect(sdk.send.mock.calls[0][0].credentials.password).toBe("");
    expect(sdk.connect.mock.calls[0][0].credentials.password).toBeUndefined();
  });

  it("normalizes send errors using the stack", async () => {
    sdk.send.mockRejectedValueOnce({
      code: "EAUTH",
      response: "response",
      message: "message",
      stack: "worker stack",
    });
    const transport = await createMailTransport(account);
    await expect(transport.send(message)).resolves.toEqual({
      sendStatus: false,
      accepted: [],
      rejected: [],
      exceptionCode: "EAUTH",
      exceptionDetails: "worker stack",
    });
  });

  it("uses stable defaults for an unknown send error", async () => {
    sdk.send.mockRejectedValueOnce(null);
    const transport = await createMailTransport(account);
    await expect(transport.send(message)).resolves.toMatchObject({
      sendStatus: false,
      exceptionCode: "WORKER_MAILER_ERROR",
      exceptionDetails: "Unknown error in Workers mailer",
    });
  });

  it("propagates verification failures", async () => {
    const error = new Error("verify failed");
    sdk.connect.mockRejectedValueOnce(error);
    const transport = await createMailTransport(account);
    await expect(transport.verify()).rejects.toBe(error);
    expect(sdk.send).not.toHaveBeenCalled();
  });
});
