import { readFileSync } from 'node:fs';
import { catalog } from '../../../packages/contracts/catalog.ts';
import { startGateway } from './server.ts';

export function loadProject(env: NodeJS.ProcessEnv) {
  if (env.GATEWAY_PROJECT_FILE && (env.GATEWAY_ROUTES || env.GATEWAY_PROJECT))
    throw new Error('Ambiguous catalog');
  return catalog(
    env.GATEWAY_PROJECT_FILE
      ? JSON.parse(readFileSync(env.GATEWAY_PROJECT_FILE, 'utf8'))
      : {
          project: env.GATEWAY_PROJECT,
          routes: env.GATEWAY_ROUTES && JSON.parse(env.GATEWAY_ROUTES),
        },
  );
}
async function main() {
  const env = process.env;
  const project = loadProject(env);
  const { url, close } = await startGateway(
    {
      ...project,
      databaseUrl: env.GATEWAY_DATABASE_URL ?? '',
      origin: env.GATEWAY_ORIGIN || undefined,
      adminKey: env.GATEWAY_ADMIN_KEY ?? '',
      totpSecret: env.GATEWAY_TOTP_SECRET ?? '',
    },
    { host: env.HOST || '127.0.0.1', port: env.PORT },
  );
  console.log(
    JSON.stringify({
      event: 'listening',
      url,
      pid: process.pid,
      project: project.project,
      interfaces: project.routes.length,
    }),
  );
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.once(
      signal,
      () =>
        void close().catch(() => {
          process.exitCode = 1;
        }),
    );
}
if (import.meta.main)
  main().catch((error: unknown) => {
    const code =
      error instanceof Error && 'code' in error && error.code === 'EADDRINUSE'
        ? 'EADDRINUSE'
        : 'invalid_configuration_or_storage';
    console.error(JSON.stringify({ event: 'startup_failed', code }));
    process.exitCode = 1;
  });
