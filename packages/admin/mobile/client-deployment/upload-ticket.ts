import type { ScenarioBundleManifest } from '@this-time-tech/rpa-mobile-protocol';
import {
  BusinessError,
  BusinessErrorCode,
} from '@hodor/core/middleware/errorHandler/businessError';
import type { Context } from '@hodor/core/types/app';
import { getEnv } from '@hodor/core/utils/env';
import { assertReleaseVersion } from './domain/deployment.js';
import { invalid } from './storage-validation.js';

export interface ReleaseUploadTicket {
  releaseVersion: string;
  artifactKey: string;
  artifactSha256: string;
  artifactSize: number;
  manifest: Record<string, unknown>;
  expiresAt: number;
}

export interface ScenarioUploadTicket {
  kind: 'scenario-bundle';
  bundleId: string;
  bundleVersion: string;
  artifactKey: string;
  artifactSha256: string;
  artifactSize: number;
  manifest: ScenarioBundleManifest | Record<string, unknown>;
  expiresAt: number;
}

/** 编码不带填充的 URL-safe Base64。 */
function encodeBase64Url(bytes: Uint8Array): string {
  let text = '';
  bytes.forEach((value) => {
    text += String.fromCharCode(value);
  });
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** 解码不带填充的 URL-safe Base64。 */
function decodeBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const decoded = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='));
  return Uint8Array.from(decoded, (character) => character.charCodeAt(0));
}

/** 读取并校验 CI 专用最小权限发布令牌。 */
export function requirePublishToken(context: Context): string {
  const expected = String(getEnv('MOBILE_RELEASE_PUBLISH_TOKEN') || '');
  const actual = context.req.header('authorization') || '';
  if (!expected || actual !== `Bearer ${expected}`) {
    throw new BusinessError(BusinessErrorCode.NOT_AUTHENTICATED, {
      message: '客户端发布令牌无效',
    });
  }
  return expected;
}

async function signHmacPayload(ticket: object, secret: string): Promise<string> {
  const payload = new TextEncoder().encode(JSON.stringify(ticket));
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, payload));
  return `${encodeBase64Url(payload)}.${encodeBase64Url(signature)}`;
}

async function verifyHmacPayload(
  uploadId: string,
  secret: string,
): Promise<Record<string, unknown>> {
  const [payloadPart, signaturePart, extra] = uploadId.split('.');
  if (!payloadPart || !signaturePart || extra) invalid('上传票据格式无效');
  let payload: Uint8Array;
  let signature: Uint8Array;
  try {
    payload = decodeBase64Url(payloadPart);
    signature = decodeBase64Url(signaturePart);
  } catch {
    invalid('上传票据编码无效');
  }
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  if (!(await crypto.subtle.verify('HMAC', key, signature, payload))) {
    invalid('上传票据签名无效');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(payload));
  } catch {
    invalid('上传票据内容无效');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    invalid('上传票据内容无效');
  }
  const record = parsed as Record<string, unknown>;
  if (typeof record.expiresAt !== 'number' || record.expiresAt < Date.now()) {
    invalid('上传票据已过期');
  }
  return record;
}

/** 使用发布令牌签发短期上传票据，避免服务端接收制品内容。 */
export async function signUploadTicket(
  ticket: ReleaseUploadTicket,
  secret: string,
): Promise<string> {
  return signHmacPayload(ticket, secret);
}

/** 校验并读取 CI 上传票据。 */
export async function verifyUploadTicket(
  uploadId: string,
  secret: string,
): Promise<ReleaseUploadTicket> {
  const record = await verifyHmacPayload(uploadId, secret);
  if (
    record.kind === 'scenario-bundle' ||
    typeof record.releaseVersion !== 'string' ||
    typeof record.artifactKey !== 'string' ||
    typeof record.artifactSha256 !== 'string' ||
    typeof record.artifactSize !== 'number' ||
    typeof record.manifest !== 'object' ||
    record.manifest === null ||
    Array.isArray(record.manifest)
  ) {
    invalid('上传票据内容无效');
  }
  return record as unknown as ReleaseUploadTicket;
}

/** 使用发布令牌签发场景包短期上传票据。 */
export async function signScenarioUploadTicket(
  ticket: ScenarioUploadTicket,
  secret: string,
): Promise<string> {
  return signHmacPayload(ticket, secret);
}

/** 校验并读取场景包 CI 上传票据。 */
export async function verifyScenarioUploadTicket(
  uploadId: string,
  secret: string,
): Promise<ScenarioUploadTicket> {
  const record = await verifyHmacPayload(uploadId, secret);
  if (
    record.kind !== 'scenario-bundle' ||
    typeof record.bundleId !== 'string' ||
    typeof record.bundleVersion !== 'string' ||
    typeof record.artifactKey !== 'string' ||
    typeof record.artifactSha256 !== 'string' ||
    typeof record.artifactSize !== 'number' ||
    typeof record.manifest !== 'object' ||
    record.manifest === null ||
    Array.isArray(record.manifest)
  ) {
    invalid('场景包上传票据内容无效');
  }
  return record as unknown as ScenarioUploadTicket;
}

/** 校验构建清单与 Tag 版本完全一致。 */
export function validateManifest(releaseVersion: string, manifest: Record<string, unknown>): void {
  assertReleaseVersion(releaseVersion);
  if (
    manifest.formatVersion !== 1 ||
    manifest.releaseVersion !== releaseVersion ||
    manifest.packageVersion !== releaseVersion.slice(1) ||
    manifest.deploymentProtocolVersion !== 1 ||
    typeof manifest.gitCommit !== 'string' ||
    !/^[0-9a-f]{40}$/.test(manifest.gitCommit) ||
    typeof manifest.minimumSupervisorVersion !== 'string' ||
    !/^\d+\.\d+\.\d+$/.test(manifest.minimumSupervisorVersion) ||
    manifest.entrypoint !== 'dist/client.js' ||
    typeof manifest.files !== 'object' ||
    manifest.files === null ||
    Array.isArray(manifest.files)
  ) {
    invalid('发布清单与版本或协议约束不一致');
  }
}
