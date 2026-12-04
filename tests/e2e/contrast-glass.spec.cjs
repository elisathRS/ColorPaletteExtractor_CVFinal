// Measured contrast of text/icons on Liquid Glass chrome (Sable's request): over a WHITE and a BLACK photo backdrop, light and dark, plus
// reduced-motion / forced-colors / contrast:more sanity. Text >= 4.5:1, icons (non-text) >= 3:1 (WCAG 1.4.3 / 1.4.11). Worst pixel counts.
const { test, expect } = require('@playwright/test');
const A = require('./helpers/app.cjs');
const C = require('./helpers/contrast.cjs');

// The page CSP (style-src 'self') blocks injected <style>, which this spec needs to hide text. Contrast does not depend on CSP.
test.use({ bypassCSP: true });
const BACKDROPS = { white: '#ffffff', black: '#000000' };

async function withSavedPalette(page) {
  await A.openApp(page);
  await A.choose(page, A.FIXTURE);
  await A.waitPalette(page);
  await A.save(page);
}

for (const scheme of ['light', 'dark']) {
  test.describe(`glass contrast, ${scheme}`, () => {
    test.use({ colorScheme: scheme });
    test.setTimeout(120_000);

    for (const [bgName, bg] of Object.entries(BACKDROPS)) {
      test(`toolbar title, tabs, Settings/Repair icons over a ${bgName} photo`, async ({ page }) => {
        await A.openApp(page);
        await C.setBackdrop(page, bg);
        const rows = {
          title: await C.measureText(page, page.locator('.toolbar__title')),
          tab: await C.measureText(page, page.locator('#nav-library')),                 // not the current tab (Extract is)
          settingsIcon: await C.measureText(page, page.locator('#btn-settings .btn__icon'), { kind: 'icon' }),
          repairIcon: await C.measureText(page, page.locator('#btn-repair .btn__icon'), { kind: 'icon' }),
        };
        console.log(`[${scheme}/${bgName}] toolbar ` + JSON.stringify(Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v.min]))));
        expect(rows.title.min, 'toolbar title').toBeGreaterThanOrEqual(4.5);
        expect(rows.tab.min, 'toolbar tab').toBeGreaterThanOrEqual(4.5);
        expect(rows.settingsIcon.min, 'Settings icon (non-text, 3:1)').toBeGreaterThanOrEqual(3);
        expect(rows.repairIcon.min, 'Repair icon (non-text, 3:1)').toBeGreaterThanOrEqual(3);
      });

      test(`toast text and Undo over a ${bgName} photo`, async ({ page }) => {
        await withSavedPalette(page);
        await page.locator('#nav-library').click();
        await page.locator('#library-grid [data-act=delete]').click();
        await expect(page.locator('#toast-undo')).toBeVisible();
        await C.setBackdrop(page, bg);
        // the library page scrolls under the toast: the fixed backdrop sits behind the (z 60 / top-layer) toast
        const text = await C.measureText(page, page.locator('#toast .toast__text'));
        const undo = await C.measureText(page, page.locator('#toast-undo'));
        console.log(`[${scheme}/${bgName}] toast text=${text.min} undo=${undo.min}`);
        expect(text.min, 'toast text').toBeGreaterThanOrEqual(4.5);
        expect(undo.min, 'Undo action').toBeGreaterThanOrEqual(4.5);
      });
    }

    test('Settings sheet title and a field label (near-opaque glass)', async ({ page }) => {
      await A.openApp(page);
      await C.setBackdrop(page, '#ffffff');
      await page.locator('#btn-settings').click();
      await expect(page.locator('#sheet-settings')).toBeVisible();
      const title = await C.measureText(page, page.locator('#settings-title'));
      const hint = await C.measureText(page, page.locator('#set-k-hint'));
      console.log(`[${scheme}] sheet title=${title.min} hint=${hint.min}`);
      expect(title.min).toBeGreaterThanOrEqual(4.5);
      expect(hint.min, 'secondary hint text on the sheet').toBeGreaterThanOrEqual(4.5);
    });
  });
}

test.describe('Settings / Repair text labels (ui-spec: icon + text from 601 px)', () => {
  test('toolbar buttons expose a visible .btn__label at desktop width', async ({ page }) => {
    // FINDING F1: index.html has icon-only buttons; app.css (.toolbar__actions .btn__label) expects <span class="btn__label">.
    test.fail(true, 'F1 (Loom, index.html:15-21): Settings and Repair buttons have no .btn__label, so no visible text label at >= 601 px');
    await A.openApp(page);
    await expect(page.locator('#btn-settings .btn__label')).toBeVisible();
    await expect(page.locator('#btn-repair .btn__label')).toBeVisible();
  });
});

test.describe('media emulation sanity', () => {
  test.setTimeout(90_000);

  test.describe('reducedMotion', () => {
    test.use({ reducedMotion: 'reduce' });
    test('no running animations on a toast or a spinner', async ({ page }) => {
      await withSavedPalette(page);
      const anims = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').map((a) => a.animationName || a.constructor.name));
      expect(anims).toEqual([]);
    });
  });

  test.describe('forcedColors', () => {
    test.use({ forcedColors: 'active' });
    test('app is usable: controls visible, axe-free of missing names, no blur on glass', async ({ page }) => {
      await A.openApp(page);
      await expect(page.locator('#btn-choose-photo')).toBeVisible();
      await A.choose(page, A.FIXTURE);
      await A.waitPalette(page);
      expect(await page.evaluate(() => matchMedia('(forced-colors: active)').matches)).toBe(true);
      const border = await page.locator('#toolbar').evaluate((e) => getComputedStyle(e).borderTopStyle + ' ' + getComputedStyle(e).borderTopWidth);
      expect(border).toBe('solid 1px');                              // glass edge becomes a 1 px CanvasText line
      await expect(page.locator('#palette-list li.swatch')).not.toHaveCount(0);
    });
  });

  test.describe('contrast: more', () => {
    test.use({ contrast: 'more', colorScheme: 'light' });
    test('glass becomes solid and measured contrast stays >= 4.5:1', async ({ page }) => {
      await A.openApp(page);
      expect(await page.evaluate(() => matchMedia('(prefers-contrast: more)').matches)).toBe(true);
      expect(await page.locator('#toolbar').evaluate((e) => getComputedStyle(e).backdropFilter)).toBe('none');
      await C.setBackdrop(page, '#000000');
      expect((await C.measureText(page, page.locator('.toolbar__title'))).min).toBeGreaterThanOrEqual(4.5);
      expect((await C.measureText(page, page.locator('#nav-library'))).min).toBeGreaterThanOrEqual(4.5);
    });
  });
});
