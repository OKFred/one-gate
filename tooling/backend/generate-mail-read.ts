import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseGeneratedDdl } from './generate-ddl.js';
import { generatePostgresSql } from './postgresql/generate.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const workerPath = 'apps/api/d1-contract/worker-schema.sql';
const start = '-- mail-read-state-contract-start';
const end = '-- mail-read-state-contract-end';

export function generateMailReadArtifacts(): ReadonlyMap<string, string> {
  const cli = resolve(dirname(createRequire(import.meta.url).resolve('drizzle-kit')), 'bin.cjs');
  const sqlite = execFileSync(
    process.execPath,
    [cli, 'export', '--dialect=sqlite', '--schema=./packages/admin/mail/inbox/state/model.ts'],
    { cwd: root, encoding: 'utf8', timeout: 120_000 },
  );
  const tables = parseGeneratedDdl(sqlite);
  const state = tables.get('mail_read_state');
  const messages = tables.get('mail_read_message');
  if (tables.size !== 2 || !state || !messages || /\bDEFAULT\b/i.test(state + messages))
    throw new Error('Unexpected mail read state DDL');
  const [messageTable, messageIndex, extra] = messages.trim().split(';\n\n');
  if (extra || !messageIndex?.startsWith('CREATE UNIQUE INDEX'))
    throw new Error('Missing mail read message index');
  const definition = (ddl: string) =>
    ddl.trim().replace(' IF NOT EXISTS', '').replace(/;$/, '').replaceAll("'", "''");
  const contract = `-- Generated from the mail read state model.
SELECT json(CASE WHEN EXISTS (SELECT 1 FROM sqlite_master WHERE type='table' AND name='mail_read_state' AND sql='${definition(state)}')
  AND EXISTS (SELECT 1 FROM sqlite_master WHERE type='table' AND name='mail_read_message' AND sql='${definition(messageTable)}')
  AND EXISTS (SELECT 1 FROM sqlite_master WHERE type='index' AND name='mail_read_message_key' AND sql='${definition(messageIndex)}')
  AND EXISTS (SELECT 1 FROM sqlite_master WHERE type='table' AND name='mail_account')
  AND (SELECT count(*) FROM sqlite_master WHERE tbl_name IN ('mail_read_state','mail_read_message') AND type IN ('index','trigger') AND sql IS NOT NULL)=1
  AND NOT EXISTS (SELECT 1 FROM pragma_foreign_key_check('mail_read_state'))
  AND NOT EXISTS (SELECT 1 FROM pragma_foreign_key_check('mail_read_message'))
  THEN '{}' ELSE 'invalid mail read state schema' END) AS mail_read_state_contract;
`;
  const worker = readFileSync(resolve(root, workerPath), 'utf8');
  const block = start + '\n' + contract + end;
  const before = worker.indexOf(start);
  const after = worker.indexOf(end);
  if (
    before < 0 !== after < 0 ||
    after < before ||
    before !== worker.lastIndexOf(start) ||
    after !== worker.lastIndexOf(end)
  )
    throw new Error('Invalid mail read schema markers');
  const postgres = generatePostgresSql()
    .split(';\n')
    .map((statement) => statement.trim())
    .filter((statement) =>
      /^(?:(?:CREATE|ALTER) TABLE "mail_read_(?:state|message)" |CREATE UNIQUE INDEX "mail_read_message_key" ON "mail_read_message" )/.test(
        statement,
      ),
    );
  if (
    postgres.length !== 5 ||
    postgres.filter((sql) => sql.includes('REFERENCES "mail_account"')).length !== 2
  )
    throw new Error('Unexpected PostgreSQL mail read state DDL');
  return new Map([
    ['packages/core/db/sql/admin/mail_read_state.sql', state],
    ['packages/core/db/sql/admin/mail_read_message.sql', messages],
    ['apps/api/d1-contract/mail-read-state.sql', contract],
    ['apps/api/d1-migrations/0025_mail_read_state.sql', state + '\n' + messages + '\n' + contract],
    ['apps/api/postgresql-migrations/0009_mail_read_state.sql', postgres.join(';\n\n') + ';\n'],
    [
      workerPath,
      before < 0
        ? worker.trimEnd() + '\n\n' + block + '\n'
        : worker.slice(0, before) + block + worker.slice(after + end.length),
    ],
  ]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.length > 1 || args.some((arg) => !['--write', '--check'].includes(arg)))
    throw new Error('Use generate-mail-read.ts [--write|--check]');
  const artifacts = generateMailReadArtifacts();
  for (const [file, content] of artifacts) {
    const target = resolve(root, file);
    if (existsSync(target) && readFileSync(target, 'utf8') === content) continue;
    if (args[0] !== '--write') throw new Error('Mail read state schema differs: ' + file);
    if (file.includes('-migrations/') && existsSync(target))
      throw new Error('Numbered mail read state migrations are immutable');
  }
  if (args[0] === '--write')
    for (const [file, content] of artifacts) writeFileSync(resolve(root, file), content, 'utf8');
  console.log('Mail read state DDL and migrations are current');
}
