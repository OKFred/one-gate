import { createClient } from '@libsql/client';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import accountSql from '@hodor/core/db/sql/admin/mail_account.sql?raw';
import { migrateMailRead } from '../../apps/api/scripts/migrate-mail-read';
import { generateMailReadArtifacts } from '../../tooling/backend/generate-mail-read';

it('keeps the generated mail state table, contracts and both migrations consistent', () => {
  for (const [file, generated] of generateMailReadArtifacts()) {
    expect(readFileSync(new URL('../../' + file, import.meta.url), 'utf8')).toBe(generated);
  }
}, 30_000);

it('rolls back a missing account schema, preserves prior data and rejects subsequent drift', async () => {
  // libSQL opens a new connection after each transaction.
  const client = createClient({ url: 'file::memory:?cache=shared' });
  try {
    await expect(migrateMailRead(client)).rejects.toThrow();
    await client.executeMultiple(accountSql);
    await client.execute(
      "INSERT INTO mail_account(mail_address,password,nickname,host,port,is_enabled,scope,creator_id) VALUES('mail@example.test','synthetic','Reader','smtp.example.test',465,1,'sys',1)",
    );
    await expect(migrateMailRead(client)).resolves.toBe('applied');
    await client.execute("INSERT INTO mail_read_state VALUES(1,'inbox',1,'{}')");
    await client.execute(
      "INSERT INTO mail_read_message VALUES(1,'inbox',4294967295,'original','{}')",
    );
    await client.execute(
      "INSERT INTO mail_read_message VALUES(1,'sent',4294967295,'original','{}')",
    );
    for (const uid of [0, -1, 1.5, 4294967296]) {
      await expect(
        client.execute({
          sql: "INSERT INTO mail_read_message VALUES(1,'inbox',?,'invalid','{}')",
          args: [uid],
        }),
      ).rejects.toThrow();
    }
    await expect(migrateMailRead(client)).resolves.toBe('already_applied');
    expect((await client.execute('SELECT version FROM mail_read_state')).rows[0].version).toBe(1);
    expect(
      (await client.execute('SELECT count(*) AS total FROM mail_read_message')).rows[0].total,
    ).toBe(2);
    await client.execute('ALTER TABLE mail_read_state ADD COLUMN unsupported TEXT');
    await expect(migrateMailRead(client)).rejects.toThrow();
  } finally {
    client.close();
  }
});
