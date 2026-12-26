import {
  BusinessError,
  BusinessErrorCode,
} from '@hodor/core/middleware/errorHandler/businessError';
import { getEnv } from '@hodor/core/utils/env';

/** Only deployments without either setting retain the legacy shared-device behavior. */
export function deviceProfile(): 'business' | 'personal' | undefined {
  const profile = getEnv('ONE_GATE_PROFILE');
  if (profile === undefined && getEnv('ONE_GATE_DEVICE_IDS') === undefined) return undefined;
  if (profile === 'business' || profile === 'personal') return profile;
  throw new BusinessError(BusinessErrorCode.PERMISSION_DENIED);
}

/** Scope is configured outside the admin database, including for super administrators. */
export function allowedDeviceIds(): readonly string[] | undefined {
  if (!deviceProfile()) return undefined;
  const ids = (getEnv('ONE_GATE_DEVICE_IDS') || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  if (ids.some((id) => !/^[A-Za-z0-9._:-]{1,100}$/.test(id))) {
    throw new BusinessError(BusinessErrorCode.PERMISSION_DENIED);
  }
  return [...new Set(ids)].sort();
}

export function isDeviceOwned(clientId: string): boolean {
  return allowedDeviceIds()?.includes(clientId) ?? true;
}

export function assertDeviceOwned(clientId: string): void {
  if (!isDeviceOwned(clientId)) throw new BusinessError(BusinessErrorCode.PERMISSION_DENIED);
}

/** Never derive a scoped callback from an operator's request host or a caller-supplied URL. */
export function fixedDeviceCallbackUrl(): string | undefined {
  if (!deviceProfile()) return undefined;
  const origin = getEnv('APP_PUBLIC_ORIGIN');
  const prefix = getEnv('BASE_API_PATH') || '/api/v1';
  if (!origin || !URL.canParse(origin) || !/^\/(?:[\w-]+\/)*[\w-]+$/.test(prefix)) {
    throw new BusinessError('DEVICE_CALLBACK_ORIGIN_INVALID');
  }
  const url = new URL(origin);
  if (url.protocol !== 'https:' || (origin !== url.origin && origin !== url.origin + '/')) {
    throw new BusinessError('DEVICE_CALLBACK_ORIGIN_INVALID');
  }
  return url.origin + prefix + '/admin/mobile/async-task/callback';
}
