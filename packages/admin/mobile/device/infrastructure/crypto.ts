import {
  RpaCryptoError,
  decryptWithAad,
  encryptWithAad,
  fromBase64Url,
  generateOpaqueToken,
  hashOpaqueToken,
  verifyOpaqueToken,
} from '@this-time-tech/rpa-core';
import { getEnv } from '@hodor/core/utils/env';
import type { DeviceCryptoPort } from '../application/ports.js';

function resolveValidatedSensitiveKeyBytes(): Uint8Array {
  const raw = getEnv('MOBILE_SENSITIVE_DATA_KEY');
  if (!raw) {
    throw new Error('MOBILE_SENSITIVE_DATA_KEY is required for sensitive data');
  }
  let keyBytes: Uint8Array;
  try {
    keyBytes = fromBase64Url(raw.trim());
  } catch {
    throw new Error('MOBILE_SENSITIVE_DATA_KEY must be valid Base64');
  }
  if (keyBytes.byteLength !== 32) {
    throw new Error('MOBILE_SENSITIVE_DATA_KEY must decode to 32 bytes');
  }
  return keyBytes;
}

export async function encryptSensitiveText(plaintext: string, aad: string): Promise<string> {
  const keyBytes = resolveValidatedSensitiveKeyBytes();
  return encryptWithAad(keyBytes, plaintext, aad);
}

export async function decryptSensitiveText(ciphertext: string, aad: string): Promise<string> {
  const [version, ivText, encryptedText, extra] = ciphertext.split('.');
  if (version !== 'v1' || !ivText || !encryptedText || extra) {
    throw new Error('Unsupported sensitive ciphertext format');
  }
  const keyBytes = resolveValidatedSensitiveKeyBytes();
  try {
    return await decryptWithAad(keyBytes, ciphertext, aad);
  } catch (err) {
    if (err instanceof RpaCryptoError && err.code === 'CIPHERTEXT_FORMAT_INVALID') {
      throw new Error('Unsupported sensitive ciphertext format');
    }
    throw err;
  }
}

export async function hashDeviceToken(token: string): Promise<string> {
  return hashOpaqueToken(token);
}

export async function verifyDeviceToken(token: string, expectedHash: string): Promise<boolean> {
  return verifyOpaqueToken(token, expectedHash);
}

export async function generateDeviceToken(): Promise<{
  token: string;
  tokenHash: string;
}> {
  const generated = await generateOpaqueToken(32);
  return { token: generated.token, tokenHash: generated.tokenHash };
}

export const webCryptoDeviceAdapter: DeviceCryptoPort = {
  encrypt: encryptSensitiveText,
  decrypt: decryptSensitiveText,
  hashToken: hashDeviceToken,
  verifyToken: verifyDeviceToken,
  generateToken: generateDeviceToken,
};
