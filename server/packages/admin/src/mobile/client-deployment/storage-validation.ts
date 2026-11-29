import {
  BusinessError,
  BusinessErrorCode,
} from "@hodor/core/middleware/errorHandler/businessError";
import type { StorageObjectMetadata } from "@hodor/core/utils/storage/types";

/** 客户端发布制品专用 OSS 配置名；禁止回退到默认 OSS。 */
export const MOBILE_CLIENT_RELEASE_STORAGE_CONFIG_KEY = "mobile-client-release";
/** 上传票据包含完整清单；保留明确上限以兼容大型文件清单并限制请求体。 */
export const RELEASE_UPLOAD_TICKET_MAX_LENGTH = 1_000_000;

/** 抛出统一校验业务错误。 */
export function invalid(message: string): never {
  throw new BusinessError(BusinessErrorCode.VALIDATION_FAILED, { message });
}

/** 判断配置字段是否为非空文本。 */
export function hasText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** 返回生成对象存储预签名地址所缺少的配置字段。 */
export function getMissingPresignedStorageFields(config: unknown): string[] {
  if (typeof config !== "object" || config === null || Array.isArray(config)) {
    return ["provider", "bucket", "accessKey", "secretKey"];
  }
  const storageConfig = config as Record<string, unknown>;
  const missing = ["provider", "bucket", "accessKey", "secretKey"].filter(
    (field) => !hasText(storageConfig[field])
  );
  if (
    hasText(storageConfig.provider) &&
    storageConfig.provider.toUpperCase() === "S3"
  ) {
    ["endpoint", "region"].forEach((field) => {
      if (!hasText(storageConfig[field])) missing.push(field);
    });
  }
  if (
    hasText(storageConfig.provider) &&
    storageConfig.provider.toUpperCase() === "R2" &&
    !hasText(storageConfig.accountId)
  ) {
    missing.push("accountId");
  }
  return missing;
}

/** 从未知异常中读取 AWS 兼容错误码，不暴露原始响应或配置。 */
function getStorageErrorCodes(error: unknown): string[] {
  if (typeof error !== "object" || error === null || Array.isArray(error)) {
    return [];
  }
  const record = error as Record<string, unknown>;
  return [record.name, record.code, record.Code].filter(hasText);
}

/** 从未知异常中读取 HTTP 状态码。 */
function getStorageErrorHttpStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || Array.isArray(error)) {
    return undefined;
  }
  const metadata = (error as Record<string, unknown>).$metadata;
  if (
    typeof metadata !== "object" ||
    metadata === null ||
    Array.isArray(metadata)
  ) {
    return undefined;
  }
  const status = (metadata as Record<string, unknown>).httpStatusCode;
  return typeof status === "number" ? status : undefined;
}

/** 将对象存储异常收敛为不含端点、密钥和上游响应的安全诊断。 */
export function classifyStorageConnectionError(error: unknown): string {
  const codes = getStorageErrorCodes(error);
  const status = getStorageErrorHttpStatus(error);
  if (
    codes.some((code) =>
      [
        "SignatureDoesNotMatch",
        "AuthorizationHeaderMalformed",
        "InvalidRegion",
      ].includes(code)
    ) ||
    status === 400
  ) {
    return "对象存储连接检查失败: S3 签名或 Region 不匹配";
  }
  if (
    codes.some((code) =>
      [
        "InvalidAccessKeyId",
        "UnrecognizedClientException",
        "AccessDenied",
        "Forbidden",
      ].includes(code)
    ) ||
    status === 401 ||
    status === 403
  ) {
    return "对象存储连接检查失败: S3 Access Key 无效或权限不足";
  }
  if (codes.includes("NoSuchBucket")) {
    return "对象存储连接检查失败: Bucket 不存在";
  }
  if (
    codes.some((code) =>
      [
        "TimeoutError",
        "RequestTimeout",
        "NetworkingError",
        "TypeError",
      ].includes(code)
    )
  ) {
    return "对象存储连接检查失败: Endpoint 不可达或 TLS/网络异常";
  }
  return "对象存储连接检查失败: 请核对 Provider、Endpoint、Region、Bucket 和访问密钥";
}

/**
 * 校验上传制品的 HEAD 元数据。
 *
 * 部分 S3 兼容服务不会在 HEAD 中回传自定义 metadata；这种情况下仍校验
 * 对象存在性、精确大小和 MIME，并依赖签名票据、内容寻址键及客户端摘要校验。
 */
export function getReleaseArtifactMetadataValidationError(
  metadata: StorageObjectMetadata | null,
  expected: { artifactSize: number; artifactSha256: string }
): string | null {
  if (!metadata) return "上传制品不存在";
  if (metadata.size !== expected.artifactSize) {
    return "上传制品大小与票据不一致";
  }
  if (metadata.contentType !== "application/gzip") {
    return "上传制品 MIME 与发布格式不一致";
  }
  const storedSha256 = metadata.customMetadata?.sha256;
  if (storedSha256 !== undefined && storedSha256 !== expected.artifactSha256) {
    return "上传制品摘要元数据与票据不一致";
  }
  return null;
}
