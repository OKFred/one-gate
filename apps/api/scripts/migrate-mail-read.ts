import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createClient, type Client } from '@libsql/client';

const migrationId = '0025_mail_read_state';
const migration = readFileSync(
  new URL('../d1-migrations/0025_mail_read_state.sql', import.meta.url),
  'utf8',
);
const contract = readFileSync(
  new URL('../d1-contract/mail-read-state.sql', import.meta.url),
  'utf8',
);
const checksum = createHash('sha256').update(migration).update(contract).digest('hex');

/** Preserve the migration ledger and refuse to adopt a pre-existing unmarked table. */
export async function migrateMailRead(client: Client): Promise<'applied' | 'already_applied'> {
  const tx = await client.transaction('write');
  try {
    await tx.execute(
      'CREATE TABLE IF NOT EXISTS _node_server_migrations (id TEXT PRIMARY KEY NOT NULL, checksum TEXT NOT NULL, applied_time_utc INTEGER NOT NULL)',
    );
    const [prior] = (
      await tx.execute({
        sql: 'SELECT checksum FROM _node_server_migrations WHERE id=?',
        args: [migrationId],
      })
    ).rows;
    if (prior) {
      if (prior.checksum !== checksum) throw new Error('Mail read migration checksum mismatch');
      await tx.executeMultiple(contract);
    } else {
      const existing = await tx.execute(
        "SELECT name FROM sqlite_master WHERE name IN ('mail_read_state','mail_read_message','mail_read_message_key')",
      );
      if (existing.rows.length) throw new Error('Mail read state exists without a marker');
      await tx.executeMultiple(migration);
      await tx.execute({
        sql: 'INSERT INTO _node_server_migrations(id,checksum,applied_time_utc) VALUES (?,?,?)',
        args: [migrationId, checksum, Date.now()],
      });
    }
    await tx.commit();
    return prior ? 'already_applied' : 'applied';
  } catch (error: unknown) {
    await tx.rollback();
    throw error;
  } finally {
    tx.close();
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const file = args[0]?.replace(/^--database=/, '');
  if (
    args.length !== 1 ||
    !args[0].startsWith('--database=') ||
    !file ||
    !isAbsolute(file) ||
    /^[\\/]{2}/.test(file) ||
    /^[a-z][a-z0-9+.-]*:\/\//i.test(file) ||
    !statSync(file).isFile()
  )
    throw new Error('Use --database=<absolute path to an existing local SQLite file>');
  const client = createClient({ url: pathToFileURL(file).href });
  try {
    console.log(await migrateMailRead(client));
  } finally {
    client.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  void main().catch(() => {
    console.error('Mail read migration failed. Inspect the database before resuming writes.');
    process.exitCode = 1;
  });
