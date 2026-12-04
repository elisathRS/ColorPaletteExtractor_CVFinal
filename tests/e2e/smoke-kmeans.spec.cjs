// App smoke + known answer through the UI (docs/00-architecture.md section 7: extraction, UI states).
const { test, expect } = require('@playwright/test');
const A = require('./helpers/app.cjs');
const E = require('./helpers/engine.cjs');

test.describe('smoke', () => {
  test.setTimeout(120_000);

  test('start screen renders, no console errors under the real CSP', async ({ page }) => {
    const logs = await A.openApp(page);
    await expect(page.locator('#view-start')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Find the colors in a photo');
    await expect(page.locator('#btn-choose-photo')).toBeEnabled();
    await expect(page.locator('#banner-engine')).toBeHidden({ timeout: A.ENGINE_MS }); // engine ready: no banner left
    expect(logs, logs.join('\n')).toEqual([]);
  });

  test('four-colors.png, k=4: 4 swatches within +-4 per channel, shares ~25 %, live region says Palette ready', async ({ page }) => {
    const logs = await A.openApp(page);
    await expect(page.locator('#banner-engine')).toBeHidden({ timeout: A.ENGINE_MS });
    await page.locator('#btn-settings').click();
    await page.locator('#set-k').fill('4');                    // range input: fill sets the value and fires input + change
    await page.locator('#btn-settings-done').click();
    await expect(page.locator('#sheet-settings')).not.toHaveAttribute('open', '');
    await A.choose(page, A.FIXTURE);
    await A.waitPalette(page);
    await expect(page.locator('#status')).toHaveText('Palette ready, 4 colors');

    const sw = await A.readSwatches(page);
    expect(sw).toHaveLength(4);
    const { meta } = E.loadFixture('four-colors');
    const t0 = Date.now();
    for (const m of E.matchColors(E.expectedColors(meta), sw.map((s) => ({ rgb: s.rgb, hex: s.hex, share: s.share })))) {
      expect(m.maxChannelDiff, `${m.expected.hex} vs ${m.actual.hex}`).toBeLessThanOrEqual(4);
      expect(m.shareDiff, `share of ${m.expected.hex}`).toBeLessThanOrEqual(0.02);
    }
    // sorted by share, descending
    const shares = sw.map((s) => s.share);
    expect([...shares].sort((a, b) => b - a)).toEqual(shares);
    // swatch accessible name pattern (Atlas decision): "Color 1 of 4, #E76F51, <description>, 25 percent"
    for (const [i, s] of sw.entries()) expect(s.name).toMatch(new RegExp(`^Color ${i + 1} of 4, #[0-9A-F]{6}, [^,]+, (\\d+ percent|less than 1 percent)$`));
    await expect(page.locator('#palette-list')).toHaveAttribute('aria-label', 'Palette, 4 colors');
    expect(logs, logs.join('\n')).toEqual([]);
    console.log(`smoke known-answer asserted in ${Date.now() - t0} ms after palette-ready`);
  });

  for (const name of ['sunset.jpg', 'forest.jpg']) {
    test(`sample photo ${name} produces a palette (default k=6)`, async ({ page }) => {
      const logs = await A.openApp(page);
      await A.choose(page, A.SAMPLE(name));
      await A.waitPalette(page);
      const sw = await A.readSwatches(page);
      expect(sw.length).toBeGreaterThanOrEqual(2);
      expect(sw.length).toBeLessThanOrEqual(6);
      for (const s of sw) { expect(s.hex).toMatch(/^#[0-9A-F]{6}$/); expect(s.rgb).toHaveLength(3); }
      expect(sw.reduce((a, s) => a + s.share, 0)).toBeGreaterThan(0.95);
      expect(sw.reduce((a, s) => a + s.share, 0)).toBeLessThan(1.06);
      await expect(page.locator('#result-photo')).toBeVisible();
      expect(logs, logs.join('\n')).toEqual([]);
    });
  }

  test('not an image: friendly start message, no hang', async ({ page }) => {
    await A.openApp(page);
    await A.choose(page, { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
    await expect(page.locator('#start-message')).toHaveAttribute('data-state', 'unsupported-file');
    await expect(page.locator('#start-message')).toContainText('This file isn’t a photo');
  });

  test('broken image file: decode-failed state with copy and a way out', async ({ page }) => {
    await A.openApp(page);
    await A.choose(page, { name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('not really a png') });
    await expect(page.locator('#view-result')).toHaveAttribute('data-state', 'decode-failed', { timeout: 15_000 });
    await expect(page.locator('#result-status')).toContainText('Can’t read this photo');
    await expect(page.locator('#btn-error-new-photo')).toBeVisible();
  });
});
