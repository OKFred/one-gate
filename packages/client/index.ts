import type { adminActions, Route } from '../contracts/catalog';
export interface Application {
  id: string;
  name: string;
  enabled: boolean;
  scopes: string[];
  version: number;
  createdAt: string;
}

export type ApiRoute = Omit<Route, 'url'>;

export interface ConsoleState {
  project: string;
  apps: Application[];
  routes: ApiRoute[];
}

export interface Credentials {
  id: string;
  secret: string;
}

export class ConsoleError extends Error {
  readonly status: number;
  constructor(status: number) {
    super('Console request failed');
    this.status = status;
  }
}

type Action = (typeof adminActions)[number];

async function request(action: Action, body: object): Promise<Response> {
  const response = await fetch(`/admin/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-One-Gate': 'console' },
    credentials: 'same-origin',
    mode: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new ConsoleError(response.status);
  return response;
}

async function post<T>(action: Action, body: object): Promise<T> {
  return (await request(action, body)).json();
}

export const admin = {
  state: () => post<ConsoleState>('state', {}),
  async login(key: string, code: string) {
    await request('login', { key, code });
  },
  async logout() {
    await request('logout', {});
  },
  create: (name: string, scopes: string[]) => post<Credentials>('create', { name, scopes }),
  update: ({ id, name, enabled, scopes, version }: Omit<Application, 'createdAt'>) =>
    post<{ ok: true }>('update', { id, name, enabled, scopes, version }),
  rotate: ({ id, version }: Pick<Application, 'id' | 'version'>) =>
    post<Credentials>('rotate', { id, version }),
};
