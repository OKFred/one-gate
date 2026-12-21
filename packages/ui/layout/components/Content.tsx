import React from 'react';
import Box from '@mui/material/Box';
import { Outlet, useLocation } from 'react-router-dom';
import { useOneGateShellConfig } from '@/contexts/ShellConfigContextCore';
import { useResponsive } from '@/hooks/useResponsive';
import { MicroAppContainer } from './MicroAppContainer';

interface ContentProps {
  sidebarOpen: boolean;
}

const drawerWidth = 240;

const Content: React.FC<ContentProps> = ({ sidebarOpen }) => {
  const { isMobile } = useResponsive();
  const location = useLocation();
  const shellConfig = useOneGateShellConfig();
  const isHost = shellConfig.isHost;

  const isRemoteRouteActive = (routePrefix: string): boolean =>
    location.pathname === routePrefix || location.pathname.startsWith(`${routePrefix}/`);

  const isMicroAppActive =
    isHost &&
    shellConfig.remotes.some((remote) =>
      isRemoteRouteActive(remote.routePrefix ?? `/${remote.name}`),
    );

  return (
    <Box
      component="main"
      className={isMobile ? 'content-mobile-padding' : ''}
      sx={{
        flexGrow: 1,
        minWidth: 0,
        p: { xs: 2, md: 3 },
        width: {
          xs: '100%',
          sm: sidebarOpen ? `calc(100vw - ${drawerWidth}px)` : `calc(100vw - 56px)`,
        },
        minHeight: 'calc(100vh - 64px)',
        pb: isMobile ? 'calc(72px + env(safe-area-inset-bottom, 16px))' : { xs: 2, md: 3 },
        transition: 'width 0.3s cubic-bezier(0.4,0,0.2,1)',
      }}
    >
      {/* Host 应用根据 InfraShellConfigProvider 配置的 remotes 动态常驻挂载微应用容器（通过 visible 保持 keep-alive） */}
      {isHost &&
        shellConfig.remotes.map((remote) => {
          const prefix = remote.routePrefix ?? `/${remote.name}`;
          return (
            <MicroAppContainer
              key={remote.name}
              scope={remote.name}
              entryUrl={remote.entry}
              visible={isRemoteRouteActive(prefix)}
            />
          );
        })}

      {/* 只有在非微前端子页面处于激活状态时才渲染当前的 Outlet */}
      <div style={{ display: isMicroAppActive ? 'none' : 'block', width: '100%', height: '100%' }}>
        <Outlet />
      </div>
    </Box>
  );
};

export default Content;
