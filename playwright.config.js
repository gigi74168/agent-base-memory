// Tests de bout en bout dans de vrais navigateurs : ordinateur, iPhone (WebKit) et Android (Chromium).
import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT || 3399);
const baseURL = `http://127.0.0.1:${PORT}`;
const storageState = 'e2e/.auth/state.json';

export default defineConfig({
  testDir: 'e2e',
  timeout: 45_000,
  expect: { timeout: 8_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['./e2e/errors-reporter.mjs'], ['html', { open: 'never' }]] : 'list',
  globalSetup: './e2e/global-setup.js',
  use: { baseURL, trace: 'retain-on-failure', screenshot: 'only-on-failure', locale: 'fr-FR', timezoneId: 'Europe/Paris' },
  webServer: {
    command: `node e2e/serve.mjs`,
    url: `${baseURL}/healthz`,
    reuseExistingServer: false,
    timeout: 30_000,
    env: { E2E_PORT: String(PORT) },
  },
  projects: [
    { name: 'ordinateur', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, storageState } },
    { name: 'iphone', use: { ...devices['iPhone 14'], storageState } },
    { name: 'android', use: { ...devices['Pixel 7'], storageState } },
  ],
});
