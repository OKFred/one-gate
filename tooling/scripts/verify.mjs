import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fastOnly = process.argv.includes('--fast');

/** @type {Array<{ name: string; args: string[] }>} */
const fastSteps = [
  { name: 'format:check', args: ['run', 'format:check'] },
  { name: 'test:ui', args: ['run', 'test:ui'] },
  { name: 'test:release', args: ['run', 'test:release'] },
  { name: 'test:architecture', args: ['run', 'test:architecture'] },
  { name: 'contracts:build', args: ['run', 'contracts:build'] },
  { name: 'contracts:check', args: ['run', 'contracts:check'] },
  { name: 'contracts:test', args: ['--filter', '@hodor/contracts', 'test'] },
  { name: 'contracts:typecheck', args: ['--filter', '@hodor/contracts', 'typecheck'] },
  { name: 'feature-map:check', args: ['run', 'feature-map:check'] },
  { name: 'check:architecture', args: ['run', 'check:architecture'] },
  {
    name: 'platform:check:native-dialogs',
    args: ['run', 'check:native-dialogs'],
  },
  { name: 'platform:lint:check', args: ['run', 'lint:frontend'] },
  { name: 'server:lint:check', args: ['run', 'lint:backend'] },
  { name: 'platform:typecheck:e2e', args: ['run', 'typecheck:e2e'] },
  { name: 'server:tsc', args: ['--dir', 'apps/api', 'exec', 'tsc', '--noEmit'] },
];

/** @type {Array<{ name: string; args: string[] }>} */
const fullExtraSteps = [
  { name: 'platform:build:all', args: ['run', 'build:all'] },
  { name: 'server:build', args: ['run', 'build:api'] },
  {
    name: 'server:vitest:node',
    args: [
      '--dir',
      'apps/api',
      'exec',
      'vitest',
      'run',
      '--config',
      'vitest.config.node.mts',
      '--maxWorkers=2',
    ],
  },
];

const steps = fastOnly ? fastSteps : [...fastSteps, ...fullExtraSteps];
const suiteStart = Date.now();

console.log(`Running ${fastOnly ? 'verify:fast' : 'verify'} (${steps.length} steps)...`);

for (const [index, step] of steps.entries()) {
  const label = `[${index + 1}/${steps.length}] ${step.name}`;
  console.log(`\n=== ${label} ===`);
  const stepStart = Date.now();
  const command = process.platform === 'win32' ? 'cmd.exe' : 'pnpm';
  const args = process.platform === 'win32' ? ['/d', '/s', '/c', 'pnpm', ...step.args] : step.args;
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    stdio: 'inherit',
  });
  const elapsedSec = ((Date.now() - stepStart) / 1000).toFixed(1);

  if (result.error) {
    console.error(`FAILED ${label} after ${elapsedSec}s:`, result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`FAILED ${label} with exit code ${result.status} (${elapsedSec}s)`);
    process.exit(result.status ?? 1);
  }
  console.log(`PASSED ${label} (${elapsedSec}s)`);
}

const totalSec = ((Date.now() - suiteStart) / 1000).toFixed(1);
console.log(`\nALL ${steps.length} CHECKS PASSED in ${totalSec}s.`);
