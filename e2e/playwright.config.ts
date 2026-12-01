import { defineConfig } from '@playwright/test';

// E2E_BASE_URL: the static build (default) or the Docker setup (http://127.0.0.1:8080/ with E2E_MODE=api).
export default defineConfig({
  testDir: '.',
  timeout: 30_000,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8791/', trace: 'off' },
});
