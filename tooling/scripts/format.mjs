import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
const prettier = createRequire(import.meta.url).resolve('prettier/bin/prettier.cjs');
const files = execFileSync(
  'git',
  ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
  { encoding: 'utf8' },
)
  .split('\0')
  .filter((file) => existsSync(file) && /\.(?:[cm]?[jt]sx?|s?css|html|jsonc?|ya?ml)$/.test(file));
for (let i = 0; i < files.length; i += 120) {
  const result = spawnSync(
    process.execPath,
    [
      prettier,
      process.argv.includes('--write') ? '--write' : '--check',
      '--ignore-unknown',
      '--log-level',
      'warn',
      '--',
      ...files.slice(i, i + 120),
    ],
    { stdio: 'inherit' },
  );
  if (result.status !== 0) process.exit(result.status ?? 1);
}
