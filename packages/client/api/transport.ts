import axios, {
  type AxiosRequestConfig,
  type CreateAxiosDefaults,
  type InternalAxiosRequestConfig,
  type AxiosResponse,
} from 'axios';
import type { paths } from '@hodor/client/types/openapi';
import { readErrorCode } from './failure.ts';
import { RequestQueueManager } from './queue.ts';

export interface AuthSessionSnapshot {
  readonly token: string | null;
  readonly revision: number;
}

export interface ApiClientHost {
  captureSession(): AuthSessionSnapshot;
  isCurrentSession(session: AuthSessionSnapshot): boolean;
  isAuthPage(): boolean;
  onUnauthorized(session: AuthSessionSnapshot): void;
  onTotpRequired(): void;
  onError(error: {
    response?: Pick<AxiosResponse<unknown>, 'data' | 'status' | 'headers'>;
    message?: string;
    fallback: 'error.requestFailed' | 'error.networkError';
  }): void;
}

interface RequestPolicy {
  ignoreAbort?: boolean;
  /** Authentication stays global even when the action owns ordinary errors. */
  errorPresentation?: 'global' | 'local';
  shouldPresentError?: () => boolean;
}

export interface DynamicApiRequestOptions extends RequestPolicy {
  data?: Record<string, unknown>;
}

export type UrlGeneric<U> = U extends keyof paths ? paths[U] : never;

type SchemaGeneric<U, M> = M extends keyof UrlGeneric<U> ? UrlGeneric<U>[M] : never;

export type RequestGeneric<U, M> = {
  url: U;
  method: M;
  headers?: SchemaGeneric<U, M> extends { parameters: { header?: infer H } } ? Partial<H> : never;
  path?: SchemaGeneric<U, M> extends { parameters: { path?: infer P } } ? P : never;
  params?: SchemaGeneric<U, M> extends { parameters: { query?: infer Q } } ? Q : never;
  cookie?: SchemaGeneric<U, M> extends { parameters: { cookie?: infer C } } ? C : never;
  data?: SchemaGeneric<U, M> extends {
    requestBody?: { content: { 'application/json': infer B } };
  }
    ? B
    : never;
};

export type ResponseGeneric<U, M> = {
  data: SchemaGeneric<U, M> extends {
    responses: { 200: { content: { 'application/json': infer T } } };
  }
    ? T
    : never;
  headers: SchemaGeneric<U, M> extends {
    responses: { 200: { headers: infer H } };
  }
    ? H
    : never;
};

export type AxiosConfig<U, M> = Omit<
  AxiosRequestConfig,
  'url' | 'method' | 'headers' | 'path' | 'params' | 'data' | 'ignoreAbort'
> &
  RequestGeneric<U, M> &
  RequestPolicy;

type SessionConfig = InternalAxiosRequestConfig & {
  path?: Record<string, unknown>;
  requestId?: string;
  authSession?: AuthSessionSnapshot;
};

export function createApiClient(
  options: Pick<CreateAxiosDefaults, 'baseURL' | 'timeout' | 'adapter'>,
  host: ApiClientHost,
) {
  const service = axios.create({ ...options, withCredentials: true });
  const queue = new RequestQueueManager();

  function assertCurrentSession(session: AuthSessionSnapshot | undefined) {
    if (!session || !host.isCurrentSession(session)) {
      throw new axios.CanceledError('Authentication session changed');
    }
  }

  service.interceptors.request.use((config: SessionConfig) => {
    assertCurrentSession(config.authSession);
    config.headers['X-Request-Id'] = config.requestId;
    if (config.authSession?.token) {
      config.headers.Authorization = 'Bearer ' + config.authSession.token;
    }
    if (config.method !== 'get' && config.method !== 'head' && !config.headers['Content-Type']) {
      config.headers['Content-Type'] = 'application/json';
    }
    if (!config.url) throw new Error('url is required');
    if (config.method === 'post' && !config.data) config.data = {};
    for (const [key, value] of Object.entries(config.path ?? {})) {
      config.url = config.url.replace('{' + key + '}', String(value));
    }
    return config;
  });

  async function request<T>(config: AxiosRequestConfig & RequestPolicy): Promise<T> {
    const session = host.captureSession();
    const controller = config.ignoreAbort ? undefined : new AbortController();
    const requestId = controller ? queue.addRequest(controller) : globalThis.crypto.randomUUID();
    const shouldPresent = () =>
      config.errorPresentation !== 'local' && config.shouldPresentError?.() !== false;

    let response: AxiosResponse<unknown, unknown>;
    try {
      const requestConfig = {
        ...config,
        authSession: session,
        signal: controller?.signal ?? config.signal,
        requestId,
      };
      response = await service(requestConfig);
    } catch (error) {
      if (axios.isCancel(error)) throw error;
      assertCurrentSession(session);
      const rejected = axios.isAxiosError(error) ? error.response : undefined;
      const code = readErrorCode(rejected?.data);
      const message = error instanceof Error ? error.message : undefined;

      if (rejected?.status === 401) {
        if (code === 'TOTP_GATE_REQUIRED') {
          queue.abortAllRequests(requestId);
          host.onTotpRequired();
        } else if (code?.startsWith('TOTP_')) {
          host.onError({ response: rejected, message, fallback: 'error.requestFailed' });
        } else if (!host.isAuthPage()) {
          queue.abortAllRequests(requestId);
          host.onUnauthorized(session);
        }
      } else if (shouldPresent()) {
        host.onError({ response: rejected, message, fallback: 'error.networkError' });
      }
      throw error;
    } finally {
      queue.removeRequest(requestId);
    }

    assertCurrentSession(session);
    const data = response.data;
    if (
      response.status === 200 &&
      (!data || (typeof data === 'object' && 'ok' in data && data.ok === false))
    ) {
      if (shouldPresent()) host.onError({ response, fallback: 'error.requestFailed' });
      // Preserve the raw response for callers classifying an HTTP 200 business rejection.
      throw response;
    }
    return response as T;
  }

  function axiosPlus<U extends keyof paths, M extends keyof UrlGeneric<U>>(
    config: AxiosConfig<U, M>,
  ) {
    return request<Omit<AxiosResponse, 'data' | 'headers'> & ResponseGeneric<U, M>>(
      config as AxiosRequestConfig & RequestPolicy,
    );
  }

  function postApiJson<TData = unknown>(url: string, options: DynamicApiRequestOptions = {}) {
    return request<
      Omit<AxiosResponse, 'data'> & {
        data: { ok?: boolean; data?: TData; message?: string };
      }
    >({
      url,
      method: 'post',
      data: options.data ?? {},
      errorPresentation: options.errorPresentation,
      shouldPresentError: options.shouldPresentError,
      ignoreAbort: options.ignoreAbort,
    });
  }

  return { axiosPlus, postApiJson };
}
