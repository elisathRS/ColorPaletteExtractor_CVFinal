// @ts-check
// Serves public/ over HTTP (never file://) WITH public/_headers applied (tests/server.mjs), so the suite runs under the real CSP.
// Run: npx playwright test --trace off      (the pre-installed Chromium is used; never run `playwright install`)
const { defineConfig, devices } = require('@playwright/test');

const PORT = Number(process.env.TEST_PORT || 8090); // 8090 = tests/server.mjs (applies _headers). TEST_PORT=8080 reuses a running `npx http-server public -p 8080` (no headers)
const ORIGIN = `http://127.0.0.1:${PORT}`;

module.exports = defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.spec.cjs',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0, // never retry to get green: a flake is a finding
  workers: process.env.CI ? 2 : 4,
  reporter: 'list',
  // opencv.js is 11 MB and compiles ~8 MB of wasm per worker: be generous.
  timeout: 90_000,
  expect: { timeout: 15_000 },
  use: { baseURL: ORIGIN, trace: 'off', screenshot: 'off', video: 'off', deviceScaleFactor: 1 },
  webServer: {
    command: `node tests/server.mjs ${PORT}`,
    url: `${ORIGIN}/samples/README.md`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
  projects: [
    { name: 'chromium', testIgnore: /webcam\.spec\.cjs/, use: { ...devices['Desktop Chrome'] } },
    {
      // Fake camera: Chromium generates a test pattern; the fake UI auto-accepts the permission prompt.
      name: 'webcam', testMatch: /webcam\.spec\.cjs/,
      use: { ...devices['Desktop Chrome'], launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }, permissions: ['camera'] },
    },
  ],
});
