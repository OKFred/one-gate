import { validate } from '@cfworker/json-schema';
import type { FromSchema, JSONSchema } from 'json-schema-to-ts';

import type { Context, RawRouteConfig, UserObj } from '../../types/app';
import { getEnv } from '../../utils/env';
import type { AdapterFn, API } from '../encapsulation';
import { BusinessError, BusinessErrorCode } from '../errorHandler/businessError';

/** 默认空对象入参 JSON Schema。 */
export const EMPTY_PROCEDURE_INPUT_SCHEMA = {
  type: 'object',
  properties: {},
  additionalProperties: false,
} as const satisfies JSONSchema;

/** 默认通用出参 JSON Schema。 */
const DEFAULT_PROCEDURE_OUTPUT_SCHEMA = {} as const satisfies JSONSchema;

/**
 * 安全推导具体 JSON Schema 字面量的静态类型：
 * 当 `TSchema` 尚未实例化（仍为宽泛 `JSONSchema` 约束）时直接短路为 `unknown`，
 * 避免 TS 7 (`tsgo`) 对无限递归的 `JSONSchema` 联合体提前展开触发 TS2589/TS2590。
 */
export type InferJsonSchema<TSchema extends JSONSchema> = JSONSchema extends TSchema
  ? unknown
  : FromSchema<TSchema>;

/** 递归兼容 readonly 数组与只读属性的 JSON 输出结构约束。 */
export type ReadonlyJsonCompatible<T> = unknown extends T
  ? unknown
  : T extends readonly (infer U)[]
    ? readonly ReadonlyJsonCompatible<U>[]
    : T extends object
      ? { readonly [K in keyof T]: ReadonlyJsonCompatible<T[K]> }
      : T;

/** Procedure 管道初始基础上下文。 */
export interface HodorProcedureContext {
  readonly context: Context;
  readonly env: Env;
  readonly requestId: string | undefined;
}

/** 洋葱中间件向后续链路返回并携带增量上下文的结果信封。 */
export interface ProcedureMiddlewareNextResult<TAddedCtx extends object = Record<never, never>> {
  readonly ok: true;
  readonly ctx: TAddedCtx;
  readonly value: unknown;
}

/** 洋葱中间件 `next` 回调签名（支持无参透传或注入增量强类型上下文）。 */
export interface HodorProcedureNext {
  (): Promise<ProcedureMiddlewareNextResult<Record<never, never>>>;
  <TNextCtx extends object>(extension: TNextCtx): Promise<ProcedureMiddlewareNextResult<TNextCtx>>;
}

/** 类型安全 Procedure 中间件函数。 */
export type HodorProcedureMiddleware<
  TRequiredCtx extends object = HodorProcedureContext,
  TAddedCtx extends object = Record<never, never>,
  TInput = unknown,
> = (params: {
  readonly ctx: TRequiredCtx;
  readonly input: TInput;
  readonly next: HodorProcedureNext;
}) => Promise<ProcedureMiddlewareNextResult<TAddedCtx>>;

/** 定义可复用的强类型 Procedure 中间件。 */
export function defineHodorMiddleware<
  TAddedCtx extends object = Record<never, never>,
  TRequiredCtx extends object = HodorProcedureContext,
  TInput = unknown,
>(
  middleware: HodorProcedureMiddleware<TRequiredCtx, TAddedCtx, TInput>,
): HodorProcedureMiddleware<TRequiredCtx, TAddedCtx, TInput> {
  return middleware;
}

/** 路由级元数据（100% 对齐 encapsulation 的 POST 约定与权限声明）。 */
export type HodorProcedurePathInfo = Partial<RawRouteConfig> &
  Pick<RawRouteConfig, 'path'> & {
    readonly method?: 'post';
  };

/** 路由权限策略。 */
export type HodorProcedurePermission = { readonly action: string } | false;

/** Procedure 建造者产出的强类型 API 定义（100% 兼容 encapsulation）。 */
export interface HodorProcedureApi<
  TReqSchema extends JSONSchema,
  TResSchema extends JSONSchema,
  TResult,
> extends API {
  readonly req: TReqSchema;
  readonly res: TResSchema;
  readonly pathInfo: Partial<RawRouteConfig> & Pick<RawRouteConfig, 'path' | 'method'>;
  readonly adapter: AdapterFn;
  readonly service: (context: Context) => Promise<TResult>;
  readonly permission?: { action: string } | false;
}

/** 结构化 Procedure 审计事件（不含敏感请求体或密钥）。 */
export interface HodorProcedureAuditEvent {
  readonly path: string;
  readonly requestId: string | undefined;
  readonly durationMs: number;
  readonly ok: boolean;
  readonly errorCode?: string;
}

/** 常量时间字符串比对（同时兼容 Cloudflare Workers 与 Node.js）。 */
export function timingSafeEqualText(left: string, right: string): boolean {
  const encoder = new TextEncoder();
  const leftBytes = encoder.encode(left);
  const rightBytes = encoder.encode(right);
  const maxLength = Math.max(leftBytes.length, rightBytes.length);
  let diff = leftBytes.length ^ rightBytes.length;
  for (let index = 0; index < maxLength; index += 1) {
    diff |= (leftBytes[index] ?? 0) ^ (rightBytes[index] ?? 0);
  }
  return diff === 0;
}

/** 机器发布令牌鉴权中间件配置。 */
export interface PublishTokenAuthOptions {
  readonly envKey?: string;
  readonly errorMessage?: string;
}

/**
 * 机器发布令牌鉴权中间件：
 * 以常量时间比对 `Authorization: Bearer <token>`，通过后向 `ctx` 窄化注入 `publishToken: string`。
 */
export function withPublishTokenAuth(
  options?: PublishTokenAuthOptions,
): HodorProcedureMiddleware<HodorProcedureContext, { readonly publishToken: string }> {
  const envKey = options?.envKey ?? 'MOBILE_RELEASE_PUBLISH_TOKEN';
  const errorMessage = options?.errorMessage ?? '客户端发布令牌无效';
  return async ({ ctx, next }) => {
    const expected = String(getEnv(envKey) || '');
    const actual = ctx.context.req?.header('authorization') || '';
    const expectedHeader = `Bearer ${expected}`;
    if (!expected || !timingSafeEqualText(actual, expectedHeader)) {
      throw new BusinessError(BusinessErrorCode.NOT_AUTHENTICATED, {
        message: errorMessage,
      });
    }
    return next({ publishToken: expected });
  };
}

/** 登录用户上下文中间件配置。 */
export interface UserAuthOptions {
  readonly errorMessage?: string;
}

/**
 * 登录用户鉴权中间件：
 * 从 Hono Context 提取已认证 `UserObj`，缺失时拒绝访问，通过后向 `ctx` 窄化注入 `user: UserObj`。
 */
export function withUserAuth(
  options?: UserAuthOptions,
): HodorProcedureMiddleware<HodorProcedureContext, { readonly user: UserObj }> {
  const errorMessage = options?.errorMessage ?? '用户未登录或会话已失效';
  return async ({ ctx, next }) => {
    const user = typeof ctx.context.get === 'function' ? ctx.context.get('userObj') : undefined;
    if (!user) {
      throw new BusinessError(BusinessErrorCode.NOT_AUTHENTICATED, {
        message: errorMessage,
      });
    }
    return next({ user });
  };
}

/**
 * 洋葱审计钩子中间件：
 * 记录耗时、成功标记与错误码，不泄露请求体或凭据。
 */
export function withProcedureAudit(
  onAudit: (event: HodorProcedureAuditEvent) => void | Promise<void>,
): HodorProcedureMiddleware<HodorProcedureContext, Record<never, never>> {
  return async ({ ctx, next }) => {
    const startedAt = Date.now();
    const path = ctx.context.req?.path ?? 'unknown';
    try {
      const result = await next();
      await onAudit({
        path,
        requestId: ctx.requestId,
        durationMs: Math.max(0, Date.now() - startedAt),
        ok: true,
      });
      return result;
    } catch (error: unknown) {
      const errorCode =
        error instanceof BusinessError
          ? String(error.code)
          : error instanceof Error
            ? error.name
            : 'UNKNOWN_ERROR';
      await onAudit({
        path,
        requestId: ctx.requestId,
        durationMs: Math.max(0, Date.now() - startedAt),
        ok: false,
        errorCode,
      });
      throw error;
    }
  };
}

/** 运行时 JSON Schema 校验解析器：用真实验证替代裸 `as FromSchema<...>` 强转。 */
export function validateJsonSchemaValue(schema: JSONSchema, value: unknown): void {
  const { valid, errors } = validate(value, schema as object, '2020-12');
  if (!valid) {
    throw new BusinessError(BusinessErrorCode.VALIDATION_FAILED, {
      cause: errors.map((item) => `${item.instanceLocation || '#'}: ${item.error || item.keyword}`),
    });
  }
}

/** 运行时校验并返回推导后的强类型 JSON Schema 值。 */
export function parseJsonSchemaValue<const TSchema extends JSONSchema>(
  schema: TSchema,
  value: unknown,
): InferJsonSchema<TSchema> {
  validateJsonSchemaValue(schema, value);
  return value as InferJsonSchema<TSchema>;
}

async function extractRawBodyFromContext(rawContext: Context): Promise<unknown> {
  if (typeof rawContext.get === 'function') {
    const preParsed = rawContext.get('bodyObj');
    if (preParsed !== undefined) {
      return preParsed;
    }
  }
  if (typeof rawContext.req?.json === 'function') {
    return rawContext.req.json();
  }
  return {};
}

const procedureAdapter: AdapterFn = (service) => (rawContext: Context) => service(rawContext);

type PipelineStep =
  | {
      readonly kind: 'middleware';
      readonly run: HodorProcedureMiddleware<Record<string, unknown>, Record<string, unknown>>;
    }
  | {
      readonly kind: 'input';
      readonly schema: JSONSchema;
    };

interface BuilderState<TReqSchema extends JSONSchema, TResSchema extends JSONSchema> {
  readonly reqSchema: TReqSchema;
  readonly resSchema: TResSchema;
  readonly hasExplicitInput: boolean;
  readonly pathInfo?: Partial<RawRouteConfig> & Pick<RawRouteConfig, 'path' | 'method'>;
  readonly permission?: { action: string } | false;
  readonly steps: readonly PipelineStep[];
}

/**
 * 不可变链式 Procedure 建造者：
 * 支持 `.route(...)`、`.permission(...)`、`.use(...)` 上下文自动收窄、`.input(...)`、`.output(...)` 与 `.handle(...)`。
 */
export class HodorProcedureBuilder<
  TCtx extends object = HodorProcedureContext,
  TReqSchema extends JSONSchema = typeof EMPTY_PROCEDURE_INPUT_SCHEMA,
  TResSchema extends JSONSchema = typeof DEFAULT_PROCEDURE_OUTPUT_SCHEMA,
  TInput = Record<string, never>,
  TOutputConstraint = unknown,
> {
  constructor(private readonly state: BuilderState<TReqSchema, TResSchema>) {}

  /** 声明路由路径与 OpenAPI 摘要（强制收敛为 POST）。 */
  route(
    pathInfo: HodorProcedurePathInfo,
  ): HodorProcedureBuilder<TCtx, TReqSchema, TResSchema, TInput, TOutputConstraint> {
    const normalized: Partial<RawRouteConfig> & Pick<RawRouteConfig, 'path' | 'method'> = {
      ...pathInfo,
      method: pathInfo.method ?? 'post',
    };
    return new HodorProcedureBuilder<TCtx, TReqSchema, TResSchema, TInput, TOutputConstraint>({
      ...this.state,
      pathInfo: normalized,
    });
  }

  /** 声明 encapsulation RBAC 权限策略（机器令牌或公开端点传 `false`）。 */
  permission(
    policy: HodorProcedurePermission,
  ): HodorProcedureBuilder<TCtx, TReqSchema, TResSchema, TInput, TOutputConstraint> {
    return new HodorProcedureBuilder<TCtx, TReqSchema, TResSchema, TInput, TOutputConstraint>({
      ...this.state,
      permission: policy === false ? false : { action: policy.action },
    });
  }

  /** 追加洋葱中间件，编译期自动将上下文收窄为 `TCtx & TAddedCtx`。 */
  use<TAddedCtx extends object = Record<never, never>>(
    middleware: HodorProcedureMiddleware<TCtx, TAddedCtx, TInput>,
  ): HodorProcedureBuilder<TCtx & TAddedCtx, TReqSchema, TResSchema, TInput, TOutputConstraint> {
    const genericRun = middleware as unknown as HodorProcedureMiddleware<
      Record<string, unknown>,
      Record<string, unknown>
    >;
    return new HodorProcedureBuilder<
      TCtx & TAddedCtx,
      TReqSchema,
      TResSchema,
      TInput,
      TOutputConstraint
    >({
      ...this.state,
      steps: [...this.state.steps, { kind: 'middleware', run: genericRun }],
    });
  }

  /** 绑定请求 JSON Schema，运行期自动校验并在编译期推导 `FromSchema<TNextReq>`。 */
  input<const TNextReq extends JSONSchema>(
    reqSchema: TNextReq,
  ): HodorProcedureBuilder<
    TCtx,
    TNextReq,
    TResSchema,
    InferJsonSchema<TNextReq>,
    TOutputConstraint
  > {
    const filteredSteps = this.state.steps.filter((step) => step.kind !== 'input');
    return new HodorProcedureBuilder<
      TCtx,
      TNextReq,
      TResSchema,
      InferJsonSchema<TNextReq>,
      TOutputConstraint
    >({
      ...this.state,
      reqSchema,
      hasExplicitInput: true,
      steps: [...filteredSteps, { kind: 'input', schema: reqSchema }],
    });
  }

  /** 绑定响应 JSON Schema，编译期约束处理器返回值并同步注册 OpenAPI 响应模型。 */
  output<const TNextRes extends JSONSchema>(
    resSchema: TNextRes,
  ): HodorProcedureBuilder<
    TCtx,
    TReqSchema,
    TNextRes,
    TInput,
    ReadonlyJsonCompatible<InferJsonSchema<TNextRes>>
  > {
    return new HodorProcedureBuilder<
      TCtx,
      TReqSchema,
      TNextRes,
      TInput,
      ReadonlyJsonCompatible<InferJsonSchema<TNextRes>>
    >({
      ...this.state,
      resSchema,
    });
  }

  /** 终结建造链并生成与 `encapsulation` 100% 兼容的强类型 `API` 对象。 */
  handle<TResult extends TOutputConstraint>(
    handler: (params: { readonly ctx: TCtx; readonly input: TInput }) => Promise<TResult> | TResult,
  ): HodorProcedureApi<TReqSchema, TResSchema, TResult> {
    const { pathInfo, reqSchema, resSchema, permission, hasExplicitInput, steps } = this.state;
    if (!pathInfo || !pathInfo.path.startsWith('/')) {
      throw new Error('HodorProcedure requires a valid .route({ path: "/..." }) before .handle()');
    }

    const effectiveSteps: readonly PipelineStep[] = hasExplicitInput
      ? steps
      : [...steps, { kind: 'input', schema: reqSchema }];

    const executePipeline = async (rawContext: Context): Promise<TResult> => {
      const baseContext: HodorProcedureContext = {
        context: rawContext,
        env: rawContext.env,
        requestId: typeof rawContext.get === 'function' ? rawContext.get('requestId') : undefined,
      };
      const rawInput = await extractRawBodyFromContext(rawContext);

      const dispatchStep = async (
        index: number,
        currentCtx: Record<string, unknown>,
        currentInput: unknown,
      ): Promise<unknown> => {
        const step = effectiveSteps[index];
        if (!step) {
          return handler({
            ctx: currentCtx as TCtx,
            input: currentInput as TInput,
          });
        }
        if (step.kind === 'input') {
          validateJsonSchemaValue(step.schema, currentInput);
          return dispatchStep(index + 1, currentCtx, currentInput);
        }
        const next: HodorProcedureNext = async <TNextCtx extends object = Record<never, never>>(
          extension?: TNextCtx,
        ): Promise<ProcedureMiddlewareNextResult<TNextCtx>> => {
          const mergedCtx: Record<string, unknown> = extension
            ? { ...currentCtx, ...(extension as Record<string, unknown>) }
            : currentCtx;
          const value = await dispatchStep(index + 1, mergedCtx, currentInput);
          return {
            ok: true,
            ctx: (extension ?? ({} as TNextCtx)) as TNextCtx,
            value,
          };
        };
        const outcome = await step.run({
          ctx: currentCtx,
          input: currentInput,
          next,
        });
        return outcome.value;
      };

      const output = await dispatchStep(
        0,
        baseContext as unknown as Record<string, unknown>,
        rawInput,
      );
      return output as TResult;
    };

    return {
      req: reqSchema,
      res: resSchema,
      pathInfo,
      adapter: procedureAdapter,
      service: executePipeline,
      ...(permission !== undefined ? { permission } : {}),
    };
  }
}

/** 创建全新的不可变 Hodor 类型安全 Procedure 管道建造者。 */
export function createHodorProcedure(): HodorProcedureBuilder<
  HodorProcedureContext,
  typeof EMPTY_PROCEDURE_INPUT_SCHEMA,
  typeof DEFAULT_PROCEDURE_OUTPUT_SCHEMA,
  Record<string, never>,
  unknown
> {
  return new HodorProcedureBuilder({
    reqSchema: EMPTY_PROCEDURE_INPUT_SCHEMA,
    resSchema: DEFAULT_PROCEDURE_OUTPUT_SCHEMA,
    hasExplicitInput: false,
    steps: [],
  });
}
