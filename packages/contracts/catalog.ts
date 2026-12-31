export type Verb = 'GET' | 'POST';
export interface Route {
  id: string;
  name: string;
  method: Verb;
  url: string;
}
export interface Project {
  project: string;
  routes: Route[];
}
export const identifier = /^[a-z][a-z0-9-]{0,23}$/;
export const scopeId = /^[a-z][a-z0-9._-]{0,63}$/;
export function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export function label(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim() === value &&
    value.length >= 1 &&
    value.length <= 80 &&
    !/[\p{Cc}\p{Cf}]/u.test(value)
  );
}
export function checkOrigin(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('Missing origin');
  const url = new URL(raw);
  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
  if (raw !== url.origin || !(url.protocol === 'https:' || (local && url.protocol === 'http:')))
    throw new Error('Use an exact HTTPS origin or HTTP loopback');
  return raw;
}
export function safePath(path: unknown): path is string {
  return (
    typeof path === 'string' &&
    /^\/[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*$/.test(path) &&
    !path.split('/').some((v) => v === '.' || v === '..')
  );
}
export function catalog(value: unknown): Project {
  if (
    !object(value) ||
    typeof value.project !== 'string' ||
    !identifier.test(value.project) ||
    !Array.isArray(value.routes) ||
    value.routes.length > 512
  )
    throw new Error('Invalid project');
  const ids = new Set<string>();
  const routes = value.routes.map((r: unknown): Route => {
    if (
      !object(r) ||
      typeof r.id !== 'string' ||
      !scopeId.test(r.id) ||
      ids.has(r.id) ||
      !label(r.name) ||
      (r.method !== 'GET' && r.method !== 'POST') ||
      typeof r.url !== 'string'
    )
      throw new Error('Invalid or duplicate API');
    const url = new URL(r.url);
    checkOrigin(url.origin);
    if (!safePath(url.pathname) || r.url !== url.origin + url.pathname)
      throw new Error('Each API needs an exact upstream path');
    ids.add(r.id);
    return { id: r.id, name: r.name, method: r.method, url: r.url };
  });
  return { project: value.project, routes };
}

export const adminActions = ['login', 'logout', 'state', 'create', 'update', 'rotate'] as const;
/** A public description of the selected actions, without private service origins. */
export function openApi(project: Project) {
  const scopes = Object.fromEntries(project.routes.map((r) => [r.id, r.name]));
  const paths = Object.fromEntries(
    project.routes.map((r) => [
      '/gateway/' + r.id,
      {
        [r.method.toLowerCase()]: {
          operationId: r.id,
          summary: r.name,
          security: [{ service: [r.id] }],
          ...(r.method === 'POST'
            ? { requestBody: { required: true, content: { 'application/json': { schema: {} } } } }
            : {}),
          responses: {
            '2XX': { description: 'Successful JSON response or no content' },
            '401': { description: 'Token required' },
            '403': { description: 'Not granted' },
          },
        },
      },
    ]),
  );
  return {
    openapi: '3.1.0',
    info: { title: project.project, version: '1' },
    paths,
    components: {
      securitySchemes: {
        service: {
          type: 'oauth2',
          flows: { clientCredentials: { tokenUrl: '/oauth/token', scopes } },
        },
      },
    },
  };
}
