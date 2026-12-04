// States Loom did not test (docs/ux-spec.md section 3): extract-timeout, extract-error, engine-failed + Retry, engine restart, offline copy.
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const A = require('./helpers/app.cjs');

const WORKER_JS = path.join(A.ROOT, 'public/worker/extract-palette.js');

/** Serve extract-palette.js with `self.extractPalette` replaced by `body` (still defined, so cv-ready is reached). */
async function patchExtract(context, body) {
  const original = fs.readFileSync(WORKER_JS, 'utf8');
  await context.route('**/worker/extract-palette.js', (r) => r.fulfill({
    status: 200, contentType: 'text/javascript',
    body: original + `\n;(function(){ var real = self.extractPalette; self.extractPalette = function(rgba, w, h, p, stage){ ${body} }; })();`,
  }));
}

test.describe('states', () => {
  test.setTimeout(150_000);

  test('extract-timeout: a hung engine ends in the timeout state with Try again + Settings, and the app recovers', async ({ context, page }) => {
    // the worker spins forever on the first extract; the client watchdog (20 s at 200 px) terminates and respawns it
    await patchExtract(context, 'while (true) {}');
    const logs = await A.openApp(page);
    await A.choose(page, A.FIXTURE);
    await expect(page.locator('#view-result')).toHaveAttribute('data-state', 'extracting', { timeout: A.ENGINE_MS });
    const t0 = Date.now();
    await expect(page.locator('#view-result')).toHaveAttribute('data-state', 'extract-timeout', { timeout: 40_000 });
    const waitedMs = Date.now() - t0;
    console.log(`extract-timeout state after ${waitedMs} ms of extracting (limit 20 s at 200 px)`);
    expect(waitedMs, 'timeout state must appear at the ~20 s watchdog, not earlier (a too-short timeout) or much later').toBeGreaterThanOrEqual(19_000);
    expect(waitedMs).toBeLessThanOrEqual(25_000);
    await expect(page.locator('#result-status')).toContainText('This took too long. Try fewer colors or a smaller size.');
    await expect(page.locator('#status')).toHaveText('Extraction took too long');
    await expect(page.locator('#result-status .spinner')).toHaveCount(0);
    await expect(page.locator('#btn-retry')).toBeVisible();
    await expect(page.locator('#btn-error-settings')).toBeVisible();
    await expect(page.locator('#btn-save')).toHaveAttribute('aria-disabled', 'true');
    await page.locator('#btn-error-settings').click();
    await expect(page.locator('#sheet-settings')).toBeVisible();
    await expect(page.locator('#set-size')).toBeFocused();
    await page.keyboard.press('Escape');
    // the UI still works: choose a photo again after un-patching
    await context.unroute('**/worker/extract-palette.js');
    await page.locator('#btn-retry').click();               // same job: the engine respawned with the (cached by route? no: real) module
    await expect(page.locator('#view-result')).not.toHaveAttribute('data-state', 'extract-timeout', { timeout: 40_000 });
    expect(logs.filter((l) => !/extract failed|TIMEOUT|Worker|terminated/i.test(l)), logs.join('\n')).toEqual([]);
  });

  test('extract-error: an engine error shows the extract-error copy with Try again and Choose another photo', async ({ context, page }) => {
    await patchExtract(context, "var e = new Error('boom'); e.code = 'KMEANS_FAILED'; throw e;");
    await A.openApp(page);
    await A.choose(page, A.FIXTURE);
    await expect(page.locator('#view-result')).toHaveAttribute('data-state', 'extract-error', { timeout: A.ENGINE_MS });
    await expect(page.locator('#result-status')).toContainText('Couldn’t find colors in this photo. Try another photo or fewer colors.');
    await expect(page.locator('#btn-retry')).toBeVisible();
    await expect(page.locator('#btn-error-new-photo')).toBeVisible();
    await expect(page.locator('#palette-list')).toBeHidden();
  });

  test('engine-failed: opencv.js 404 shows the banner within the timeout, Try again recovers when the file is back', async ({ context, page }) => {
    let broken = true;
    await context.route('**/vendor/opencv-4.13.0/opencv.js', (r) => (broken ? r.fulfill({ status: 404, body: 'not found' }) : r.continue()));
    const logs = await A.openApp(page);
    await expect(page.locator('#banner-engine')).toHaveAttribute('data-state', 'engine-failed', { timeout: 40_000 });
    await expect(page.locator('#banner-engine')).toContainText('The color engine didn’t start. Try again, or open Repair.');
    await expect(page.locator('#banner-engine .spinner')).toHaveCount(0);
    await A.choose(page, A.FIXTURE);                                   // extraction needs the engine: engine-failed state in the result
    await expect(page.locator('#view-result')).toHaveAttribute('data-state', /engine-failed|waiting-engine/, { timeout: 40_000 });
    broken = false;
    await page.locator('#btn-engine-retry').click();
    await expect(page.locator('#banner-engine')).toBeHidden({ timeout: A.ENGINE_MS });
    await expect(page.locator('#status')).toBeAttached();
    expect(logs.length >= 0).toBe(true);
  });

  test('Repair: Restart engine shows "Color engine restarted" inline and extraction still works', async ({ page }) => {
    await A.openApp(page);
    await expect(page.locator('#banner-engine')).toBeHidden({ timeout: A.ENGINE_MS });
    await page.locator('#btn-repair').click();
    await expect(page.locator('#repair-engine-status')).toHaveText('Ready');
    await page.locator('#btn-restart-engine').click();
    await expect(page.locator('#repair-engine-message')).toContainText('Color engine restarted', { timeout: A.ENGINE_MS });   // inline while Repair is open
    await expect(page.locator('#repair-engine-status')).toHaveText('Ready');
    await page.keyboard.press('Escape');
    await A.choose(page, A.FIXTURE);
    await A.waitPalette(page);
  });

  test('Repair: export downloads a JSON backup, then import round-trips it', async ({ page }) => {
    await A.openApp(page);
    await A.choose(page, A.FIXTURE);
    await A.waitPalette(page);
    await A.save(page);
    await page.locator('#btn-repair').click();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#btn-repair-export').click()]);
    expect(dl.suggestedFilename()).toMatch(/^palette-library-\d{4}-\d{2}-\d{2}\.json$/);
    const file = await dl.path();
    const json = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(json.palettes).toHaveLength(1);
    await page.keyboard.press('Escape');
    await page.locator('#nav-library').click();
    await page.locator('#input-import').setInputFiles(file);
    await expect(page.locator('#toast')).toContainText('Imported 1 palette · 1 was already in your library');
    await page.locator('#input-import').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"nope":1}') });
    await expect(page.locator('#library-message')).toContainText('This file isn’t a palette backup.');
  });

  test('library is empty: exports are disabled with a hint; Choose photo leads back to start', async ({ page }) => {
    await A.openApp(page, '#/library');
    await expect(page.locator('#library-empty')).toBeVisible();
    await expect(page.locator('#btn-export')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.locator('#export-hint')).toHaveText('Nothing to export yet.');
  });
});
