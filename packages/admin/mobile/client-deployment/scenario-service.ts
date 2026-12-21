import type { FromSchema, JSONSchema } from 'json-schema-to-ts';
import {
  parseScenarioBundleManifest,
  type ScenarioBundleManifest,
} from '@this-time-tech/rpa-mobile-protocol';

import { bodyUserContextAdapter, rawAdapter } from '@hodor/core/middleware/encapsulation/adapter';
import type { API } from '@hodor/core/middleware/encapsulation';
import type { Context, UserObj } from '@hodor/core/types/app';
import { getStorageByConfigKey, getStorageConfigByKey } from '../../oss/file/service.js';
import {
  SCENARIO_BUNDLE_INDEX_KEY,
  buildScenarioArtifactKey,
  buildScenarioMetadataKey,
  listPublishedScenarioBundles,
  mergePublishedScenarioBundles,
  normalizePublishedBundleEntry,
  readScenarioIndexFromStorage,
  readStorageJson,
  resolvePublishedScenarioScript,
  writeStorageJson,
  type PublishedScenarioBundle,
} from './scenario-storage.js';
import {
  MOBILE_CLIENT_RELEASE_STORAGE_CONFIG_KEY,
  RELEASE_UPLOAD_TICKET_MAX_LENGTH,
  classifyStorageConnectionError,
  getMissingPresignedStorageFields,
  getReleaseArtifactMetadataValidationError,
  invalid,
} from './storage-validation.js';
import {
  requirePublishToken,
  signScenarioUploadTicket,
  verifyScenarioUploadTicket,
} from './upload-ticket.js';

export {
  type PublishedScenarioBundle,
  SCENARIO_BUNDLE_INDEX_KEY,
  buildScenarioArtifactKey,
  buildScenarioMetadataKey,
  listPublishedScenarioBundles,
  mergePublishedScenarioBundles,
  readScenarioIndexFromStorage,
  resolvePublishedScenarioScript,
};

const SHA256_PATTERN = '^[0-9a-f]{64}$';
const BUNDLE_ID_PATTERN = '^[a-z0-9]+(?:-[a-z0-9]+)*$';
const BUNDLE_VERSION_PATTERN =
  '^v(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)(?:-[0-9A-Za-z.-]+)?$';

function parseValidatedManifest(
  bundleId: string,
  bundleVersion: string,
  rawManifest: unknown,
): ScenarioBundleManifest {
  let manifest: ScenarioBundleManifest;
  try {
    manifest = parseScenarioBundleManifest(rawManifest);
  } catch (error: unknown) {
    invalid(error instanceof Error ? error.message : '场景包清单格式无效');
  }
  if (manifest.bundleId !== bundleId || manifest.bundleVersion !== bundleVersion) {
    invalid('场景包清单与请求 bundleId 或 bundleVersion 不一致');
  }
  return manifest;
}

export const ScenarioScriptVO = {
  scriptId: { type: 'string', maxLength: 100 },
  title: { type: 'string', maxLength: 120 },
  description: { type: 'string', maxLength: 500 },
  kind: { type: 'string', enum: ['autojs', 'client'] },
  entryFile: { type: 'string', maxLength: 240 },
  version: { type: 'integer', minimum: 1 },
  defaultTimeoutMs: { type: 'integer', minimum: 1000, maximum: 3600000 },
  maxTimeoutMs: { type: 'integer', minimum: 1000, maximum: 3600000 },
  cancellable: { type: 'boolean' },
  paramsSchema: { type: 'object', additionalProperties: true },
  uiCategory: { type: 'string', maxLength: 64 },
} as const satisfies Record<string, JSONSchema>;

export const ScenarioBundleManifestVO = {
  formatVersion: { type: 'integer', enum: [1] },
  bundleId: { type: 'string', minLength: 2, maxLength: 64, pattern: BUNDLE_ID_PATTERN },
  bundleVersion: { type: 'string', maxLength: 64, pattern: BUNDLE_VERSION_PATTERN },
  gitCommit: { type: 'string', minLength: 7, maxLength: 64 },
  createdAt: { type: 'string' },
  scripts: {
    type: 'array',
    items: {
      type: 'object',
      properties: ScenarioScriptVO,
      required: [
        'scriptId',
        'title',
        'kind',
        'entryFile',
        'version',
        'defaultTimeoutMs',
        'maxTimeoutMs',
      ],
      additionalProperties: false,
    },
  },
  files: {
    type: 'object',
    additionalProperties: { type: 'string' },
  },
} as const satisfies Record<string, JSONSchema>;

export const PublishedScenarioBundleVO = {
  bundleId: { type: 'string', minLength: 2, maxLength: 64, pattern: BUNDLE_ID_PATTERN },
  bundleVersion: { type: 'string', maxLength: 64, pattern: BUNDLE_VERSION_PATTERN },
  artifactKey: { type: 'string', maxLength: 240 },
  artifactSha256: { type: 'string', pattern: SHA256_PATTERN },
  artifactSize: { type: 'integer', minimum: 1, maximum: 104857600 },
  releaseNotes: { type: ['string', 'null'], nullable: true },
  publishedAt: { type: 'number' },
  manifest: {
    type: 'object',
    properties: ScenarioBundleManifestVO,
    required: [
      'formatVersion',
      'bundleId',
      'bundleVersion',
      'gitCommit',
      'createdAt',
      'scripts',
      'files',
    ],
    additionalProperties: false,
  },
} as const satisfies Record<string, JSONSchema>;

const scenarioPrepareReq = {
  type: 'object',
  properties: {
    bundleId: { type: 'string', minLength: 2, maxLength: 64, pattern: BUNDLE_ID_PATTERN },
    bundleVersion: { type: 'string', maxLength: 64, pattern: BUNDLE_VERSION_PATTERN },
    artifactSha256: { type: 'string', pattern: SHA256_PATTERN },
    artifactSize: { type: 'integer', minimum: 1, maximum: 104857600 },
    manifest: { type: 'object', additionalProperties: true },
  },
  required: ['bundleId', 'bundleVersion', 'artifactSha256', 'artifactSize', 'manifest'],
  additionalProperties: false,
} as const satisfies JSONSchema;

const scenarioPrepareRes = {
  type: 'object',
  properties: {
    uploadId: { type: 'string' },
    uploadUrl: { type: 'string' },
    artifactKey: { type: 'string' },
    expiresAt: { type: 'number' },
  },
  required: ['uploadId', 'uploadUrl', 'artifactKey', 'expiresAt'],
  additionalProperties: false,
} as const satisfies JSONSchema;

/** 为私有场景包准备不可覆盖的 R2/S3 预签名直传。 */
export const scenarioPrepareApi = {
  req: scenarioPrepareReq,
  res: scenarioPrepareRes,
  pathInfo: {
    path: '/scenario/prepare',
    method: 'post',
    summary: '准备私有场景包不可变发布上传',
  },
  adapter: rawAdapter,
  service: async (context: Context): Promise<FromSchema<typeof scenarioPrepareRes>> => {
    const secret = requirePublishToken(context);
    const input = context.get('bodyObj') as FromSchema<typeof scenarioPrepareReq>;
    const manifest = parseValidatedManifest(input.bundleId, input.bundleVersion, input.manifest);
    const artifactKey = buildScenarioArtifactKey(
      input.bundleId,
      input.bundleVersion,
      input.artifactSha256,
    );
    const metadataKey = buildScenarioMetadataKey(input.bundleId, input.bundleVersion);
    const storageConfig = await getStorageConfigByKey(MOBILE_CLIENT_RELEASE_STORAGE_CONFIG_KEY);
    const missingStorageFields = getMissingPresignedStorageFields(storageConfig);
    if (missingStorageFields.length > 0) {
      invalid(`客户端发布对象存储配置缺少预签名字段: ${missingStorageFields.join(', ')}`);
    }
    const storage = await getStorageByConfigKey(
      context.env,
      MOBILE_CLIENT_RELEASE_STORAGE_CONFIG_KEY,
    );
    const [existingArtifact, existingMetadata] = await Promise.all([
      storage.head(artifactKey),
      storage.head(metadataKey),
    ]).catch((error: unknown) => invalid(classifyStorageConnectionError(error)));
    if (existingArtifact || existingMetadata) {
      invalid('场景包版本或制品路径已存在且不可覆盖');
    }
    const expiresAt = Date.now() + 60 * 60 * 1000;
    const uploadUrl = await storage
      .getPresignedPutUrl(artifactKey, {
        expiresIn: 3600,
        contentType: 'application/gzip',
        customMetadata: { sha256: input.artifactSha256 },
      })
      .catch(() => invalid('对象存储预签名失败，请检查访问密钥和 R2/S3 端点'));
    const uploadId = await signScenarioUploadTicket(
      {
        kind: 'scenario-bundle',
        bundleId: input.bundleId,
        bundleVersion: input.bundleVersion,
        artifactKey,
        artifactSha256: input.artifactSha256,
        artifactSize: input.artifactSize,
        manifest: manifest as unknown as Record<string, unknown>,
        expiresAt,
      },
      secret,
    );
    return { uploadId, uploadUrl, artifactKey, expiresAt };
  },
  permission: false,
} satisfies API;

const scenarioFinalizeReq = {
  type: 'object',
  properties: {
    uploadId: {
      type: 'string',
      minLength: 20,
      maxLength: RELEASE_UPLOAD_TICKET_MAX_LENGTH,
    },
    releaseNotes: { type: ['string', 'null'], nullable: true, maxLength: 4000 },
  },
  required: ['uploadId'],
  additionalProperties: false,
} as const satisfies JSONSchema;

const publishedScenarioBundleSchema = {
  type: 'object',
  properties: PublishedScenarioBundleVO,
  required: Object.keys(PublishedScenarioBundleVO),
  additionalProperties: false,
} as const satisfies JSONSchema;

/** 校验 R2 制品元数据后写入场景包 metadata.json 并幂等更新汇总 index.json。 */
export const scenarioFinalizeApi = {
  req: scenarioFinalizeReq,
  res: publishedScenarioBundleSchema,
  pathInfo: {
    path: '/scenario/finalize',
    method: 'post',
    summary: '完成私有场景包不可变发布并更新索引',
  },
  adapter: rawAdapter,
  service: async (context: Context) => {
    const secret = requirePublishToken(context);
    const input = context.get('bodyObj') as FromSchema<typeof scenarioFinalizeReq>;
    const ticket = await verifyScenarioUploadTicket(input.uploadId, secret);
    const manifest = parseValidatedManifest(ticket.bundleId, ticket.bundleVersion, ticket.manifest);
    const expectedArtifactKey = buildScenarioArtifactKey(
      ticket.bundleId,
      ticket.bundleVersion,
      ticket.artifactSha256,
    );
    if (ticket.artifactKey !== expectedArtifactKey) {
      invalid('场景包上传票据制品路径无效');
    }
    const storage = await getStorageByConfigKey(
      context.env,
      MOBILE_CLIENT_RELEASE_STORAGE_CONFIG_KEY,
    );
    const artifactMeta = await storage
      .head(ticket.artifactKey)
      .catch((error: unknown) => invalid(classifyStorageConnectionError(error)));
    const metadataError = getReleaseArtifactMetadataValidationError(artifactMeta, {
      artifactSize: ticket.artifactSize,
      artifactSha256: ticket.artifactSha256,
    });
    if (metadataError) {
      invalid(metadataError);
    }

    const metadataKey = buildScenarioMetadataKey(ticket.bundleId, ticket.bundleVersion);
    const existingMetadataRaw = await readStorageJson(storage, metadataKey).catch(
      (error: unknown) => invalid(classifyStorageConnectionError(error)),
    );
    const existingEntry = existingMetadataRaw
      ? normalizePublishedBundleEntry(existingMetadataRaw)
      : null;
    if (existingMetadataRaw && existingEntry?.artifactSha256 !== ticket.artifactSha256) {
      invalid('场景包版本已存在且不可覆盖');
    }

    const entry: PublishedScenarioBundle = existingEntry ?? {
      bundleId: ticket.bundleId,
      bundleVersion: ticket.bundleVersion,
      artifactKey: ticket.artifactKey,
      artifactSha256: ticket.artifactSha256,
      artifactSize: ticket.artifactSize,
      releaseNotes: input.releaseNotes ?? null,
      publishedAt: Date.now(),
      manifest,
    };

    if (!existingEntry) {
      await writeStorageJson(storage, metadataKey, entry).catch((error: unknown) =>
        invalid(classifyStorageConnectionError(error)),
      );
    }
    const currentIndex = await readScenarioIndexFromStorage(storage).catch((error: unknown) =>
      invalid(classifyStorageConnectionError(error)),
    );
    const nextIndex = mergePublishedScenarioBundles([entry, ...currentIndex]);
    await writeStorageJson(storage, SCENARIO_BUNDLE_INDEX_KEY, nextIndex).catch((error: unknown) =>
      invalid(classifyStorageConnectionError(error)),
    );
    return entry;
  },
  permission: false,
} satisfies API;

const scenarioListReq = {
  type: 'object',
  properties: {},
  additionalProperties: false,
} as const satisfies JSONSchema;

/** 读取私有 R2 中已发布的场景包清单及各自的 manifest.scripts（不含任何存储签名 URL）。 */
export const scenarioListApi = {
  req: scenarioListReq,
  res: {
    type: 'array',
    items: publishedScenarioBundleSchema,
  } as const satisfies JSONSchema,
  pathInfo: {
    path: '/scenario/list',
    method: 'post',
    summary: '列出已发布的私有场景包清单',
  },
  adapter: bodyUserContextAdapter,
  service: async (
    _params: FromSchema<typeof scenarioListReq>,
    _user: UserObj,
    context: Context,
  ) => {
    return listPublishedScenarioBundles(context.env);
  },
  permission: { action: 'read' },
} satisfies API;
