import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

const port = 39200;
const ca = fileURLToPath(new URL('tests/fixtures/imap/certs/ca.crt', import.meta.url));

export default defineConfig({
  testDir: 'tests/e2e',
  // One application instance and one admin: the journey runs in order.
  workers: 1,
  timeout: 45_000,
  reporter: [['list']],
  use: { baseURL: `http://127.0.0.1:${port}`, trace: 'off', locale: 'vi-VN' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node --import tsx tests/e2e/server.ts',
    url: `http://127.0.0.1:${port}/health/ready`,
    reuseExistingServer: false,
    env: { NODE_EXTRA_CA_CERTS: ca, E2E_PORT: String(port) },
  },
});
