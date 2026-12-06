import type { FromSchema } from "json-schema-to-ts";
import type { UserObj } from "@hodor/core/types/app";
import mailAccountService from "../account/service";
import mailTemplateService from "../template/service";
import mailLogService from "../log/service";
import { preventEmpty } from "@hodor/core/middleware/auth/prevention";
import { preventSendFailure } from "./prevention";
import type { sendReq, sendRes, verifyReq, verifyRes } from "./model";
import { createMailTransport } from "./transport";

type MailAccountSummary = Awaited<
  ReturnType<typeof mailAccountService.listAll.service>
>[number];
type MailAccountFull = NonNullable<
  Awaited<ReturnType<typeof mailAccountService.get.service>>
>;
type MailAccountRecord =
  MailAccountFull | (MailAccountSummary & { password?: string });

type MailTemplateSummary = Awaited<
  ReturnType<typeof mailTemplateService.listAll.service>
>[number];
type MailTemplateFull = NonNullable<
  Awaited<ReturnType<typeof mailTemplateService.get.service>>
>;
type MailTemplateRecord = MailTemplateFull | MailTemplateSummary;

export async function onSend(
  bodyObj: FromSchema<typeof sendReq>,
  userObj: UserObj
): Promise<FromSchema<typeof sendRes>> {
  const {
    accountId,
    templateId,
    templateName,
    scope,
    tenantId,
    receiverArr,
    subject,
    html,
    templateParams,
  } = bodyObj;

  let accountObj: MailAccountRecord | null | undefined = null;
  if (accountId) {
    accountObj = await mailAccountService.get.service({ id: accountId });
  } else {
    const allAccounts = await mailAccountService.listAll.service({
      isEnabled: true,
    });
    if (scope === "biz" && tenantId) {
      accountObj = allAccounts.find(
        (a) => a.scope === "biz" && a.tenantId === tenantId
      );
    }
    if (!accountObj) {
      accountObj = allAccounts.find((a) => a.scope === "sys");
    }
    if (!accountObj && allAccounts.length > 0) {
      accountObj = allAccounts[0];
    }
  }
  preventEmpty(accountObj);

  let finalSubject = subject || "";
  let finalHtml = html || "";
  let finalTemplateId: string | undefined = undefined;
  let finalTemplateParams: string | undefined = undefined;

  let templateObj: MailTemplateRecord | null | undefined = null;
  if (templateId) {
    templateObj = await mailTemplateService.get.service({ id: templateId });
  } else if (templateName) {
    const allTemplates = await mailTemplateService.listAll.service({
      isEnabled: true,
    });
    templateObj = allTemplates.find((t) => t.name === templateName);
  }

  if (templateObj) {
    preventEmpty(templateObj);
    finalSubject = templateObj.title;
    finalHtml = templateObj.content;
    finalTemplateId = String(templateObj.id);

    if (templateParams) {
      finalTemplateParams = JSON.stringify(templateParams);
      Object.entries(templateParams).forEach(([key, value]) => {
        const regex = new RegExp(`{{\\s*${key}\\s*}}`, "g");
        finalHtml = finalHtml.replace(regex, String(value));
        finalSubject = finalSubject.replace(regex, String(value));
      });
    }
  }

  const transport = await createMailTransport(accountObj);
  const { sendStatus, exceptionCode, exceptionDetails, accepted, rejected } =
    await transport.send({
      receiverArr,
      subject: finalSubject,
      html: finalHtml,
    });

  const logId = await mailLogService.add.service(
    {
      templateId: finalTemplateId,
      templateParams: finalTemplateParams,
      title: finalSubject,
      mailTo: receiverArr.map((r) => r.address).join(", "),
      mailFrom: accountObj.mailAddress,
      sendStatus,
      exceptionCode,
      exceptionDetails,
    },
    userObj
  );

  preventSendFailure(sendStatus, exceptionDetails);

  return {
    accepted,
    rejected,
    logId: logId || 0,
  };
}

export async function onVerify(
  bodyObj: FromSchema<typeof verifyReq>
): Promise<FromSchema<typeof verifyRes>> {
  const { accountId } = bodyObj;
  const accountObj = await mailAccountService.get.service({ id: accountId });
  preventEmpty(accountObj);
  const transport = await createMailTransport(accountObj);
  await transport.verify();
  return true;
}
