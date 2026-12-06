import { ESLint } from "eslint";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const serverRoot = fileURLToPath(new URL("../../../", import.meta.url));
const eslint = new ESLint({
  cwd: serverRoot,
  overrideConfigFile: path.join(serverRoot, "eslint.config.mjs"),
});

async function boundaryErrors(source: string, fileName = "application.ts") {
  const [result] = await eslint.lintText(source, {
    filePath: path.join(serverRoot, "packages/admin/src/mail/action", fileName),
  });
  expect(result.messages.filter((message) => message.fatal)).toEqual([]);
  return result.messages.filter((message) =>
    ["no-restricted-imports", "no-restricted-syntax"].includes(
      message.ruleId ?? ""
    )
  );
}

describe("mail HTTP/application dependency boundary", () => {
  it.each([
    'import mailer from "nodemailer";',
    'import type { SendMailOptions } from "nodemailer";',
    'export { WorkerMailer } from "worker-mailer";',
    'export * from "nodemailer/lib/smtp-transport";',
    'import { getRuntimeKey as runtime } from "hono/adapter";',
    'const sdk = await import("nodemailer");',
    'const sdk = await import("worker-mailer");',
    'const runtime = await import("hono/adapter");',
    'const sdk = require("nodemailer");',
    'const sdk = require("worker-mailer");',
    'const runtime = require("hono/adapter");',
    'const sdk = await import("nodemailer/lib/smtp-transport");',
    'const sdk = require("nodemailer/lib/smtp-transport");',
    'const runtime = await import("hono/adapter/index.js");',
    'const sdk = require("worker-mailer/dist/index.js");',
    "const sdk = await import(`nodemailer`);",
    "const sdk = require(`worker-mailer/dist/index.js`);",
    'getRuntimeKey() === "workerd";',
    'typeof process !== "undefined";',
    "process.versions.node;",
    "process.release.name;",
    'process["versions"].node;',
    'process["release"].name;',
  ])("rejects direct runtime/SDK dependency: %s", async (source) => {
    expect(await boundaryErrors(source)).not.toHaveLength(0);
  });

  it.each(["service.ts", "index.ts", "another-business-step.ts"])(
    "protects other non-adapter modules: %s",
    async (fileName) => {
      expect(
        await boundaryErrors('await import("worker-mailer");', fileName)
      ).not.toHaveLength(0);
    }
  );

  it.each([
    'import { createMailTransport } from "./transport.js";',
    'import type { MailTransport } from "./transport.js";',
    'const note = "nodemailer and getRuntimeKey are implementation details";',
    '// await import("worker-mailer");',
    'process.env.NODE_ENV === "test";',
  ])("allows composition and unrelated text: %s", async (source) => {
    expect(await boundaryErrors(source)).toEqual([]);
  });

  it("allows the transport adapter to select and load runtime SDKs", async () => {
    expect(
      await boundaryErrors(
        'import { getRuntimeKey } from "hono/adapter";\ngetRuntimeKey();\nawait import("nodemailer");\nawait import("worker-mailer");',
        "transport.ts"
      )
    ).toEqual([]);
  });
});
