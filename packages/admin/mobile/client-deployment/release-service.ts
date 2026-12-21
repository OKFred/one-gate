import type { FromSchema, JSONSchema } from 'json-schema-to-ts';

import {
  bodyAdapter,
  bodyUserContextAdapter,
  rawAdapter,
} from '@hodor/core/middleware/encapsulation/adapter';
import { listReqBase } from '@hodor/core/middleware/encapsulation/common.schema';
import type { API } from '@hodor/core/middleware/encapsulation';
import type { Context, UserObj } from '@hodor/core/types/app';
import { getStorageByConfigKey, getStorageConfigByKey } from '../../oss/file/service.js';
import { ClientReleaseVO, type MobileClientRelease } from './model.js';
import { clientDeploymentRepository } from './repository.js';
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
  signUploadTicket,
  validateManifest,
  verifyUploadTicket,
} from './upload-ticket.js';
import { scenarioFinalizeApi, scenarioListApi, scenarioPrepareApi } from './scenario-service.js';

const SHA256_PATTERN = '^[0-9a-f]{64}$';
export const releaseVersionSchema = {
  type: 'string',
  pattern: '^v(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)(?:-[0-9A-Za-z.-]+)?$',
  maxLength: 100,
} as const satisfies JSONSchema;

/** 将发布数据库行转换为不泄露存储签名的接口模型。 */
function releaseView(row: MobileClientRelease) {
  const { manifestJson, ...release } = row;
  return { ...release, manifest: JSON.parse(manifestJson) as unknown };
}

const uploadPrepareReq = {
  type: 'object',
  properties: {
    releaseVersion: releaseVersionSchema,
    artifactSha256: { type: 'string', pattern: SHA256_PATTERN },
    artifactSize: { type: 'integer', minimum: 1, maximum: 104857600 },
    manifest: { type: 'object', additionalProperties: true },
  },
  required: ['releaseVersion', 'artifactSha256', 'artifactSize', 'manifest'],
  additionalProperties: false,
} as const satisfies JSONSchema;
const uploadPrepareRes = {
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

/** 为 CI 准备不可覆盖的 R2/S3 预签名直传。 */
const uploadPrepareApi = {
  req: uploadPrepareReq,
  res: uploadPrepareRes,
  pathInfo: {
    path: '/upload/prepare',
    method: 'post',
    summary: '准备客户端不可变发布上传',
  },
  adapter: rawAdapter,
  service: async (context: Context): Promise<FromSchema<typeof uploadPrepareRes>> => {
    const secret = requirePublishToken(context);
    const input = context.get('bodyObj') as FromSchema<typeof uploadPrepareReq>;
    validateManifest(input.releaseVersion, input.manifest);
    if (await clientDeploymentRepository.getReleaseByVersion(input.releaseVersion)) {
      invalid('客户端版本已存在且不可覆盖');
    }
    const artifactKey = `mobile-client/releases/${input.releaseVersion}/${input.artifactSha256}.tar.gz`;
    const storageConfig = await getStorageConfigByKey(MOBILE_CLIENT_RELEASE_STORAGE_CONFIG_KEY);
    const missingStorageFields = getMissingPresignedStorageFields(storageConfig);
    if (missingStorageFields.length > 0) {
      invalid(`客户端发布对象存储配置缺少预签名字段: ${missingStorageFields.join(', ')}`);
    }
    const storage = await getStorageByConfigKey(
      context.env,
      MOBILE_CLIENT_RELEASE_STORAGE_CONFIG_KEY,
    );
    const existingArtifact = await storage
      .head(artifactKey)
      .catch((error: unknown) => invalid(classifyStorageConnectionError(error)));
    if (existingArtifact) invalid('发布制品路径已存在且不可覆盖');
    const expiresAt = Date.now() + 60 * 60 * 1000;
    const uploadUrl = await storage
      .getPresignedPutUrl(artifactKey, {
        expiresIn: 3600,
        contentType: 'application/gzip',
        customMetadata: { sha256: input.artifactSha256 },
      })
      .catch(() => invalid('对象存储预签名失败，请检查访问密钥和 R2/S3 端点'));
    const uploadId = await signUploadTicket(
      {
        releaseVersion: input.releaseVersion,
        artifactKey,
        artifactSha256: input.artifactSha256,
        artifactSize: input.artifactSize,
        manifest: input.manifest,
        expiresAt,
      },
      secret,
    );
    return { uploadId, uploadUrl, artifactKey, expiresAt };
  },
  permission: false,
} satisfies API;

const uploadFinalizeReq = {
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

/** 在对象元数据校验通过后登记不可变发布。 */
const uploadFinalizeApi = {
  req: uploadFinalizeReq,
  res: {
    type: 'object',
    properties: ClientReleaseVO,
    required: Object.keys(ClientReleaseVO),
    additionalProperties: false,
  } as const satisfies JSONSchema,
  pathInfo: {
    path: '/upload/finalize',
    method: 'post',
    summary: '完成客户端不可变发布',
  },
  adapter: rawAdapter,
  service: async (context: Context) => {
    const secret = requirePublishToken(context);
    const input = context.get('bodyObj') as FromSchema<typeof uploadFinalizeReq>;
    const ticket = await verifyUploadTicket(input.uploadId, secret);
    if (await clientDeploymentRepository.getReleaseByVersion(ticket.releaseVersion)) {
      invalid('客户端版本已存在且不可覆盖');
    }
    const storage = await getStorageByConfigKey(
      context.env,
      MOBILE_CLIENT_RELEASE_STORAGE_CONFIG_KEY,
    );
    const metadata = await storage.head(ticket.artifactKey);
    const metadataError = getReleaseArtifactMetadataValidationError(metadata, {
      artifactSize: ticket.artifactSize,
      artifactSha256: ticket.artifactSha256,
    });
    if (metadataError) {
      console.warn('[MobileClientReleaseFinalize] artifact validation failed', {
        reason: metadataError,
        objectFound: metadata !== null,
        actualSize: metadata?.size ?? null,
        expectedSize: ticket.artifactSize,
        contentType: metadata?.contentType ?? null,
        hasSha256Metadata: metadata?.customMetadata?.sha256 !== undefined,
      });
      invalid(metadataError);
    }
    const release = await clientDeploymentRepository.addRelease({
      releaseVersion: ticket.releaseVersion,
      artifactKey: ticket.artifactKey,
      artifactSha256: ticket.artifactSha256,
      artifactSize: ticket.artifactSize,
      manifestJson: JSON.stringify(ticket.manifest),
      releaseNotes: input.releaseNotes ?? null,
      creatorId: 0,
    });
    return releaseView(release);
  },
  permission: false,
} satisfies API;

const releaseListReq = {
  type: 'object',
  properties: { ...listReqBase },
  required: ['pageNo', 'pageSize'],
  additionalProperties: false,
} as const satisfies JSONSchema;
const releaseListApi = {
  req: releaseListReq,
  res: {
    type: 'object',
    properties: {
      total: { type: 'integer' },
      totalPage: { type: 'integer' },
      currentPage: { type: 'integer' },
      pageNo: { type: 'integer' },
      pageSize: { type: 'integer' },
      list: {
        type: 'array',
        items: {
          type: 'object',
          properties: ClientReleaseVO,
          required: Object.keys(ClientReleaseVO),
          additionalProperties: false,
        },
      },
    },
    required: ['total', 'totalPage', 'currentPage', 'pageNo', 'pageSize', 'list'],
    additionalProperties: false,
  } as const satisfies JSONSchema,
  pathInfo: { path: '/list', method: 'post', summary: '分页查询客户端发布' },
  adapter: bodyAdapter,
  service: async (params: FromSchema<typeof releaseListReq>) => {
    const result = await clientDeploymentRepository.listReleases(params);
    return { ...result, list: result.list.map(releaseView) };
  },
  permission: { action: 'read' },
} satisfies API;

const releaseVersionReq = {
  type: 'object',
  properties: { releaseVersion: releaseVersionSchema },
  required: ['releaseVersion'],
  additionalProperties: false,
} as const satisfies JSONSchema;
const releaseGetApi = {
  req: releaseVersionReq,
  res: uploadFinalizeApi.res,
  pathInfo: { path: '/get', method: 'post', summary: '获取客户端发布详情' },
  adapter: bodyAdapter,
  service: async (params: FromSchema<typeof releaseVersionReq>) => {
    const release = await clientDeploymentRepository.getReleaseByVersion(params.releaseVersion);
    if (!release) invalid('客户端版本不存在');
    return releaseView(release);
  },
  permission: { action: 'read' },
} satisfies API;
const releaseRevokeApi = {
  req: releaseVersionReq,
  res: { type: 'boolean' } as const,
  pathInfo: {
    path: '/revoke',
    method: 'post',
    summary: '撤销客户端版本的新部署资格',
  },
  adapter: bodyUserContextAdapter,
  service: async (
    params: FromSchema<typeof releaseVersionReq>,
    user: UserObj,
  ): Promise<boolean> => {
    const release = await clientDeploymentRepository.getReleaseByVersion(params.releaseVersion);
    if (!release) invalid('客户端版本不存在');
    await clientDeploymentRepository.revokeRelease(release.id, user.id);
    return true;
  },
  permission: { action: 'dispatch' },
} satisfies API;

export const clientReleaseService = {
  uploadPrepare: uploadPrepareApi,
  uploadFinalize: uploadFinalizeApi,
  scenarioPrepare: scenarioPrepareApi,
  scenarioFinalize: scenarioFinalizeApi,
  scenarioList: scenarioListApi,
  list: releaseListApi,
  get: releaseGetApi,
  revoke: releaseRevokeApi,
};
