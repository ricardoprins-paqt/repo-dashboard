import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:3179',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'node .output/server/index.mjs',
    url: 'http://127.0.0.1:3179',
    // No hourly CI sync (it would call GitHub) and no CI history on disk.
    env: { NITRO_HOST: '127.0.0.1', NITRO_PORT: '3179', REPO_DASHBOARD_CI_SYNC: '0', REPO_DASHBOARD_CI_DB: ':memory:', REPO_DASHBOARD_WORK_TREE_FILE: '/tmp/repo-dashboard-e2e-work-tree.json' },
    reuseExistingServer: false,
    timeout: 120_000,
  },
})
