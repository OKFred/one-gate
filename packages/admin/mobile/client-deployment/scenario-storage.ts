import {
  isValidScenarioBundleId,
  isValidScenarioBundleVersion,
  matchesScenarioBinding,
  type ScenarioBinding,
  parseScenarioBundleManifest,
  parseScenarioBundleReference,
  type ScenarioBundleManifest,
  type ScenarioBundleReference,
  type ScenarioScriptDefinition,
} from '@this-time-tech/rpa-mobile-protocol';

import type { StorageProvider, StoragePutBody } from '@hodor/core/utils/storage/types';
import { getStorageByConfigKey } from '../../oss/file/service.js';
import {
  MOBILE_CLIENT_RELEASE_STORAGE_CONFIG_KEY,
  classifyStorageConnectionError,
  hasText,
  invalid,
} from './storage-validation.js';

export const SCENARIO_BUNDLE_INDEX_KEY = 'mobile-client/scenarios/index.json';

export interface PublishedScenarioBundle {
  bundleId: string;
  bundleVersion: string;
  artifactKey: string;
  artifactSha256: string;
  artifactSize: number;
  releaseNotes: string | null;
  publishedAt: number;
  manifest: ScenarioBundleManifest;
}

/** 构造不可变场景包 tar.gz 在私有存储桶内的对象键。 */
export function buildScenarioArtifactKey(
  bundleId: string,
  bundleVersion: string,
  artifactSha256: string,
): string {
  return `mobile-client/scenarios/${bundleId}/${bundleVersion}/${artifactSha256}.tar.gz`;
}

/** 构造不可变场景包元数据在私有存储桶内的对象键。 */
export function buildScenarioMetadataKey(bundleId: string, bundleVersion: string): string {
  return `mobile-client/scenarios/${bundleId}/${bundleVersion}/metadata.json`;
}

function isMissingObjectError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || Array.isArray(error)) return false;
  const record = error as Record<string, unknown>;
  const codes = [record.name, record.code, record.Code].filter(hasText);
  if (codes.includes('NoSuchBucket')) return false;
  if (codes.includes('NotFound') || codes.includes('NoSuchKey')) return true;
  const metadata = record.$metadata;
  if (typeof metadata !== 'object' || metadata === null || Array.isArray(metadata)) return false;
  return (metadata as Record<string, unknown>).httpStatusCode === 404;
}

async function readStorageBodyText(
  body: ReadableStream | Uint8Array | Buffer | null,
): Promise<string | null> {
  if (!body) return null;
  if (body instanceof Uint8Array) {
    return new TextDecoder().decode(body);
  }
  return new Response(body).text();
}

export async function readStorageJson(storage: StorageProvider, key: string): Promise<unknown> {
  const head = await storage.head(key);
  if (!head) return null;
  const raw = await storage.get(key).catch((error: unknown) => {
    if (isMissingObjectError(error)) return null;
    throw error;
  });
  const text = await readStorageBodyText(raw);
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** 判断存储层是否因 Bucket MIME 白名单（如仅允许 `application/gzip`）拒绝了 `application/json` 写入。 */
export function isUnsupportedJsonMimeError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || Array.isArray(error)) return false;
  const record = error as Record<string, unknown>;
  const codes = [record.name, record.code, record.Code].filter(hasText);
  if (codes.some((code) => code === 'InvalidMimeType' || code === 'UnsupportedMediaType')) {
    return true;
  }
  const metadata = record.$metadata;
  const httpStatus =
    typeof metadata === 'object' && metadata !== null && !Array.isArray(metadata)
      ? (metadata as Record<string, unknown>).httpStatusCode
      : record.statusCode;
  if (httpStatus === 415) return true;
  return typeof record.message === 'string' && /\bInvalidMimeType\b/i.test(record.message);
}

export async function writeStorageJson(
  storage: StorageProvider,
  key: string,
  value: unknown,
): Promise<void> {
  const jsonText = JSON.stringify(value, null, 2);
  try {
    await storage.put(key, jsonText, { contentType: 'application/json' });
  } catch (error: unknown) {
    if (!isUnsupportedJsonMimeError(error)) {
      throw error;
    }
    const utf8Bytes: StoragePutBody = new TextEncoder().encode(jsonText);
    await storage.put(key, utf8Bytes, { contentType: 'application/gzip' });
  }
}

function parsePublishedAt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.trunc(value);
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }
  return null;
}

export function normalizePublishedBundleEntry(raw: unknown): PublishedScenarioBundle | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (
    !isValidScenarioBundleId(record.bundleId) ||
    !isValidScenarioBundleVersion(record.bundleVersion) ||
    typeof record.artifactSha256 !== 'string' ||
    !/^[0-9a-f]{64}$/.test(record.artifactSha256) ||
    typeof record.artifactSize !== 'number' ||
    !Number.isSafeInteger(record.artifactSize) ||
    record.artifactSize <= 0 ||
    record.artifactSize > 104_857_600
  ) {
    return null;
  }
  const expectedArtifactKey = buildScenarioArtifactKey(
    record.bundleId,
    record.bundleVersion,
    record.artifactSha256,
  );
  const artifactKey =
    typeof record.artifactKey === 'string' && record.artifactKey === expectedArtifactKey
      ? record.artifactKey
      : expectedArtifactKey;
  const publishedAt = parsePublishedAt(record.publishedAt);
  if (publishedAt === null) return null;
  const releaseNotes =
    typeof record.releaseNotes === 'string' ? record.releaseNotes.slice(0, 4000) : null;
  try {
    const manifest = parseScenarioBundleManifest(record.manifest);
    if (manifest.bundleId !== record.bundleId || manifest.bundleVersion !== record.bundleVersion) {
      return null;
    }
    return {
      bundleId: record.bundleId,
      bundleVersion: record.bundleVersion,
      artifactKey,
      artifactSha256: record.artifactSha256,
      artifactSize: record.artifactSize,
      releaseNotes,
      publishedAt,
      manifest,
    };
  } catch {
    return null;
  }
}

/** 对场景包发布记录按发布时间倒序排列，并按 bundleId@bundleVersion 幂等去重。 */
export function mergePublishedScenarioBundles(
  entries: readonly PublishedScenarioBundle[],
): PublishedScenarioBundle[] {
  const sorted = [...entries].sort((left, right) => right.publishedAt - left.publishedAt);
  const seen = new Set<string>();
  const deduped: PublishedScenarioBundle[] = [];
  for (const item of sorted) {
    const identity = `${item.bundleId}@${item.bundleVersion}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    deduped.push(item);
  }
  return deduped;
}

/** 从指定存储实例读取已发布的场景包索引（不存在或格式损坏时返回空数组）。 */
export async function readScenarioIndexFromStorage(
  storage: StorageProvider,
): Promise<PublishedScenarioBundle[]> {
  const parsed = await readStorageJson(storage, SCENARIO_BUNDLE_INDEX_KEY);
  const rawList = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' &&
        parsed !== null &&
        Array.isArray((parsed as { bundles?: unknown }).bundles)
      ? (parsed as { bundles: unknown[] }).bundles
      : [];
  const validEntries = rawList
    .map(normalizePublishedBundleEntry)
    .filter((entry): entry is PublishedScenarioBundle => entry !== null);
  return mergePublishedScenarioBundles(validEntries);
}

/**
 * 从私有 R2/S3 存储桶读取已发布的场景包清单。
 * 若尚未配置 `mobile-client-release` 存储或 `index.json` 对象不存在，优雅返回空数组。
 */
export async function listPublishedScenarioBundles(
  env?: unknown,
): Promise<PublishedScenarioBundle[]> {
  try {
    const storage = await getStorageByConfigKey(env, MOBILE_CLIENT_RELEASE_STORAGE_CONFIG_KEY);
    return await readScenarioIndexFromStorage(storage);
  } catch {
    return [];
  }
}

/**
 * 从私有 R2 场景包汇总索引中解析指定 scriptId 的脚本定义。
 * 若目标设备已上报特定版本且该版本已在索引中发布，则优先匹配该版本，否则返回最新发布定义。
 */
export async function resolvePublishedScenarioScript(
  scriptId: string,
  options?: { env?: unknown; preferredVersions?: readonly number[]; scenario?: ScenarioBinding },
): Promise<ScenarioScriptDefinition | undefined> {
  const bundles = await listPublishedScenarioBundles(options?.env);
  const candidates: ScenarioScriptDefinition[] = [];
  for (const bundle of bundles) {
    if (options?.scenario && !matchesScenarioBinding(bundle, options.scenario)) continue;
    for (const script of bundle.manifest.scripts) {
      if (script.scriptId === scriptId) {
        candidates.push(script);
      }
    }
  }
  if (candidates.length === 0) return undefined;
  if (options?.preferredVersions && options.preferredVersions.length > 0) {
    const preferredSet = new Set(options.preferredVersions);
    const matched = candidates.find((item) => preferredSet.has(item.version));
    if (matched) return matched;
  }
  return candidates[0];
}

/** 为部署命令中的 scenarioBundles 校验对象存在性并注入 1 小时有效预签名下载链接（不修改持久化配置）。 */
export async function resolveDeploymentEnvironmentConfig(
  config: Record<string, unknown>,
  storage: StorageProvider,
): Promise<Record<string, unknown>> {
  if (!Object.hasOwn(config, 'scenarioBundles') || config.scenarioBundles === undefined) {
    return config;
  }
  if (!Array.isArray(config.scenarioBundles)) {
    invalid('环境配置 scenarioBundles 必须是数组');
  }
  const resolvedBundles: ScenarioBundleReference[] = [];
  for (const rawItem of config.scenarioBundles) {
    let ref: ScenarioBundleReference;
    try {
      ref = parseScenarioBundleReference(rawItem);
    } catch (error: unknown) {
      invalid(error instanceof Error ? error.message : '环境配置 scenarioBundles 引用无效');
    }
    const expectedKey = buildScenarioArtifactKey(
      ref.bundleId,
      ref.bundleVersion,
      ref.artifactSha256,
    );
    const artifactKey = ref.artifactKey ?? expectedKey;
    if (artifactKey !== expectedKey) {
      invalid(`场景包制品路径与版本或摘要不匹配: ${ref.bundleId}@${ref.bundleVersion}`);
    }
    const metadata = await storage
      .head(artifactKey)
      .catch((error: unknown) => invalid(classifyStorageConnectionError(error)));
    if (!metadata) {
      invalid(`场景包制品不存在: ${ref.bundleId}@${ref.bundleVersion}`);
    }
    if (metadata.size !== undefined && metadata.size !== ref.artifactSize) {
      invalid(`场景包制品大小与声明不一致: ${ref.bundleId}@${ref.bundleVersion}`);
    }
    const artifactUrl = await storage.getPresignedGetUrl(artifactKey, { expiresIn: 3600 });
    resolvedBundles.push({
      bundleId: ref.bundleId,
      bundleVersion: ref.bundleVersion,
      artifactSha256: ref.artifactSha256,
      artifactSize: ref.artifactSize,
      artifactKey,
      artifactUrl,
    });
  }
  return {
    ...config,
    scenarioBundles: resolvedBundles,
  };
}
