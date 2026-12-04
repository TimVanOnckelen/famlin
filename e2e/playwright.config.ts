import { defineConfig, devices } from '@playwright/test'

// Smoke tests against an already running Famlin instance (CI starts the
// freshly built Docker image with the real docker-compose.yml first, see the
// `docker` job in .github/workflows/ci.yml). They expect a fresh database:
// the first test runs the one-time admin setup.
export default defineConfig({
  testDir: './tests',
  // One shared instance whose state builds up test by test.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: process.env.FAMLIN_URL ?? 'http://localhost:3000',
    locale: 'en-US',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    // The golden path of a fresh install: setup, family, invite, member, post.
    { name: 'smoke', testMatch: /smoke\.spec\.ts$/, use: { ...devices['Desktop Chrome'] } },
    // Features that build on the family the smoke project left behind.
    {
      name: 'features',
      testIgnore: /smoke\.spec\.ts$/,
      dependencies: ['smoke'],
      use: { ...devices['Desktop Chrome'] },
    },
  ],
})
