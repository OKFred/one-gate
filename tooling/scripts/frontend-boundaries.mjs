import { posix } from 'node:path';
import ts from 'typescript';

const client = 'packages/client/';
const system = 'apps/admin/system/';

export function isBusinessSource(file) {
  if (file.includes('/__tests__/') || file.endsWith('.d.ts')) return false;
  return (
    (file.startsWith(client) && /\.[cm]?[jt]sx?$/.test(file)) ||
    (file.startsWith(system) && file.endsWith('.ts'))
  );
}

function allowed(file, specifier) {
  if (!specifier || specifier.includes('\\')) return false;
  if (specifier.startsWith('.')) {
    // Resolve extensionless imports and .js specifiers that TypeScript maps back to TSX.
    const resolved = ts.resolveModuleName(
      specifier,
      file,
      { moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.ReactJSX },
      ts.sys,
    ).resolvedModule?.resolvedFileName;
    const target = resolved ?? posix.join(posix.dirname(file), specifier);
    return (
      target.startsWith(file.startsWith(client) ? client : system) &&
      !target.includes('/__tests__/') &&
      !/\.(?:tsx|jsx|vue)$/.test(target)
    );
  }
  if (specifier === 'axios') return file.startsWith(client + 'api/');
  return /^(?:@hodor\/(?:contracts(?:\/[\w/-]+)?|client\/[\w/-]+)|@this-time-tech\/(?:contracts-core|web-core|rpa-core|rpa-mobile-protocol)(?:\/[\w/-]+)?)$/.test(
    specifier,
  );
}

/** Only the host owns framework objects, including types. Check all import forms. */
export function boundaryViolations(file, source) {
  const errors = [];
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  if (/\.[jt]sx$/.test(file)) errors.push(file + ': client code must not contain JSX');
  function visit(node) {
    let spec;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      spec = node.moduleSpecifier;
    } else if (ts.isExternalModuleReference(node)) {
      spec = node.expression;
    } else if (ts.isImportTypeNode(node)) {
      spec = node.argument.literal;
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
    ) {
      spec = node.arguments[0];
    }
    if (spec && (!ts.isStringLiteralLike(spec) || !allowed(file, spec.text))) {
      const { line } = ast.getLineAndCharacterOfPosition(spec.getStart(ast));
      errors.push(
        file +
          ':' +
          (line + 1) +
          ': inject UI capabilities instead of importing ' +
          spec.getText(ast),
      );
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return errors;
}
