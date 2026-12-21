/**
 * Environment variables & brand compatibility utility.
 * Bridges `@this-time-tech/server-core` dual-read environment & API token brand conventions
 * (`INFRA_*` <-> `HODOR_*` / `ONE_GATE_*`, and `hdr_*` / `inf_*` machine tokens)
 * across both Node.js and Cloudflare Workers.
 */
import {
  configureInfraBrand,
  formatNewApiToken,
  getInfraBrand,
  getInfraEnv,
  isAcceptedApiToken,
  setEnv as setInfraServerEnv,
  type InfraBrandConfig,
} from '@this-time-tech/server-core';
import {
  createAuthClient,
  type AuthClient,
  type AuthClientOptions,
  type ServiceFetcherLike,
} from '@this-time-tech/auth-sdk';

export const ONE_GATE_INFRA_BRAND: InfraBrandConfig = configureInfraBrand({
  envPrefix: 'INFRA',
  legacyEnvPrefixes: ['HODOR', 'ONE_GATE'],
  tokenPrefix: 'hdr_',
  acceptedTokenPrefixes: ['hdr_', 'inf_'],
  userAgent: 'OkFred-Node-Server/1.0',
});

export {
  configureInfraBrand,
  formatNewApiToken,
  getInfraBrand,
  getInfraEnv,
  isAcceptedApiToken,
  type InfraBrandConfig,
};

// Initialized with process.env for Node.js compatibility
let envStore: Record<string, unknown> = typeof process !== 'undefined' ? { ...process.env } : {};

/**
 * Update the internal environment store (and synchronize `@this-time-tech/server-core`).
 * In Cloudflare Workers, this should be called with c.env in a middleware.
 */
export function setEnv(newEnv: object): void {
  const record = newEnv as Record<string, unknown>;
  envStore = { ...envStore, ...record };
  setInfraServerEnv(record);
}

function extractBrandedSuffix(key: string): string | null {
  const brand = getInfraBrand();
  for (const prefix of [brand.envPrefix, ...brand.legacyEnvPrefixes]) {
    const withUnderscore = `${prefix}_`;
    if (key.startsWith(withUnderscore) && key.length > withUnderscore.length) {
      return key.slice(withUnderscore.length);
    }
  }
  return null;
}

/**
 * Get an environment variable by key, falling back across configured brand prefixes
 * (`INFRA_*`, `HODOR_*`, `ONE_GATE_*`) when the exact key is unset.
 */
export function getEnv(key: string): string | undefined {
  const direct = envStore[key];
  if (direct !== undefined) {
    return direct as string | undefined;
  }
  const suffix = extractBrandedSuffix(key);
  if (suffix) {
    return getInfraEnv(suffix, { source: envStore });
  }
  return undefined;
}

/**
 * Get all environment variables.
 */
export function getAllEnv(): Record<string, unknown> {
  return envStore;
}

/**
 * Check whether a raw bearer token carries any accepted machine API token prefix (`hdr_`, `inf_`).
 */
export function hasAcceptedApiTokenPrefix(token: string | undefined | null): boolean {
  if (!token) return false;
  return getInfraBrand().acceptedTokenPrefixes.some((prefix) => token.startsWith(prefix));
}

/**
 * Check whether an Authorization header carries an accepted machine API token (`Bearer hdr_...` / `Bearer inf_...`).
 */
export function isAcceptedBearerApiTokenHeader(authorization: string | undefined | null): boolean {
  if (!authorization) return false;
  const match = /^Bearer\s+(\S+)/i.exec(authorization.trim());
  if (!match?.[1]) return false;
  return hasAcceptedApiTokenPrefix(match[1]);
}

/**
 * Create a `@this-time-tech/auth-sdk` client bound to `AUTH_SERVICE` (Worker Service Binding)
 * or `INFRA_AUTH_SERVICE_URL` / `HODOR_AUTH_SERVICE_URL`.
 */
export function createInfraAuthClient(overrides: Partial<AuthClientOptions> = {}): AuthClient {
  const binding = envStore.AUTH_SERVICE as ServiceFetcherLike | undefined;
  const hasBinding = Boolean(binding && typeof binding.fetch === 'function');
  const baseUrl =
    overrides.baseUrl ??
    getInfraEnv('AUTH_SERVICE_URL', { source: envStore }) ??
    (hasBinding ? undefined : 'https://auth-service.internal');
  return createAuthClient({
    ...(hasBinding ? { serviceBinding: binding } : {}),
    ...(baseUrl ? { baseUrl } : {}),
    ...overrides,
  });
}
