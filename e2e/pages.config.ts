import { defineConfig, devices } from '@playwright/test';

// GOAL-ui checks 3 (mail in place) and 6 for card 37: the #mail, #tasks, #goals and #screen pages and MailReader.
// Run: bunx playwright test --config e2e/pages.config.ts. Synthetic server with fake Gmail only (BTD_LOCAL_DEMO).
const port = 3120;

export default defineConfig({
  testDir: '.',
  testMatch: process.env.MATCH ?? 'pages.check.ts',
  globalSetup: './global.setup.ts',
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  timeout: 120_000,
  use: { baseURL: `http://127.0.0.1:${port}`, trace: 'retain-on-failure', serviceWorkers: 'block' },
  projects: [
    { name: 'phone-390', use: { ...devices['Pixel 7'], browserName: 'chromium', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
    { name: 'desktop-1440', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: `bun run web:build && rm -f .btd-local/pages-e2e.sqlite* && BTD_LOCAL_DEMO=1 BTD_LOCAL_DATABASE=.btd-local/pages-e2e.sqlite PORT=${port} bun run server/src/index.ts`,
    cwd: '..',
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
