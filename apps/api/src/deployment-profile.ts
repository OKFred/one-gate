import { allowedDeviceIds } from '@hodor/admin/mobile/common/device-scope.js';
import { personalAuthSchema } from '@hodor/core/db/postgresql/personal-auth.js';
import { getEnv } from '@hodor/core/utils/env.js';

function decodeEncryptionKey(value: string | undefined): Buffer | undefined {
  if (!value || !/^[A-Za-z0-9+/_-]{43}=?$/.test(value)) return undefined;
  const decoded = Buffer.from(value, 'base64');
  return decoded.byteLength === 32 ? decoded : undefined;
}

/** Validate configured device IDs without echoing invalid values; undefined in legacy mode. */
export function validatedDeviceIds(): readonly string[] | undefined {
  try {
    return allowedDeviceIds();
  } catch {
    throw new Error('Invalid One Gate device scope');
  }
}

/** Reject a mixed configuration before acquiring background leases or serving traffic. */
export function isPersonalRuntime(runtime: 'node' | 'worker', postgresql: boolean): boolean {
  const profile = getEnv('ONE_GATE_PROFILE');
  const schema = getEnv('PG_SCHEMA') || '';
  if (profile !== 'personal') {
    if (
      (profile !== undefined && profile !== 'business') ||
      (!profile && getEnv('ONE_GATE_DEVICE_IDS') !== undefined) ||
      /^one_gate_personal(?:_|$)/.test(schema)
    )
      throw new Error('Invalid One Gate deployment profile');
    return false;
  }

  personalAuthSchema(schema);
  const origin = getEnv('APP_PUBLIC_ORIGIN');
  if (
    runtime !== 'node' ||
    !postgresql ||
    getEnv('BACKGROUND_EXECUTOR') !== 'node' ||
    getEnv('BACKPLANE_ORIGIN') ||
    getEnv('BACKPLANE_TOKEN') ||
    !origin ||
    !URL.canParse(origin) ||
    new URL(origin).protocol !== 'https:' ||
    new URL(origin).origin !== origin ||
    getEnv('HODOR_ALLOWED_WEB_ORIGINS') !== origin
  )
    throw new Error('Personal Gate requires an isolated Node runtime and one local HTTPS origin');
  const authMasterKey = decodeEncryptionKey(getEnv('HODOR_AUTH_MASTER_KEY'));
  const mobileSensitiveKey = decodeEncryptionKey(getEnv('MOBILE_SENSITIVE_DATA_KEY'));
  if (
    getEnv('BASE_API_PATH') !== '/api/v1' ||
    !/^\S{32,8192}$/.test(getEnv('JWT_SECRET') ?? '') ||
    !/^[A-Z2-7]{32}$/i.test(getEnv('HODOR_TOTP_GATE_SECRET') ?? '') ||
    !authMasterKey ||
    !mobileSensitiveKey ||
    authMasterKey.equals(mobileSensitiveKey)
  )
    throw new Error('Invalid personal API or authentication configuration');
  return true;
}
