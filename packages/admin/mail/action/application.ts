import type { FromSchema } from 'json-schema-to-ts';
import { sql } from 'drizzle-orm';
import type { UserObj } from '@hodor/core/types/app';
import mailAccountService from '../account/service';
import { findById } from '../account/repository';
import mailTemplateService from '../template/service';
import mailLogService from '../log/service';
import { preventEmpty } from '@hodor/core/middleware/auth/prevention';
import { preventSendFailure } from './prevention';
import type { sendReq, sendRes, verifyReq, verifyRes } from './model';
import { createMailTransport } from './transport';

type MailTemplateSummary = Awaited<ReturnType<typeof mailTemplateService.listAll.service>>[number];
type MailTemplateFull = NonNullable<Awaited<ReturnType<typeof mailTemplateService.get.service>>>;
type MailTemplateRecord = MailTemplateFull | MailTemplateSummary;

async function defaultSender({ scope, tenantId }: FromSchema<typeof sendReq>) {
  const accounts = await mailAccountService.listAll.service({ isEnabled: true });
  const shared = accounts.filter((account) => account.isEnabled && account.userId === null);
  const tenantAccount =
    scope === 'biz' && tenantId
      ? shared.find((account) => account.scope === 'biz' && account.tenantId === tenantId)
      : undefined;
  const selected =
    tenantAccount ?? shared.find((account) => account.scope === 'sys' && account.tenantId === null);
  preventEmpty(selected);

  // Recheck the selected identity when accessing credentials in case ownership changed.
  const owner = tenantAccount
    ? sql`scope = 'biz' AND tenant_id = ${tenantId}`
    : sql`scope = 'sys' AND tenant_id IS NULL`;
  return findById(
    selected.id,
    sql`is_enabled AND user_id IS NULL AND mail_address = ${selected.mailAddress} AND ${owner}`,
  );
}

export async function onSend(
  bodyObj: FromSchema<typeof sendReq>,
  userObj: UserObj,
): Promise<FromSchema<typeof sendRes>> {
  const { accountId, templateId, templateName, receiverArr, subject, html, templateParams } =
    bodyObj;
  const accountObj = accountId ? await findById(accountId) : await defaultSender(bodyObj);
  preventEmpty(accountObj);

  let finalSubject = subject || '';
  let finalHtml = html || '';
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
        const regex = new RegExp(`{{\\s*${key}\\s*}}`, 'g');
        finalHtml = finalHtml.replace(regex, String(value));
        finalSubject = finalSubject.replace(regex, String(value));
      });
    }
  }

  const transport = await createMailTransport(accountObj);
  const { sendStatus, exceptionCode, exceptionDetails, accepted, rejected } = await transport.send({
    receiverArr,
    subject: finalSubject,
    html: finalHtml,
  });

  const logId = await mailLogService.add.service(
    {
      templateId: finalTemplateId,
      templateParams: finalTemplateParams,
      title: finalSubject,
      mailTo: receiverArr.map((r) => r.address).join(', '),
      mailFrom: accountObj.mailAddress,
      sendStatus,
      exceptionCode,
      exceptionDetails,
    },
    userObj,
  );

  preventSendFailure(sendStatus, exceptionDetails);

  return {
    accepted,
    rejected,
    logId: logId || 0,
  };
}

export async function onVerify(
  bodyObj: FromSchema<typeof verifyReq>,
): Promise<FromSchema<typeof verifyRes>> {
  const { accountId } = bodyObj;
  const accountObj = await findById(accountId);
  preventEmpty(accountObj);
  const transport = await createMailTransport(accountObj);
  await transport.verify();
  return true;
}
