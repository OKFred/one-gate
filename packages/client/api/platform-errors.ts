import type { HeaderReader } from '@this-time-tech/contracts-core';
import {
  CLOUDFLARE_PLATFORM_ERROR_KEYS,
  detectCloudflarePlatformError,
  type CloudflarePlatformErrorCode,
  type CloudflarePlatformErrorInfo,
} from '@this-time-tech/web-core';

export {
  CLOUDFLARE_PLATFORM_ERROR_KEYS,
  detectCloudflarePlatformError,
  type CloudflarePlatformErrorCode,
  type CloudflarePlatformErrorInfo,
};

export const platformMessageKeys = CLOUDFLARE_PLATFORM_ERROR_KEYS;

export type PlatformErrorCode = CloudflarePlatformErrorCode;

/** Read only explicit provider evidence; a 429, cf-ray or Cloudflare server alone proves no quota. */
export function readPlatformErrorCode(
  data: unknown,
  status?: number,
  headers?: unknown,
): PlatformErrorCode | undefined {
  if (
    data &&
    typeof data === 'object' &&
    (!('ok' in data) || (data as { ok?: unknown }).ok !== false)
  ) {
    return undefined;
  }

  return detectCloudflarePlatformError({
    body: data,
    status: status ?? null,
    headers:
      (headers as HeaderReader | Readonly<Record<string, string | undefined>> | null) ?? null,
  })?.code;
}
