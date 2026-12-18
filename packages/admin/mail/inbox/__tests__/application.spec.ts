import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import db from '@hodor/core/db/index';
import { clearTestData, setupTestDb } from '@hodor/core/db/__tests__/testHelper';
import { getEnv, setEnv } from '@hodor/core/utils/env';
import type { Context, UserObj } from '@hodor/core/types/app';
import { BusinessError } from '@hodor/core/middleware/errorHandler/businessError';
import { initEnterpriseRegistry } from '@hodor/enterprise/register';
import users from '@hodor/core/db/sql/admin/system_user.sql?raw';
import roles from '@hodor/core/db/sql/admin/system_role.sql?raw';
import permissions from '@hodor/core/db/sql/admin/system_permission.sql?raw';
import grants from '@hodor/core/db/sql/admin/system_role_permission.sql?raw';
import accounts from '@hodor/core/db/sql/admin/mail_account.sql?raw';
import states from '@hodor/core/db/sql/admin/mail_read_state.sql?raw';
import messages from '@hodor/core/db/sql/admin/mail_read_message.sql?raw';
import tenants from '@hodor/core/db/sql/enterprise/enterprise_tenant.sql?raw';
import members from '@hodor/core/db/sql/enterprise/enterprise_tenant_member.sql?raw';
import { ensureAdminRegistry } from '../../../register';
import {
  backfillMailbox,
  listPreviews,
  runScheduledMailRead,
  syncMailbox,
  verifyMailbox,
} from '../application';
import { loadState } from '../repository';
import { withImap, type ImapSession } from '../transport';
import createApp from '../index';

vi.mock('../transport', () => ({ IMAP_HOST: 'imap.qiye.aliyun.com', withImap: vi.fn() }));
vi.mock('@hodor/core/middleware/auth', () => ({
  authMiddleware: async (context: Context) => context.set('userObj', actor),
}));
vi.mock('@hodor/core/utils/i18n/index.js', () => ({
  getTranslator: async () => async (key: string) => key,
}));

const actor: UserObj = {
  principal: { kind: 'user', userId: 4 },
  id: 4,
  userId: 4,
  username: 'fixture',
  langCode: 'en-US',
  isEnabled: true,
  token: 'synthetic',
  isSuperAdmin: true,
  roleIds: [],
  permissions: [],
  dataScope: 'all',
  customDeptIds: [],
  ensureLoaded: async () => {},
};
const req = { accountId: 3, folder: 'inbox' } as const;
const range = { ...req, from: '2026-03-03T08:00:00+08:00', to: '2026-03-04T00:00:00Z' };
const config = {
  accountId: 3,
  mailAddress: 'test@fiction.test',
  userId: 4,
  tenantId: 7,
  allow: ['@partner.test'],
  deny: ['blocked@partner.test'],
};
const configure = (extra = {}) =>
  setEnv({ MAIL_READ_ACCOUNTS: JSON.stringify([{ ...config, ...extra }]) });
const original = getEnv('MAIL_READ_ACCOUNTS');
const envelope = (from: string, to = config.mailAddress) =>
  'From: ' + from + '\r\nTo: ' + to + '\r\n';
const headers = (uid: number) =>
  envelope(
    uid === 11 ? 'staff@fiction.test' : uid === 12 ? 'blocked@partner.test' : 'guest@partner.test',
  );
const participants = vi.fn(async (uid: number) => Buffer.from(headers(uid) + '\r\n'));
const content = vi.fn(async (uid: number) =>
  Buffer.from(
    headers(uid) +
      'Subject: =?UTF-8?B?5rWL6K+V?=\r\nMessage-ID: <' +
      (uid === 14 ? 13 : uid) +
      '@partner.test>\r\n' +
      'Date: Wed, 22 Jul 2026 12:00:00 +0000\r\nContent-Type: text/plain; charset=utf-8\r\n' +
      'Content-Transfer-Encoding: quoted-printable\r\n\r\nFixture=20text\r\n> history',
  ),
);
const search = vi.fn(async (first: number, last: number) =>
  Array.from({ length: last - first + 1 }, (_, i) => first + i),
);
let session: ImapSession;
const sync = () => syncMailbox(req, actor);
const list = () => listPreviews(req, actor);
const state = () => loadState(3, 'inbox');

async function post(path: string, body: object = req) {
  const app = createApp();
  app.onError((error, context) => {
    if (!(error instanceof BusinessError)) throw error;
    return context.json({ ok: false, code: error.code }, 400);
  });
  return app.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('mailbox access, cursor and previews with real SQLite/D1', () => {
  beforeAll(async () => {
    ensureAdminRegistry();
    initEnterpriseRegistry();
    await setupTestDb(db, [
      users,
      roles,
      permissions,
      grants,
      tenants,
      members,
      accounts,
      states,
      messages,
    ]);
  });
  beforeEach(async () => {
    vi.clearAllMocks();
    actor.isSuperAdmin = true;
    session = {
      uidValidity: 50,
      uidNext: 11,
      search,
      searchRange: search,
      internalDate: async () => Date.parse(range.from),
      participants,
      headers: participants,
      content,
    };
    vi.mocked(withImap).mockImplementation(async (_account, _folder, run) => run(session));
    configure();
    await clearTestData(db, [
      'mail_read_message',
      'mail_read_state',
      'mail_account',
      'enterprise_tenant_member',
      'enterprise_tenant',
      'system_role_permission',
      'system_permission',
      'system_role',
      'system_user',
    ]);
    await setupTestDb(db, [
      `
      INSERT INTO system_user(id,username,password,lang_code,role_id_arr,is_enabled,creator_id) VALUES(4,'fixture','synthetic','en-US','[3]',1,4);
      INSERT INTO system_role(id,name,is_enabled,permission_count,data_scope,creator_id,is_deleted) VALUES(3,'Reader',1,1,'all',4,0);
      INSERT INTO system_permission(id,code,name,category,is_enabled,creator_id) VALUES(2,'admin.mail.inbox:read','Inbox','action',1,4);
      INSERT INTO system_role_permission(role_id,permission_id,creator_id) VALUES(3,2,4);
      INSERT INTO enterprise_tenant(id,key,name,is_enabled,creator_id,create_time_utc,update_time_utc) VALUES(7,'fixture','Test',1,4,1,1);
      INSERT INTO enterprise_tenant_member(tenant_id,user_id,role,is_enabled,creator_id,create_time_utc,update_time_utc) VALUES(7,4,'owner',1,4,1,1);
      INSERT INTO mail_account(id,mail_address,password,nickname,host,port,is_enabled,scope,tenant_id,user_id,creator_id)
        VALUES(3,'test@fiction.test','synthetic-pass','Test','smtp.qiye.aliyun.com',465,1,'biz',7,4,4);
    `,
    ]);
  });
  afterEach(() => {
    setEnv({ MAIL_READ_ACCOUNTS: original });
    vi.restoreAllMocks();
  });

  it('verifies without fetching or storing, initializes at UIDNEXT, then reads bounded external previews', async () => {
    expect(await verifyMailbox(req, actor)).toBe(true);
    expect(await state()).toBeNull();
    expect(await sync()).toMatchObject({ status: 'initialized', added: 0 });
    expect(search).not.toHaveBeenCalled();
    session = { ...session, uidNext: 17 };
    expect(await sync()).toEqual({ status: 'synced', scanned: 5, added: 2, hasMore: true });
    expect(search).toHaveBeenCalledWith(11, 16);
    expect(content.mock.calls.map(([uid]) => uid)).toEqual([13, 14, 15]);
    expect(await sync()).toMatchObject({ scanned: 1, added: 1, hasMore: false });
    expect(await sync()).toMatchObject({ scanned: 0, added: 0 });
    const response = await post('/list');
    expect(response.headers.get('cache-control')).toContain('no-store');
    const result = await response.json();
    expect(result).toMatchObject({
      ok: true,
      data: [
        {
          uid: 16,
          subject: '测试',
          snippet: 'Fixture text',
          peer: 'guest@partner.test',
          date: '2026-07-22T12:00:00.000Z',
        },
        { uid: 15 },
        { uid: 13 },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(
      /password|synthetic-pass|history|Message-ID|messageKey|binding/,
    );
    expect(withImap).toHaveBeenCalledTimes(5);
  });

  it.each(['inbox', 'sent'] as const)(
    'filters same-domain peers before fetching %s content',
    async (folder) => {
      const request = { ...req, folder };
      const colleague = 'colleague@fiction.test';
      const blocked = 'blocked@fiction.test';
      configure({ allow: ['fiction.test'], deny: [blocked], includeSent: true });
      expect(await syncMailbox(request, actor)).toMatchObject({ status: 'initialized' });
      const row = (uid: number) => {
        const peer = uid === 11 ? blocked : colleague;
        return folder === 'sent' ? envelope(config.mailAddress, peer) : envelope(peer);
      };
      const fullHeaders = vi.fn(async (uid: number) => Buffer.from(row(uid) + '\r\n'));
      const body = vi.fn(async (uid: number) => Buffer.from(row(uid) + '\r\nTest'));
      session = {
        ...session,
        uidNext: 13,
        participants: async (uid) => Buffer.from(row(uid) + '\r\n'),
        headers: fullHeaders,
        content: body,
      };
      expect(await syncMailbox(request, actor)).toMatchObject({ scanned: 2, added: 1 });
      expect(fullHeaders).toHaveBeenCalledExactlyOnceWith(12);
      expect(body).toHaveBeenCalledExactlyOnceWith(12);
      expect(await listPreviews(request, actor)).toMatchObject([
        { peer: colleague, snippet: 'Test' },
      ]);
      configure({ allow: [colleague], deny: ['@fiction.test'], includeSent: true });
      expect(await listPreviews(request, actor)).toEqual([]);
    },
  );

  it.each(['inbox', 'sent'] as const)(
    'backfills %s within exact server instants and filters peers before reading',
    async (folder) => {
      configure({ includeSent: true, allow: ['fiction.test'], deny: ['blocked@fiction.test'] });
      const bounds = { ...range, folder };
      const stamps = [
        Date.parse(range.from) - 1,
        Date.parse(range.from),
        Date.parse(range.to) - 1,
        Date.parse(range.to),
        Date.parse(range.from),
      ];
      const header = vi.fn(async (uid: number) => {
        const peer = uid === 5 ? 'blocked@fiction.test' : 'friend@fiction.test';
        return Buffer.from(
          (folder === 'sent' ? envelope(config.mailAddress, peer) : envelope(peer)) + '\r\n',
        );
      });
      const full = vi.fn(async (uid: number) => header(uid));
      const body = vi.fn(async (uid: number) =>
        Buffer.concat([await header(uid), Buffer.from('text')]),
      );
      session = {
        ...session,
        uidNext: 6,
        internalDate: async (uid) => stamps[uid - 1],
        participants: header,
        headers: full,
        content: body,
      };
      const response = await post('/backfill', bounds);
      expect(response.headers.get('cache-control')).toContain('no-store');
      expect(await response.json()).toMatchObject({
        ok: true,
        data: {
          scanned: 5,
          added: 2,
          items: [{ uid: 3 }, { uid: 2 }],
          hasMore: false,
          nextCursor: null,
        },
      });
      expect(search).toHaveBeenCalledWith(1, 5, Date.parse(range.from), Date.parse(range.to));
      expect(header).not.toHaveBeenCalledWith(1);
      expect(header).not.toHaveBeenCalledWith(4);
      expect(full.mock.calls).toEqual([[3], [2]]);
      expect(body.mock.calls).toEqual([[3], [2]]);
      expect(await backfillMailbox(bounds, actor)).toMatchObject({ added: 0, items: [] });
      expect(body).toHaveBeenCalledTimes(2);
      expect(await listPreviews(bounds, actor)).toMatchObject([{ uid: 3 }, { uid: 2 }]);
      expect(
        await listPreviews({ ...bounds, folder: folder === 'sent' ? 'inbox' : 'sent' }, actor),
      ).toEqual([]);
    },
  );

  it('keeps more than 20 previews, paginates descending, deduplicates by UID and Message-ID across batches', async () => {
    session = { ...session, uidNext: 28 };
    const first = await backfillMailbox(range, actor);
    expect(first.items.map((item) => item.uid)).toEqual([27, 26, 25, 24, 23]);
    let page = first;
    const ids = first.items.map((item) => item.uid);
    for (let n = 0; n < 5 && page.nextCursor; n++) {
      page = await backfillMailbox({ ...range, cursor: page.nextCursor }, actor);
      ids.push(...page.items.map((item) => item.uid));
    }
    expect(page.hasMore).toBe(false);
    expect(ids).toHaveLength(24);
    expect(ids).not.toContain(13);
    const latest = await list();
    expect(latest).toHaveLength(20);
    const older = await listPreviews({ ...req, beforeUid: latest[19].uid }, actor);
    expect([...latest, ...older].map((x) => x.uid)).toEqual(ids);
    expect(await backfillMailbox({ ...range, from: '2026-03-02T00:00:00Z' }, actor)).toMatchObject({
      added: 0,
      items: [],
    });
    expect(await backfillMailbox({ ...range, cursor: first.nextCursor! }, actor)).toMatchObject({
      added: 0,
      items: [],
    });
    const saved = await state();
    expect(saved?.payload).not.toContain('Fixture text');
    session = {
      ...session,
      uidNext: 29,
      content: async () => Buffer.from(headers(28) + 'Message-ID: <1@partner.test>\r\n\r\nRetry'),
    };
    expect(await sync()).toMatchObject({ scanned: 1, added: 0 });
    expect(await list()).toEqual(latest);
  });

  it('handles sparse windows and rejects cursor reuse across ranges, folders, policies and UIDVALIDITY', async () => {
    configure({ includeSent: true });
    session = { ...session, uidNext: 1501, searchRange: vi.fn(async () => []) };
    const first = await backfillMailbox(range, actor);
    expect(first).toMatchObject({ added: 0, scanned: 0, hasMore: true });
    expect(session.searchRange).toHaveBeenCalledWith(
      477,
      1500,
      Date.parse(range.from),
      Date.parse(range.to),
    );
    const next = { ...range, cursor: first.nextCursor! };
    expect(await backfillMailbox(next, actor)).toMatchObject({ hasMore: false, nextCursor: null });
    expect(session.searchRange).toHaveBeenCalledWith(
      1,
      476,
      Date.parse(range.from),
      Date.parse(range.to),
    );
    const invalid = { code: 'INVALID_PARAMS' };
    await expect(
      backfillMailbox({ ...next, to: '2026-03-05T00:00:00Z' }, actor),
    ).rejects.toMatchObject(invalid);
    await expect(backfillMailbox({ ...next, folder: 'sent' }, actor)).rejects.toMatchObject(
      invalid,
    );
    await expect(
      backfillMailbox({ ...next, cursor: '1.' + '0'.repeat(64) }, actor),
    ).rejects.toMatchObject(invalid);
    session = { ...session, uidValidity: 51 };
    await expect(backfillMailbox(next, actor)).rejects.toMatchObject(invalid);
    session = { ...session, uidValidity: 50 };
    configure({ allow: ['another.test'] });
    await expect(backfillMailbox(next, actor)).rejects.toMatchObject(invalid);
    expect(session.searchRange).toHaveBeenCalledTimes(2);
  });

  it('never advances an existing increment on backfill and protects retries after timeout and concurrent sync', async () => {
    await sync();
    session = { ...session, uidNext: 16 };
    const before = await state();
    content.mockRejectedValueOnce(new Error('private detail'));
    await expect(backfillMailbox(range, actor)).rejects.toThrow(/^errorHandler.mail.read.failed$/);
    expect(await state()).toEqual(before);
    expect(await list()).toEqual([]);
    vi.mocked(withImap).mockImplementationOnce(async (_account, _folder, run) => {
      const stale = await run(session);
      await sync();
      return stale;
    });
    await expect(backfillMailbox(range, actor)).rejects.toThrow(
      /^errorHandler.mail.read.conflict$/,
    );
    expect(await list()).toMatchObject([{ uid: 15 }, { uid: 13 }]);
    session = { ...session, uidNext: 17 };
    expect(await backfillMailbox(range, actor)).toMatchObject({ added: 1, items: [{ uid: 16 }] });
    expect(JSON.parse((await state())!.payload).lastUid).toBe(15);
    expect(await sync()).toMatchObject({ scanned: 1, added: 0 });
    expect(await list()).toMatchObject([{ uid: 16 }, { uid: 15 }, { uid: 13 }]);
  });

  it('rejects invalid time ranges, policy overrides and missing grants before mailbox I/O', async () => {
    for (const extra of [
      { from: range.to },
      { to: '2026-01-01T00:00:00Z' },
      { from: '2026-02-30T00:00:00Z' },
      { from: '2026-02-01T24:00:00Z' },
      { from: '2026-02-01T00:00:00+16:00' },
    ]) {
      await expect(backfillMailbox({ ...range, ...extra }, actor)).rejects.toMatchObject({
        code: 'INVALID_PARAMS',
      });
    }
    for (const extra of [
      { from: undefined },
      { to: '2026-03-01' },
      { from: '2026-02-01T00:00:00' },
      { allow: ['other.test'] },
      { deny: [] },
      { cursor: '1' },
    ]) {
      expect(await (await post('/backfill', { ...range, ...extra })).json()).toMatchObject({
        ok: false,
        code: 'VALIDATION_FAILED',
      });
    }
    await expect(backfillMailbox({ ...range, folder: 'sent' }, actor)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await expect(backfillMailbox(range, { ...actor, userId: 8 })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await db.run(sql`UPDATE system_permission SET is_enabled=0`);
    await expect(backfillMailbox(range, actor)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    expect(withImap).not.toHaveBeenCalled();
  });

  it('keeps the cursor across credential rotation but rejects stale writes', async () => {
    await sync();
    session = { ...session, uidNext: 14 };
    vi.mocked(withImap).mockImplementationOnce(async (_, _folder, run) => {
      const result = await run(session);
      await db.run(sql`UPDATE mail_account SET password='rotated', update_time_utc=10`);
      return result;
    });
    await expect(sync()).rejects.toThrow(/^errorHandler.mail.read.conflict$/);
    expect(await sync()).toMatchObject({ status: 'synced', scanned: 3, added: 1 });
    await db.run(sql`UPDATE mail_account SET nickname='Renamed', update_time_utc=11`);
    expect(await list()).toMatchObject([{ uid: 13 }]);
  });

  it('keeps cursor atomic on errors, retries once requested, resets after validity and filter changes', async () => {
    await sync();
    const before = await state();
    session = { ...session, uidNext: 15 };
    content
      .mockImplementationOnce(async () => Buffer.from(headers(13) + '\r\nFirst'))
      .mockRejectedValueOnce(new Error('sensitive content'));
    await expect(sync()).rejects.toThrow(/^errorHandler.mail.read.failed$/);
    expect(await state()).toEqual(before);
    expect(await sync()).toMatchObject({ added: 1 });
    configure({ allow: ['new.test'] });
    expect(await list()).toEqual([]);
    expect(await sync()).toMatchObject({ status: 'reset' });
    session = { ...session, uidValidity: 60, uidNext: 3 };
    expect(await sync()).toMatchObject({ status: 'reset' });
    expect(await list()).toEqual([]);
  });

  it('rejects token, reader, tenant, account, domain, permission and sent-folder mismatches before I/O', async () => {
    const denied = { code: 'PERMISSION_DENIED' };
    await expect(
      syncMailbox(req, { userId: 4, principal: { kind: 'api_token', tokenId: 4 } }),
    ).rejects.toMatchObject(denied);
    await expect(
      syncMailbox(req, { userId: 5, principal: { kind: 'user', userId: 5 } }),
    ).rejects.toMatchObject(denied);
    await expect(syncMailbox({ ...req, folder: 'sent' }, actor)).rejects.toMatchObject(denied);
    await expect(syncMailbox({ ...req, accountId: 8 }, actor)).rejects.toMatchObject(denied);
    for (const extra of [
      { tenantId: 8 },
      { tenantId: null },
      { mailAddress: 'other@fiction.test' },
    ]) {
      configure(extra);
      await expect(sync()).rejects.toMatchObject(denied);
    }
    configure();
    await db.run(sql`UPDATE mail_account SET host='untrusted.test'`);
    await expect(sync()).rejects.toMatchObject(denied);
    await db.run(sql`UPDATE mail_account SET host='smtp.qiye.aliyun.com'`);
    await db.run(sql`UPDATE system_permission SET is_enabled=0`);
    await expect(list()).rejects.toMatchObject(denied);
    await expect(sync()).rejects.toMatchObject(denied);
    expect(withImap).not.toHaveBeenCalled();
  });

  it('defaults to no schedule, alternates opt-in folders, rechecks membership at commit and on the next tick', async () => {
    await runScheduledMailRead();
    expect(withImap).not.toHaveBeenCalled();
    configure({ scheduled: true, includeSent: true });
    const time = vi.spyOn(Date, 'now').mockReturnValue(60_000);
    await runScheduledMailRead();
    expect(withImap).toHaveBeenCalledWith(
      expect.objectContaining({ host: 'imap.qiye.aliyun.com' }),
      'sent',
      expect.any(Function),
    );
    time.mockReturnValue(120_000);
    await runScheduledMailRead();
    expect(await state()).not.toBeNull();
    const sent = { ...req, folder: 'sent' } as const;
    const row = envelope(config.mailAddress, 'one@partner.test');
    session = {
      ...session,
      uidNext: 12,
      participants: async () => Buffer.from(row + '\r\n'),
      headers: async () => Buffer.from(row + '\r\n'),
      content: async () => Buffer.from(row + '\r\nSent text'),
    };
    expect(await syncMailbox(sent, actor)).toMatchObject({ added: 1 });
    expect(await listPreviews(sent, actor)).toMatchObject([
      { peer: 'one@partner.test', snippet: 'Sent text' },
    ]);
    expect(await list()).toEqual([]);
    const previous = await state();
    vi.mocked(withImap).mockImplementationOnce(async (_, _folder, run) => {
      const batch = await run(session);
      await db.run(sql`UPDATE enterprise_tenant_member SET is_enabled=0`);
      return batch;
    });
    await expect(sync()).rejects.toThrow(/^errorHandler.mail.read.conflict$/);
    expect(await state()).toEqual(previous);
    await expect(runScheduledMailRead()).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await expect(listPreviews(sent, actor)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('checks HTTP permission and rejects client-supplied scope, upstream, filter or password', async () => {
    actor.isSuperAdmin = false;
    expect(await (await post('/verify')).json()).toMatchObject({
      ok: false,
      code: 'PERMISSION_DENIED',
    });
    actor.isSuperAdmin = true;
    for (const field of ['tenantId', 'userId', 'host', 'password', 'allow']) {
      expect(await (await post('/sync', { ...req, [field]: 1 })).json()).toMatchObject({
        ok: false,
        code: 'VALIDATION_FAILED',
      });
    }
    expect(withImap).not.toHaveBeenCalled();
    expect(await (await post('/verify')).json()).toMatchObject({ ok: true, data: true });
    expect(await (await post('/sync')).json()).toMatchObject({
      ok: true,
      data: { status: 'initialized' },
    });
  });
});
