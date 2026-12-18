import { env, reset } from 'cloudflare:test';
import { expect, it } from 'vitest';
import accountSql from '@hodor/core/db/sql/admin/mail_account.sql?raw';
import migration from '../../apps/api/d1-migrations/0025_mail_read_state.sql?raw';
import contract from '../../apps/api/d1-contract/mail-read-state.sql?raw';
import worker from '../../apps/api/d1-contract/worker-schema.sql?raw';
import { sqlStatements } from '../support/fixtures/enterprise-assets-migration';

async function execute(source: string) {
  await env.DB.batch(sqlStatements(source).map((statement) => env.DB.prepare(statement)));
}

it('checks the D1 mail read migration against its owner table and rejects trigger drift', async () => {
  await reset();
  expect(worker).toContain(contract);
  await expect(execute(migration)).rejects.toThrow();
  expect(
    await env.DB.prepare("SELECT name FROM sqlite_master WHERE name='mail_read_state'").first(),
  ).toBeNull();
  await execute(accountSql);
  await execute(migration);
  await execute(migration);
  await env.DB.prepare(
    'CREATE TRIGGER extra AFTER INSERT ON mail_read_state BEGIN SELECT 1; END;',
  ).run();
  await expect(execute(contract)).rejects.toThrow();
});

it('enforces account and folder scoped uniqueness and checks the D1 deduplication index', async () => {
  await reset();
  await execute(accountSql);
  await execute(migration);
  await execute(`
    INSERT INTO mail_account(mail_address,password,nickname,host,port,is_enabled,scope,creator_id)
    VALUES ('a@example.test','synthetic','A','smtp.example.test',465,1,'sys',1),
           ('b@example.test','synthetic','B','smtp.example.test',465,1,'sys',1);
    INSERT INTO mail_read_message VALUES (1,'inbox',1,'k','{}'), (1,'sent',1,'k','{}'), (2,'inbox',1,'k','{}');
  `);
  await expect(
    execute("INSERT INTO mail_read_message VALUES(1,'inbox',2,'k','{}')"),
  ).rejects.toThrow();
  await expect(
    execute("INSERT INTO mail_read_message VALUES(1,'inbox',1,'other','{}')"),
  ).rejects.toThrow();
  await execute('DELETE FROM mail_account WHERE id=1');
  expect((await env.DB.prepare('SELECT account_id FROM mail_read_message').all()).results).toEqual([
    { account_id: 2 },
  ]);
  await execute('DROP INDEX mail_read_message_key');
  await expect(execute(contract)).rejects.toThrow();
});
