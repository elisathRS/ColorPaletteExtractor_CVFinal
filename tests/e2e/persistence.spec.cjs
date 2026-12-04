// Persistence through the UI: save -> reload -> library tile with the same HEX values and a thumbnail (DoD: persistence).
const { test, expect } = require('@playwright/test');
const A = require('./helpers/app.cjs');

test.describe('persistence via UI', () => {
  test.setTimeout(120_000);

  test('save, reload, library tile keeps colors and thumbnail; opening it shows the same palette', async ({ page }) => {
    const logs = await A.openApp(page);
    await A.choose(page, A.FIXTURE);
    await A.waitPalette(page);
    const before = (await A.readSwatches(page)).map((s) => s.hex);
    await A.save(page);
    await expect(page.locator('#btn-save')).toHaveText('Saved');

    await page.reload();
    await page.locator('#nav-library').click();
    await expect(page).toHaveURL(/#\/library$/);
    const tile = page.locator('#library-grid .library-tile');
    await expect(tile).toHaveCount(1);
    await expect(page.locator('#library-count')).toHaveText('1 palette');
    // same HEX values, from the strip segments (--c)
    const stripHex = await tile.locator('.palette-strip__seg').evaluateAll((s) => s.map((x) => x.style.getPropertyValue('--c').trim().toUpperCase()));
    expect(stripHex.sort()).toEqual([...before].sort());
    // a real thumbnail (decoded Blob), not a placeholder
    const thumb = tile.locator('img.library-tile__thumb');
    await expect(thumb).toHaveCount(1);
    await expect.poll(() => thumb.evaluate((i) => i.complete && i.naturalWidth > 0)).toBe(true);
    await expect(tile.locator('.library-tile__name')).toHaveText('four-colors');

    await tile.locator('[data-act=open]').click();
    await expect(page.locator('#view-result')).toHaveAttribute('data-mode', 'saved');
    expect((await A.readSwatches(page)).map((s) => s.hex)).toEqual(before);
    expect(logs, logs.join('\n')).toEqual([]);
  });

  test('exactly one readwrite transaction per save', async ({ page }) => {
    await page.addInitScript(() => {
      window.__tx = [];
      const orig = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (s, m, o) { window.__tx.push({ stores: [].concat(s).sort(), mode: m || 'readonly' }); return orig.call(this, s, m, o); };
    });
    await A.openApp(page);
    await A.choose(page, A.FIXTURE);
    await A.waitPalette(page);
    await expect(page.locator('#btn-save')).toHaveAttribute('aria-disabled', 'false');
    const n0 = await page.evaluate(() => window.__tx.length);
    await page.locator('#btn-save').click();
    await expect(page.locator('#toast')).toContainText('Saved to library');
    const txs = (await page.evaluate(() => window.__tx)).slice(n0).filter((t) => t.mode === 'readwrite');
    const saveTx = txs.filter((t) => t.stores.includes('palettes'));
    expect(saveTx, JSON.stringify(txs)).toHaveLength(1);
    expect(saveTx[0].stores).toEqual(['history', 'palettes', 'thumbnails']);
  });

  test('favorite, rename and delete with Undo survive in the UI', async ({ page }) => {
    await A.openApp(page);
    await A.choose(page, A.FIXTURE);
    await A.waitPalette(page);
    await A.save(page);
    await page.locator('#nav-library').click();
    const tile = page.locator('#library-grid .library-tile');
    await tile.locator('[data-act=fav]').click();
    await expect(tile.locator('[data-act=fav]')).toHaveAttribute('aria-pressed', 'true');
    await tile.locator('[data-act=rename]').click();
    await page.locator('#input-rename').fill('Warm sample');
    await page.locator('#btn-rename-save').click();
    await expect(tile.locator('.library-tile__name')).toHaveText('Warm sample');
    await tile.locator('[data-act=delete]').click();
    await expect(page.locator('#library-grid .library-tile')).toHaveCount(0);
    await expect(page.locator('#toast')).toContainText('Deleted “Warm sample”');
    await page.locator('#toast-undo').click();
    await expect(page.locator('#library-grid .library-tile')).toHaveCount(1);
    await page.reload();
    await page.locator('#nav-library').click();
    await expect(page.locator('#library-grid .library-tile .library-tile__name')).toHaveText('Warm sample');
    await expect(page.locator('#library-grid [data-act=fav]')).toHaveAttribute('aria-pressed', 'true');
  });
});
