import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { tsImport } from 'tsx/esm/api';
import {
  parsePermissionSeeds,
  renderPermissionCodes,
} from '../../tooling/backend/sync-permissions.ts';

const seedsPath = '../../packages/core/constants/permissions.ts';
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the shared permission tree is current and contains exactly the declared actions', async () => {
  const { permissionSeeds } = await tsImport(seedsPath, import.meta.url);
  function codes(value, path = []) {
    if (Array.isArray(value)) return value.map((action) => path.join('.') + ':' + action);
    return Object.entries(value).flatMap(([key, child]) =>
      codes(child, key ? [...path, key] : path),
    );
  }

  const generatedCodes = renderPermissionCodes(parsePermissionSeeds(read(seedsPath)));
  assert.equal(
    generatedCodes,
    read('../../packages/client/permission/codes.ts'),
    'Run pnpm sync:business',
  );
  const actual = Array.from(generatedCodes.matchAll(/: '([^']+:[^']+)',/g), (match) => match[1]);
  assert.deepEqual(actual.sort(), codes(permissionSeeds).sort());
});

test('only the empty key grants parent actions, even if a child is declared first', () => {
  const seeds = parsePermissionSeeds(`export const permissionSeeds = {
    'admin.demo': { child: ['add'], '': ['read'] },
    organization: { nested: { task: ['batch-delete'] } },
  } as const;`);
  const generatedCodes = renderPermissionCodes(seeds);
  assert.match(generatedCodes, /read: 'admin\.demo:read'/);
  assert.doesNotMatch(generatedCodes, /admin\.demo:add/);
  assert.match(generatedCodes, /add: 'admin\.demo\.child:add'/);
  assert.match(
    generatedCodes,
    /enterprise: \{[^]*organization: \{[^]*batch_delete: 'organization\.nested\.task:batch-delete'/,
  );
});
