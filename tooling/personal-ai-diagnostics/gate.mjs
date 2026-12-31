import { DatabaseSync } from 'node:sqlite';
import { once } from 'node:events';
import { lstatSync } from 'node:fs';
import { resolve } from 'node:path';
import { GateError, validate, validId } from './protocol.mjs';
import { initialState, dispatch } from './scheduler.mjs';

// One private test directory per scenario. The write lock covers selection, reservation and settlement.
const file = resolve('gate-p3.sqlite');
function connect() {
  const entry = lstatSync(file, { throwIfNoEntry: false });
  if (entry && (!entry.isFile() || entry.nlink !== 1)) throw new GateError('INVALID_STORAGE');
  const db = new DatabaseSync(file, { timeout: 10000 });
  db.exec(
    'PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS simulation(id INTEGER PRIMARY KEY CHECK (id=1), snapshot TEXT NOT NULL)',
  );
  return db;
}
function run(db, r) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db.prepare('SELECT snapshot FROM simulation WHERE id=1').get();
    const state = row ? JSON.parse(row.snapshot) : initialState();
    if (state.version !== 1) throw new GateError('INVALID_STORAGE');
    const result = dispatch(state, r);
    const snapshot = JSON.stringify(state);
    if (snapshot !== row?.snapshot)
      db.prepare(
        'INSERT INTO simulation VALUES(1,?) ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot',
      ).run(snapshot);
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
let db;
function reply(line) {
  let id = null;
  try {
    const r = JSON.parse(line);
    if (validId(r?.id)) id = r.id;
    validate(r);
    db ??= connect();
    return { id, ok: true, result: run(db, r) };
  } catch (error) {
    const code =
      error instanceof GateError
        ? error.message
        : error instanceof SyntaxError
          ? 'INVALID_REQUEST'
          : 'STORAGE_ERROR';
    return { id, ok: false, error: code };
  }
}
async function send(line) {
  const response = line === null ? { id: null, ok: false, error: 'LINE_TOO_LONG' } : reply(line);
  if (!process.stdout.write(JSON.stringify(response) + '\n')) await once(process.stdout, 'drain');
}

// Discard an oversized frame up to the next newline, keeping the stream usable.
const maximum = 65536;
let pending = '';
process.stdin.setEncoding('utf8');
try {
  for await (const chunk of process.stdin) {
    const parts = chunk.split('\n');
    for (let i = 0; i < parts.length; i++) {
      if (pending !== null) {
        pending += parts[i];
        if (Buffer.byteLength(pending) > maximum) pending = null;
      }
      if (i !== parts.length - 1) {
        await send(pending);
        pending = '';
      }
    }
  }
  if (pending !== '') await send(pending);
} finally {
  db?.close();
}
