/**
 * Environment variables utility
 * Provides a unified way to access environment variables in both Node.js and Cloudflare Workers.
 */

// Initialized with process.env for Node.js compatibility
let envStore: Record<string, unknown> =
  typeof process !== "undefined" ? { ...process.env } : {};

/**
 * Update the internal environment store.
 * In Cloudflare Workers, this should be called with c.env in a middleware.
 */
export function setEnv(newEnv: object) {
  envStore = { ...envStore, ...(newEnv as Record<string, unknown>) };
}

/**
 * Get an environment variable by key.
 */
export function getEnv(key: string): string | undefined {
  return envStore[key] as string | undefined;
}

/**
 * Get all environment variables.
 */
export function getAllEnv(): Record<string, unknown> {
  return envStore;
}
