import { useRoutes } from 'react-router-dom';
import { lazy, Suspense, type ComponentType } from 'react';
import type { RouteObject } from 'react-router-dom';
import { CircularProgress } from '@mui/material';
import RootRedirect from '@/components/RootRedirect';
import { buildContractRoutes } from '@/routes/buildContractRoutes';
import CalendarReminderHost from './components/CalendarReminderHost';

const modules = import.meta.glob([
  './**/ThePage.tsx',
  '!./**/__tests__/**',
  '!./node_modules/**',
  '!./dist/**',
]);
export const loginPath = '/login';
export const homePath = '/home';

const PageLoading = () => (
  <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%' }}>
    <CircularProgress />
  </div>
);

function buildRouteTree(paths: [string, () => Promise<unknown>][]): RouteObject[] {
  const routes: RouteObject[] = [];

  for (const [filePath, loader] of paths) {
    const match = filePath.match(/\.\/(.*?)\/ThePage\.tsx$/);
    if (!match) continue;

    const routePath = match[1];
    const LazyComp = lazy(() =>
      loader().then((mod) => ({
        default: (mod as { default: ComponentType<Record<string, unknown>> }).default,
      })),
    );

    const element = (
      <Suspense fallback={<PageLoading />}>
        <LazyComp />
      </Suspense>
    );

    const isRootException = routePath === 'home' || routePath === 'me' || routePath === 'calendar';
    const finalPath = isRootException
      ? routePath
      : routePath.startsWith('admin/')
        ? routePath
        : `admin/${routePath}`;

    routes.push({
      path: finalPath,
      element,
    });
  }

  return routes;
}

const physicalRoutes = buildRouteTree(
  (Object.entries(modules) as [string, () => Promise<unknown>][]).filter(
    ([filePath]) =>
      !filePath.startsWith('./error/') &&
      !filePath.startsWith('./login/ThePage') &&
      !filePath.startsWith('./sso-callback/ThePage'),
  ),
);

const childrenRoutes: RouteObject[] = [
  ...physicalRoutes,
  ...buildContractRoutes('admin', physicalRoutes),
  {
    path: 'enterprise/*',
    element: <div />,
  },
  {
    path: 'personal/*',
    element: <div />,
  },
];

const Layout = lazy(() => import('@/layout'));
const Login = lazy(() => import('./login/ThePage'));
const SsoCallback = lazy(() => import('./sso-callback/ThePage'));
const NotFound = lazy(() => import('@/components/NotFound'));
const ProtectedRoute = lazy(() => import('@/components/ProtectedRoute'));

export default function AppRoutes() {
  return useRoutes([
    {
      path: '/',
      element: <RootRedirect />,
    },
    {
      path: '/login',
      element: (
        <Suspense fallback={<PageLoading />}>
          <Login />
        </Suspense>
      ),
    },
    {
      path: '/sso/callback',
      element: (
        <Suspense fallback={<PageLoading />}>
          <SsoCallback />
        </Suspense>
      ),
    },
    {
      path: '/',
      element: (
        <ProtectedRoute>
          <Layout />
          <CalendarReminderHost />
        </ProtectedRoute>
      ),
      children: childrenRoutes,
    },
    {
      path: '*',
      element: (
        <Suspense fallback={<PageLoading />}>
          <NotFound />
        </Suspense>
      ),
    },
  ]);
}
