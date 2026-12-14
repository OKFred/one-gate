import assert from 'node:assert/strict';
import test from 'node:test';
import { selectScope } from '../../tooling/scripts/ci-scope.mjs';

const pr = {
  GITHUB_EVENT_NAME: 'pull_request',
  BASE_SHA: 'a'.repeat(40),
  HEAD_SHA: 'b'.repeat(40),
};
const route = (...paths) => selectScope(pr, () => paths);
const ui = 'apps/admin/App.tsx';
const service = 'packages/admin/base/log/service.ts';

test('selects a single scope only for known PR paths', () => {
  assert.equal(
    route(
      'docs/archive/中文 说明.md',
      'README.md',
      '.agents/backend.md',
      '.github/pull_request_template.md',
    ),
    'docs',
  );
  assert.equal(
    route(
      ui,
      'packages/client/api/failure.ts',
      'packages/ui/styles.css',
      '__tests__/e2e/history.spec.ts',
    ),
    'frontend',
  );
  assert.equal(route(service, '__tests__/integration/admin.postgresql.node.spec.ts'), 'backend');
});

test('mixed PRs and cross-scope moves require all checks', () => {
  assert.equal(route(service, ui), 'full');
  assert.equal(route('README.md', service), 'full');
  assert.equal(route(...Array(400).fill(ui), service), 'full');
});

test('shared inputs, build config, unknown files and ambiguous names require all checks', () => {
  for (const path of [
    'docs/feature-map.md',
    'docs/feature-map.meta.json',
    'docs/contracts/input.json',
    'packages/contracts/src/resources/admin/log.json',
    'pnpm-lock.yaml',
    '.github/workflows/test.yml',
    'packages/ui/types/openapi.d.ts',
    'packages/client/types/openapi.d.ts',
    'packages/client/permission/codes.ts',
    'packages/core/constants/permissions.ts',
    'packages/core/db/initMenu.ts',
    'apps/api/wrangler.postgresql.jsonc',
    'apps/admin/vite.config.ts',
    '__tests__/e2e/fixtures/test/vite.config.ts',
    'tooling/deploy/backend.Dockerfile',
    'platform/package.json',
    'unknown.md',
    'docs/a.md\napp.md',
  ])
    assert.equal(route(path), 'full', path);
});

test('pushes, manual runs, empty or unavailable diffs never skip checks', () => {
  for (const GITHUB_EVENT_NAME of ['push', 'workflow_dispatch']) {
    assert.equal(
      selectScope({ ...pr, GITHUB_EVENT_NAME }, () => [ui]),
      'full',
    );
  }
  assert.equal(route(), 'full');
  assert.equal(
    selectScope({ ...pr, BASE_SHA: '' }, () => [ui]),
    'full',
  );
  assert.equal(
    selectScope(pr, () => {
      throw new Error('missing base');
    }),
    'full',
  );
});
