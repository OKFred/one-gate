import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

// Only bundle symbols used by the initial menu, sidebar controls and new-menu default.
// Reading literals here keeps the database module and the full icon catalog out of the client.
export function menuIcons(uiRoot) {
  if (process.env.VITE_OFFLINE_ICONS !== '1') {
    return { define: { __ONE_GATE_MENU_ICONS__: 'null' }, alias: {} };
  }

  const require = createRequire(path.join(uiRoot, 'package.json'));
  const names = new Set(['folder', 'expand-less', 'expand-more']);
  const source = readFileSync(path.resolve(uiRoot, '../core/db/initMenu.ts'), 'utf8');
  for (const [, name] of source.matchAll(/material-symbols:([a-z0-9-]+)/gu)) names.add(name);
  const symbols = Object.fromEntries(
    [...names].map((name) => [
      `material-symbols:${name}`,
      require(`@iconify-icons/material-symbols/${name}.js`).default,
    ]),
  );
  return {
    define: { __ONE_GATE_MENU_ICONS__: JSON.stringify(symbols) },
    alias: { '@iconify/react': '@iconify/react/offline' },
  };
}
