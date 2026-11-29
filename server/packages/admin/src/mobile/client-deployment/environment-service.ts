import type { FromSchema, JSONSchema } from "json-schema-to-ts";

import {
  bodyAdapter,
  bodyUserContextAdapter,
} from "@hodor/core/middleware/encapsulation/adapter";
import type { API } from "@hodor/core/middleware/encapsulation";
import type { UserObj } from "@hodor/core/types/app";
import {
  CLIENT_ENVIRONMENT_NAMES,
  assertEnvironmentConfig,
  normalizeRequiredSecretKeys,
  type ClientEnvironmentName,
} from "./domain/deployment.js";
import { ClientEnvironmentVO } from "./model.js";
import {
  clientDeploymentRepository,
  type EnvironmentRevisionView,
} from "./repository.js";
import { invalid } from "./storage-validation.js";

/** 将环境当前修订转换为接口模型。 */
function environmentView(view: EnvironmentRevisionView) {
  return {
    id: view.environment.id,
    name: view.environment.name,
    isEnabled: view.environment.isEnabled,
    revision: view.revision.revision,
    config: view.config,
    requiredSecretKeys: view.requiredSecretKeys,
    createTimeUtc: view.revision.createTimeUtc,
  };
}

export const environmentNameSchema = {
  type: "string",
  enum: [...CLIENT_ENVIRONMENT_NAMES],
} as const satisfies JSONSchema;

const environmentListApi = {
  req: { type: "object", properties: {}, additionalProperties: false } as const,
  res: {
    type: "array",
    items: {
      type: "object",
      properties: ClientEnvironmentVO,
      required: Object.keys(ClientEnvironmentVO),
      additionalProperties: false,
    },
  } as const satisfies JSONSchema,
  pathInfo: {
    path: "/list",
    method: "post",
    summary: "列出客户端环境当前修订",
  },
  adapter: bodyAdapter,
  service: async () => {
    await clientDeploymentRepository.ensureEnvironments();
    return (await clientDeploymentRepository.listEnvironmentRevisions()).map(
      environmentView
    );
  },
  permission: { action: "read" },
} satisfies API;

const environmentGetReq = {
  type: "object",
  properties: { environment: environmentNameSchema },
  required: ["environment"],
  additionalProperties: false,
} as const satisfies JSONSchema;

const environmentGetApi = {
  req: environmentGetReq,
  res: environmentListApi.res.items,
  pathInfo: { path: "/get", method: "post", summary: "获取客户端环境当前修订" },
  adapter: bodyAdapter,
  service: async (params: FromSchema<typeof environmentGetReq>) => {
    await clientDeploymentRepository.ensureEnvironments();
    const view = await clientDeploymentRepository.getActiveEnvironmentRevision(
      params.environment as ClientEnvironmentName
    );
    if (!view) invalid("客户端环境不存在");
    return environmentView(view);
  },
  permission: { action: "read" },
} satisfies API;

const environmentUpdateReq = {
  type: "object",
  properties: {
    environment: environmentNameSchema,
    config: { type: "object", additionalProperties: true },
    requiredSecretKeys: {
      type: "array",
      items: { type: "string", maxLength: 100 },
      maxItems: 100,
    },
  },
  required: ["environment", "config", "requiredSecretKeys"],
  additionalProperties: false,
} as const satisfies JSONSchema;

const environmentUpdateApi = {
  req: environmentUpdateReq,
  res: environmentListApi.res.items,
  pathInfo: {
    path: "/update",
    method: "post",
    summary: "新建并激活客户端环境修订",
  },
  adapter: bodyUserContextAdapter,
  service: async (
    params: FromSchema<typeof environmentUpdateReq>,
    user: UserObj
  ) => {
    assertEnvironmentConfig(params.config);
    const requiredSecretKeys = normalizeRequiredSecretKeys(
      params.requiredSecretKeys
    );
    return environmentView(
      await clientDeploymentRepository.addEnvironmentRevision({
        name: params.environment as ClientEnvironmentName,
        configJson: JSON.stringify(params.config),
        requiredSecretKeysJson: JSON.stringify(requiredSecretKeys),
        creatorId: user.id,
      })
    );
  },
  permission: { action: "dispatch" },
} satisfies API;

export const clientEnvironmentService = {
  list: environmentListApi,
  get: environmentGetApi,
  update: environmentUpdateApi,
};
