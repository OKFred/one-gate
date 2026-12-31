import { bindNodeServer, resolveNodeListenConfig } from './node-listen.ts';
import { createGateway, type Config } from './gateway.ts';

export async function startGateway(
  options: Omit<Config, 'origin'> & { origin?: string },
  address: { host: string | undefined; port: string | undefined },
) {
  const listen = resolveNodeListenConfig(address);
  if (!options.origin && listen.port !== 0)
    throw new Error('Explicit issuer required for fixed listener');
  let gateway: Awaited<ReturnType<typeof createGateway>> | undefined;
  const { server, url } = await bindNodeServer(listen, (req) =>
    gateway ? gateway.fetch(req) : new Response(null, { status: 503 }),
  );
  if ('requestTimeout' in server) server.requestTimeout = 15000;
  if ('headersTimeout' in server) server.headersTimeout = 10000;
  let closing: Promise<void> | undefined;
  function close() {
    return (closing ??= (async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await gateway?.close();
    })());
  }
  try {
    gateway = await createGateway({ ...options, origin: options.origin ?? url });
    return { url, close };
  } catch (error) {
    await close();
    throw error;
  }
}
