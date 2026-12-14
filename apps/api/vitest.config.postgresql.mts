import { defineConfig } from 'vitest/config';
import node from './vitest.config.node.mjs';

if (!process.env.ONE_GATE_TEST_POSTGRES_URL)
  throw new Error('ONE_GATE_TEST_POSTGRES_URL is required for PostgreSQL integration tests');

export default defineConfig({
  ...node,
  test: {
    ...node.test,
    name: 'postgresql',
    include: [
      '../../__tests__/{architecture,integration,migration,smoke}/**/*postgresql*.node.spec.ts',
      '../../packages/{admin,core,enterprise,personal}/**/__tests__/**/*postgresql*.node.spec.ts',
    ],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    maxWorkers: 1,
  },
});
