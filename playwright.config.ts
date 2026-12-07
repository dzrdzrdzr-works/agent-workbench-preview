import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'tests/e2e',
  workers: 1,
  timeout: 60000,
  use: {
    ...(process.platform === 'win32' ? { channel: 'msedge' } : {}),
    locale: 'zh-CN',
    screenshot: 'off',
    trace: 'off',
  },
  reporter: 'list',
});
