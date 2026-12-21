import React, { useEffect, useState, Suspense } from 'react';
import { registerRemotes, loadRemote } from '@module-federation/enhanced/runtime';
import {
  resolveOneGateSubAppBaseUrl,
  useOneGateShellConfig,
} from '@/contexts/ShellConfigContextCore';

export interface MicroAppContainerProps {
  scope: string;
  visible: boolean;
  entryUrl?: string;
}

const componentCache: Record<string, React.ComponentType<Record<string, unknown>>> = {};

export const MicroAppContainer: React.FC<MicroAppContainerProps> = ({
  scope,
  visible,
  entryUrl,
}) => {
  const [FederatedComponent, setFederatedComponent] = useState<React.ComponentType<
    Record<string, unknown>
  > | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shellConfig = useOneGateShellConfig();

  const configuredRemote = shellConfig.remotes.find((r) => r.name === scope);
  const resolvedEntryUrl =
    entryUrl ?? configuredRemote?.entry ?? `${resolveOneGateSubAppBaseUrl(scope)}/remoteEntry.js`;

  useEffect(() => {
    if (componentCache[scope]) {
      setFederatedComponent(() => componentCache[scope]);
      return;
    }

    const loadApp = async () => {
      try {
        console.log(`[ModuleFederation] Initializing remote app ${scope} at ${resolvedEntryUrl}`);

        registerRemotes([
          {
            name: scope,
            entry: resolvedEntryUrl,
            type: 'module',
          },
        ]);

        const module = await loadRemote(`${scope}/App`);
        const Component = (module as { default: React.ComponentType<Record<string, unknown>> })
          .default;
        componentCache[scope] = Component;
        setFederatedComponent(() => Component);
      } catch (err) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        console.error(`[ModuleFederation] Failed to load remote app ${scope}:`, err);
        setError(errorMsg || `Failed to load micro-frontend application: ${scope}`);
      }
    };

    void loadApp();
  }, [scope, resolvedEntryUrl]);

  if (error) {
    return (
      <div
        style={{
          padding: 24,
          color: '#ef4444',
          backgroundColor: '#fef2f2',
          borderRadius: 8,
          border: '1px solid #fca5a5',
          margin: 16,
        }}
      >
        <h4 style={{ margin: '0 0 8px 0', fontSize: 16, fontWeight: 600 }}>加载微应用失败</h4>
        <p style={{ margin: 0, fontSize: 14 }}>{error}</p>
      </div>
    );
  }

  if (!FederatedComponent) {
    return (
      <div
        style={{
          display: visible ? 'flex' : 'none',
          justifyContent: 'center',
          alignItems: 'center',
          height: '100%',
          minHeight: 200,
        }}
      >
        <span style={{ fontSize: 14, color: '#6b7280' }}>正在载入微模块...</span>
      </div>
    );
  }

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        display: visible ? 'block' : 'none',
      }}
    >
      <Suspense
        fallback={
          <div
            style={{
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
              height: '100%',
              minHeight: 200,
            }}
          >
            <span style={{ fontSize: 14, color: '#6b7280' }}>正在载入微模块...</span>
          </div>
        }
      >
        <FederatedComponent />
      </Suspense>
    </div>
  );
};
