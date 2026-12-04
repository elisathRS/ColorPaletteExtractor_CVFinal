// Webcam (project "webcam": --use-fake-device-for-media-stream --use-fake-ui-for-media-stream, camera permission granted).
const { test, expect } = require('@playwright/test');
const A = require('./helpers/app.cjs');
const C = require('./helpers/contrast.cjs');

// Record every stream the page gets so tests can assert that all tracks end.
const RECORD = () => {
  window.__streams = [];
  const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (c) => { const s = await orig(c); window.__streams.push(s); return s; };
};
const trackStates = (page) => page.evaluate(() => window.__streams.flatMap((s) => s.getTracks().map((t) => t.readyState)));

test.describe('webcam', () => {
  test.setTimeout(120_000);

  test('capture -> palette; every track is stopped; saved palette is marked as a camera photo', async ({ page }) => {
    await page.addInitScript(RECORD);
    const logs = await A.openApp(page);
    await page.locator('#btn-use-camera').click();
        await expect(page.locator('#camera-stage')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('#camera-preview')).toHaveJSProperty('paused', false);
    expect((await trackStates(page)).length).toBeGreaterThan(0);
    expect(await trackStates(page)).toContain('live');
    await expect(page.locator('#camera-message')).toHaveAttribute('data-state', 'camera-ready');
    await expect(page.locator('#camera-message')).toContainText('Point the camera');
    await page.locator('#btn-capture').click();
    await A.waitPalette(page);
    expect(await trackStates(page), 'camera light must be off after capture').not.toContain('live');
    expect((await A.readSwatches(page)).length).toBeGreaterThan(1);
    await expect(page.locator('#input-name')).toHaveValue(/^Camera photo, \d{1,2} [A-Z][a-z]{2} \d{4}$/);
    await A.save(page);
    expect(logs, logs.join('\n')).toEqual([]);
  });

  test('Cancel and leaving the camera route stop the tracks', async ({ page }) => {
    await page.addInitScript(RECORD);
    await A.openApp(page);
    await page.locator('#btn-use-camera').click();
    await expect(page.locator('#camera-stage')).toBeVisible({ timeout: 15_000 });
    await page.locator('#btn-camera-cancel').click();
    await expect(page.locator('#view-start')).toBeVisible();
    expect(await trackStates(page)).not.toContain('live');
    // again, leaving through the Library tab
    await page.locator('#btn-use-camera').click();
    await expect(page.locator('#camera-stage')).toBeVisible({ timeout: 15_000 });
    await page.locator('#nav-library').click();
    expect(await trackStates(page)).not.toContain('live');
  });

  test('camera denied: text message with a way out, no spinner', async ({ page }) => {
    await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError')); });
    await A.openApp(page);
    await page.locator('#btn-use-camera').click();
    await expect(page.locator('#camera-message')).toHaveAttribute('data-state', 'camera-denied');
    await expect(page.locator('#camera-message')).toContainText('Camera access is off. Turn it on in your browser’s site settings, or choose a photo instead.');
    await expect(page.locator('#camera-message .spinner')).toHaveCount(0);
    await expect(page.locator('#status')).toHaveText('Camera access is off');
    await expect(page.locator('#btn-camera-choose')).toBeVisible();
    await page.locator('#btn-camera-choose').click();
    await expect(page.locator('#view-start')).toBeVisible();
  });

  test('no camera / camera busy: each has its own text state', async ({ page }) => {
    for (const [name, state, text] of [['NotFoundError', 'camera-none', 'No camera found.'], ['NotReadableError', 'camera-busy', 'The camera is in use by another app.']]) {
      await page.addInitScript((n) => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('x', n)); }, name);
      await A.openApp(page);
      await page.locator('#btn-use-camera').click();
      await expect(page.locator('#camera-message')).toHaveAttribute('data-state', state);
      await expect(page.locator('#camera-message')).toContainText(text);
      await page.reload();
    }
  });

  test('permission prompt never answered: asking state, then camera-no-answer after 15 s (no infinite spinner)', async ({ page }) => {
    await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => new Promise(() => {}); });
    await A.openApp(page);
    await page.locator('#btn-use-camera').click();
    await expect(page.locator('#camera-message')).toHaveAttribute('data-state', 'camera-asking');
    await expect(page.locator('#camera-message')).toContainText('Waiting for camera permission');
    await expect(page.locator('#camera-message')).toHaveAttribute('data-state', 'camera-no-answer', { timeout: 20_000 });
    await expect(page.locator('#btn-camera-retry')).toBeVisible();
  });

  for (const scheme of ['light', 'dark']) {
    for (const [bgName, bg] of [['white', '#ffffff'], ['black', '#000000']]) {
      test(`capture button label ("Take photo") over a ${bgName} frame, ${scheme}`, async ({ browser }) => {
        const context = await browser.newContext({ colorScheme: scheme, permissions: ['camera'], bypassCSP: true, baseURL: 'http://127.0.0.1:8090' });
        const page = await context.newPage();
        await A.openApp(page);
        await page.locator('#btn-use-camera').click();
        await expect(page.locator('#camera-stage')).toBeVisible({ timeout: 15_000 });
        // the fake camera shows a test pattern: replace the frame with a flat white/black one (worst cases for the label)
        await page.addStyleTag({ content: `.webcam__video{visibility:hidden!important}.webcam{background:${bg}!important}` });
        const r = await C.measureText(page, page.locator('#btn-capture'));
        console.log(`[${scheme}/${bgName}] capture label min=${r.min} mean=${r.mean}`);
        expect(r.min, 'capture label').toBeGreaterThanOrEqual(4.5);
        await context.close();
      });
    }
  }
});
