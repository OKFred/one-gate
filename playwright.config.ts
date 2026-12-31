import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './__tests__/e2e',
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: 'list',
  use: {
    browserName: 'chromium',
    channel: process.env.CI ? 'chromium' : 'chrome',
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
});
