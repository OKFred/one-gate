import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

function sources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory())
      return ['node_modules', 'dist', '__tests__', '.wrangler', 'generated'].includes(entry.name)
        ? []
        : sources(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}
const files = sources('apps').concat(sources('packages'));
test('the gateway does not embed customer applications or example modules', () => {
  // Empty directories and ignored build outputs may survive a branch switch.
  const layers = [
    ...new Set(files.map((file) => file.split(/[\\/]/).slice(0, 2).join('/'))),
  ].sort();
  assert.deepEqual(layers, [
    'apps/admin',
    'apps/api',
    'packages/client',
    'packages/contracts',
    'packages/foundation',
  ]);
});
test('runtime and browser share only contracts; the SDK has no workspace dependencies', () => {
  for (const file of files) {
    const name = file.replaceAll('\\', '/');
    const layer = name.split('/').slice(0, 2).join('/');
    const allowed = {
      'apps/admin': ['packages/client', 'packages/contracts'],
      'apps/api': ['packages/contracts'],
      'packages/client': ['packages/contracts'],
      'packages/contracts': [],
      'packages/foundation': ['packages/contracts'],
    }[layer];
    const source = readFileSync(file, 'utf8');
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    function inspect(node) {
      assert.notEqual(node.kind, ts.SyntaxKind.AnyKeyword, name);
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        const target = node.moduleSpecifier?.text;
        if (target?.startsWith('.')) {
          const dest = join(file, '..', target).replaceAll('\\', '/');
          assert.ok(
            [layer, ...allowed].some((dir) => dest.startsWith(dir + '/')),
            name + ' -> ' + dest,
          );
        } else if (target) {
          if (layer.startsWith('packages/'))
            assert.ok(
              target.startsWith('node:') && layer === 'packages/foundation',
              name + ' -> ' + target,
            );
          if (layer === 'apps/admin') assert.ok(!target.startsWith('node:'), name);
        }
      }
      ts.forEachChild(node, inspect);
    }
    inspect(ast);
    if (layer === 'apps/admin') assert.doesNotMatch(source, /\b(?:alert|confirm|prompt)\s*\(/);
  }
});
