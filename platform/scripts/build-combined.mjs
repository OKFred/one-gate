import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const platformRoot = fileURLToPath(new URL('../', import.meta.url));
const destination = path.resolve(platformRoot, 'dist');
assert.equal(path.dirname(destination), path.resolve(platformRoot));

assert.ok(process.env.npm_execpath, 'Run pnpm run build:combined');
execFileSync(process.execPath, [process.env.npm_execpath, 'run', 'build:all'], {
  cwd: platformRoot,
  env: { ...process.env, NODE_ENV: 'production', VITE_COMBINED_LAYOUT: 'true' },
  stdio: 'inherit',
});

rmSync(destination, { recursive: true, force: true });
for (const app of ['admin', 'enterprise', 'personal']) {
  cpSync(
    path.join(platformRoot, 'apps', app, 'dist'),
    app === 'admin' ? destination : path.join(destination, app),
    { recursive: true },
  );
}

const headers = [];
for (const prefix of ['', 'enterprise/', 'personal/']) {
  headers.push(`/${prefix}\n  Cache-Control: no-cache`);
  headers.push(`/${prefix}assets/*\n  Cache-Control: public, max-age=31536000, immutable`);
}
for (const entry of readdirSync(destination, { recursive: true, withFileTypes: true })) {
  if (
    entry.isFile() &&
    /(?:\.html$|^remoteEntry.*\.js$|manifest|^mf-stats\.json$|^version\.json$)/u.test(entry.name)
  ) {
    const relative = path
      .relative(destination, path.join(entry.parentPath, entry.name))
      .split(path.sep)
      .join('/');
    // Matching rules join headers; detach before overriding: https://developers.cloudflare.com/workers/static-assets/headers/#detach-a-header
    headers.push(`/${relative}\n  ! Cache-Control\n  Cache-Control: no-cache`);
  }
}
writeFileSync(path.join(destination, '_headers'), `${headers.join('\n\n')}\n`);
writeFileSync(path.join(destination, '_redirects'), '/sso/callback / 200\n');
console.log(`Combined frontend artifact: ${destination}`);
