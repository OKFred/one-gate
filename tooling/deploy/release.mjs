import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import {
  privatePath,
  readAccess,
  requireRelease,
  ReleaseError,
  revision,
  run,
  verify,
} from './gate.mjs';
import { buildImages, deployWorker, pushImages, startCompose, verifyImages } from './targets.mjs';

const operations = new Set(['verify', 'build', 'push', 'compose', 'worker', 'auth', 'accept']);

export function assertLocal(action, args, env) {
  requireRelease(operations.has(action), 'Unknown action');
  if (action === 'verify' || action === 'build') {
    requireRelease(!args.length, 'Unexpected arguments');
    return;
  }
  requireRelease(
    !env.CI &&
      !env.GITHUB_ACTIONS &&
      !env.DEBUG &&
      !env.PWDEBUG &&
      !env.NODE_DEBUG &&
      !env.NODE_OPTIONS &&
      !env.SSLKEYLOGFILE &&
      env.NODE_TLS_REJECT_UNAUTHORIZED !== '0',
    'Local operation only. Disable CI, debug, tracing and insecure TLS settings.',
  );
  requireRelease(
    args.length === 1 && args[0] === '--confirm-' + action,
    'Explicitly pass --confirm-' + action + ' for this operation',
  );
}

export function releaseVersion(sha, commitTime, override) {
  const stamp = new Date(commitTime).toISOString().replace(/\D/g, '').slice(0, 14);
  const version = override || stamp + '-' + sha.slice(0, 8);
  requireRelease(
    /^[0-9]{14}-[a-f0-9]{8}$/.test(version) && version.endsWith('-' + sha.slice(0, 8)),
    'Release must match the checked out commit',
  );
  return version;
}

export function expectedTarget(action, config) {
  const origin = config.ONEGATE_ORIGIN;
  const target = new URL(origin);
  requireRelease(
    target.protocol === 'https:' &&
      target.origin === origin &&
      !target.port &&
      !target.hostname.endsWith('.') &&
      !target.hostname.endsWith('.example.com'),
    'Specify the exact trusted HTTPS origin in the external release file',
  );
  const runtime = { worker: 'worker', compose: 'node' }[action] ?? config.ONEGATE_RUNTIME;
  requireRelease(
    ['node', 'worker'].includes(runtime) && config.ONEGATE_RUNTIME === runtime,
    'Specify the intended runtime for the selected operation',
  );
  return { origin, runtime };
}

export async function assertReady({ origin, runtime }, version, get = fetch, access) {
  for (const path of ['/readyz', '/healthCheck', '/version.json']) {
    const response = await get(origin + path, {
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      cache: 'no-store',
      headers: access ? { cookie: 'CF_Authorization=' + access.value } : {},
    });
    requireRelease(
      response.status === 200 && response.headers.get('content-type')?.includes('application/json'),
      'Health check rejected. Verify the network, Access and runtime.',
    );
    const data = await response.json();
    if (path === '/version.json') {
      const published = runtime === 'worker' && data.ok === true ? data.data : data.version;
      requireRelease(
        data.ok !== false && published === version,
        'Published version does not match this release',
      );
      continue;
    }
    requireRelease(data.ok === true, 'Runtime is not healthy');
    if (path === '/readyz') {
      requireRelease(
        data.runtime === runtime && data.release === version,
        'Wrong runtime or release',
      );
    }
  }
}

export async function release(action, args, env = process.env, exec = run) {
  assertLocal(action, args, env);
  if (action === 'verify') return verify(undefined, exec);
  const config =
    action === 'build' && !env.ONEGATE_RELEASE_FILE
      ? {}
      : parseEnv(readFileSync(privatePath(env.ONEGATE_RELEASE_FILE), 'utf8'));
  const repo = config.ONEGATE_REPOSITORY;
  requireRelease(
    action === 'build' || repo,
    'Set the expected GitHub repository in the private release file',
  );
  const evidence = action === 'build' ? { sha: revision(exec) } : verify(repo, exec);
  const { sha } = evidence;
  const version = releaseVersion(
    sha,
    exec('git', ['show', '-s', '--format=%cI', sha]),
    config.ONEGATE_RELEASE,
  );
  const recheck = () => {
    const current = verify(repo, exec);
    requireRelease(
      current.sha === sha && current.runId === evidence.runId,
      'Commit or CI changed during preparation',
    );
  };

  if (action === 'build') {
    buildImages(sha, version, exec);
    verifyImages(sha, exec);
    requireRelease(revision(exec) === sha, 'Source changed during the build');
  } else if (action === 'push') {
    pushImages(sha, config.ONEGATE_REGISTRY, exec, config.ONEGATE_IMAGE_PREFIX);
  } else {
    const target = expectedTarget(action, config);
    const access = readAccess(config);
    if (action === 'compose') startCompose(config, sha, version, recheck, exec);
    if (action === 'worker') await deployWorker(config, version, recheck, exec);
    await assertReady(target, version, fetch, access);
    if (action === 'auth' || action === 'accept') {
      const scope = action === 'auth' ? 'auth' : config.ONEGATE_SCOPE || 'system';
      requireRelease(
        ['auth', 'home', 'system'].includes(scope) && (action === 'auth' || scope !== 'auth'),
        'Use home or system for production acceptance',
      );
      const { acceptance } = await import('../../__tests__/acceptance/production.mjs');
      await acceptance(config, scope, access);
      return { ...evidence, version, runtime: target.runtime, scope };
    }
    return { ...evidence, version, runtime: target.runtime };
  }
  return { ...evidence, version };
}

if (import.meta.main) {
  const [action, ...args] = process.argv.slice(2);
  try {
    const result = await release(action, args[0] === '--' ? args.slice(1) : args);
    console.log(JSON.stringify({ action, ok: true, ...result }));
  } catch (error) {
    const reason =
      error instanceof ReleaseError
        ? error.message
        : 'Check local configuration and service availability';
    console.error(JSON.stringify({ ok: false, reason }));
    process.exitCode = 1;
  }
}
