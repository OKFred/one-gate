import { getRuntimeKey } from "hono/adapter";

export type MailRecipient = { name: string; address: string };

export type MailTransportAccount = {
  host: string;
  port: number;
  mailAddress: string;
  nickname?: string | null;
  password?: string;
};

export type MailMessage = {
  receiverArr: MailRecipient[];
  subject: string;
  html: string;
};

export type MailSendResult = {
  sendStatus: boolean;
  accepted: MailRecipient[];
  rejected: MailRecipient[];
  exceptionCode?: string;
  exceptionDetails?: string;
};

export type MailTransport = {
  send(message: MailMessage): Promise<MailSendResult>;
  verify(): Promise<void>;
};

function extractMailError(
  error: unknown,
  defaultCode: string,
  detailKey: "stack" | "response",
  defaultDetails: string
): { code: string; details: string } {
  const errRecord =
    error && typeof error === "object"
      ? (error as {
          code?: unknown;
          message?: unknown;
          stack?: unknown;
          response?: unknown;
        })
      : undefined;
  const code = errRecord?.code ? String(errRecord.code) : defaultCode;
  const primary = errRecord?.[detailKey];
  const fallbackMsg = errRecord?.message;
  const details =
    (typeof primary === "string" && primary) ||
    (typeof fallbackMsg === "string" && fallbackMsg) ||
    defaultDetails;
  return { code, details };
}

export async function createMailTransport(
  account: MailTransportAccount
): Promise<MailTransport> {
  if (getRuntimeKey() === "workerd") {
    return {
      async send({ receiverArr, subject, html }) {
        try {
          const { WorkerMailer } = await import("worker-mailer");
          await WorkerMailer.send(
            {
              host: account.host,
              port: account.port,
              authType: "plain",
              secure: [465, 587].includes(account.port),
              startTls: [587].includes(account.port),
              credentials: {
                username: account.mailAddress,
                password: account.password ?? "",
              },
            },
            {
              from: {
                name: account.nickname || account.mailAddress,
                email: account.mailAddress,
              },
              to: receiverArr.map((r) => ({ name: r.name, email: r.address })),
              subject,
              html,
            }
          );

          return {
            sendStatus: true,
            accepted: receiverArr.map((r) => ({
              name: r.name,
              address: r.address,
            })),
            rejected: [],
          };
        } catch (error: unknown) {
          const { code, details } = extractMailError(
            error,
            "WORKER_MAILER_ERROR",
            "stack",
            "Unknown error in Workers mailer"
          );
          return {
            sendStatus: false,
            accepted: [],
            rejected: [],
            exceptionCode: code,
            exceptionDetails: details,
          };
        }
      },
      async verify() {
        const { WorkerMailer } = await import("worker-mailer");
        await WorkerMailer.connect({
          host: account.host,
          port: account.port,
          authType: "plain",
          secure: [465, 587].includes(account.port),
          startTls: [587].includes(account.port),
          credentials: {
            username: account.mailAddress,
            password: account.password!,
          },
        });
      },
    };
  }

  const nodemailer = await import("nodemailer");
  return {
    async send({ receiverArr, subject, html }) {
      const transporter = nodemailer.default.createTransport({
        host: account.host,
        port: account.port,
        secure: account.port === 465,
        auth: {
          user: account.mailAddress,
          pass: account.password ?? "",
        },
      });

      let accepted: MailRecipient[] = [];
      let rejected: MailRecipient[] = [];
      try {
        const info = await transporter.sendMail({
          from: {
            name: account.nickname || account.mailAddress,
            address: account.mailAddress,
          },
          to: receiverArr,
          subject,
          html,
        });

        accepted = info.accepted.map((address) => {
          if (typeof address === "string") {
            return { name: address, address };
          }
          return address as MailRecipient;
        });

        rejected = info.rejected.map((address) => {
          if (typeof address === "string") {
            return { name: address, address };
          }
          return address as MailRecipient;
        });

        return { sendStatus: true, accepted, rejected };
      } catch (error: unknown) {
        const { code, details } = extractMailError(
          error,
          "NODEMAILER_ERROR",
          "response",
          "Unknown error in Node mailer"
        );
        return {
          sendStatus: false,
          accepted,
          rejected,
          exceptionCode: code,
          exceptionDetails: details,
        };
      }
    },
    async verify() {
      const transporter = nodemailer.default.createTransport({
        host: account.host,
        port: account.port,
        secure: account.port === 465,
        auth: {
          user: account.mailAddress,
          pass: account.password,
        },
      });
      await transporter.verify();
    },
  };
}
