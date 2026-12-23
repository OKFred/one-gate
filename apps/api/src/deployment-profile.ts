import { personalAuthSchema } from '@hodor/core/db/postgresql/personal-auth.js';
import { getEnv } from '@hodor/core/utils/env.js';

function isEncryptionKey(value: string | undefined): boolean {
  return (
    !!value && /^[A-Za-z0-9+/_-]{43}=?$/.test(value) && Buffer.from(value, 'base64').length === 32
  );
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
  if (
    getEnv('BASE_API_PATH') !== '/api/v1' ||
    !/^\S{32,8192}$/.test(getEnv('JWT_SECRET') ?? '') ||
    !/^[A-Z2-7]{32}$/i.test(getEnv('HODOR_TOTP_GATE_SECRET') ?? '') ||
    !isEncryptionKey(getEnv('HODOR_AUTH_MASTER_KEY')) ||
    !isEncryptionKey(getEnv('MOBILE_SENSITIVE_DATA_KEY'))
  )
    throw new Error('Invalid personal API or authentication configuration');
  return true;
}
