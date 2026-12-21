import assert from 'node:assert/strict';
import test from 'node:test';
import {
  boundaryViolations,
  isBusinessSource,
} from '../../tooling/scripts/frontend-boundaries.mjs';

const rules = 'apps/admin/system/role_permission/selection.ts';
const http = 'packages/client/api/transport.ts';

test('only business sources are fenced, not the view or its tests', () => {
  for (const file of [rules, http]) assert.equal(isBusinessSource(file), true);
  for (const file of [
    'apps/admin/system/user/ThePage.tsx',
    'packages/client/api/__tests__/test.ts',
    'packages/ui/hooks/usePermission.ts',
  ])
    assert.equal(isBusinessSource(file), false);
  assert.equal(boundaryViolations('packages/client/api/App.tsx', '').length, 1);
  assert.deepEqual(
    boundaryViolations(http, "import axios from 'axios'; export * from './queue.ts';"),
    [],
  );
  assert.deepEqual(
    boundaryViolations(
      rules,
      "import type {paths} from '@hodor/client/types/openapi'; export * from '@hodor/contracts/frontend'; export * from '@this-time-tech/web-core'; import '../tree/tree.ts';",
    ),
    [],
  );
});

test('rejects UI dependencies, including types, re-exports, relative escapes and lazy imports', () => {
  for (const source of [
    "import type {FC} from 'react'",
    "import '@mui/material'",
    "export * from '@/api/config'",
    "import('../../ui/components/Notification')",
    "import x = require('react-router-dom')",
    "type T = import('vue').Ref",
    "require('@hodor/ui')",
    "import '@this-time-tech/web-react'",
    'import(variable)',
  ])
    assert.equal(boundaryViolations(http, source).length, 1, source);
  assert.equal(boundaryViolations(rules, "import axios from 'axios'").length, 1);
  assert.equal(boundaryViolations(rules, "import './TheTree'").length, 1);
  assert.equal(boundaryViolations(rules, "import './TheTree.js'").length, 1);
});
