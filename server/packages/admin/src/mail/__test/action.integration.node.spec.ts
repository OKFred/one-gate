import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMailTransport } from "../action/transport";
import {
  runMailActionIntegrationTests,
  type MailTestEnv,
} from "./action.integration.shared";

interface MockTransportConfig {
  host: string;
  port: number;
  secure: boolean;
  auth: { user: string; pass?: string };
}

interface MockSendMailOptions {
  from: { name: string; address: string };
  to: Array<{ name: string; address: string }>;
  subject: string;
  html: string;
}

interface MockSendMailResult {
  accepted: Array<string | { name: string; address: string }>;
  rejected: Array<string | { name: string; address: string }>;
}

interface MockNodeTransport {
  sendMail: (options: MockSendMailOptions) => Promise<MockSendMailResult>;
  verify: () => Promise<boolean>;
}

interface NodemailerModule {
  default: {
    createTransport: (config: MockTransportConfig) => MockNodeTransport;
  };
}

const sdk = vi.hoisted(() => ({
  createTransport: vi.fn<(config: MockTransportConfig) => MockNodeTransport>(),
  sendMail: vi.fn<MockNodeTransport["sendMail"]>(),
  verify: vi.fn<MockNodeTransport["verify"]>(),
}));

vi.mock("nodemailer", async (importOriginal) => {
  const actual =
    process.env.RUN_REAL_MAIL_TESTS === "true"
      ? await importOriginal<NodemailerModule>()
      : undefined;
  return {
    default: {
      createTransport: (config: MockTransportConfig) => {
        if (
          process.env.RUN_REAL_MAIL_TESTS === "true" &&
          config.auth.user &&
          !config.auth.user.includes("example.com")
        ) {
          return actual!.default.createTransport(config);
        }
        return sdk.createTransport(config);
      },
    },
  };
});

beforeEach(() => {
  sdk.createTransport.mockReset().mockReturnValue(sdk);
  sdk.sendMail.mockReset().mockImplementation(async (options) => ({
    accepted: options.to.map((recipient) => recipient.address),
    rejected: [],
  }));
  sdk.verify.mockReset().mockResolvedValue(true);
});

describe("Mail Action Node.js 全链路集成测试", () => {
  runMailActionIntegrationTests({
    runtime: "Node.js",
    getEnv: () => process.env as MailTestEnv,
    mock: {
      failSend: (error) => {
        sdk.sendMail.mockRejectedValueOnce(error);
      },
      failVerify: (error) => {
        sdk.verify.mockRejectedValueOnce(error);
      },
      failSetup: (error) => {
        sdk.createTransport.mockImplementationOnce(() => {
          throw error;
        });
      },
      sendCount: () => sdk.sendMail.mock.calls.length,
    },
  });
});

describe("Node mail transport", () => {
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
      await transport.send(message);
      await transport.verify();
      expect(sdk.createTransport).toHaveBeenCalledTimes(2);
      expect(sdk.createTransport).toHaveBeenNthCalledWith(1, {
        host: account.host,
        port,
        secure: port === 465,
        auth: { user: account.mailAddress, pass: account.password },
      });
      expect(sdk.createTransport).toHaveBeenNthCalledWith(
        2,
        sdk.createTransport.mock.calls[0][0]
      );
      expect(sdk.sendMail).toHaveBeenCalledExactlyOnceWith({
        from: { name: account.nickname, address: account.mailAddress },
        to: message.receiverArr,
        subject: message.subject,
        html: message.html,
      });
      expect(sdk.verify).toHaveBeenCalledExactlyOnceWith();
    }
  );

  it("keeps partial acceptance and object recipients from nodemailer", async () => {
    const accepted = { name: "Accepted", address: "accepted@example.com" };
    const rejected = { name: "Rejected", address: "rejected@example.com" };
    sdk.sendMail.mockResolvedValueOnce({
      accepted: ["plain@example.com", accepted],
      rejected: ["blocked@example.com", rejected],
    });
    const transport = await createMailTransport(account);
    await expect(transport.send(message)).resolves.toEqual({
      sendStatus: true,
      accepted: [
        { name: "plain@example.com", address: "plain@example.com" },
        accepted,
      ],
      rejected: [
        { name: "blocked@example.com", address: "blocked@example.com" },
        rejected,
      ],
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
    expect(sdk.sendMail.mock.calls[0][0].from.name).toBe(account.mailAddress);
    expect(
      sdk.createTransport.mock.calls.map(([config]) => config.auth.pass)
    ).toEqual(["", undefined]);
  });

  it("normalizes send errors using the SMTP response", async () => {
    sdk.sendMail.mockRejectedValueOnce({
      code: "EAUTH",
      response: "535 rejected",
      message: "message",
      stack: "stack",
    });
    const transport = await createMailTransport(account);
    await expect(transport.send(message)).resolves.toEqual({
      sendStatus: false,
      accepted: [],
      rejected: [],
      exceptionCode: "EAUTH",
      exceptionDetails: "535 rejected",
    });
  });

  it("uses stable defaults for an unknown send error", async () => {
    sdk.sendMail.mockRejectedValueOnce(null);
    const transport = await createMailTransport(account);
    await expect(transport.send(message)).resolves.toMatchObject({
      sendStatus: false,
      exceptionCode: "NODEMAILER_ERROR",
      exceptionDetails: "Unknown error in Node mailer",
    });
  });

  it("propagates verify failures", async () => {
    const error = new Error("verify failed");
    sdk.verify.mockRejectedValueOnce(error);
    const transport = await createMailTransport(account);
    await expect(transport.verify()).rejects.toBe(error);
    expect(sdk.sendMail).not.toHaveBeenCalled();
  });
});
