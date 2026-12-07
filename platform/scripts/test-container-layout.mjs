import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfigFromFile } from 'vite';

const platformRoot = fileURLToPath(new URL('../', import.meta.url));
const repositoryRoot = path.resolve(platformRoot, '..');
const read = (relative) => readFileSync(path.join(repositoryRoot, relative), 'utf8');
const openapiBefore = read('platform/packages/ui/src/types/openapi.d.ts');

for (const combined of [false, true]) {
  process.env.VITE_COMBINED_LAYOUT = String(combined);
  for (const app of ['admin', 'enterprise', 'personal']) {
    const loaded = await loadConfigFromFile(
      { command: 'build', mode: 'production' },
      path.join(platformRoot, 'apps', app, 'vite.config.ts'),
    );
    assert.ok(loaded, `${app} config loads`);
    assert.equal(loaded.config.base, combined && app !== 'admin' ? `/${app}/` : '/');
    if (combined) {
      assert.equal(loaded.config.define['import.meta.env.VITE_APP_SCOPE'], JSON.stringify(app));
      assert.equal(loaded.config.define['import.meta.env.VITE_SERVER_URL'], '""');
      assert.equal(
        loaded.config.define['import.meta.env.VITE_ADMIN_URL'],
        'window.location.origin',
      );
      assert.equal(loaded.config.define['import.meta.env.VITE_ENTERPRISE_URL'], '"/enterprise"');
      assert.equal(loaded.config.define['import.meta.env.VITE_PERSONAL_URL'], '"/personal"');
    } else {
      assert.equal(loaded.config.define['import.meta.env.VITE_SERVER_URL'], undefined);
    }
  }
}
delete process.env.VITE_COMBINED_LAYOUT;
assert.equal(read('platform/packages/ui/src/types/openapi.d.ts'), openapiBefore);

const compose = read('docker-compose.yml');
assert.doesNotMatch(read('.dockerignore'), /^\*\*\/\*\.sqlite\*$/mu);
const backend = compose.split('\n  backend:')[1].split('\n  frontend:')[0];
assert.doesNotMatch(backend, /^    ports:/mu);
assert.match(backend, /DATABASE_BACKEND: postgresql/u);
assert.equal((backend.match(/read_only: true/gu) ?? []).length, 2);
assert.match(compose, /host_ip: \$\{ONEGATE_PRIVATE_BIND:\?/u);
assert.match(compose, /published: \$\{ONEGATE_HTTP_PORT:\?/u);
assert.match(compose, /r\.status===200/u);
assert.match(compose, /\)" = 200/u);
assert.doesNotMatch(compose, /data\.db|registry\.cn-|db:init/u);

for (const dockerfile of ['server/Dockerfile', 'platform/Dockerfile']) {
  const source = read(dockerfile);
  assert.match(source, /FROM node:24\.16\.0-/u);
  assert.match(source, /org\.opencontainers\.image\.revision=\$SOURCE_COMMIT/u);
  assert.match(source, /--frozen-lockfile/u);
  assert.doesNotMatch(source, /:latest|registry\.cn-|db:init|openapi-typescript/u);
  assert.ok(source.includes('RUN node -e "if (!/^[a-f0-9]{40}$/.test(process.env.SOURCE_COMMIT'));
}
assert.match(read('server/Dockerfile'), /--env-file=\/run\/secrets\/onegate\.env/u);
assert.match(read('platform/Dockerfile'), /\/app\/platform\/dist \/usr\/share\/nginx\/html/u);

const nginx = read('platform/nginx.conf');
assert.match(nginx, /set_real_ip_from \$\{ONEGATE_TRUSTED_PROXY_CIDR\}/u);
assert.match(nginx, /proxy_set_header Host \$\{ONEGATE_PUBLIC_HOST\}/u);
assert.doesNotMatch(nginx, /proxy_add_x_forwarded_for|proxy_set_header Host \$host/u);
assert.match(nginx, /proxy_read_timeout 300s/u);
assert.match(
  nginx,
  /location \^~ \/calendar-subscription\.ics\s*\{\s*proxy_pass http:\/\/onegate_backend;/u,
);
assert.match(nginx, /~\^\/calendar-subscription\\\.ics "no-store"/u);
assert.match(nginx, /~\^\/calendar-subscription\\\.ics "no-referrer"/u);
assert.match(nginx, /proxy_hide_header Referrer-Policy;/u);
assert.equal(read('platform/dist/_redirects'), '/sso/callback / 200\n');

const headers = read('platform/dist/_headers');
for (const app of ['admin', 'enterprise', 'personal']) {
  const prefix = app === 'admin' ? '' : `${app}/`;
  const html = read(`platform/dist/${prefix}index.html`);
  assert.match(html, new RegExp(`(?:src|href)="/${prefix}assets/`, 'u'));
  assert.ok(headers.includes(`/${prefix}index.html\n  Cache-Control: no-cache`));
  const assetDirectory = path.join(platformRoot, 'dist', prefix, 'assets');
  assert.ok(readdirSync(assetDirectory).some((name) => /-[A-Za-z0-9_-]{8,}\.js$/u.test(name)));
  if (app !== 'admin') {
    const remote = read(`platform/dist/${prefix}remoteEntry.js`);
    const remoteImport = remote.match(/from"(\.\/assets\/[^"\s]+)"/u)?.[1];
    assert.ok(remoteImport, `${app} remote imports its colocated hashed assets`);
    assert.ok(read(`platform/dist/${prefix}${remoteImport.slice(2)}`));
    assert.ok(headers.includes(`/${prefix}remoteEntry.js\n  Cache-Control: no-cache`));
  }
}
console.log(
  `Container layout checks passed; OpenAPI unchanged (${createHash('sha256').update(openapiBefore).digest('hex')}).`,
);
