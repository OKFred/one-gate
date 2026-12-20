import {
  useInfraShellConfig,
  useInfraShellContext,
  type InfraMicroFrontendRemote,
  type InfraShellConfigInput,
  type ResolvedInfraShellConfig,
} from '@this-time-tech/web-react';
import { createContext, useContext, useMemo } from 'react';

export {
  useInfraShellConfig,
  useInfraShellContext,
  type InfraMicroFrontendRemote,
  type InfraShellConfigInput,
  type ResolvedInfraShellConfig,
};

export const ONE_GATE_PUBLIC_AUTH_PATHS: readonly string[] = ['/home', '/me', '/calendar'];

function readViteEnv(): Record<string, string | boolean | undefined> {
  return (
    (import.meta as unknown as { env?: Record<string, string | boolean | undefined> }).env ?? {}
  );
}

/**
 * 计算 one-gate 微前端子应用的 Base URL（兼容本地开发多端口、VITE_*_URL、Cloudflare Pages 与二级域名推导）
 */
export function resolveOneGateSubAppBaseUrl(scopeName: string): string {
  const metaEnv = readViteEnv();
  if (typeof window === 'undefined') {
    return scopeName === 'admin' ? '/' : `/${scopeName}`;
  }

  if (metaEnv.DEV) {
    const ports: Record<string, number> = {
      admin: 5173,
      enterprise: 5174,
      personal: 5175,
    };
    const protocol = window.location.protocol;
    const hostname = window.location.hostname;
    return `${protocol}//${hostname}:${ports[scopeName] || 5173}`;
  }

  if (
    scopeName === 'enterprise' &&
    typeof metaEnv.VITE_ENTERPRISE_URL === 'string' &&
    metaEnv.VITE_ENTERPRISE_URL
  ) {
    return metaEnv.VITE_ENTERPRISE_URL;
  }
  if (
    scopeName === 'personal' &&
    typeof metaEnv.VITE_PERSONAL_URL === 'string' &&
    metaEnv.VITE_PERSONAL_URL
  ) {
    return metaEnv.VITE_PERSONAL_URL;
  }

  const protocol = window.location.protocol;
  const hostname = window.location.hostname;

  if (hostname.endsWith('.pages.dev')) {
    const baseName = hostname.replace(/\.pages\.dev$/, '');
    const cleanBase = baseName.replace(/-(admin|enterprise|personal)$/, '');
    return `${protocol}//${cleanBase}-${scopeName}.pages.dev`;
  }

  if (hostname.includes('.')) {
    const parts = hostname.split('.');
    if (parts[0] === 'admin' || parts[0] === 'enterprise' || parts[0] === 'personal') {
      parts[0] = scopeName;
      return `${protocol}//${parts.join('.')}`;
    }
  }

  return scopeName === 'admin' ? '/' : `/${scopeName}`;
}

export function resolveOneGateDefaultRemotes(): readonly InfraMicroFrontendRemote[] {
  return [
    {
      name: 'enterprise',
      entry: `${resolveOneGateSubAppBaseUrl('enterprise')}/remoteEntry.js`,
      routePrefix: '/enterprise',
    },
    {
      name: 'personal',
      entry: `${resolveOneGateSubAppBaseUrl('personal')}/remoteEntry.js`,
      routePrefix: '/personal',
    },
  ];
}

export function getDefaultResolvedOneGateShellConfig(): ResolvedInfraShellConfig {
  const metaEnv = readViteEnv();
  const appScope =
    typeof metaEnv.VITE_APP_SCOPE === 'string' && metaEnv.VITE_APP_SCOPE
      ? metaEnv.VITE_APP_SCOPE
      : 'admin';
  const hostLoginUrl =
    typeof metaEnv.VITE_ADMIN_URL === 'string' && metaEnv.VITE_ADMIN_URL
      ? metaEnv.VITE_ADMIN_URL
      : '/admin';

  return {
    appScope,
    isHost: appScope === 'admin',
    hostLoginUrl,
    publicAuthPaths: ONE_GATE_PUBLIC_AUTH_PATHS,
    recycleBinPath: '/admin/maintenance/recycle-bin',
    remotes: resolveOneGateDefaultRemotes(),
  };
}

export const OneGateResolvedShellContext = createContext<ResolvedInfraShellConfig | null>(null);

export function useOneGateShellConfig(): ResolvedInfraShellConfig {
  const ctx = useContext(OneGateResolvedShellContext);
  return useMemo(() => ctx ?? getDefaultResolvedOneGateShellConfig(), [ctx]);
}
