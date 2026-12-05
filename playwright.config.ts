import { defineConfig, devices } from '@playwright/test';

// Mobile and desktop browser tests against a throwaway synthetic server (BTD_LOCAL_DEMO only).
const port = 3100;
const portrait = (width: number) => ({
  ...devices['Pixel 7'],
  browserName: 'chromium' as const,
  viewport: { width, height: 800 },
  isMobile: true,
  hasTouch: true,
});

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  globalSetup: './e2e/global.setup.ts',
  fullyParallel: true,
  reporter: 'list',
  use: { baseURL: `http://127.0.0.1:${port}`, trace: 'retain-on-failure' },
  projects: [
    { name: 'mobile-360', use: portrait(360) },
    { name: 'mobile-390', use: portrait(390) },
    { name: 'mobile-430', use: portrait(430) },
    { name: 'desktop-1280', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
  ],
  webServer: {
    command: `bun run web:build && rm -f .btd-local/e2e.sqlite* && BTD_LOCAL_DEMO=1 BTD_LOCAL_DATABASE=.btd-local/e2e.sqlite PORT=${port} bun run server/src/index.ts`,
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
