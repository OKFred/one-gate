import { afterEach, describe, expect, it } from 'vitest';
import type { JSONSchema } from 'json-schema-to-ts';

import encapsulation from '../../encapsulation';
import { BusinessErrorCode } from '../../errorHandler/businessError';
import errorHandler from '../../errorHandler';
import type { Context, UserObj } from '../../../types/app';
import { setEnv } from '../../../utils/env';
import {
  createHodorProcedure,
  defineHodorMiddleware,
  timingSafeEqualText,
  withProcedureAudit,
  withPublishTokenAuth,
  withUserAuth,
  type HodorProcedureAuditEvent,
} from '../index';

function createMockContext(options?: {
  readonly body?: unknown;
  readonly useJsonFallback?: boolean;
  readonly authorization?: string;
  readonly user?: UserObj;
  readonly requestId?: string;
  readonly path?: string;
}): Context {
  const vars = new Map<string, unknown>();
  if (!options?.useJsonFallback && options && 'body' in options) {
    vars.set('bodyObj', options.body);
  }
  if (options?.user) {
    vars.set('userObj', options.user);
  }
  if (options?.requestId) {
    vars.set('requestId', options.requestId);
  }
  return {
    env: {} as Env,
    req: {
      path: options?.path ?? '/test/procedure',
      header: (name: string) =>
        name.toLowerCase() === 'authorization' ? options?.authorization : undefined,
      json: async () => options?.body ?? {},
    },
    get: (key: string) => vars.get(key),
  } as unknown as Context;
}

const mockUser: UserObj = {
  principal: { kind: 'user', userId: 7 },
  id: 7,
  userId: 7,
  username: 'operator',
  langCode: 'zh-CN',
  isEnabled: true,
  token: 'tok',
  isSuperAdmin: true,
  roleIds: [1],
  permissions: [],
  dataScope: 'all',
  customDeptIds: [],
  ensureLoaded: async () => undefined,
};

describe('createHodorProcedure 类型安全管道建造者', () => {
  afterEach(() => {
    setEnv({ MOBILE_RELEASE_PUBLISH_TOKEN: '' });
  });

  it('支持洋葱模型顺序执行、上下文类型自动收窄与不可变基类派生', async () => {
    const trace: string[] = [];

    const withTenant = defineHodorMiddleware<{ readonly tenantKey: string }>(async ({ next }) => {
      trace.push('tenant:before');
      const res = await next({ tenantKey: 'acme-tenant' });
      trace.push('tenant:after');
      return res;
    });

    const baseProcedure = createHodorProcedure().use(withTenant);

    const alphaSchema = {
      type: 'object',
      properties: { count: { type: 'integer', minimum: 1 } },
      required: ['count'],
      additionalProperties: false,
    } as const satisfies JSONSchema;

    const alphaRes = {
      type: 'object',
      properties: {
        summary: { type: 'string' },
        doubled: { type: 'integer' },
      },
      required: ['summary', 'doubled'],
      additionalProperties: false,
    } as const satisfies JSONSchema;

    const alphaApi = baseProcedure
      .route({ path: '/alpha/compute', summary: 'Alpha 计算' })
      .permission({ action: 'read' })
      .use(async ({ ctx, next }) => {
        trace.push(`scope:before:${ctx.tenantKey}`);
        const res = await next({ scopeTag: `${ctx.tenantKey}:scoped` });
        trace.push('scope:after');
        return res;
      })
      .input(alphaSchema)
      .output(alphaRes)
      .handle(async ({ ctx, input }) => {
        trace.push('handler');
        return {
          summary: `${ctx.scopeTag}#${ctx.requestId ?? 'no-req'}`,
          doubled: input.count * 2,
        };
      });

    // 从同一 baseProcedure 派生的第二个端点不应受到 alphaApi 中间件与路由配置的污染
    const betaApi = baseProcedure
      .route({ path: '/beta/ping', method: 'post', summary: 'Beta 探活' })
      .permission(false)
      .output({ type: 'string' } as const satisfies JSONSchema)
      .handle(({ ctx }) => `pong:${ctx.tenantKey}`);

    const alphaResult = await alphaApi.service(
      createMockContext({ body: { count: 6 }, requestId: 'req-01' }),
    );
    expect(alphaResult).toEqual({
      summary: 'acme-tenant:scoped#req-01',
      doubled: 12,
    });
    expect(trace).toEqual([
      'tenant:before',
      'scope:before:acme-tenant',
      'handler',
      'scope:after',
      'tenant:after',
    ]);

    trace.length = 0;
    const betaResult = await betaApi.service(createMockContext({ body: {} }));
    expect(betaResult).toBe('pong:acme-tenant');
    expect(trace).toEqual(['tenant:before', 'tenant:after']);
    expect(alphaApi.pathInfo.method).toBe('post');
    expect(alphaApi.permission).toEqual({ action: 'read' });
    expect(betaApi.permission).toBe(false);
  });

  it('withPublishTokenAuth 执行常量时间令牌校验，且在入参校验前拦截未授权探测', async () => {
    expect(timingSafeEqualText('Bearer secret-123', 'Bearer secret-123')).toBe(true);
    expect(timingSafeEqualText('Bearer secret-123', 'Bearer secret-124')).toBe(false);
    expect(timingSafeEqualText('Bearer secret-123', 'Bearer secret-12')).toBe(false);

    const strictReq = {
      type: 'object',
      properties: { bundleId: { type: 'string', minLength: 3 } },
      required: ['bundleId'],
      additionalProperties: false,
    } as const satisfies JSONSchema;

    const guardedApi = createHodorProcedure()
      .route({ path: '/publish/check', method: 'post' })
      .permission(false)
      .use(withPublishTokenAuth())
      .input(strictReq)
      .output({
        type: 'object',
        properties: { bundleId: { type: 'string' }, tokenLength: { type: 'integer' } },
        required: ['bundleId', 'tokenLength'],
        additionalProperties: false,
      } as const satisfies JSONSchema)
      .handle(({ ctx, input }) => ({
        bundleId: input.bundleId,
        tokenLength: ctx.publishToken.length,
      }));

    // 未配置服务端环境变量时即使传入空 Bearer 也必须拒绝
    setEnv({ MOBILE_RELEASE_PUBLISH_TOKEN: '' });
    await expect(
      guardedApi.service(createMockContext({ body: {}, authorization: 'Bearer ' })),
    ).rejects.toMatchObject({
      code: BusinessErrorCode.NOT_AUTHENTICATED,
      meta: { message: '客户端发布令牌无效' },
    });

    // 令牌错误且请求体故意不合法时，仍优先返回 NOT_AUTHENTICATED 而非暴露 Schema 细节
    setEnv({ MOBILE_RELEASE_PUBLISH_TOKEN: 'ci-publish-token-xyz' });
    await expect(
      guardedApi.service(
        createMockContext({
          body: { invalidField: 123 },
          authorization: 'Bearer wrong-token',
        }),
      ),
    ).rejects.toMatchObject({
      code: BusinessErrorCode.NOT_AUTHENTICATED,
    });

    // 令牌正确但请求体不符合 JSON Schema 时，由运行期 Schema 守卫拦截
    await expect(
      guardedApi.service(
        createMockContext({
          body: { bundleId: 'a' },
          authorization: 'Bearer ci-publish-token-xyz',
        }),
      ),
    ).rejects.toMatchObject({
      code: BusinessErrorCode.VALIDATION_FAILED,
    });

    // 令牌与请求体均合法时（含 req.json() 回退读取）正常通过
    await expect(
      guardedApi.service(
        createMockContext({
          body: { bundleId: 'demo-bundle' },
          useJsonFallback: true,
          authorization: 'Bearer ci-publish-token-xyz',
        }),
      ),
    ).resolves.toEqual({
      bundleId: 'demo-bundle',
      tokenLength: 'ci-publish-token-xyz'.length,
    });
  });

  it('withUserAuth 与 withProcedureAudit 正确窄化用户上下文并输出脱敏审计事件', async () => {
    const audits: HodorProcedureAuditEvent[] = [];
    const userApi = createHodorProcedure()
      .route({ path: '/user/whoami', method: 'post' })
      .permission({ action: 'read' })
      .use(withProcedureAudit((event) => void audits.push(event)))
      .use(withUserAuth())
      .output({
        type: 'object',
        properties: { username: { type: 'string' }, userId: { type: 'integer' } },
        required: ['username', 'userId'],
        additionalProperties: false,
      } as const satisfies JSONSchema)
      .handle(({ ctx }) => ({
        username: ctx.user.username,
        userId: ctx.user.userId,
      }));

    await expect(
      userApi.service(createMockContext({ requestId: 'req-unauth', path: '/user/whoami' })),
    ).rejects.toMatchObject({
      code: BusinessErrorCode.NOT_AUTHENTICATED,
    });

    await expect(
      userApi.service(
        createMockContext({
          user: mockUser,
          requestId: 'req-ok',
          path: '/user/whoami',
        }),
      ),
    ).resolves.toEqual({
      username: 'operator',
      userId: 7,
    });

    expect(audits).toHaveLength(2);
    expect(audits[0]).toMatchObject({
      path: '/user/whoami',
      requestId: 'req-unauth',
      ok: false,
      errorCode: BusinessErrorCode.NOT_AUTHENTICATED,
    });
    expect(audits[1]).toMatchObject({
      path: '/user/whoami',
      requestId: 'req-ok',
      ok: true,
    });
  });

  it('缺失路由声明时在装配期立即失败，挂载到 encapsulation 后 OpenAPI 文档与 HTTP 协议完全兼容', async () => {
    expect(() =>
      createHodorProcedure()
        .output({ type: 'boolean' } as const satisfies JSONSchema)
        .handle(() => true),
    ).toThrow(/route/);

    setEnv({
      MOBILE_RELEASE_PUBLISH_TOKEN: 'openapi-compat-secret',
      BASE_API_PATH: '',
      NODE_ENV: 'test',
    });

    const echoReq = {
      type: 'object',
      properties: { tag: { type: 'string', minLength: 2 } },
      required: ['tag'],
      additionalProperties: false,
    } as const satisfies JSONSchema;

    const echoRes = {
      type: 'object',
      properties: { echoed: { type: 'string' } },
      required: ['echoed'],
      additionalProperties: false,
    } as const satisfies JSONSchema;

    const scenarioPrepareCompat = createHodorProcedure()
      .route({
        path: '/scenario/prepare',
        method: 'post',
        summary: '兼容测试端点',
      })
      .permission(false)
      .use(withPublishTokenAuth())
      .input(echoReq)
      .output(echoRes)
      .handle(({ input }) => ({ echoed: input.tag }));

    const app = encapsulation(
      { scenarioPrepare: scenarioPrepareCompat },
      'admin.mobile.client_release',
    );
    errorHandler(app);

    const openApiDoc = app.getOpenAPIDocument({
      openapi: '3.1.0',
      info: { title: 'Procedure Test', version: '1.0.0' },
    });
    expect(openApiDoc.paths?.['/scenario/prepare']?.post?.summary).toBe('兼容测试端点');
    expect(
      openApiDoc.components?.schemas?.['admin.mobile.client_release.scenario.prepare.req'],
    ).toEqual(echoReq);
    expect(
      openApiDoc.components?.schemas?.['admin.mobile.client_release.scenario.prepare.res'],
    ).toMatchObject({
      type: 'object',
      required: ['ok', 'data', 'message'],
    });

    // 通过机器白名单路径挂载验证真实 Hono HTTP POST 请求闭环
    const rootApp = encapsulation(
      {
        scenarioPrepare: {
          ...scenarioPrepareCompat,
          pathInfo: {
            ...scenarioPrepareCompat.pathInfo,
            path: '/admin/mobile/client-release/scenario/prepare',
          },
        },
      },
      'admin.mobile.client_release',
    );
    errorHandler(rootApp);

    const okResponse = await rootApp.request('/admin/mobile/client-release/scenario/prepare', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer openapi-compat-secret',
      },
      body: JSON.stringify({ tag: 'v0.2.0' }),
    });
    expect(okResponse.status).toBe(200);
    expect(await okResponse.json()).toEqual({
      ok: true,
      message: 'OK',
      data: { echoed: 'v0.2.0' },
    });

    const unauthResponse = await rootApp.request('/admin/mobile/client-release/scenario/prepare', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer bad-secret',
      },
      body: JSON.stringify({ tag: 'v0.2.0' }),
    });
    expect(unauthResponse.status).toBe(401);
  });
});
