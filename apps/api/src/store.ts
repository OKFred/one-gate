import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import type { Route } from '../../../packages/contracts/catalog.ts';

export const digest = (s: string) => createHash('sha256').update(s).digest('hex');
export const randomKey = () => randomBytes(32).toString('base64url');
export const matches = (value: string, hash: string) =>
  timingSafeEqual(Buffer.from(digest(value)), Buffer.from(hash));
export const lifetime = 300;

export class Failure extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const schema = `
CREATE SCHEMA IF NOT EXISTS one_gate_gateway;
CREATE TABLE IF NOT EXISTS installations (
  singleton boolean PRIMARY KEY CHECK(singleton), project text NOT NULL, revision text NOT NULL
);
CREATE TABLE IF NOT EXISTS applications(
  id text PRIMARY KEY, name text NOT NULL UNIQUE, enabled boolean NOT NULL,
  secret_hash text NOT NULL, grants jsonb NOT NULL, version int NOT NULL, created_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS access_tokens(
  digest text PRIMARY KEY, app_id text REFERENCES applications NOT NULL, version int NOT NULL,
  scopes text[] NOT NULL, expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS client_tokens ON access_tokens(app_id);
CREATE INDEX IF NOT EXISTS expiry ON access_tokens(expires_at);
CREATE TABLE IF NOT EXISTS sessions(digest text PRIMARY KEY, authority text NOT NULL, expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS login_attempts(
  authority text PRIMARY KEY, last_step bigint NOT NULL, misses int NOT NULL, retry_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS audit(
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, actor text NOT NULL, action text NOT NULL,
  app_id text NOT NULL, version int NOT NULL, occurred_at timestamptz NOT NULL
);`;
type Client = {
  id: string;
  name: string;
  version: number;
  enabled: boolean;
  grants: Record<string, string>;
  createdAt: Date;
};
type Stored = Client & { secret_hash: string };
export interface Edit {
  name: string;
  scopes: string[];
  enabled: boolean;
}
export type Tx = PoolClient;

export async function openStore(
  databaseUrl: string,
  project: string,
  routes: Route[],
  authority: string,
) {
  const pool = new Pool({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 5000,
    statement_timeout: 5000,
    max: 10,
  });
  pool.on('error', () => console.error('gateway.pool_error'));
  const catalog = new Map(routes.map((r) => [r.id, digest(JSON.stringify([r.method, r.url]))]));
  const revision = digest(JSON.stringify([authority, [...catalog].sort()]));
  async function transact<T>(work: (db: Tx) => Promise<T>, initial = false): Promise<T> {
    const db = await pool.connect();
    try {
      await db.query('BEGIN; SET LOCAL search_path = one_gate_gateway, pg_catalog');
      if (!initial) {
        const live = await db.query('SELECT 1 FROM installations WHERE revision=$1 FOR SHARE', [
          revision,
        ]);
        if (!live.rowCount) throw new Failure(503, 'configuration_changed');
      }
      const result = await work(db);
      await db.query('COMMIT');
      return result;
    } catch (error) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      db.release();
    }
  }
  try {
    await transact(async (db) => {
      await db.query('SELECT pg_advisory_xact_lock(986240157)');
      await db.query(schema);
      const installed = await db.query<{ project: string; revision: string }>(
        'SELECT project,revision FROM installations FOR UPDATE',
      );
      if (!installed.rowCount) {
        await db.query('INSERT INTO installations VALUES(true,$1,$2)', [project, revision]);
        return;
      }
      if (installed.rows[0].project !== project)
        throw new Error('Dedicated project database required');
      if (installed.rows[0].revision === revision) return;
      // Revoking the old grant on any change of target prevents it from reviving after a rollback.
      const result = await db.query<Client>('SELECT id,grants FROM applications');
      for (const app of result.rows) {
        const keep = Object.entries(app.grants).filter(([id, hash]) => catalog.get(id) === hash);
        if (keep.length === Object.keys(app.grants).length) continue;
        await db.query('UPDATE applications SET grants=$2,version=version+1 WHERE id=$1', [
          app.id,
          Object.fromEntries(keep),
        ]);
        await db.query(
          "INSERT INTO audit(actor,action,app_id,version,occurred_at) SELECT 'system','catalog',id,version,now() FROM applications WHERE id=$1",
          [app.id],
        );
      }
      await db.query('DELETE FROM access_tokens');
      await db.query('DELETE FROM sessions');
      await db.query('UPDATE installations SET revision=$1', [revision]);
    }, true);
  } catch (e) {
    await pool.end();
    throw e;
  }

  function policy(scopes: string[]) {
    if (scopes.some((s) => !catalog.has(s))) throw new Failure(400, 'invalid_scope');
    return Object.fromEntries(scopes.map((id) => [id, catalog.get(id)]));
  }
  async function list(db: Tx) {
    const { rows } = await db.query<Client>(
      'SELECT id,name,created_at AS "createdAt",grants,enabled,version FROM applications ORDER BY created_at DESC,id',
    );
    return rows.map(({ grants, ...app }) => ({ ...app, scopes: Object.keys(grants) }));
  }
  async function change(
    db: Tx,
    action: 'create' | 'update' | 'rotate',
    id: string,
    version: number,
    edit?: Edit,
  ) {
    const secret = action === 'update' ? undefined : randomKey();
    if (action === 'create' && edit && secret) {
      await db.query('INSERT INTO applications VALUES($1,$2,true,$3,$4,1,now())', [
        id,
        edit.name,
        digest(secret),
        policy(edit.scopes),
      ]);
    } else {
      const updated = edit
        ? await db.query(
            'UPDATE applications SET name=$3,enabled=$4,grants=$5,version=version+1 WHERE id=$1 AND version=$2',
            [id, version, edit.name, edit.enabled, policy(edit.scopes)],
          )
        : await db.query(
            'UPDATE applications SET secret_hash=$3,version=version+1 WHERE id=$1 AND version=$2',
            [id, version, digest(secret!)],
          );
      if (!updated.rowCount) throw new Failure(409, 'version_conflict');
      await db.query('DELETE FROM access_tokens WHERE app_id=$1', [id]);
    }
    await db.query(
      "INSERT INTO audit(actor,action,app_id,version,occurred_at) VALUES('admin',$1,$2,$3,now())",
      [action, id, version + 1],
    );
    return secret ? { id, secret } : { ok: true };
  }

  async function issue(id: string, secret: string, requested?: string[]) {
    return transact(async (db) => {
      const {
        rows: [app],
      } = await db.query<Stored>(
        'SELECT grants,enabled,version,secret_hash FROM applications WHERE id=$1 FOR SHARE',
        [id],
      );
      if (!matches(secret, app?.secret_hash ?? digest('')) || !app?.enabled)
        return 'invalid_client' as const;
      const scopes = requested ?? Object.keys(app.grants);
      if (!scopes.length || scopes.some((s) => !catalog.has(s) || app.grants[s] !== catalog.get(s)))
        return 'invalid_scope' as const;
      const token = randomKey();
      await db.query('DELETE FROM access_tokens WHERE expires_at<=now()');
      await db.query("INSERT INTO access_tokens VALUES($1,$2,$3,$4,now()+$5*interval '1 second')", [
        digest(token),
        id,
        app.version,
        scopes,
        lifetime,
      ]);
      return { token, scopes };
    });
  }
  async function authorize(token: string, scope: string) {
    return transact(async (db) => {
      const {
        rows: [row],
      } = await db.query<{ id: string; scopes: string[]; grants: Record<string, string> }>(
        `
        SELECT a.id,t.scopes,a.grants FROM access_tokens t JOIN applications a ON a.id=t.app_id
        WHERE t.digest=$1 AND t.expires_at>now() AND a.enabled AND a.version=t.version`,
        [digest(token)],
      );
      if (!row) throw new Failure(401, 'invalid_token');
      if (
        !catalog.has(scope) ||
        !row.scopes.includes(scope) ||
        row.grants[scope] !== catalog.get(scope)
      )
        throw new Failure(403, 'insufficient_scope');
      return row.id;
    });
  }
  return { transact, list, change, issue, authorize, close: () => pool.end() };
}
export type Store = Awaited<ReturnType<typeof openStore>>;
