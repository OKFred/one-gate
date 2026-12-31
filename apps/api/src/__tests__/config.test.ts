import assert from 'node:assert/strict';
import test from 'node:test';
import { loadProject } from '../node.ts';
import { openApi } from '../../../../packages/contracts/catalog.ts';

test('missing settings cannot silently erase grants or claim a shared default installation', () => {
  for (const env of [
    {},
    { GATEWAY_ROUTES: '[]' },
    { GATEWAY_PROJECT: 'demo' },
    { GATEWAY_PROJECT: 'demo', GATEWAY_PROJECT_FILE: 'untrusted', GATEWAY_ROUTES: '[]' },
  ]) {
    assert.throws(() => loadProject(env));
  }
  assert.deepEqual(loadProject({ GATEWAY_PROJECT: 'demo', GATEWAY_ROUTES: '[]' }), {
    project: 'demo',
    routes: [],
  });
});
test('public contract exposes the selected scope without including upstream locations', () => {
  const project = loadProject({
    GATEWAY_PROJECT: 'north',
    GATEWAY_ROUTES: JSON.stringify([
      { name: 'Read', method: 'GET', id: 'staff.list', url: 'https://private.example.test/staff' },
    ]),
  });
  const doc = openApi(project);
  assert.equal(JSON.stringify(doc).includes('private.example.test'), false);
  assert.deepEqual(doc.paths['/gateway/staff.list'].get.security, [{ service: ['staff.list'] }]);
});
