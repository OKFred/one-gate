import { describe, expect, it, vi } from "vitest";
import { createMailTransport } from "../action/transport";

vi.mock("hono/adapter", () => ({ getRuntimeKey: () => "workerd" }));
vi.mock("worker-mailer", () => {
  throw new Error("Worker mail SDK unavailable");
});

describe("Worker mail transport import failures", () => {
  it("normalizes a failed SDK import in send while verification still rejects", async () => {
    const transport = await createMailTransport({
      host: "smtp.example.com",
      port: 465,
      mailAddress: "sender@example.com",
    });
    const result = await transport.send({
      receiverArr: [{ name: "Receiver", address: "receiver@example.com" }],
      subject: "Subject",
      html: "Body",
    });
    expect(result).toMatchObject({
      sendStatus: false,
      accepted: [],
      rejected: [],
      exceptionCode: "WORKER_MAILER_ERROR",
      exceptionDetails: expect.stringContaining("mocking a module"),
    });
    await expect(transport.verify()).rejects.toThrow("mocking a module");
  });
});
