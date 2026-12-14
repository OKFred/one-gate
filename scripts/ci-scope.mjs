import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Shared inputs live on both sides of the workspace. Unknown paths run every check.
const shared = new Set([
  'docs/feature-map.md',
  'platform/packages/ui/src/types/openapi.d.ts',
  'platform/packages/ui/src/hooks/usePermission.ts',
  'server/packages/core/src/constants/permissions.ts',
  'server/packages/core/src/types/business.ts',
  'server/packages/core/src/db/initMenu.ts',
  'server/packages/core/src/db/initPermissions.ts',
]);

function scopeOf(path) {
  if (shared.has(path) || /[\r\n\\]/u.test(path)) return 'full';
  if (
    /^(?:(?:server|platform)\/)?(?:AGENTS|README(?:_zh_CN)?|readme)\.md$/u.test(path) ||
    /^(?:docs\/(?!contracts\/)|\.agents\/).+\.md$/u.test(path) ||
    path === '.github/pull_request_template.md' ||
    path === 'design-qa.md'
  )
    return 'docs';

  if (/(?:^|\/)(?:[^/]+\.config|tsconfig(?:\.[^/]+)?)\./u.test(path)) return 'full';
  if (
    /^platform\/(?:(?:apps\/(?:admin|enterprise|personal)|packages\/ui)\/src|e2e|public)\/.+\.(?:tsx?|css|html|svg|gif|ico|png|jpe?g)$/u.test(
      path,
    )
  )
    return 'frontend';
  if (
    /^server\/(?:apps\/server\/(?:src|test)|packages\/(?:admin|enterprise|personal|core)\/src)\/.+\.(?:ts|sql)$/u.test(
      path,
    )
  )
    return 'backend';
  return 'full';
}

function changedPaths(base, head) {
  // Include both sides of renames. NUL-delimited paths never pass through a shell.
  const diff = execFileSync(
    'git',
    [
      'diff',
      '--no-renames',
      '--name-only',
      '-z',
      '--ignore-submodules=none',
      base + '...' + head,
      '--',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  return new TextDecoder('utf-8', { fatal: true }).decode(diff).split('\0').slice(0, -1);
}

export function selectScope({ GITHUB_EVENT_NAME, BASE_SHA, HEAD_SHA }, readPaths = changedPaths) {
  const sha = /^[a-f0-9]{40}$/u;
  if (GITHUB_EVENT_NAME !== 'pull_request' || !sha.test(BASE_SHA) || !sha.test(HEAD_SHA))
    return 'full';
  try {
    const scopes = new Set(readPaths(BASE_SHA, HEAD_SHA).map(scopeOf));
    return scopes.size === 1 ? [...scopes][0] : 'full';
  } catch {
    console.warn('Cannot determine PR changes. Running all checks.');
    return 'full';
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const scope = selectScope(process.env);
  console.log('CI scope:', scope);
  appendFileSync(process.env.GITHUB_OUTPUT, 'scope=' + scope + '\n');
}
