import { defineConfig } from '@playwright/test'

// The upgrade test for end-to-end encrypted direct messages (PR #524): data
// written by the previous release must stay readable after upgrading, both
// in place and through a backup restore. Each phase runs against a different
// server, so CI calls them one by one (`--project=seed`, then `verify`, then
// `restore`) and swaps the server in between; see the `docker` job in
// .github/workflows/ci.yml and docs/developers/quick-start.md for the order.
export default defineConfig({
  testDir: './upgrade',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI
    ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report-upgrade' }]]
    : 'list',
  outputDir: 'test-results-upgrade',
  use: {
    baseURL: process.env.FAMLIN_URL ?? 'http://localhost:3000',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'seed', testMatch: /seed\.spec\.ts$/ },
    { name: 'verify', testMatch: /verify\.spec\.ts$/ },
    { name: 'restore', testMatch: /restore\.spec\.ts$/ },
  ],
})
