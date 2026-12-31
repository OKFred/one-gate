import { TOTP } from 'otpauth';
import { object, label } from '../../../packages/contracts/catalog.ts';
import { digest, matches, randomKey, Failure, type Store, type Tx } from './store.ts';
import { readLimited, isJson } from './forward.ts';

type Admin = {
  cookieName: string;
  adminKey: string;
  totpSecret: string;
  origin: string;
  authority: string;
};
async function login(db: Tx, config: Admin, body: Record<string, unknown>) {
  const { authority, adminKey, totpSecret } = config;
  const deny = () => Response.json({ error: 'invalid_credentials' }, { status: 401 });
  if (typeof body.key !== 'string' || !matches(body.key, digest(adminKey))) return deny();
  // Serialize challenges in PostgreSQL so the same code cannot authenticate twice on different hosts.
  await db.query('INSERT INTO login_attempts VALUES($1,-1,0,now()) ON CONFLICT DO NOTHING', [
    authority,
  ]);
  const {
    rows: [attempt],
  } = await db.query<{ last_step: string; blocked: boolean }>(
    'SELECT last_step,retry_at>now() AS blocked FROM login_attempts WHERE authority=$1 FOR UPDATE',
    [authority],
  );
  if (attempt.blocked) return Response.json({ error: 'rate_limited' }, { status: 429 });
  const timestamp = Date.now();
  const delta =
    typeof body.code === 'string' && /^\d{6}$/.test(body.code)
      ? new TOTP({ secret: totpSecret }).validate({ token: body.code, window: 1, timestamp })
      : null;
  const step = Math.floor(timestamp / 30000) + (delta ?? 0);
  if (delta === null || step <= Number(attempt.last_step)) {
    await db.query(
      "UPDATE login_attempts SET misses=(misses+1)%5,retry_at=CASE WHEN misses>=4 THEN now()+interval '60 seconds' ELSE now() END WHERE authority=$1",
      [authority],
    );
    return deny();
  }
  await db.query('UPDATE login_attempts SET last_step=$2,misses=0 WHERE authority=$1', [
    authority,
    step,
  ]);
  const session = randomKey();
  await db.query('DELETE FROM sessions WHERE expires_at<=now()');
  await db.query("INSERT INTO sessions VALUES($1,$2,now()+interval '30 minutes')", [
    digest(session),
    authority,
  ]);
  return cookie(session, config);
}
function cookie(value: string, { origin, cookieName }: Admin) {
  const secure = origin.startsWith('https:') ? '; Secure' : '';
  return Response.json(
    { ok: true },
    {
      headers: {
        'Set-Cookie': `${cookieName}=${value}; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=${value ? 1800 : 0}${secure}`,
      },
    },
  );
}
export async function administer(
  req: Request,
  action: string,
  config: Admin,
  store: Store,
  projectState: object,
) {
  if (req.headers.get('origin') !== config.origin || req.headers.get('x-one-gate') !== 'console')
    throw new Failure(403, 'invalid_origin');
  if (!isJson(req.headers)) throw new Failure(415, 'invalid_media_type');
  const body: unknown = JSON.parse(await readLimited(req, 65536));
  if (!object(body)) throw new Failure(400, 'invalid_request');
  return store.transact(async (db) => {
    if (action === 'login') return login(db, config, body);
    const prefix = config.cookieName + '=';
    const raw = req.headers
      .get('cookie')
      ?.split(';')
      .map((entry) => entry.trim())
      .find((entry) => entry.startsWith(prefix))
      ?.slice(prefix.length);
    if (!raw) throw new Failure(401, 'unauthorized');
    const hash = digest(raw);
    const valid = await db.query(
      'SELECT 1 FROM sessions WHERE digest=$1 AND authority=$2 AND expires_at>now() FOR SHARE',
      [hash, config.authority],
    );
    if (!valid.rowCount) throw new Failure(401, 'unauthorized');
    if (action === 'logout') {
      await db.query('DELETE FROM sessions WHERE digest=$1', [hash]);
      return cookie('', config);
    }
    if (action === 'state') return Response.json({ ...projectState, apps: await store.list(db) });
    const { name, scopes, enabled } = body;
    const id = action === 'create' ? randomKey() : body.id;
    const version = action === 'create' ? 0 : body.version;
    if (
      typeof id !== 'string' ||
      typeof version !== 'number' ||
      !Number.isSafeInteger(version) ||
      version < 0 ||
      version >= 2147483647
    )
      throw new Failure(400, 'invalid_request');
    if (action === 'rotate') return Response.json(await store.change(db, action, id, version));
    if (action !== 'create' && action !== 'update') throw new Failure(404, 'not_found');
    if (
      !label(name) ||
      !Array.isArray(scopes) ||
      scopes.length > 512 ||
      scopes.some((s) => typeof s !== 'string') ||
      new Set(scopes).size !== scopes.length ||
      (action === 'update' && typeof enabled !== 'boolean')
    )
      throw new Failure(400, 'invalid_request');
    return Response.json(
      await store.change(db, action, id, version, { name, scopes, enabled: enabled === true }),
    );
  });
}
