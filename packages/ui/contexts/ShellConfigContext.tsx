import {
  InfraShellConfigProvider,
  useInfraShellConfig,
  type InfraShellConfigInput,
} from '@this-time-tech/web-react';
import { useContext, useMemo, type ReactElement, type ReactNode } from 'react';
import {
  OneGateResolvedShellContext,
  getDefaultResolvedOneGateShellConfig,
} from './ShellConfigContextCore';

export { InfraShellConfigProvider };

function OneGateShellBridge({ children }: { readonly children: ReactNode }): ReactElement {
  const resolved = useInfraShellConfig();
  return (
    <OneGateResolvedShellContext.Provider value={resolved}>
      {children}
    </OneGateResolvedShellContext.Provider>
  );
}

export interface OneGateShellConfigProviderProps {
  readonly config?: InfraShellConfigInput;
  readonly children: ReactNode;
}

/**
 * 基于 `@this-time-tech/web-react` `<InfraShellConfigProvider>` 的壳层配置注入器，
 * 默认装配 one-gate 的 `enterprise`/`personal` 微前端 remotes 与 `['/home', '/me', '/calendar']` 公共认证路径。
 */
export function OneGateShellConfigProvider({
  config,
  children,
}: OneGateShellConfigProviderProps): ReactElement {
  const parentConfig = useContext(OneGateResolvedShellContext);

  const mergedConfig = useMemo<InfraShellConfigInput>(() => {
    const defaults = parentConfig ?? getDefaultResolvedOneGateShellConfig();
    const appScope = config?.appScope ?? defaults.appScope;
    return {
      appScope,
      isHost: config?.isHost ?? appScope === 'admin',
      hostLoginUrl:
        config?.hostLoginUrl !== undefined ? config.hostLoginUrl : defaults.hostLoginUrl,
      publicAuthPaths: config?.publicAuthPaths ?? defaults.publicAuthPaths,
      recycleBinPath: config?.recycleBinPath ?? defaults.recycleBinPath,
      remotes: config?.remotes ?? defaults.remotes,
      ...config,
    };
  }, [config, parentConfig]);

  if (parentConfig && !config) {
    return <>{children}</>;
  }

  return (
    <InfraShellConfigProvider includeConfirmDialog={false} config={mergedConfig}>
      <OneGateShellBridge>{children}</OneGateShellBridge>
    </InfraShellConfigProvider>
  );
}
