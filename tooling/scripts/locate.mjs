import { existsSync } from 'node:fs';
const route = process.argv[2]?.split(/[?#]/, 1)[0].replace(/^\/+|\/+$/g, '');
if (!route || !/^(admin|enterprise|personal)(\/[\w-]+)+$/.test(route))
  throw new Error('pnpm locate /admin/system/department');
const found = [
  'apps/' + route + '/ThePage.tsx',
  'packages/' + route,
  'packages/contracts/src/resources/' + route + '.json',
].filter(existsSync);
if (!found.length) throw new Error('Route not found. Check docs/feature-map.md');
console.log(found.join('\n'));
