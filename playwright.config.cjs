// @ts-check
// Serves public/ over HTTP (never file://) and runs the Playwright specs in tests/e2e.
// Run: npx playwright test --trace off      (the pre-installed Chromium is used; never run `playwright install`)
const { defineConfig, devices } = require('@playwright/test');

const PORT = 8080;
const ORIGIN = `http://127.0.0.1:${PORT}`;

module.exports = defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.spec.cjs',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: 'list',
  // opencv.js is 11 MB and compiles ~8 MB of wasm per worker: be generous, and keep 4 workers from fighting over CPU.
  timeout: 90_000,
  expect: { timeout: 15_000 },
  use: { baseURL: ORIGIN, trace: 'off', screenshot: 'off', video: 'off', deviceScaleFactor: 1 },
  webServer: {
    command: `npx http-server public -p ${PORT} -a 127.0.0.1 -c-1`,
    url: `${ORIGIN}/samples/README.md`, // always present; '/' is 404 until index.html exists
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
