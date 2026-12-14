import { defineConfig, devices } from '@playwright/test';
import { readAuthBundle } from './__tests__/e2e/support/auth-state.js';
import { readE2EEnvironment } from './__tests__/e2e/support/test-environment.js';

const e2eEnvironment = readE2EEnvironment();
if (
  e2eEnvironment.mockAuth &&
  !['localhost', '127.0.0.1', '[::1]'].includes(new URL(e2eEnvironment.baseUrl).hostname)
) {
  throw new Error('Mock Playwright tests require a loopback preview URL');
}
const authBundle = e2eEnvironment.mockAuth ? undefined : readAuthBundle();

export default defineConfig({
  testDir: './__tests__/e2e',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  outputDir: 'test-results',
  webServer: e2eEnvironment.mockAuth
    ? [
        {
          command: 'pnpm --filter @hodor/web-admin preview --host 127.0.0.1 --port 4173',
          url: e2eEnvironment.baseUrl,
          reuseExistingServer: !process.env.CI,
          timeout: 60_000,
        },
        {
          command: 'pnpm exec vite --config __tests__/e2e/fixtures/crud-switch/vite.config.ts',
          url: 'http://127.0.0.1:4176',
          reuseExistingServer: !process.env.CI,
          timeout: 60_000,
        },
        {
          command: 'pnpm --filter @hodor/web-enterprise preview --host 127.0.0.1 --port 4174',
          url: 'http://127.0.0.1:4174',
          reuseExistingServer: !process.env.CI,
          timeout: 60_000,
        },
      ]
    : undefined,
  use: {
    baseURL: e2eEnvironment.baseUrl,
    actionTimeout: 10_000,
    navigationTimeout: 30_000,
    screenshot: 'only-on-failure',
    trace: 'off',
    video: 'off',
  },
  projects: [
    {
      name: 'auth',
      testMatch: /auth\.setup\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        channel: 'chrome',
        headless: false,
        storageState: { cookies: [], origins: [] },
      },
    },
    {
      name: 'chromium',
      testDir: '.',
      testMatch: [
        '**/__tests__/e2e/**/*.spec.ts',
        '**/__tests__/acceptance/browser/*.spec.ts',
        '**/apps/{admin,enterprise,personal}/**/__tests__/*.spec.ts',
      ],
      testIgnore: ['**/dist/**', '**/node_modules/**', /personal-assets(?:-model)?\.spec\.ts$/],
      use: {
        ...devices['Desktop Chrome'],
        channel: process.env.CI ? 'chromium' : 'chrome',
        storageState: authBundle?.storageState,
      },
    },
  ],
});
