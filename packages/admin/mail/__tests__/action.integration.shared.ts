import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import db from '@hodor/core/db/index';
import { setupTestDb, clearTestData } from '@hodor/core/db/__tests__/testHelper';
import mailActionService from '../action/service';
import mailAccountService from '../account/service';
import mailLogService from '../log/service';
import * as mailAccountRepository from '../account/repository';
import * as mailTemplateRepository from '../template/repository';
import { registry } from '../../common/registry';

// 静态导入 SQL 文件文本（Vite 支持 ?raw 后缀直接读取文本）
import accountSql from '@hodor/core/db/sql/mail_account.sql?raw';
import templateSql from '@hodor/core/db/sql/mail_template.sql?raw';
import recipientSql from '@hodor/core/db/sql/mail_recipient.sql?raw';
import logSql from '@hodor/core/db/sql/base_biz_log.sql?raw';

import { initAdminRegistry } from '../../register';
import type { UserObj } from '@hodor/core/types/app';

export interface MailTestEnv {
  TEST_MAIL_ADDRESS?: string;
  TEST_MAIL_PASSWORD?: string;
  TEST_MAIL_HOST?: string;
  TEST_MAIL_PORT?: string | number;
  TEST_MAIL_RECEIVER?: string;
  TEST_MAIL_WRONG_PASSWORD?: string;
}

export function runMailActionIntegrationTests({
  runtime,
  getEnv,
  beforeAllHook,
  mock,
}: {
  runtime: 'Workers' | 'Node.js';
  getEnv: () => MailTestEnv;
  beforeAllHook?: () => Promise<void> | void;
  mock: {
    failSend: (error: unknown) => void;
    failVerify: (error: unknown) => void;
    failSetup?: (error: unknown) => void;
    sendCount: () => number;
  };
}) {
  const testTables = ['mail_account', 'mail_template', 'mail_recipient', 'base_biz_log'];

  beforeAll(async () => {
    initAdminRegistry();
    if (beforeAllHook) {
      await beforeAllHook();
    }
    await setupTestDb(db, [accountSql, templateSql, recipientSql, logSql]);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await clearTestData(db, testTables);
  });

  async function insertMockAccount(
    overrides: Partial<Parameters<typeof mailAccountRepository.onInsert>[0]> = {},
  ) {
    const accountId = await mailAccountRepository.onInsert({
      mailAddress: 'mock-sender@example.com',
      password: 'mock_password',
      nickname: 'Mock Sender',
      host: 'smtp.example.com',
      port: 465,
      scope: 'biz',
      isEnabled: true,
      creatorId: 1,
      ...overrides,
    });
    return accountId!;
  }

  const receiverArr = [{ name: 'Mock Receiver', address: 'mock-receiver@example.com' }];
  const userObj = { userId: 1 } as unknown as UserObj;

  describe('Mock 模式全链路测试', () => {
    const automatic = { scope: 'biz', tenantId: 23, receiverArr, subject: 'Test' } as const;

    it('prefers the matching tenant sender and falls back only to an unassigned system sender', async () => {
      const tenant = await insertMockAccount({ tenantId: 23 });
      await insertMockAccount({ scope: 'sys', mailAddress: 'system@example.com' });
      await insertMockAccount({ tenantId: 99, mailAddress: 'other@example.com' });
      const send = async () => {
        const { logId } = await mailActionService.send.service(automatic, userObj);
        return (await registry.base.log.biz.detail(logId))?.logValue;
      };
      expect(await send()).toMatchObject({ mailFrom: 'mock-sender@example.com' });
      await mailAccountRepository.onUpdate(tenant, { isEnabled: false });
      expect(await send()).toMatchObject({ mailFrom: 'system@example.com' });
    });

    it('never uses another tenant or a private mailbox as an automatic sender', async () => {
      await insertMockAccount({ tenantId: 99 });
      await insertMockAccount({ tenantId: 23, userId: 7, mailAddress: 'user@example.com' });
      await insertMockAccount({ scope: 'sys', tenantId: 99, mailAddress: 'tenant@example.com' });
      await insertMockAccount({ scope: 'sys', userId: 7, mailAddress: 'private@example.com' });
      await expect(mailActionService.send.service(automatic, userObj)).rejects.toMatchObject({
        code: 'NOT_EXIST_OR_DISABLED',
      });
      expect(mock.sendCount()).toBe(0);
    });

    it.each([{ tenantId: 99 }, { userId: 7 }, { isEnabled: false }])(
      'rejects a stale automatic selection after an account change %j',
      async (change) => {
        const id = await insertMockAccount({ tenantId: 23 });
        const stale = await mailAccountService.listAll.service({ isEnabled: true });
        await mailAccountRepository.onUpdate(id, change);
        vi.spyOn(mailAccountService.listAll, 'service').mockResolvedValueOnce(stale);
        await expect(mailActionService.send.service(automatic, userObj)).rejects.toMatchObject({
          code: 'NOT_EXIST_OR_DISABLED',
        });
        expect(mock.sendCount()).toBe(0);
      },
    );

    it('Mock 模式发送邮件，应该成功并将日志录入数据库', async () => {
      // 1. 插入 Mock 发信账户
      const mockPasswordBase64 = Buffer.from('mock_password').toString('base64');
      const accountId = await mailAccountRepository.onInsert({
        mailAddress: 'mock-sender@example.com',
        password: mockPasswordBase64,
        nickname: 'Mock Sender',
        host: 'smtp.example.com',
        port: 465,
        scope: 'biz',
        isEnabled: true,
        creatorId: 1,
      });

      // 2. 插入 Mock 邮件模板
      const templateId = await mailTemplateRepository.onInsert({
        name: 'mock_template',
        title: 'Hello {{name}}',
        langCode: 'zh-CN',
        content: 'Welcome, your code is {{code}}',
        scope: 'biz',
        isEnabled: true,
        creatorId: 1,
      });

      // 3. 调用 send action
      const userObj = { userId: 1 } as unknown as UserObj;
      const sendRes = await mailActionService.send.service(
        {
          accountId: accountId!,
          templateId: templateId!,
          receiverArr: [{ name: 'Mock Receiver', address: 'mock-receiver@example.com' }],
          templateParams: { name: 'Antigravity', code: '9527' },
        },
        userObj,
      );

      // 4. 验证接口返回
      expect(sendRes.accepted.map((r) => r.address)).toEqual(['mock-receiver@example.com']);
      expect(sendRes.logId).toBeGreaterThan(0);

      // 5. 验证数据库中的邮件日志
      const log = await registry.base.log.biz.detail(sendRes.logId);
      expect(log).not.toBeNull();
      expect(log!.status).toBeTruthy();
      const logValue = log!.logValue as Record<string, unknown>;
      expect(logValue.mailFrom).toBe('mock-sender@example.com');
      expect(logValue.mailTo).toBe('mock-receiver@example.com');
      expect(logValue.title).toBe('Hello Antigravity');
      expect(logValue.templateId).toBe(String(templateId));
    });

    it('Mock 模式下验证邮箱连接，应该返回 true', async () => {
      const accountId = await mailAccountRepository.onInsert({
        mailAddress: 'mock-verify@example.com',
        password: 'base64password',
        nickname: 'Verify Nick',
        host: 'smtp.example.com',
        port: 587,
        scope: 'biz',
        isEnabled: true,
        creatorId: 1,
      });

      const res = await mailActionService.verify.service({
        accountId: accountId!,
      });
      expect(res).toBe(true);
    });

    it('records normalized send failures before throwing the business error', async () => {
      const accountId = await insertMockAccount();
      const error = {
        code: 'EAUTH',
        response: '535 SMTP rejected',
        stack: 'Worker SMTP stack',
      };
      const details = runtime === 'Node.js' ? error.response : error.stack;
      mock.failSend(error);
      await expect(
        mailActionService.send.service(
          {
            accountId,
            receiverArr,
            subject: 'Failed mail',
            html: 'Body',
          },
          userObj,
        ),
      ).rejects.toMatchObject({
        code: 'errorHandler.mail.action.sendFailed',
        meta: { details },
      });
      expect(mock.sendCount()).toBe(1);
      const logs = await mailLogService.listAll.service({});
      expect(logs).toHaveLength(1);
      expect(logs[0]).toMatchObject({
        sendStatus: false,
        title: 'Failed mail',
        exceptionCode: error.code,
        exceptionDetails: details,
      });
    });

    it('propagates verification failures without sending or writing a mail log', async () => {
      const accountId = await insertMockAccount();
      const error = new Error('Verification rejected');
      mock.failVerify(error);
      await expect(mailActionService.verify.service({ accountId })).rejects.toBe(error);
      expect(mock.sendCount()).toBe(0);
      expect(await mailLogService.listAll.service({})).toEqual([]);
    });

    it('does not resend when writing the successful send log fails', async () => {
      const accountId = await insertMockAccount();
      const error = new Error('Log storage unavailable');
      const addLog = vi.spyOn(mailLogService.add, 'service').mockRejectedValueOnce(error);
      await expect(
        mailActionService.send.service(
          {
            accountId,
            receiverArr,
            subject: 'Sent once',
            html: 'Body',
          },
          userObj,
        ),
      ).rejects.toBe(error);
      expect(mock.sendCount()).toBe(1);
      expect(addLog).toHaveBeenCalledTimes(1);
    });

    it('keeps Registry mail.send compatible with its system-user fallback', async () => {
      const accountId = await insertMockAccount();
      const result = await registry.mail.send({
        accountId,
        receiverArr,
        subject: 'Registry mail',
        html: 'Body',
      });
      expect(result.accepted.map((recipient) => recipient.address)).toEqual([
        receiverArr[0].address,
      ]);
      expect(result.rejected).toEqual([]);
      expect(result.logId).toBeGreaterThan(0);
      const log = await registry.base.log.biz.detail(result.logId);
      expect(log?.creatorId).toBe(0);
      expect(mock.sendCount()).toBe(1);
    });

    if (mock.failSetup) {
      it('propagates Node transport setup failure before sending or writing a log', async () => {
        const accountId = await insertMockAccount();
        const error = new Error('Transport setup failed');
        mock.failSetup!(error);
        await expect(
          mailActionService.send.service(
            {
              accountId,
              receiverArr,
              subject: 'Not sent',
              html: 'Body',
            },
            userObj,
          ),
        ).rejects.toBe(error);
        expect(mock.sendCount()).toBe(0);
        expect(await mailLogService.listAll.service({})).toEqual([]);
      });
    }
  });

  // 只有当提供了真实的 TEST_MAIL_ADDRESS 时才运行真实邮件发送测试
  describe('真实发送模式全链路测试', () => {
    const environment = getEnv();

    // 动态判断是否跳过真实测试（只有显式开启 RUN_REAL_MAIL_TESTS 且配置有效凭证时才进行真实 SMTP 通信）
    const shouldRun =
      process.env.RUN_REAL_MAIL_TESTS === 'true' &&
      !!environment.TEST_MAIL_ADDRESS &&
      !!environment.TEST_MAIL_PASSWORD &&
      !environment.TEST_MAIL_ADDRESS.includes('example.com') &&
      !environment.TEST_MAIL_PASSWORD.includes('your_');

    it.runIf(shouldRun)('应该成功发送真实邮件并录入日志', async () => {
      const realAddress = environment.TEST_MAIL_ADDRESS as string;
      const realPassword = environment.TEST_MAIL_PASSWORD as string;
      const realHost = environment.TEST_MAIL_HOST as string;
      const realPort = Number(environment.TEST_MAIL_PORT || 465);
      const receiver = environment.TEST_MAIL_RECEIVER as string;

      const accountId = await mailAccountRepository.onInsert({
        mailAddress: realAddress,
        password: realPassword,
        nickname: 'Real Sender Test',
        host: realHost,
        port: realPort,
        scope: 'biz',
        isEnabled: true,
        creatorId: 1,
      });

      // 2. 发送真实邮件
      const sendRes = await mailActionService.send.service(
        {
          accountId: accountId!,
          receiverArr: [{ name: 'Tester', address: receiver }],
          subject: `OkFred Integrations Test Mail (${runtime})`,
          html: `<h3>Hello! This is a test mail from OkFred ${runtime} Integration.</h3>`,
        },
        { userId: 1 } as unknown as UserObj,
      );

      expect(sendRes.accepted.length).toBeGreaterThan(0);
      expect(sendRes.logId).toBeGreaterThan(0);

      // 3. 验证日志
      const log = await registry.base.log.biz.detail(sendRes.logId);
      expect(log).not.toBeNull();
      expect(log!.status).toBe(1);
      const logValue = log!.logValue as Record<string, unknown>;
      expect(logValue.mailFrom).toBe(realAddress);
    });

    it.runIf(shouldRun)('真实模式下验证邮箱连接，正确的凭证应该返回 true', async () => {
      const realAddress = environment.TEST_MAIL_ADDRESS as string;
      const realPassword = environment.TEST_MAIL_PASSWORD as string;
      const realHost = environment.TEST_MAIL_HOST as string;
      const realPort = Number(environment.TEST_MAIL_PORT || 465);

      const accountId = await mailAccountRepository.onInsert({
        mailAddress: realAddress,
        password: realPassword,
        nickname: 'Real Sender Test',
        host: realHost,
        port: realPort,
        scope: 'biz',
        isEnabled: true,
        creatorId: 1,
      });

      const res = await mailActionService.verify.service({
        accountId: accountId!,
      });
      expect(res).toBe(true);
    });

    it.runIf(shouldRun)('真实模式下验证邮箱连接，错误的密码应该抛出错误', async () => {
      const realAddress = environment.TEST_MAIL_ADDRESS as string;
      const wrongPassword = (environment.TEST_MAIL_WRONG_PASSWORD || 'wrong_pass') as string;
      const realHost = environment.TEST_MAIL_HOST as string;
      const realPort = Number(environment.TEST_MAIL_PORT || 465);

      const accountId = await mailAccountRepository.onInsert({
        mailAddress: realAddress,
        password: wrongPassword,
        nickname: 'Real Sender Test',
        host: realHost,
        port: realPort,
        scope: 'biz',
        isEnabled: true,
        creatorId: 1,
      });

      await expect(mailActionService.verify.service({ accountId: accountId! })).rejects.toThrow();
    });
  });
}
