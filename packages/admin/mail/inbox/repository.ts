import { sql, type SQL } from 'drizzle-orm';
import db from '@hodor/core/db/index';
import { isPostgresBackend, withPostgresTransaction } from '@hodor/core/db/postgresql/runtime';
import type { Entry, Snapshot } from './batch';
import type { Preview } from './model';
import { mailReadMessageTable, mailReadStateTable } from './state/model';

type State = typeof mailReadStateTable.$inferSelect;
type Folder = State['folder'];
type UidRow = { uid: number | string };

// Drizzle errors can include bound parameters. JSON parser diagnostics can also include content.
function storageFailure() {
  return new Error('Mail read state storage failed');
}

async function query<Row extends Record<string, unknown>>(statement: SQL, write = false) {
  try {
    if (isPostgresBackend()) {
      return await withPostgresTransaction(
        async (database) => (await database.execute<Row>(statement)).rows,
        { write },
      );
    }
    return await db.all<Row>(statement);
  } catch {
    throw storageFailure();
  }
}

export async function loadState(
  accountId: number,
  folder: Folder,
  guard: SQL = sql`TRUE`,
): Promise<Pick<State, 'version' | 'payload'> | null> {
  const [state] = await query<{ version: number | string; payload: string }>(sql`
    SELECT version, payload FROM ${mailReadStateTable}
    WHERE account_id = ${accountId} AND folder = ${folder} AND (${guard})
  `);
  return state ? { version: Number(state.version), payload: state.payload } : null;
}

function stateChange(
  accountId: number,
  folder: Folder,
  expectedVersion: number,
  payload: string,
  guard: SQL,
) {
  const initial = sql`SELECT ${accountId}, ${folder}, 1, ${payload} WHERE (${guard})`;
  const current = sql`account_id = ${accountId} AND folder = ${folder}
    AND version = ${expectedVersion} AND (${guard})`;
  return {
    statement:
      expectedVersion === 0
        ? sql`INSERT INTO ${mailReadStateTable} (account_id, folder, version, payload)
          ${initial} ON CONFLICT (account_id, folder) DO NOTHING RETURNING version`
        : sql`UPDATE ${mailReadStateTable} SET version = version + 1, payload = ${payload}
          WHERE ${current} RETURNING version`,
    // Parameterized D1 batch items need a prepared statement from the query builder.
    sqlite() {
      const result = { version: mailReadStateTable.version };
      return expectedVersion === 0
        ? db.insert(mailReadStateTable).select(initial).onConflictDoNothing().returning(result)
        : db
            .update(mailReadStateTable)
            .set({ version: sql`version + 1`, payload })
            .where(current)
            .returning(result);
    },
  };
}

export async function saveState(
  accountId: number,
  folder: Folder,
  expectedVersion: number,
  payload: string,
  guard: SQL = sql`TRUE`,
): Promise<boolean> {
  const change = stateChange(accountId, folder, expectedVersion, payload, guard);
  return (await query(change.statement, true)).length === 1;
}

function insertedUids(entries: Entry[], rows: UidRow[]) {
  // RETURNING does not guarantee input order.
  const inserted = new Set(rows.map(({ uid }) => Number(uid)));
  return entries.map(({ preview }) => preview.uid).filter((uid) => inserted.delete(uid));
}

/** The cursor and previews move together. A losing writer must discard its entire batch. */
export async function commitBatch(
  accountId: number,
  folder: Folder,
  expectedVersion: number,
  snapshot: Snapshot,
  reset: boolean,
  guard: SQL,
): Promise<number[] | null> {
  try {
    const { entries } = snapshot;
    const payload = JSON.stringify({ ...snapshot, entries: [], commitId: crypto.randomUUID() });
    const change = stateChange(accountId, folder, expectedVersion, payload, guard);
    const scope = sql`account_id = ${accountId} AND folder = ${folder}`;
    if (isPostgresBackend()) {
      return await withPostgresTransaction(
        async (database) => {
          const saved = await database.execute(change.statement);
          if (!saved.rows.length) return null;
          if (reset)
            await database.execute(sql`DELETE FROM ${mailReadMessageTable} WHERE ${scope}`);
          if (!entries.length) return [];
          const values = entries.map(
            ({ messageKey, preview }) =>
              sql`(${accountId}, ${folder}, ${preview.uid}, ${messageKey}, ${JSON.stringify(preview)})`,
          );
          const inserted = await database.execute<UidRow>(sql`
            INSERT INTO ${mailReadMessageTable} (account_id, folder, uid, message_key, payload)
            VALUES ${sql.join(values, sql`, `)} ON CONFLICT DO NOTHING RETURNING uid
          `);
          return insertedUids(entries, inserted.rows);
        },
        { write: true },
      );
    }

    // D1 runs the whole batch even when the CAS affects zero rows. A unique commit ID
    // distinguishes writers that proposed the same cursor and version.
    const won = sql`EXISTS (SELECT 1 FROM ${mailReadStateTable} WHERE ${scope}
      AND version = ${expectedVersion + 1} AND payload = ${payload})`;
    const clear = db
      .delete(mailReadMessageTable)
      .where(reset ? sql`${scope} AND ${won}` : sql`FALSE`);
    const incoming = sql`
      SELECT ${accountId}, ${folder}, json_extract(item.value, '$.preview.uid'),
        json_extract(item.value, '$.messageKey'), json_extract(item.value, '$.preview')
      FROM json_each(${JSON.stringify(entries)}) AS item WHERE ${won} ORDER BY item.key
    `;
    const insert = db
      .insert(mailReadMessageTable)
      .select(incoming)
      .onConflictDoNothing()
      .returning({ uid: mailReadMessageTable.uid });
    const [saved, , inserted] = await db.batch([change.sqlite(), clear, insert]);
    return saved.length ? insertedUids(entries, inserted) : null;
  } catch {
    throw storageFailure();
  }
}

function visibleMessages(accountId: number, folder: Folder, version: number, guard: SQL) {
  return sql`FROM ${mailReadMessageTable} AS m
    INNER JOIN ${mailReadStateTable} AS s ON s.account_id = m.account_id AND s.folder = m.folder
    WHERE m.account_id = ${accountId} AND m.folder = ${folder} AND s.version = ${version} AND (${guard})`;
}

export async function listMessages(
  accountId: number,
  folder: Folder,
  version: number,
  beforeUid: number | undefined,
  guard: SQL,
): Promise<Preview[]> {
  const rows = await query<{ payload: string }>(sql`
    SELECT m.payload ${visibleMessages(accountId, folder, version, guard)}
    ${beforeUid === undefined ? sql`` : sql`AND m.uid < ${beforeUid}`}
    ORDER BY m.uid DESC LIMIT 20
  `);
  try {
    return rows.map(({ payload }) => JSON.parse(payload) as Preview);
  } catch {
    throw storageFailure();
  }
}

export async function knownUids(
  accountId: number,
  folder: Folder,
  version: number,
  uids: number[],
  guard: SQL,
): Promise<Set<number>> {
  if (!uids.length) return new Set();
  if (uids.length > 5) throw storageFailure();
  const requested = sql.join(
    uids.map((uid) => sql`${uid}`),
    sql`, `,
  );
  const rows = await query<UidRow>(sql`
    SELECT m.uid ${visibleMessages(accountId, folder, version, guard)}
    AND m.uid IN (${requested})
  `);
  return new Set(rows.map(({ uid }) => Number(uid)));
}
