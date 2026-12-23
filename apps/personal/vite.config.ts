import { defineConfig } from 'vite';
import { loadEnv } from 'vite';
import path from 'path';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import babel from '@rolldown/plugin-babel';
import { federation } from '@module-federation/vite';
import { menuIcons } from '../../tooling/frontend/menu-icons.mjs';

const pathUiSrc = path.resolve(__dirname, '../../packages/ui');

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  let env = {
    SERVER_URL: '',
    VITE_SERVER_URL: '',
  } as {
    SERVER_URL?: string;
    VITE_SERVER_URL?: string;
  };

  env = { ...env, ...loadEnv(mode, path.resolve(__dirname, '../../')) };
  const combinedLayout = process.env.VITE_COMBINED_LAYOUT === 'true';
  const icons = menuIcons(pathUiSrc);

  const result = {
    root: __dirname,
    base: combinedLayout ? '/personal/' : '/',
    define: {
      ...icons.define,
      ...(combinedLayout
        ? {
            'import.meta.env.VITE_APP_SCOPE': JSON.stringify('personal'),
            'import.meta.env.VITE_SERVER_URL': JSON.stringify(''),
            'import.meta.env.VITE_ADMIN_URL': 'window.location.origin',
            'import.meta.env.VITE_ENTERPRISE_URL': JSON.stringify('/enterprise'),
            'import.meta.env.VITE_PERSONAL_URL': JSON.stringify('/personal'),
          }
        : {}),
    },
    publicDir: path.resolve(__dirname, '../../public'),
    resolve: {
      alias: {
        ...icons.alias,
        '@/': pathUiSrc + '/',
      },
    },
    server: {
      port: 5175,
      proxy: {},
      headers: {
        'Access-Control-Allow-Origin': '*',
      },
    },
    plugins: [
      react(),
      babel({
        presets: [reactCompilerPreset()],
      }),
      federation({
        name: 'personal',
        filename: 'remoteEntry.js',
        dts: false,
        exposes: {
          './App': './AppContent.tsx',
        },
        shared: {
          react: { singleton: true, requiredVersion: '^19.2.3' },
          'react-dom': { singleton: true, requiredVersion: '^19.2.3' },
          'react-router-dom': { singleton: true, requiredVersion: '^7.16.0' },
          '@mui/material': { singleton: true },
          '@emotion/react': { singleton: true },
          '@emotion/styled': { singleton: true },
          '@hodor/ui': { singleton: true },
        },
      }),
    ],
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-router-dom',
        '@mui/material',
        '@mui/icons-material',
        '@emotion/react',
        '@emotion/styled',
      ],
    },
    build: {
      target: 'esnext',
      outDir: 'dist',
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (id.includes('node_modules')) {
              if (
                id.includes('react') ||
                id.includes('react-dom') ||
                id.includes('react-router-dom') ||
                id.includes('react-router')
              ) {
                return 'react-vendor';
              }
              if (id.includes('@mui/material')) {
                return 'mui-vendor';
              }
              if (id.includes('@mui/icons-material')) {
                return 'mui-icons';
              }
            }
          },
        },
      },
    },
  };

  if (mode === 'development') {
    if (env.SERVER_URL || env.VITE_SERVER_URL) {
      result.server.proxy = {
        '/api': {
          target: env.SERVER_URL || env.VITE_SERVER_URL,
          ws: false,
          changeOrigin: true,
        },
      };
    }
  }
  return result;
});
