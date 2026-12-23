import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfigFromFile } from 'vite';

const platformRoot = fileURLToPath(new URL('../../', import.meta.url));
const repositoryRoot = path.resolve(platformRoot);
const read = (relative) => readFileSync(path.join(repositoryRoot, relative), 'utf8');
const openapiBefore = read('packages/client/types/openapi.d.ts');

const offlineBefore = process.env.VITE_OFFLINE_ICONS;
for (const offline of [false, true]) {
  if (offline) process.env.VITE_OFFLINE_ICONS = '1';
  else delete process.env.VITE_OFFLINE_ICONS;
  for (const combined of [false, true]) {
    process.env.VITE_COMBINED_LAYOUT = String(combined);
    for (const app of ['admin', 'enterprise', 'personal']) {
      const loaded = await loadConfigFromFile(
        { command: 'build', mode: 'production' },
        path.join(platformRoot, 'apps', app, 'vite.config.ts'),
      );
      assert.ok(loaded, `${app} config loads`);
      const icons = JSON.parse(loaded.config.define.__ONE_GATE_MENU_ICONS__);
      const renderer = loaded.config.resolve.alias['@iconify/react'];
      if (offline) {
        assert.equal(renderer, '@iconify/react/offline');
        const menu = read('packages/core/db/initMenu.ts');
        const required = [...menu.matchAll(/icon: '([^']+)'/gu)].map(([, name]) => name);
        assert.ok(required.includes('material-symbols:home'));
        required.push(
          'material-symbols:expand-less',
          'material-symbols:expand-more',
          'material-symbols:folder',
        );
        for (const name of required) {
          assert.ok(icons[name]?.body, `${app} bundles ${name}`);
        }
      } else {
        assert.equal(icons, null);
        assert.equal(renderer, undefined);
      }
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
}
if (offlineBefore === undefined) delete process.env.VITE_OFFLINE_ICONS;
else process.env.VITE_OFFLINE_ICONS = offlineBefore;
delete process.env.VITE_COMBINED_LAYOUT;
assert.equal(read('packages/client/types/openapi.d.ts'), openapiBefore);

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

for (const dockerfile of [
  'tooling/deploy/backend.Dockerfile',
  'tooling/deploy/frontend.Dockerfile',
]) {
  const source = read(dockerfile);
  assert.ok(source.startsWith('FROM node:' + read('.nvmrc').trim() + '-bookworm-slim@sha256:'));
  assert.ok(source.includes(JSON.parse(read('package.json')).packageManager));
  assert.match(source, /org\.opencontainers\.image\.revision=\$SOURCE_COMMIT/u);
  assert.match(source, /--frozen-lockfile/u);
  assert.doesNotMatch(source, /:latest|registry\.cn-|db:init|openapi-typescript/u);
  assert.ok(source.includes('RUN node -e "if (!/^[a-f0-9]{40}$/.test(process.env.SOURCE_COMMIT'));
}
const backendImage = read('tooling/deploy/backend.Dockerfile');
const [bootstrapImage, runtimeImage] = backendImage
  .split('FROM source AS bootstrap\n')[1]
  .split('FROM source AS runtime\n');
assert.match(bootstrapImage, /^COPY tsconfig\.backend\.json /mu);
assert.match(bootstrapImage, /^COPY apps\/api\/postgresql-migrations\/\*\.sql /mu);
for (const script of ['generate', 'schema', 'migrate', 'personal-auth', 'seed']) {
  assert.ok(bootstrapImage.includes(`tooling/backend/postgresql/${script}.ts`));
}
assert.match(bootstrapImage, /TSX_TSCONFIG_PATH=\/app\/tsconfig\.backend\.json/u);
assert.match(bootstrapImage, /^USER node$/mu);
assert.ok(
  bootstrapImage.includes(
    'ENTRYPOINT ["node", "--env-file=/run/secrets/onegate-bootstrap.env", "--import", "tsx"]',
  ),
);
assert.ok(bootstrapImage.includes('CMD ["tooling/backend/postgresql/migrate.ts"]'));
assert.doesNotMatch(bootstrapImage, /--apply|--create-admin|DATABASE_URL|PG_SEED_ADMIN/u);
assert.doesNotMatch(runtimeImage, /tooling\/backend\/postgresql|onegate-bootstrap/u);
assert.match(runtimeImage, /--env-file=\/run\/secrets\/onegate\.env/u);
assert.match(
  read('tooling/deploy/frontend.Dockerfile'),
  /\/app\/dist\/web \/usr\/share\/nginx\/html/u,
);
assert.match(read('tooling/deploy/frontend.Dockerfile'), /^ARG VITE_OFFLINE_ICONS=1$/mu);

const nginx = read('tooling/deploy/nginx.conf');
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
const backendProbePattern = nginx.match(
  /location ~ (\S*readyz\S*)\s*\{\s*proxy_pass http:\/\/onegate_backend;/u,
)?.[1];
assert.ok(backendProbePattern);
const backendProbe = new RegExp(backendProbePattern, 'u');
assert.match('/healthCheck', backendProbe);
assert.match('/readyz', backendProbe);
assert.doesNotMatch('/healthCheck/extra', backendProbe);
const logFormat = nginx.match(/log_format onegate '([^']+)';/u)?.[1];
assert.equal(logFormat, '$request_method $uri $server_protocol $status $body_bytes_sent');
assert.doesNotMatch(logFormat, /\$request(?:_uri)?\b|\$args\b|\$http_/u);
assert.match(nginx, /access_log \/var\/log\/nginx\/access\.log onegate;/u);
assert.match(nginx, /error_log \/var\/log\/nginx\/error\.log emerg;/u);
assert.equal(read('dist/web/_redirects'), '/sso/callback / 200\n');

const { version } = JSON.parse(read('dist/web/version.json'));
assert.match(version, /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/u);
if (process.env.ONEGATE_RELEASE) assert.equal(version, process.env.ONEGATE_RELEASE);
const headers = read('dist/web/_headers');
function assetCacheControl(uri, rules = headers) {
  let matches = 0;
  let active = false;
  let values = [];
  for (const line of rules.split('\n')) {
    if (line.startsWith('/')) {
      const pattern = line.replace(/[.+?^${}()|[\]\\]/gu, '\\$&').replaceAll('*', '.*');
      active = new RegExp(`^${pattern}$`, 'u').test(uri);
      if (active) matches++;
    } else if (active && line.trim() === '! Cache-Control') {
      values = [];
    } else if (active && line.trim().startsWith('Cache-Control:')) {
      values.push(line.trim().slice('Cache-Control:'.length).trim());
    }
  }
  return { matches, value: values.join(', ') };
}

const cacheMap = nginx.match(/map \$uri \$onegate_cache_control \{([\s\S]*?)\n\}/u)?.[1];
assert.ok(cacheMap);
function nginxCacheControl(uri) {
  let fallback;
  for (const line of cacheMap.split('\n')) {
    const rule = line.match(/^\s*(?:"([^"]+)"|(\S+))\s+"([^"]+)";\s*$/u);
    if (!rule) continue;
    const key = rule[1] ?? rule[2];
    if (key === 'default') fallback = rule[3];
    else if (key.startsWith('~') && new RegExp(key.slice(1), 'u').test(uri)) return rule[3];
  }
  return fallback;
}

for (const entry of readdirSync(path.join(platformRoot, 'dist/web'), {
  recursive: true,
  withFileTypes: true,
})) {
  if (offlineBefore === '1' && entry.isFile() && entry.name.endsWith('.js')) {
    const asset = readFileSync(path.join(entry.parentPath, entry.name), 'utf8');
    assert.ok(
      !/api\.(?:iconify\.design|simplesvg\.com|unisvg\.com)/u.test(asset),
      `${entry.name} contains a public Iconify endpoint`,
    );
  }
  if (
    !entry.isFile() ||
    !/(?:\.html$|^remoteEntry.*\.js$|manifest|^mf-stats\.json$|^version\.json$)/u.test(entry.name)
  )
    continue;
  const uri =
    '/' +
    path
      .relative(path.join(platformRoot, 'dist/web'), path.join(entry.parentPath, entry.name))
      .split(path.sep)
      .join('/');
  const effective = assetCacheControl(uri);
  assert.equal(effective.value, 'no-cache', `${uri}: metadata overrides inherited cache headers`);
  assert.equal(nginxCacheControl(uri), 'no-cache', `${uri}: metadata wins before the hashed rule`);
  if (uri.includes('/assets/')) {
    assert.ok(effective.matches >= 2, `${uri}: exercise overlapping asset/metadata rules`);
  }
}
for (const app of ['admin', 'enterprise', 'personal']) {
  const prefix = app === 'admin' ? '' : `${app}/`;
  const html = read(`dist/web/${prefix}index.html`);
  assert.match(html, new RegExp(`(?:src|href)="/${prefix}assets/`, 'u'));
  assert.equal(assetCacheControl(`/${prefix}index.html`).value, 'no-cache');
  // Reuse a required metadata rule even when no optional hashed metadata chunk is emitted.
  const fixtureUri = `/${prefix}assets/remoteEntry-cache-fixture.js`;
  const fixtureHeaders = headers.replace(`/${prefix}index.html\n`, `${fixtureUri}\n`);
  assert.notEqual(fixtureHeaders, headers);
  const fixture = assetCacheControl(fixtureUri, fixtureHeaders);
  assert.ok(fixture.matches >= 2, `${fixtureUri}: fixture exercises overlapping rules`);
  assert.equal(fixture.value, 'no-cache', `${fixtureUri}: metadata detaches inherited immutable`);
  assert.equal(nginxCacheControl(fixtureUri), 'no-cache');
  const assetDirectory = path.join(platformRoot, 'dist/web', prefix, 'assets');
  const hashed = readdirSync(assetDirectory).find(
    (name) => /-[A-Za-z0-9_-]{8,}\.js$/u.test(name) && !name.startsWith('remoteEntry'),
  );
  assert.ok(hashed);
  assert.match(assetCacheControl(`/${prefix}assets/${hashed}`).value, /immutable/u);
  assert.match(nginxCacheControl(`/${prefix}assets/${hashed}`), /immutable/u);
  if (app !== 'admin') {
    const remote = read(`dist/web/${prefix}remoteEntry.js`);
    const remoteImport = remote.match(/from"(\.\/assets\/[^"\s]+)"/u)?.[1];
    assert.ok(remoteImport, `${app} remote imports its colocated hashed assets`);
    assert.ok(read(`dist/web/${prefix}${remoteImport.slice(2)}`));
    assert.equal(assetCacheControl(`/${prefix}remoteEntry.js`).value, 'no-cache');
  }
}
console.log(
  `Container layout checks passed; OpenAPI unchanged (${createHash('sha256').update(openapiBefore).digest('hex')}).`,
);
