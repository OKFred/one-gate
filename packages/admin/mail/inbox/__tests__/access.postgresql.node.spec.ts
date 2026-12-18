import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { BusinessErrorCode } from '@hodor/core/middleware/errorHandler/businessError';
import { getEnv, setEnv } from '@hodor/core/utils/env';
import { initEnterpriseRegistry } from '@hodor/enterprise/register';
import {
  createPostgresTestHarness,
  postgresTestsConfigured,
  type PostgresTestHarness,
} from '../../../../../__tests__/support/postgresql';
import { ensureAdminRegistry } from '../../../register';
import { backfillMailbox, listPreviews, syncMailbox } from '../application';
import { loadState } from '../repository';
import { withImap, type ImapSession } from '../transport';

vi.mock('../transport', () => ({ IMAP_HOST: 'imap.qiye.aliyun.com', withImap: vi.fn() }));

const reader = { userId: 11, principal: { kind: 'user', userId: 11 } } as const;
const request = { accountId: 3, folder: 'inbox' } as const;
const addresses = 'From: guest@outside.test\r\nTo: test@example.test\r\n';
const inbox: ImapSession = {
  uidValidity: 7,
  uidNext: 42,
  search: async () => [41],
  searchRange: async () => [41],
  internalDate: async () => Date.parse('2026-03-02T12:00:00Z'),
  participants: async () => Buffer.from(addresses + '\r\n'),
  headers: async () => Buffer.from(addresses + '\r\n'),
  content: async () => Buffer.from(addresses + 'Subject: Synthetic\r\n\r\nExample'),
};

describe.skipIf(!postgresTestsConfigured)('PostgreSQL mail read authorization', () => {
  let harness: PostgresTestHarness;
  const previous = getEnv('MAIL_READ_ACCOUNTS');
  const sync = () => harness.run(() => syncMailbox(request, reader));
  const list = () => harness.run(() => listPreviews(request, reader));
  const state = () => harness.run(() => loadState(request.accountId, request.folder));

  beforeAll(async () => {
    ensureAdminRegistry();
    initEnterpriseRegistry();
    harness = await createPostgresTestHarness('mail_read_access');
    setEnv({
      MAIL_READ_ACCOUNTS: JSON.stringify([
        {
          accountId: 3,
          mailAddress: 'test@example.test',
          userId: 11,
          tenantId: 7,
          allow: ['@outside.test'],
        },
      ]),
    });
  });
  afterAll(async () => {
    setEnv({ MAIL_READ_ACCOUNTS: previous });
    await harness?.close();
  });
  beforeEach(async () => {
    await harness.reset();
    await harness.seedEnterpriseIdentities();
    await harness.query(
      sql`INSERT INTO system_permission(id,code,name,category,is_enabled,creator_id,create_time_utc)
        VALUES (1000,'admin.mail.inbox:read','Read mailbox','action',TRUE,1,1);
        INSERT INTO system_role_permission(role_id,permission_id,creator_id,create_time_utc)
        VALUES (2,1000,1,1);
        INSERT INTO enterprise_tenant(id,key,name,is_enabled,creator_id,create_time_utc,update_time_utc)
        VALUES (7,'mail-fixture','Mail fixture',TRUE,1,1,1);
        INSERT INTO enterprise_tenant_member(tenant_id,user_id,role,is_enabled,creator_id,create_time_utc,update_time_utc)
        VALUES (7,12,'owner',TRUE,1,1,1), (7,11,'viewer',TRUE,1,1,1);
        INSERT INTO mail_account(id,mail_address,password,nickname,host,port,is_enabled,scope,tenant_id,user_id,creator_id)
        VALUES (3,'test@example.test','synthetic','Fixture','smtp.qiye.aliyun.com',465,TRUE,'biz',7,11,1)`,
      true,
    );
    vi.mocked(withImap)
      .mockReset()
      .mockImplementationOnce(async (_, _folder, read) => read({ ...inbox, uidNext: 41 }))
      .mockImplementation(async (_, _folder, read) => read(inbox));
    expect(await sync()).toMatchObject({ status: 'initialized', added: 0 });
  });

  it('deduplicates overlapping history and incremental writes without moving the live cursor', async () => {
    const range = { ...request, from: '2026-03-02T00:00:00Z', to: '2026-03-03T00:00:00Z' };
    const backfill = () => harness.run(() => backfillMailbox(range, reader));
    expect(await backfill()).toMatchObject({ added: 1, items: [{ uid: 41 }] });
    expect(JSON.parse((await state())!.payload).lastUid).toBe(40);
    expect(await backfill()).toMatchObject({ added: 0, items: [] });
    expect(await sync()).toMatchObject({ scanned: 1, added: 0 });
    expect(JSON.parse((await state())!.payload).lastUid).toBe(41);
    expect(await list()).toHaveLength(1);
  });

  it('rejects a stale batch when an overlapping sync already saved the same message', async () => {
    vi.mocked(withImap).mockImplementationOnce(async (_, _folder, read) => {
      const batch = await read(inbox);
      await syncMailbox(request, reader);
      return batch;
    });
    await expect(sync()).rejects.toMatchObject({ code: 'errorHandler.mail.read.conflict' });
    expect(await state()).toMatchObject({ version: 2 });
    expect(await list()).toMatchObject([
      { uid: 41, peer: 'guest@outside.test', subject: 'Synthetic', snippet: 'Example' },
    ]);
    expect(await sync()).toMatchObject({ scanned: 0, added: 0 });
  });

  it('cannot advance the cursor if membership was revoked during IMAP I/O', async () => {
    const initial = await state();
    vi.mocked(withImap).mockImplementationOnce(async (_, _folder, read) => {
      const batch = await read(inbox);
      await harness.query(
        sql`UPDATE enterprise_tenant_member SET is_enabled=FALSE WHERE user_id=11`,
        true,
      );
      return batch;
    });
    await expect(sync()).rejects.toMatchObject({ code: 'errorHandler.mail.read.conflict' });
    expect(await state()).toEqual(initial);
    await expect(list()).rejects.toMatchObject({ code: BusinessErrorCode.PERMISSION_DENIED });
  });

  it('denies a different tenant member, a mismatched identity and a token acting as the reader', async () => {
    expect(await sync()).toMatchObject({ added: 1 });
    vi.mocked(withImap).mockClear();
    for (const actor of [
      { userId: 12, principal: { kind: 'user', userId: 12 } },
      { userId: 11, principal: { kind: 'user', userId: 12 } },
      { userId: 11, principal: { kind: 'api_token', tokenId: 1 } },
    ] as const) {
      await expect(harness.run(() => listPreviews(request, actor))).rejects.toMatchObject({
        code: BusinessErrorCode.PERMISSION_DENIED,
      });
      await expect(harness.run(() => syncMailbox(request, actor))).rejects.toMatchObject({
        code: BusinessErrorCode.PERMISSION_DENIED,
      });
    }
    expect(withImap).not.toHaveBeenCalled();
  });

  it.each([
    ['read permission revoked', sql`DELETE FROM system_role_permission WHERE permission_id=1000`],
    [
      'membership disabled',
      sql`UPDATE enterprise_tenant_member SET is_enabled=FALSE WHERE user_id=11`,
    ],
    ['tenant disabled', sql`UPDATE enterprise_tenant SET is_enabled=FALSE WHERE id=7`],
    ['tenant owner disabled', sql`UPDATE "system_user" SET is_enabled=FALSE WHERE id=12`],
    ['reader disabled', sql`UPDATE "system_user" SET is_enabled=FALSE WHERE id=11`],
    ['mailbox disabled', sql`UPDATE mail_account SET is_enabled=FALSE WHERE id=3`],
    ['mailbox reassigned', sql`UPDATE mail_account SET user_id=12 WHERE id=3`],
    ['mailbox moved to another tenant', sql`UPDATE mail_account SET tenant_id=8 WHERE id=3`],
  ])('hides stored previews and prevents new connections with %s', async (_, revoke) => {
    expect(await sync()).toMatchObject({ added: 1 });
    expect(await list()).toHaveLength(1);
    await harness.query(revoke, true);
    vi.mocked(withImap).mockClear();
    await expect(list()).rejects.toMatchObject({ code: BusinessErrorCode.PERMISSION_DENIED });
    await expect(sync()).rejects.toMatchObject({ code: BusinessErrorCode.PERMISSION_DENIED });
    expect(withImap).not.toHaveBeenCalled();
  });
});
