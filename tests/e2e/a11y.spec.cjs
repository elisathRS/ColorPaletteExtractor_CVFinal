// WCAG 2.2 AA with axe on every screen + a keyboard-only flow (docs/ux-spec.md section 6).
const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default || require('@axe-core/playwright');
const A = require('./helpers/app.cjs');

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
async function axe(page, label) {
  // let sheet/toast animations finish: axe would otherwise sample half-transparent colors mid-animation (false contrast failures)
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  const r = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const summary = r.violations.map((v) => `${v.id} (${v.impact}): ${v.help}\n   ` + v.nodes.slice(0, 4).map((n) => n.target.join(' ') + ' :: ' + (n.failureSummary || '').split('\n').slice(0, 3).join(' | ')).join('\n   '));
  expect(r.violations, `axe violations on ${label}:\n${summary.join('\n')}`).toEqual([]);
}

test.describe('accessibility (axe, WCAG 2.2 AA)', () => {
  test.setTimeout(120_000);
  for (const scheme of ['light', 'dark']) {
    test.describe(scheme, () => {
      test.use({ colorScheme: scheme });

      test('start, result, library, Settings, Repair', async ({ page }) => {
        await A.openApp(page);
        await expect(page.locator('#banner-engine')).toBeHidden({ timeout: A.ENGINE_MS });
        await axe(page, 'start');

        await A.choose(page, A.SAMPLE('sunset.jpg'));
        await A.waitPalette(page);
        await axe(page, 'result (unsaved)');
        await A.save(page);
        await page.locator('#toast').waitFor({ state: 'detached', timeout: 10_000 }).catch(() => {});
        await axe(page, 'result (saved toast gone)');

        await page.locator('#nav-library').click();
        await expect(page.locator('#library-grid .library-tile')).toHaveCount(1);
        await axe(page, 'library with one tile');

        await page.locator('#btn-settings').click();
        await expect(page.locator('#sheet-settings')).toBeVisible();
        await axe(page, 'Settings sheet');
        await page.keyboard.press('Escape');

        await page.locator('#btn-repair').click();
        await expect(page.locator('#repair-engine-status')).not.toBeEmpty();
        await page.locator('#repair-help').evaluate((d) => { d.open = true; });
        await page.locator('#repair-details').evaluate((d) => { d.open = true; });
        await axe(page, 'Repair sheet (details and help open)');
      });

      test('empty library, how-it-works, resources', async ({ page }) => {
        await A.openApp(page, '#/library');
        await expect(page.locator('#library-empty')).toBeVisible();
        await axe(page, 'library (empty)');
        for (const url of ['/how-it-works.html', '/resources.html']) {
          await page.goto(url);
          await axe(page, url);
        }
      });
    });
  }

  test('error states: engine-failed banner and decode-failed', async ({ page }) => {
    await page.route('**/vendor/opencv-4.13.0/opencv.js', (r) => r.fulfill({ status: 404, body: 'nope' }));
    await A.openApp(page);
    await expect(page.locator('#banner-engine')).toHaveAttribute('data-state', 'engine-failed', { timeout: 40_000 });
    await axe(page, 'engine-failed banner');
    await A.choose(page, { name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('x') });
    await expect(page.locator('#view-result')).toHaveAttribute('data-state', 'decode-failed', { timeout: 15_000 });
    await axe(page, 'decode-failed');
  });
});

test.describe('keyboard-only', () => {
  test.setTimeout(120_000);

  test('Tab to Choose photo, pick a file, reach Save, save; sheets close with Escape and return focus', async ({ page }) => {
    await A.openApp(page);
    // skip link is the first stop
    const chooserP = page.waitForEvent('filechooser');   // register first: Playwright needs the interception active before Enter
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement.id)).toBe('skip-link');
    await A.tabTo(page, '#btn-choose-photo');
    await page.keyboard.press('Enter');
    const chooser = await chooserP;
    await chooser.setFiles(A.FIXTURE);
    await A.waitPalette(page);
    // focus moved to the result heading so a keyboard / screen-reader user lands on the result
    expect(await page.evaluate(() => document.activeElement.id)).toBe('result-title');

    // copy HEX with the keyboard: first swatch chip
    await A.tabTo(page, '#palette-list .swatch__chip');
    await page.keyboard.press('Enter');
    await expect(page.locator('#toast')).toContainText(/^Copied #[0-9A-F]{6}/);

    await A.tabTo(page, '#btn-save');
    await page.keyboard.press('Enter');
    await expect(page.locator('#toast')).toContainText('Saved to library');
    await expect(page.locator('#btn-save')).toHaveText('Saved');

    // Settings: Enter opens, focus inside the dialog, Escape closes, focus back on the opener
    await page.locator('#btn-settings').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#sheet-settings')).toBeVisible();
    expect(await page.evaluate(() => document.activeElement.closest('#sheet-settings') !== null)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.locator('#sheet-settings')).not.toHaveAttribute('open', '');
    expect(await page.evaluate(() => document.activeElement.id)).toBe('btn-settings');
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));   // let the `close` handler run

    // Repair likewise
    await page.locator('#btn-repair').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#sheet-repair')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#sheet-repair')).not.toHaveAttribute('open', '');
    expect(await page.evaluate(() => document.activeElement.id)).toBe('btn-repair');

    // Tab focus trap inside a sheet: 40 Tabs never leave the dialog
    await page.keyboard.press('Enter');
    await expect(page.locator('#sheet-repair')).toBeVisible();
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => !!document.activeElement.closest('#sheet-repair')), `focus escaped the Repair sheet after ${i + 1} Tabs`).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(page.locator('#sheet-repair')).not.toHaveAttribute('open', '');
    await expect(page.locator('#btn-repair')).toBeFocused();      // focus returns to the opener
    // the dialog's `close` event (queued task) re-focuses the opener once more: let it run before moving focus elsewhere
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    // Library by keyboard: Delete -> Undo with Ctrl+Z (toast visible)
    await page.locator('#nav-library').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#library-grid .library-tile')).toHaveCount(1);
    await A.tabTo(page, '[data-act=delete]');
    await page.keyboard.press('Enter');
    await expect(page.locator('#toast')).toContainText('Deleted');
    await expect(page.locator('#library-grid .library-tile')).toHaveCount(0);
    await page.locator('#toast-undo').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#library-grid .library-tile')).toHaveCount(1);
  });

  test('focus is visible: focused controls have a >= 2px outline or ring', async ({ page }) => {
    await A.openApp(page);
    await A.tabTo(page, '#btn-choose-photo');
    const ring = await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return { style: s.outlineStyle, width: parseFloat(s.outlineWidth), shadow: s.boxShadow }; });
    expect(ring.style !== 'none' && ring.width >= 2 || /rgb/.test(ring.shadow), JSON.stringify(ring)).toBe(true);
  });
});
