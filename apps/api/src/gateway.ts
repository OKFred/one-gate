import { readFile } from 'node:fs/promises';
import { catalog, checkOrigin, type Route } from '../../../packages/contracts/catalog.ts';
import { openStore, Failure, digest, lifetime } from './store.ts';
import { administer } from './admin.ts';
import { forward, PayloadTooLargeError, readLimited } from './forward.ts';
import { oauthError, parseGrant, readBearer, tokenResponse } from './oauth.ts';

export interface Config {
  databaseUrl: string;
  project: string;
  adminKey: string;
  totpSecret: string;
  origin: string;
  routes: Route[];
}

async function asset(path: string) {
  const file = path === '/' ? 'index.html' : path.slice(1);
  if (path !== '/' && path !== '/gate.svg' && !/^\/assets\/[a-zA-Z0-9_.-]+\.(js|css)$/.test(path))
    throw new Failure(404, 'not_found');
  const mime =
    file === 'gate.svg'
      ? 'image/svg+xml'
      : file.endsWith('.html')
        ? 'text/html'
        : file.endsWith('.css')
          ? 'text/css'
          : 'text/javascript';
  try {
    const data = await readFile(new URL('../../../dist/admin/' + file, import.meta.url));
    return new Response(data, { headers: { 'Content-Type': mime + '; charset=utf-8' } });
  } catch {
    throw new Failure(404, 'not_found');
  }
}

function fault(error: unknown) {
  if (error instanceof Failure) {
    const headers = new Headers();
    if (error.message === 'invalid_token' || error.message === 'insufficient_scope')
      headers.set('WWW-Authenticate', `Bearer error="${error.message}"`);
    return Response.json({ error: error.message }, { status: error.status, headers });
  }
  if (error instanceof PayloadTooLargeError)
    return Response.json({ error: 'payload_too_large' }, { status: 413 });
  if (error instanceof SyntaxError || error instanceof URIError)
    return Response.json({ error: 'invalid_request' }, { status: 400 });
  if (error instanceof Error && 'code' in error && error.code === '23505')
    return Response.json({ error: 'name_conflict' }, { status: 409 });
  return Response.json({ error: 'unavailable' }, { status: 503 });
}
export async function createGateway(input: Config) {
  const { project, routes } = catalog({
    project: input.project,
    routes: input.routes,
  });
  const origin = checkOrigin(input.origin);
  if (!/^[\w-]{43,128}$/.test(input.adminKey) || !/^[A-Z2-7]{32}$/.test(input.totpSecret))
    throw new Error('Invalid administrator configuration');
  if (
    !input.databaseUrl ||
    !['postgres:', 'postgresql:'].includes(new URL(input.databaseUrl).protocol)
  )
    throw new Error('Dedicated PostgreSQL URL required');
  const authority = digest(JSON.stringify([origin, input.adminKey, input.totpSecret]));
  const config = {
    ...input,
    authority,
    cookieName: 'gate_console_' + digest(JSON.stringify([project, origin])).slice(0, 24),
  };
  const store = await openStore(input.databaseUrl, project, routes, authority);
  const publicState = {
    project,
    routes: routes.map(({ id, name, method }) => ({ id, name, method })),
  };
  const routeById = new Map(routes.map((r) => [r.id, r]));
  async function dispatch(req: Request): Promise<Response> {
    const { pathname, search } = new URL(req.url);
    if (search) throw new Failure(400, 'invalid_request');
    if (req.method === 'GET' && pathname === '/healthCheck') return Response.json({ ok: true });
    if (req.method === 'GET' && pathname === '/readyz') {
      await store.transact(async () => undefined);
      return Response.json({ ok: true, project });
    }
    if (req.method === 'GET' && pathname === '/.well-known/oauth-authorization-server') {
      return Response.json({
        issuer: origin,
        token_endpoint: origin + '/oauth/token',
        grant_types_supported: ['client_credentials'],
        response_types_supported: [],
        token_endpoint_auth_methods_supported: ['client_secret_basic'],
      });
    }
    if (req.method === 'POST' && pathname === '/oauth/token') {
      const grant = parseGrant(
        req.headers.get('authorization'),
        req.headers.get('content-type'),
        await readLimited(req, 65536),
      );
      if (grant instanceof Response) return grant;
      if (!/^[\w-]{43}$/.test(grant.id) || !/^[\w-]{43}$/.test(grant.secret))
        return oauthError('invalid_client');
      const result = await store.issue(grant.id, grant.secret, grant.scopes);
      return typeof result === 'string'
        ? oauthError(result)
        : tokenResponse(result.token, result.scopes, lifetime);
    }
    if (req.method === 'POST' && pathname.startsWith('/admin/')) {
      return administer(req, pathname.slice(7), config, store, publicState);
    }
    if (pathname.startsWith('/gateway/')) {
      const token = readBearer(req.headers.get('authorization'));
      if (!token) throw new Failure(401, 'invalid_token');
      const route = routeById.get(pathname.slice(9));
      if (!route) throw new Failure(404, 'not_found');
      if (route.method !== req.method) throw new Failure(405, 'method_not_allowed');
      return forward(req, route, () => store.authorize(token, route.id));
    }
    if (req.method === 'GET') return asset(pathname);
    throw new Failure(404, 'not_found');
  }
  return {
    async fetch(request: Request) {
      const response = await dispatch(request).catch(fault);
      response.headers.set('Cache-Control', 'no-store');
      response.headers.set('X-Content-Type-Options', 'nosniff');
      response.headers.set('Referrer-Policy', 'no-referrer');
      response.headers.set(
        'Content-Security-Policy',
        "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
      );
      return response;
    },
    close: store.close,
  };
}
