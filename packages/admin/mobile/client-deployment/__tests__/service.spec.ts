import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Context, UserObj } from '@hodor/core/types/app';
import { setEnv } from '@hodor/core/utils/env';
import type { StorageObjectMetadata, StorageProvider } from '@hodor/core/utils/storage/types';
import * as ossFileService from '../../../oss/file/service.js';
import * as mqttService from '../../../mqtt/service.js';
import type { MobileClientDeployment, MobileClientRelease } from '../model.js';
import { clientDeploymentRepository, type EnvironmentRevisionView } from '../repository.js';

import {
  SCENARIO_BUNDLE_INDEX_KEY,
  buildScenarioArtifactKey,
  buildScenarioMetadataKey,
  classifyStorageConnectionError,
  clientDeploymentService,
  clientEnvironmentService,
  clientReleaseService,
  getMissingPresignedStorageFields,
  getReleaseArtifactMetadataValidationError,
  isSameDeploymentCombination,
  MOBILE_CLIENT_RELEASE_STORAGE_CONFIG_KEY,
  parseReportedDeployment,
  RELEASE_UPLOAD_TICKET_MAX_LENGTH,
  resolveDeploymentEnvironmentConfig,
  resolvePublishedScenarioScript,
} from '../service.js';
import { signUploadTicket, verifyScenarioUploadTicket } from '../upload-ticket.js';

const release = {
  id: 7,
  releaseVersion: 'v2.1.7',
  artifactKey: 'mobile-client/releases/v2.1.7/artifact.tar.gz',
  artifactSha256: 'a'.repeat(64),
  artifactSize: 1024,
  manifestJson: '{}',
  status: 'PUBLISHED',
  releaseNotes: null,
  creatorId: 1,
  updaterId: null,
  createTimeUtc: 1,
  updateTimeUtc: null,
} as const satisfies MobileClientRelease;

const environment = {
  environment: {
    id: 3,
    name: 'production',
    activeRevisionId: 31,
    isEnabled: true,
    creatorId: 1,
    updaterId: null,
    createTimeUtc: 1,
    updateTimeUtc: null,
  },
  revision: {
    id: 31,
    environmentId: 3,
    revision: 1,
    configJson: '{}',
    requiredSecretKeysJson: '[]',
    creatorId: 1,
    createTimeUtc: 1,
  },
  config: {},
  requiredSecretKeys: [],
} as const satisfies EnvironmentRevisionView;

const reportedExtraJson = JSON.stringify({
  deployment: {
    releaseVersion: release.releaseVersion,
    releaseDigest: release.artifactSha256,
    environment: environment.environment.name,
    environmentRevision: environment.revision.revision,
  },
});

const user = { id: 1 } as UserObj;
const context = {} as Context;

describe('客户端版本、环境与部署 HTTP 契约', () => {
  afterEach(() => vi.restoreAllMocks());

  it('finalize 票据上限可容纳大型清单但仍保持有界', () => {
    expect(RELEASE_UPLOAD_TICKET_MAX_LENGTH).toBe(1_000_000);
    expect(RELEASE_UPLOAD_TICKET_MAX_LENGTH).toBeGreaterThan(320_000);
  });

  it('发布制品固定使用独立 OSS 配置且不复用默认配置', () => {
    expect(MOBILE_CLIENT_RELEASE_STORAGE_CONFIG_KEY).toBe('mobile-client-release');
  });

  it('全部接口保持 POST 并使用约定路径', () => {
    expect(
      Object.values(clientReleaseService).map((api) => [api.pathInfo.path, api.pathInfo.method]),
    ).toEqual([
      ['/upload/prepare', 'post'],
      ['/upload/finalize', 'post'],
      ['/scenario/prepare', 'post'],
      ['/scenario/finalize', 'post'],
      ['/scenario/list', 'post'],
      ['/list', 'post'],
      ['/get', 'post'],
      ['/revoke', 'post'],
    ]);
    expect(
      Object.values(clientEnvironmentService).map((api) => [
        api.pathInfo.path,
        api.pathInfo.method,
      ]),
    ).toEqual([
      ['/list', 'post'],
      ['/get', 'post'],
      ['/update', 'post'],
    ]);
    expect(
      Object.values(clientDeploymentService).map((api) => [api.pathInfo.path, api.pathInfo.method]),
    ).toEqual([
      ['/apply', 'post'],
      ['/rollback', 'post'],
      ['/get', 'post'],
      ['/list', 'post'],
    ]);
  });

  it('CI 上传端点仅用发布令牌，其余端点保留后台权限', () => {
    expect(clientReleaseService.uploadPrepare.permission).toBe(false);
    expect(clientReleaseService.uploadFinalize.permission).toBe(false);
    expect(clientReleaseService.scenarioPrepare.permission).toBe(false);
    expect(clientReleaseService.scenarioFinalize.permission).toBe(false);
    expect(clientReleaseService.scenarioList.permission).toEqual({
      action: 'read',
    });
    expect(clientReleaseService.revoke.permission).toEqual({
      action: 'dispatch',
    });
    expect(clientEnvironmentService.update.permission).toEqual({
      action: 'dispatch',
    });
    expect(clientDeploymentService.apply.permission).toEqual({
      action: 'dispatch',
    });
    expect(clientDeploymentService.rollback.permission).toEqual({
      action: 'dispatch',
    });
  });

  it('部署请求默认优雅切换且强制确认字段不可省略绕过服务校验', () => {
    expect(clientDeploymentService.apply.req.properties.activationMode).toMatchObject({
      enum: ['GRACEFUL', 'FORCE'],
      default: 'GRACEFUL',
    });
    expect(clientDeploymentService.apply.req.properties.forceConfirmed).toEqual({
      type: 'boolean',
      default: false,
    });
    expect(clientDeploymentService.apply.req.additionalProperties).toBe(false);
  });

  it('设备当前版本、摘要、环境和修订全部相同时识别为无变化部署', () => {
    const current = parseReportedDeployment(
      JSON.stringify({
        deployment: {
          releaseVersion: 'v2.1.7',
          releaseDigest: 'a'.repeat(64),
          environment: 'production',
          environmentRevision: 1,
          lastDeploymentId: crypto.randomUUID(),
        },
      }),
    );
    const target = {
      releaseVersion: 'v2.1.7',
      releaseDigest: 'a'.repeat(64),
      environment: 'production' as const,
      environmentRevision: 1,
    };

    expect(isSameDeploymentCombination(current, target)).toBe(true);
    expect(
      isSameDeploymentCombination(current, {
        ...target,
        releaseDigest: 'b'.repeat(64),
      }),
    ).toBe(false);
    expect(
      isSameDeploymentCombination(current, {
        ...target,
        environment: 'staging',
      }),
    ).toBe(false);
    expect(
      isSameDeploymentCombination(current, {
        ...target,
        environmentRevision: 2,
      }),
    ).toBe(false);
  });

  it('非法或不完整设备上报不阻断修复部署', () => {
    const target = {
      releaseVersion: 'v2.1.7',
      releaseDigest: 'a'.repeat(64),
      environment: 'production' as const,
      environmentRevision: 1,
    };

    expect(isSameDeploymentCombination(parseReportedDeployment('not-json'), target)).toBe(false);
    expect(
      isSameDeploymentCombination(
        parseReportedDeployment(
          JSON.stringify({
            deployment: {
              releaseVersion: target.releaseVersion,
              environment: target.environment,
              environmentRevision: target.environmentRevision,
            },
          }),
        ),
        target,
      ),
    ).toBe(false);
  });

  it('apply 在写审计和下发命令前拒绝设备当前组合', async () => {
    vi.spyOn(clientDeploymentRepository, 'getDevice').mockResolvedValue({
      isEnabled: true,
      reportedExtraJson,
    });
    vi.spyOn(clientDeploymentRepository, 'getReleaseByVersion').mockResolvedValue(release);
    vi.spyOn(clientDeploymentRepository, 'ensureEnvironments').mockResolvedValue();
    vi.spyOn(clientDeploymentRepository, 'getActiveEnvironmentRevision').mockResolvedValue(
      environment,
    );
    const addDeployment = vi.spyOn(clientDeploymentRepository, 'addDeployment');

    await expect(
      clientDeploymentService.apply.service(
        {
          clientId: 'phone-001',
          releaseVersion: release.releaseVersion,
          environment: environment.environment.name,
        },
        user,
        context,
      ),
    ).rejects.toMatchObject({
      meta: { message: '设备已运行目标版本和环境修订' },
    });
    expect(addDeployment).not.toHaveBeenCalled();
  });

  it('rollback 在写审计和下发命令前拒绝设备当前组合', async () => {
    const source = {
      id: 9,
      deploymentId: '11111111-1111-4111-8111-111111111111',
      clientId: 'phone-001',
      activeClientId: null,
      releaseId: 8,
      releaseVersion: 'v2.1.8',
      releaseDigest: 'b'.repeat(64),
      environmentRevisionId: 41,
      environment: 'staging',
      environmentRevision: 2,
      activationMode: 'GRACEFUL',
      drainTimeoutMs: 900_000,
      phase: 'SUCCEEDED',
      previousReleaseVersion: release.releaseVersion,
      previousReleaseDigest: release.artifactSha256,
      previousEnvironment: environment.environment.name,
      previousEnvironmentRevision: environment.revision.revision,
      resultCode: null,
      resultMessage: null,
      expiresAtUtc: 2,
      startedAtUtc: 1,
      finishedAtUtc: 2,
      creatorId: 1,
      updaterId: null,
      createTimeUtc: 1,
      updateTimeUtc: 2,
    } as const satisfies MobileClientDeployment;
    vi.spyOn(clientDeploymentRepository, 'getDeployment').mockResolvedValue(source);
    vi.spyOn(clientDeploymentRepository, 'getReleaseByVersion').mockResolvedValue(release);
    vi.spyOn(clientDeploymentRepository, 'getEnvironment').mockResolvedValue(
      environment.environment,
    );
    vi.spyOn(clientDeploymentRepository, 'getEnvironmentRevision').mockResolvedValue(environment);
    vi.spyOn(clientDeploymentRepository, 'getDevice').mockResolvedValue({
      isEnabled: true,
      reportedExtraJson,
    });
    const addDeployment = vi.spyOn(clientDeploymentRepository, 'addDeployment');

    await expect(
      clientDeploymentService.rollback.service(
        { deploymentId: source.deploymentId },
        user,
        context,
      ),
    ).rejects.toMatchObject({
      meta: { message: '设备已运行回滚目标版本和环境修订' },
    });
    expect(addDeployment).not.toHaveBeenCalled();
  });

  it('环境模板接口只接受配置和本地密钥键名', () => {
    expect(Object.keys(clientEnvironmentService.update.req.properties)).toEqual([
      'environment',
      'config',
      'requiredSecretKeys',
    ]);
    expect(clientEnvironmentService.update.req.additionalProperties).toBe(false);
  });

  it('预签名存储配置按提供商报告缺失字段且不返回配置值', () => {
    expect(
      getMissingPresignedStorageFields({
        provider: 'S3',
        endpoint: 'https://example.invalid',
      }),
    ).toEqual(['bucket', 'accessKey', 'secretKey', 'region']);
    expect(
      getMissingPresignedStorageFields({
        provider: 'S3',
        endpoint: 'https://example.invalid',
        region: 'ap-southeast-1',
        bucket: 'releases',
        accessKey: 'configured',
        secretKey: 'configured',
      }),
    ).toEqual([]);
    expect(
      getMissingPresignedStorageFields({
        provider: 'R2',
        bucket: 'hodor',
        accessKey: 'configured',
        secretKey: 'configured',
      }),
    ).toEqual(['accountId']);
    expect(
      getMissingPresignedStorageFields({
        provider: 'R2',
        bucket: 'hodor',
        accessKey: 'configured',
        secretKey: 'configured',
        accountId: 'configured',
      }),
    ).toEqual([]);
  });

  it('对象存储连接异常只返回固定安全分类', () => {
    expect(classifyStorageConnectionError({ name: 'SignatureDoesNotMatch' })).toBe(
      '对象存储连接检查失败: S3 签名或 Region 不匹配',
    );
    expect(
      classifyStorageConnectionError({
        name: 'S3ServiceException',
        $metadata: { httpStatusCode: 403 },
      }),
    ).toBe('对象存储连接检查失败: S3 Access Key 无效或权限不足');
    expect(
      classifyStorageConnectionError({
        name: 'S3ServiceException',
        code: 'NoSuchBucket',
        $metadata: { httpStatusCode: 404 },
      }),
    ).toBe('对象存储连接检查失败: Bucket 不存在');
    expect(classifyStorageConnectionError(new TypeError('secret endpoint'))).toBe(
      '对象存储连接检查失败: Endpoint 不可达或 TLS/网络异常',
    );
    expect(classifyStorageConnectionError({ unexpected: 'secret' })).toBe(
      '对象存储连接检查失败: 请核对 Provider、Endpoint、Region、Bucket 和访问密钥',
    );
  });

  it('finalize 兼容不回传自定义摘要的 S3 服务', () => {
    const expected = {
      artifactSize: 2_128_000,
      artifactSha256: 'a'.repeat(64),
    };

    expect(
      getReleaseArtifactMetadataValidationError(
        {
          key: 'mobile-client/releases/v2.0.1/artifact.tar.gz',
          size: expected.artifactSize,
          contentType: 'application/gzip',
        },
        expected,
      ),
    ).toBeNull();
    expect(
      getReleaseArtifactMetadataValidationError(
        {
          key: 'mobile-client/releases/v2.0.1/artifact.tar.gz',
          size: expected.artifactSize,
          contentType: 'application/gzip',
          customMetadata: { sha256: expected.artifactSha256 },
        },
        expected,
      ),
    ).toBeNull();
  });

  it('finalize 拒绝缺失对象及不一致的大小、MIME 和显式摘要', () => {
    const expected = {
      artifactSize: 2_128_000,
      artifactSha256: 'a'.repeat(64),
    };

    expect(getReleaseArtifactMetadataValidationError(null, expected)).toBe('上传制品不存在');
    expect(
      getReleaseArtifactMetadataValidationError(
        { key: 'artifact.tar.gz', size: expected.artifactSize - 1 },
        expected,
      ),
    ).toBe('上传制品大小与票据不一致');
    expect(
      getReleaseArtifactMetadataValidationError(
        { key: 'artifact.tar.gz', size: expected.artifactSize },
        expected,
      ),
    ).toBe('上传制品 MIME 与发布格式不一致');
    expect(
      getReleaseArtifactMetadataValidationError(
        {
          key: 'artifact.tar.gz',
          size: expected.artifactSize,
          contentType: 'application/octet-stream',
        },
        expected,
      ),
    ).toBe('上传制品 MIME 与发布格式不一致');
    expect(
      getReleaseArtifactMetadataValidationError(
        {
          key: 'artifact.tar.gz',
          size: expected.artifactSize,
          contentType: 'application/gzip',
          customMetadata: { sha256: 'b'.repeat(64) },
        },
        expected,
      ),
    ).toBe('上传制品摘要元数据与票据不一致');
  });

  it('私有 R2 ScenarioBundle prepare/finalize/list 与部署预签名注入完整闭环', async () => {
    setEnv({ MOBILE_RELEASE_PUBLISH_TOKEN: 'scenario-publish-secret' });
    const objects = new Map<
      string,
      { body: string; contentType?: string; size: number; customMetadata?: Record<string, string> }
    >();
    const fakeStorage: StorageProvider = {
      async getPresignedPutUrl(key) {
        return `https://r2.example.com/put/${key}?sig=put`;
      },
      async getPresignedGetUrl(key, options) {
        return `https://r2.example.com/get/${key}?ttl=${String(options?.expiresIn ?? 0)}`;
      },
      async get(key) {
        const entry = objects.get(key);
        return entry ? new TextEncoder().encode(entry.body) : null;
      },
      async put(key, body, options) {
        const text =
          typeof body === 'string'
            ? body
            : body instanceof Uint8Array
              ? new TextDecoder().decode(body)
              : await new Response(body).text();
        objects.set(key, {
          body: text,
          contentType: options?.contentType,
          size: new TextEncoder().encode(text).byteLength,
          customMetadata: options?.customMetadata,
        });
      },
      async delete(key) {
        objects.delete(key);
      },
      async head(key): Promise<StorageObjectMetadata | null> {
        const entry = objects.get(key);
        if (!entry) return null;
        return {
          key,
          size: entry.size,
          contentType: entry.contentType,
          customMetadata: entry.customMetadata,
        };
      },
      async list() {
        return { objects: [], isTruncated: false };
      },
    };

    const mockUserContext = (activeUser?: UserObj) =>
      ({
        env: {},
        get: (key: string) => {
          if (key === 'userObj') return activeUser;
          if (key === 'bodyObj') return {};
          return undefined;
        },
      }) as unknown as Context;

    // 未登录上下文调用 scenario/list 时由 withUserAuth 统一拒绝
    await expect(
      clientReleaseService.scenarioList.service(mockUserContext()),
    ).rejects.toMatchObject({
      meta: { message: '用户未登录或会话已失效' },
    });

    // 未配置存储时 scenario/list 优雅返回空数组，不抛 500
    vi.spyOn(ossFileService, 'getStorageByConfigKey').mockRejectedValueOnce(
      new Error('storage not configured'),
    );
    await expect(clientReleaseService.scenarioList.service(mockUserContext(user))).resolves.toEqual(
      [],
    );

    vi.spyOn(ossFileService, 'getStorageConfigByKey').mockResolvedValue({
      provider: 'r2',
      bucket: 'mobile-client-releases',
      accountId: 'acc-1',
      accessKey: 'ak',
      secretKey: 'sk',
    });
    vi.spyOn(ossFileService, 'getStorageByConfigKey').mockResolvedValue(fakeStorage);

    // index.json 尚不存在时也优雅返回空数组
    await expect(clientReleaseService.scenarioList.service(mockUserContext(user))).resolves.toEqual(
      [],
    );

    const shaV1 = '1'.repeat(64);
    const shaV2 = '2'.repeat(64);
    const makeManifest = (bundleVersion: string) => ({
      formatVersion: 1,
      bundleId: 'acme-ops',
      bundleVersion,
      gitCommit: 'abcdef123456',
      createdAt: '2026-01-01T00:00:00.000Z',
      scripts: [
        {
          scriptId: 'acme.demo.run',
          title: 'Demo Scenario',
          kind: 'autojs',
          entryFile: 'scripts/demo.js',
          version: bundleVersion === 'v1.0.0' ? 1 : 2,
          defaultTimeoutMs: 30_000,
          maxTimeoutMs: 60_000,
          paramsSchema: {
            type: 'object',
            required: ['keyword'],
            additionalProperties: false,
            properties: {
              keyword: { type: 'string', minLength: 1 },
            },
          },
        },
      ],
      files: {
        'scripts/demo.js': '3'.repeat(64),
      },
    });

    const mockContext = (body: unknown, token = 'scenario-publish-secret') =>
      ({
        env: {},
        req: {
          header: (name: string) =>
            name.toLowerCase() === 'authorization' ? `Bearer ${token}` : undefined,
        },
        get: (key: string) => (key === 'bodyObj' ? body : undefined),
      }) as unknown as Context;

    // 校验 manifest.bundleVersion 与请求不一致时拒绝
    await expect(
      clientReleaseService.scenarioPrepare.service(
        mockContext({
          bundleId: 'acme-ops',
          bundleVersion: 'v1.0.0',
          artifactSha256: shaV1,
          artifactSize: 512,
          manifest: makeManifest('v1.0.1'),
        }),
      ),
    ).rejects.toMatchObject({
      meta: { message: '场景包清单与请求 bundleId 或 bundleVersion 不一致' },
    });

    // 客户端发布票据不能混用于 scenario/finalize
    const releaseTicket = await signUploadTicket(
      {
        releaseVersion: 'v1.0.0',
        artifactKey: 'mobile-client/releases/v1.0.0/x.tar.gz',
        artifactSha256: shaV1,
        artifactSize: 512,
        manifest: {},
        expiresAt: Date.now() + 60_000,
      },
      'scenario-publish-secret',
    );
    await expect(
      verifyScenarioUploadTicket(releaseTicket, 'scenario-publish-secret'),
    ).rejects.toMatchObject({
      meta: { message: '场景包上传票据内容无效' },
    });

    // 正常 prepare + 上传 + finalize v1.0.0 与 v1.1.0
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_001_000);
    const preparedV1 = await clientReleaseService.scenarioPrepare.service(
      mockContext({
        bundleId: 'acme-ops',
        bundleVersion: 'v1.0.0',
        artifactSha256: shaV1,
        artifactSize: 512,
        manifest: makeManifest('v1.0.0'),
      }),
    );
    expect(preparedV1.artifactKey).toBe(buildScenarioArtifactKey('acme-ops', 'v1.0.0', shaV1));
    objects.set(preparedV1.artifactKey, {
      body: 'binary-tar-gz',
      contentType: 'application/gzip',
      size: 512,
      customMetadata: { sha256: shaV1 },
    });
    const finalizedV1 = await clientReleaseService.scenarioFinalize.service(
      mockContext({ uploadId: preparedV1.uploadId, releaseNotes: 'Initial bundle' }),
    );
    expect(finalizedV1.bundleVersion).toBe('v1.0.0');
    expect(objects.has(buildScenarioMetadataKey('acme-ops', 'v1.0.0'))).toBe(true);
    expect(objects.has(SCENARIO_BUNDLE_INDEX_KEY)).toBe(true);

    // 重复 prepare 已存在版本必须拒绝覆盖
    await expect(
      clientReleaseService.scenarioPrepare.service(
        mockContext({
          bundleId: 'acme-ops',
          bundleVersion: 'v1.0.0',
          artifactSha256: shaV1,
          artifactSize: 512,
          manifest: makeManifest('v1.0.0'),
        }),
      ),
    ).rejects.toMatchObject({
      meta: { message: '场景包版本或制品路径已存在且不可覆盖' },
    });

    // 同票据重试 finalize 保持同 bundleId@bundleVersion 幂等去重
    await clientReleaseService.scenarioFinalize.service(
      mockContext({ uploadId: preparedV1.uploadId, releaseNotes: 'Initial bundle' }),
    );

    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_002_000);
    const preparedV2 = await clientReleaseService.scenarioPrepare.service(
      mockContext({
        bundleId: 'acme-ops',
        bundleVersion: 'v1.1.0',
        artifactSha256: shaV2,
        artifactSize: 640,
        manifest: makeManifest('v1.1.0'),
      }),
    );
    objects.set(preparedV2.artifactKey, {
      body: 'binary-tar-gz-v2',
      contentType: 'application/gzip',
      size: 640,
      customMetadata: { sha256: shaV2 },
    });
    await clientReleaseService.scenarioFinalize.service(
      mockContext({ uploadId: preparedV2.uploadId, releaseNotes: 'Second bundle' }),
    );

    // list 返回按发布时间倒序且无任何预签名 URL
    const listed = await clientReleaseService.scenarioList.service(mockUserContext(user));
    expect(listed.map((item) => item.bundleVersion)).toEqual(['v1.1.0', 'v1.0.0']);
    expect(JSON.stringify(listed)).not.toContain('r2.example.com');
    expect(listed[0]?.manifest.scripts[0]?.scriptId).toBe('acme.demo.run');

    // resolvePublishedScenarioScript 支持按设备已上报版本匹配或回退最新版本
    await expect(resolvePublishedScenarioScript('acme.demo.run')).resolves.toMatchObject({
      version: 2,
    });
    await expect(
      resolvePublishedScenarioScript('acme.demo.run', { preferredVersions: [1] }),
    ).resolves.toMatchObject({
      version: 1,
    });

    // 部署命令为 scenarioBundles 注入 1 小时有效 artifactUrl，且不污染原配置对象
    const persistedConfig: Record<string, unknown> = {
      featureFlag: true,
      scenarioBundles: [
        {
          bundleId: 'acme-ops',
          bundleVersion: 'v1.0.0',
          artifactSha256: shaV1,
          artifactSize: 512,
        },
      ],
    };
    const resolvedConfig = await resolveDeploymentEnvironmentConfig(persistedConfig, fakeStorage);
    expect(persistedConfig.scenarioBundles).toEqual([
      {
        bundleId: 'acme-ops',
        bundleVersion: 'v1.0.0',
        artifactSha256: shaV1,
        artifactSize: 512,
      },
    ]);
    expect(resolvedConfig.scenarioBundles).toEqual([
      {
        bundleId: 'acme-ops',
        bundleVersion: 'v1.0.0',
        artifactSha256: shaV1,
        artifactSize: 512,
        artifactKey: preparedV1.artifactKey,
        artifactUrl: `https://r2.example.com/get/${preparedV1.artifactKey}?ttl=3600`,
      },
    ]);

    // 通过 apply 全链路验证 MQTT 下发命令携带预签名 scenarioBundles URL
    const publishSpy = vi
      .spyOn(mqttService, 'publishDeviceManagementCommand')
      .mockResolvedValue({ traceId: 'deploy-trace-1' });
    vi.spyOn(clientDeploymentRepository, 'getDevice').mockResolvedValue({
      isEnabled: true,
      reportedExtraJson: '{}',
    });
    vi.spyOn(clientDeploymentRepository, 'getReleaseByVersion').mockResolvedValue(release);
    vi.spyOn(clientDeploymentRepository, 'ensureEnvironments').mockResolvedValue();
    vi.spyOn(clientDeploymentRepository, 'getActiveEnvironmentRevision').mockResolvedValue({
      ...environment,
      config: persistedConfig,
    });
    vi.spyOn(clientDeploymentRepository, 'getActiveDeploymentByClientId').mockResolvedValue(
      undefined,
    );
    vi.spyOn(clientDeploymentRepository, 'addDeployment').mockImplementation(
      async (row) =>
        ({
          id: 99,
          updaterId: null,
          createTimeUtc: 1_800_000_002_000,
          updateTimeUtc: null,
          ...row,
        }) as MobileClientDeployment,
    );

    await clientDeploymentService.apply.service(
      {
        clientId: 'phone-001',
        releaseVersion: release.releaseVersion,
        environment: 'production',
      },
      { id: 1, userId: 1, username: 'admin' } as UserObj,
      context,
    );

    expect(publishSpy).toHaveBeenCalledOnce();
    expect(publishSpy.mock.calls[0]?.[0]?.payload).toMatchObject({
      environment: {
        config: {
          featureFlag: true,
          scenarioBundles: [
            {
              bundleId: 'acme-ops',
              bundleVersion: 'v1.0.0',
              artifactKey: preparedV1.artifactKey,
              artifactUrl: `https://r2.example.com/get/${preparedV1.artifactKey}?ttl=3600`,
            },
          ],
        },
      },
    });
    expect(JSON.stringify(persistedConfig)).not.toContain('artifactUrl');
    setEnv({ MOBILE_RELEASE_PUBLISH_TOKEN: '' });
  });

  it('受限 MIME 存储桶拒绝 application/json (415 InvalidMimeType) 时自动回退 application/gzip 写入 UTF-8 JSON', async () => {
    setEnv({ MOBILE_RELEASE_PUBLISH_TOKEN: 'scenario-mime-secret' });
    const objects = new Map<
      string,
      { body: Uint8Array; contentType?: string; customMetadata?: Record<string, string> }
    >();
    const putContentTypes: Array<{ key: string; contentType?: string }> = [];

    const gzipOnlyBucketStorage: StorageProvider = {
      async getPresignedPutUrl(key) {
        return `https://s3.supabase.example.com/put/${key}`;
      },
      async getPresignedGetUrl(key) {
        return `https://s3.supabase.example.com/get/${key}`;
      },
      async get(key) {
        return objects.get(key)?.body ?? null;
      },
      async put(key, body, options) {
        putContentTypes.push({ key, contentType: options?.contentType });
        if (options?.contentType === 'application/json') {
          throw Object.assign(new Error('mime type application/json is not supported'), {
            name: 'InvalidMimeType',
            Code: 'InvalidMimeType',
            $metadata: { httpStatusCode: 415 },
          });
        }
        const bytes =
          typeof body === 'string'
            ? new TextEncoder().encode(body)
            : body instanceof Uint8Array
              ? body
              : new Uint8Array(await new Response(body).arrayBuffer());
        objects.set(key, {
          body: bytes,
          contentType: options?.contentType,
          customMetadata: options?.customMetadata,
        });
      },
      async delete(key) {
        objects.delete(key);
      },
      async head(key): Promise<StorageObjectMetadata | null> {
        const found = objects.get(key);
        if (!found) return null;
        return {
          key,
          size: found.body.byteLength,
          contentType: found.contentType,
          customMetadata: found.customMetadata,
        };
      },
      async list() {
        return { objects: [], isTruncated: false };
      },
    };

    vi.spyOn(ossFileService, 'getStorageConfigByKey').mockResolvedValue({
      provider: 'S3',
      endpoint: 'https://s3.supabase.example.com/storage/v1/s3',
      region: 'ap-southeast-1',
      bucket: 'mobile-client-releases',
      accessKey: 'ak',
      secretKey: 'sk',
    });
    vi.spyOn(ossFileService, 'getStorageByConfigKey').mockResolvedValue(gzipOnlyBucketStorage);

    const sha = '9'.repeat(64);
    const manifest = {
      formatVersion: 1,
      bundleId: 'mime-test',
      bundleVersion: 'v0.2.0',
      gitCommit: '1234567890abcdef',
      createdAt: '2026-12-21T00:00:00.000Z',
      scripts: [
        {
          scriptId: 'mime.demo.run',
          title: 'MIME Fallback Demo',
          kind: 'autojs',
          entryFile: 'scripts/run.js',
          version: 1,
          defaultTimeoutMs: 15_000,
          maxTimeoutMs: 30_000,
        },
      ],
      files: {
        'scripts/run.js': '8'.repeat(64),
      },
    };

    const makeAuthCtx = (body: unknown) =>
      ({
        env: {},
        req: {
          header: (name: string) =>
            name.toLowerCase() === 'authorization' ? 'Bearer scenario-mime-secret' : undefined,
        },
        get: (key: string) => (key === 'bodyObj' ? body : key === 'userObj' ? user : undefined),
      }) as unknown as Context;

    const prepared = await clientReleaseService.scenarioPrepare.service(
      makeAuthCtx({
        bundleId: 'mime-test',
        bundleVersion: 'v0.2.0',
        artifactSha256: sha,
        artifactSize: 256,
        manifest,
      }),
    );

    objects.set(prepared.artifactKey, {
      body: new Uint8Array(256),
      contentType: 'application/gzip',
      customMetadata: { sha256: sha },
    });

    const finalized = await clientReleaseService.scenarioFinalize.service(
      makeAuthCtx({ uploadId: prepared.uploadId, releaseNotes: 'Supabase gzip bucket compat' }),
    );
    expect(finalized.bundleId).toBe('mime-test');

    // 验证 metadata.json 与 index.json 均先尝试 application/json 后回退 application/gzip 成功落盘
    const metadataKey = buildScenarioMetadataKey('mime-test', 'v0.2.0');
    expect(objects.get(metadataKey)?.contentType).toBe('application/gzip');
    expect(objects.get(SCENARIO_BUNDLE_INDEX_KEY)?.contentType).toBe('application/gzip');
    expect(
      putContentTypes
        .filter((entry) => entry.key === metadataKey)
        .map((entry) => entry.contentType),
    ).toEqual(['application/json', 'application/gzip']);

    // 回读列表可无损解析 UTF-8 JSON 内容
    const listed = await clientReleaseService.scenarioList.service(makeAuthCtx({}));
    expect(listed).toHaveLength(1);
    expect(listed[0]?.bundleId).toBe('mime-test');
    expect(listed[0]?.releaseNotes).toBe('Supabase gzip bucket compat');

    // 非 415 权限异常（如 403 AccessDenied）不得被吞掉或误回退
    const deniedStorage: StorageProvider = {
      ...gzipOnlyBucketStorage,
      async put() {
        throw Object.assign(new Error('Access Denied'), {
          name: 'AccessDenied',
          $metadata: { httpStatusCode: 403 },
        });
      },
    };
    vi.spyOn(ossFileService, 'getStorageByConfigKey').mockResolvedValueOnce(deniedStorage);
    const prepared2 = await clientReleaseService.scenarioPrepare.service(
      makeAuthCtx({
        bundleId: 'mime-denied',
        bundleVersion: 'v0.2.0',
        artifactSha256: sha,
        artifactSize: 256,
        manifest: { ...manifest, bundleId: 'mime-denied' },
      }),
    );
    objects.set(prepared2.artifactKey, {
      body: new Uint8Array(256),
      contentType: 'application/gzip',
      customMetadata: { sha256: sha },
    });
    vi.spyOn(ossFileService, 'getStorageByConfigKey').mockResolvedValueOnce(deniedStorage);
    await expect(
      clientReleaseService.scenarioFinalize.service(makeAuthCtx({ uploadId: prepared2.uploadId })),
    ).rejects.toMatchObject({
      meta: { message: '对象存储连接检查失败: S3 Access Key 无效或权限不足' },
    });

    setEnv({ MOBILE_RELEASE_PUBLISH_TOKEN: '' });
  });
});
