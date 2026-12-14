import assert from 'node:assert/strict';
import test from 'node:test';
import { checkGate } from '../../tooling/scripts/release-gate.mjs';

const all = {
  secrets: 'success',
  frontend: 'success',
  backend: 'success',
  containers: 'success',
  postgresql: 'success',
};

for (const [event, scope, omitted] of [
  ['pull_request', 'docs', ['backend', 'frontend', 'containers', 'postgresql']],
  ['pull_request', 'frontend', ['backend', 'postgresql']],
  ['pull_request', 'backend', ['frontend']],
  ['pull_request', 'full', []],
  ['pull_request', 'unknown', []],
  ['pull_request', undefined, []],
  ['push', 'frontend', []],
  ['push', 'docs', []],
  ['push', 'full', []],
  ['workflow_dispatch', 'backend', []],
]) {
  test(event + ' / ' + scope + ' only accepts the exact required results', () => {
    const expected = { ...all };
    for (const name of omitted) expected[name] = 'skipped';
    assert.doesNotThrow(() => checkGate(event, scope, expected));
    for (const [job, status] of Object.entries(expected)) {
      for (const value of ['failure', 'cancelled', 'skipped', 'success', '', undefined]) {
        if (status === value) continue;
        assert.throws(
          () => checkGate(event, scope, { ...expected, [job]: value }),
          new RegExp(job),
        );
      }
    }
  });
}
