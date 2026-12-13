import { defineConfig, devices } from '@playwright/test';
import os from 'node:os';

const isDev = Boolean(process.env.PLAYWRIGHT_DEV || process.env.E2E_DEV);
const port = isDev ? 5173 : 4173;
const baseURL = process.env.BASE_URL || `http://localhost:${port}`;

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  timeout: 30000,
  fullyParallel: true,
  workers: process.env.CI ? 2 : Math.max(1, Math.floor(os.cpus().length * 0.5)),
  use: {
    baseURL,
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      // Real WebKit for the squircle pixel checks (iPhone Safari ignores corner-shape) and for
      // motion timing (its blur frames are skipped: Playwright's WebKit never paints backdrop-filter). Needs `npx playwright install webkit`.
      name: 'webkit',
      testMatch: ['**/squircle*.spec.ts', '**/motionIntegrity.spec.ts', '**/pageSwitchMotion.spec.ts'],
      grepInvert: /keeps background blur on every frame/,
      use: { ...devices['Desktop Safari'] },
    },
  ],
  webServer: process.env.E2E_NO_SERVER
    ? undefined
    : isDev
    ? {
        command: 'npm run dev',
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 120000,
      }
    : {
        command: 'VITE_E2E_FIXTURES=1 npm run build && npx vite preview --port 4173',
        url: 'http://localhost:4173',
        reuseExistingServer: !process.env.CI,
        timeout: 120000,
      },
});
