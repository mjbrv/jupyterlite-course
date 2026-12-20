import { defineConfig } from '@playwright/test';

import { PORT, TOKEN } from './settings.mjs';

export default defineConfig({
  testDir: './tests',
  // One server and one set of saved settings, so tests run one at a time.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1280, height: 800 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure'
  },
  webServer: {
    command: 'node start-server.mjs',
    url: `http://localhost:${PORT}/api?token=${TOKEN}`,
    // Never reuse: whatever already runs there could be someone's real session.
    reuseExistingServer: false,
    timeout: 120_000
  }
});
