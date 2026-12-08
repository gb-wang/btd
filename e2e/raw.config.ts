import { defineConfig, devices } from '@playwright/test';

// GOAL-ui check 2 (card 32): the old UI at /raw matches the base build, old hashes redirect, the new shell's
// slots render. Run: bunx playwright test --config e2e/raw.config.ts. Synthetic server only (BTD_LOCAL_DEMO).
const port = 3110;

export default defineConfig({
  testDir: '.',
  testMatch: 'raw.check.ts',
  globalSetup: './raw.setup.ts',
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  timeout: 90_000,
  use: { baseURL: `http://127.0.0.1:${port}`, trace: 'retain-on-failure', serviceWorkers: 'block' },
  projects: [
    { name: 'phone-390', use: { ...devices['Pixel 7'], browserName: 'chromium', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
    { name: 'desktop-1440', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: `bun run web:build && rm -f .btd-local/raw-e2e.sqlite* && BTD_LOCAL_DEMO=1 BTD_LOCAL_DATABASE=.btd-local/raw-e2e.sqlite PORT=${port} bun run server/src/index.ts`,
    cwd: '..',
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
