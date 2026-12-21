import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { isIPv4 } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { privatePath, requireRelease, root, run } from './gate.mjs';

const parts = ['backend', 'frontend'];
const image = (part, sha) => 'onegate-' + part + ':' + sha;

export function registryPrefix(value) {
  requireRelease(
    /^(?:localhost|[a-z0-9][a-z0-9.-]*\.[a-z0-9-]+)(?::[1-9]\d{0,4})?(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*$/.test(
      value ?? '',
    ) && !value.includes('..'),
    'Supply an explicit Registry host and optional namespace without credentials',
  );
  return value + '/';
}

export function buildImages(sha, version, exec = run) {
  const secretArgs = process.env.GH_PACKAGES_TOKEN
    ? ['--secret', 'id=gh_packages_token,env=GH_PACKAGES_TOKEN']
    : [];
  for (const part of parts) {
    exec('docker', [
      'build',
      ...secretArgs,
      '--file',
      'tooling/deploy/' + part + '.Dockerfile',
      '--tag',
      image(part, sha),
      '--build-arg',
      'SOURCE_COMMIT=' + sha,
      '--build-arg',
      'ONEGATE_RELEASE=' + version,
      '.',
    ]);
  }
}

export function verifyImages(sha, exec = run) {
  for (const part of parts) {
    const label = exec('docker', [
      'image',
      'inspect',
      '--format',
      '{{ index .Config.Labels "org.opencontainers.image.revision" }}',
      image(part, sha),
    ]);
    requireRelease(label === sha, 'Local image revision mismatch');
  }
}

export function pushImages(sha, registry, exec = run, legacyPrefix) {
  const prefix = registryPrefix(registry);
  requireRelease(
    !legacyPrefix || /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/.test(legacyPrefix),
    'Invalid image prefix',
  );
  verifyImages(sha, exec);
  for (const part of parts) {
    const tag = image(part, sha);
    const remote = legacyPrefix
      ? prefix + legacyPrefix + (part === 'backend' ? '-server:' : '-platform:') + sha
      : prefix + tag;
    exec('docker', ['tag', tag, remote]);
    exec('docker', ['push', remote]);
  }
}

function privateIp(ip) {
  return isIPv4(ip) && /^(?:10\.|127\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(ip);
}

export function composeOptions(config, sha, version, external = privatePath) {
  const project = config.ONEGATE_COMPOSE_PROJECT;
  const ip = config.ONEGATE_PRIVATE_BIND;
  const port = config.ONEGATE_HTTP_PORT;
  const proxy = config.ONEGATE_TRUSTED_PROXY_CIDR;
  requireRelease(
    /^[a-z0-9][a-z0-9_-]+$/.test(project ?? ''),
    'Specify the existing Compose project',
  );
  requireRelease(
    privateIp(ip) && /^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535,
    'Private bind address and port required',
  );
  requireRelease(
    privateIp(proxy?.split('/')[0]) && /^[\d.]+(?:\/(?:2[4-9]|3[0-2]))?$/.test(proxy),
    'Use a private proxy IP or narrow private CIDR',
  );
  const env = {
    ...process.env,
    ONEGATE_IMAGE_REVISION: sha,
    ONEGATE_PRIVATE_BIND: ip,
    ONEGATE_HTTP_PORT: port,
    ONEGATE_TRUSTED_PROXY_CIDR: proxy,
    ONEGATE_PUBLIC_HOST: new URL(config.ONEGATE_ORIGIN).hostname,
    ONEGATE_ENV_FILE: external(config.ONEGATE_ENV_FILE),
    ONEGATE_PG_CA_FILE: external(config.ONEGATE_PG_CA_FILE),
    COMPOSE_DISABLE_ENV_FILE: '1',
  };
  delete env.COMPOSE_ENV_FILES;
  const args = ['compose', '--project-name', project, '-f', 'docker-compose.yml', '-f', '-'];
  const input = JSON.stringify({ services: { backend: { environment: { VERSION: version } } } });
  return { args, options: { input, env } };
}

export function startCompose(config, sha, version, recheck, exec = run) {
  const { args, options } = composeOptions(config, sha, version);
  verifyImages(sha, exec);
  exec('docker', [...args, 'config', '--quiet'], options);
  recheck();
  exec(
    'docker',
    [
      ...args,
      'up',
      '--detach',
      '--wait',
      '--wait-timeout',
      '180',
      '--no-build',
      '--pull',
      'never',
      'backend',
      'frontend',
    ],
    options,
  );
}

function workerPlacement(placement) {
  requireRelease(
    placement &&
      typeof placement === 'object' &&
      !Array.isArray(placement) &&
      Object.keys(placement).length === 1,
    'Expected a single Worker placement choice',
  );
  if (Object.hasOwn(placement, 'mode') && placement.mode === 'smart') return { mode: 'smart' };
  // Only cloud region hints are allowed. Endpoint hints would direct external probes to a host.
  const { region } = placement;
  requireRelease(
    Object.hasOwn(placement, 'region') &&
      typeof region === 'string' &&
      /^(?:aws:[a-z]{2}(?:-[a-z]+)+-[1-9]\d*|gcp:[a-z]+(?:-[a-z]+)+[1-9]\d*|azure:[a-z][a-z0-9]*)$/.test(
        region,
      ),
    'Expected Worker placement with smart mode or a cloud region',
  );
  return { region };
}

export function workerConfig(base, target, origin, version) {
  const vars = target.vars;
  const bound = (key, binding) => target[key]?.find((item) => item.binding === binding);
  const id = (value) => /^[0-9a-f]{32}$/.test(value) && !/^0+$/.test(value);
  requireRelease(
    /^[a-z0-9][a-z0-9-]{0,62}$/.test(target.name ?? '') &&
      id(target.account_id) &&
      vars?.NODE_ENV === 'production' &&
      vars.DATABASE_BACKEND === 'postgresql' &&
      vars.PG_SCHEMA === base.vars.PG_SCHEMA &&
      vars.APP_PUBLIC_ORIGIN === origin &&
      vars.BASE_API_PATH === '/api/v1' &&
      vars.BACKGROUND_EXECUTOR === 'worker' &&
      id(bound('hyperdrive', 'HYPERDRIVE')?.id) &&
      id(bound('kv_namespaces', 'KV')?.id) &&
      bound('r2_buckets', 'BUCKET')?.bucket_name === vars.R2_BUCKET_NAME &&
      vars.R2_BUCKET_NAME &&
      target.ai?.binding === 'AI' &&
      !target.d1_databases?.length &&
      !target.migrations?.length &&
      !target.build &&
      !target.env &&
      !target.workers_dev &&
      !target.preview_urls,
    'Expected an explicit production PostgreSQL configuration without migrations or build hooks',
  );
  const service = bound('services', 'BACKPLANE')?.service;
  for (const expected of base.durable_objects.bindings) {
    const binding = target.durable_objects?.bindings?.find((item) => item.name === expected.name);
    requireRelease(
      service && binding?.script_name === service && binding.class_name === expected.class_name,
      'Backplane bindings must reference the existing external namespaces',
    );
  }
  const dir = resolve(root, 'apps/api');
  const { placement, ...config } = target;
  return {
    ...config,
    ...(placement === undefined ? {} : { placement: workerPlacement(placement) }),
    workers_dev: false,
    preview_urls: false,
    main: resolve(dir, base.main),
    alias: Object.fromEntries(
      Object.entries(base.alias).map(([key, path]) => [key, resolve(dir, path)]),
    ),
    assets: { ...base.assets, directory: resolve(root, 'dist/web') },
    secrets: base.secrets,
    vars: { ...vars, VERSION: version },
  };
}

export async function deployWorker(config, version, recheck, exec = run) {
  const ts = await import('typescript');
  const readConfig = (file) => {
    const parsed = ts.parseConfigFileTextToJson(file, readFileSync(file, 'utf8'));
    requireRelease(!parsed.error, 'Invalid Worker configuration');
    return parsed.config;
  };
  const source = privatePath(config.ONEGATE_WORKER_FILE);
  const api = resolve(root, 'apps/api');
  const deployment = workerConfig(
    readConfig(join(api, 'wrangler.postgresql.jsonc')),
    readConfig(source),
    config.ONEGATE_ORIGIN,
    version,
  );
  const pnpm = process.env.npm_execpath;
  requireRelease(
    pnpm && !process.env.CLOUDFLARE_ENV,
    'Run via pnpm without an ambient Worker environment',
  );
  const build = ['run', 'build:combined'];
  const env = { ...process.env, ONEGATE_RELEASE: version };
  if (/\.[cm]?js$/i.test(pnpm)) exec(process.execPath, [pnpm, ...build], { env });
  else exec(pnpm, build, { env });
  const temp = mkdtempSync(join(dirname(source), '.onegate-'));
  const file = join(temp, 'wrangler.json');
  const log = join(temp, 'wrangler.log');
  try {
    writeFileSync(file, JSON.stringify(deployment), { mode: 0o600, flag: 'wx' });
    const args = [
      join(api, 'node_modules/wrangler/bin/wrangler.js'),
      'deploy',
      '--config',
      file,
      '--keep-vars',
    ];
    const options = {
      cwd: api,
      env: {
        ...process.env,
        WRANGLER_SEND_METRICS: 'false',
        WRANGLER_LOG: 'error',
        WRANGLER_LOG_PATH: log,
        CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: 'false',
        CLOUDFLARE_ACCOUNT_ID: deployment.account_id,
      },
    };
    exec(process.execPath, [...args, '--dry-run'], options);
    recheck();
    exec(process.execPath, args, options);
  } finally {
    // Wrangler also creates .wrangler/tmp next to the ephemeral configuration.
    const resolved = realpathSync(temp);
    requireRelease(
      resolved === temp && dirname(resolved) === dirname(source),
      'Unexpected temporary directory',
    );
    rmSync(resolved, { recursive: true, force: true });
  }
}
