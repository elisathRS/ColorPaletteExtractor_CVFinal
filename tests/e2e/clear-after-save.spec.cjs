// ux-spec rule 3a: a SAVED result is cleared when the person leaves Extract (Library tab, toast View, opening a palette);
// the Extract tab then shows #view-start. An UNSAVED result is kept (rule 3). Pressing Extract on the result is not leaving.
const { test, expect } = require('@playwright/test');
const A = require('./helpers/app.cjs');

async function extractSample(page) {
  const logs = await A.openApp(page);
  await A.choose(page, A.SAMPLE('sunset.jpg'));
  await A.waitPalette(page);
  return logs;
}
const swatchHexes = async (page) => (await A.readSwatches(page)).map((s) => s.hex);
const tiles = (page) => page.locator('#library-grid .library-tile');

test.describe('rule 3a: Extract starts fresh after a saved result', () => {
  test.setTimeout(120_000);

  test('a) saved -> Library -> Extract shows the start view; the tile is in the library', async ({ page }) => {
    const logs = await extractSample(page);
    await A.save(page);
    // the confirmation stays on screen right after saving
    await expect(page.locator('#view-result')).toBeVisible();
    await expect(page.locator('#btn-save')).toContainText('Saved');
    await expect(page.locator('#palette-list li.swatch').first()).toBeVisible();

    await page.locator('#nav-library').click();
    await expect(page.locator('#view-library')).toBeVisible();
    await expect(tiles(page)).toHaveCount(1);
    await page.locator('#nav-extract').click();
    await expect(page.locator('#view-start')).toBeVisible();
    await expect(page.locator('#view-result')).toBeHidden();
    await page.locator('#nav-library').click();
    await expect(tiles(page)).toHaveCount(1);
    expect(logs).toEqual([]);
  });

  test('a2) saved -> toast View -> Extract shows the start view', async ({ page }) => {
    const logs = await extractSample(page);
    await A.save(page);
    await page.locator('#toast-view').click();
    await expect(page.locator('#view-library')).toBeVisible();
    await page.locator('#nav-extract').click();
    await expect(page.locator('#view-start')).toBeVisible();
    await expect(page.locator('#view-result')).toBeHidden();
    expect(logs).toEqual([]);
  });

  test('b) unsaved result is kept when leaving (rule 3)', async ({ page }) => {
    const logs = await extractSample(page);
    const before = await swatchHexes(page);
    expect(before.length).toBeGreaterThan(1);
    await page.locator('#nav-library').click();
    await expect(page.locator('#view-library')).toBeVisible();
    await page.locator('#nav-extract').click();
    await expect(page.locator('#view-result')).toBeVisible();
    await expect(page.locator('#view-start')).toBeHidden();
    expect(await swatchHexes(page)).toEqual(before);
    await expect(page.locator('#btn-save')).toContainText('Save to library');
    expect(logs).toEqual([]);
  });

  test('c) saved -> Update palette with another k -> Save is available again -> leaving keeps the unsaved result', async ({ page }) => {
    const logs = await extractSample(page);
    const k0 = (await swatchHexes(page)).length;
    await A.save(page);
    await expect(page.locator('#btn-save')).toContainText('Saved');

    await page.locator(k0 >= 12 ? '#stepper-k-minus' : '#stepper-k-plus').click();
    await expect(page.locator('#btn-update')).toBeEnabled();
    await page.locator('#btn-update').click();
    await expect(page.locator('#palette-list li.swatch')).toHaveCount(k0 >= 12 ? k0 - 1 : k0 + 1, { timeout: A.ENGINE_MS });
    await A.waitPalette(page);
    await expect(page.locator('#btn-save')).toHaveAttribute('aria-disabled', 'false');
    await expect(page.locator('#btn-save')).toContainText('Save to library');
    const after = await swatchHexes(page);

    await page.locator('#nav-library').click();
    await expect(page.locator('#view-library')).toBeVisible();
    await page.locator('#nav-extract').click();
    await expect(page.locator('#view-result')).toBeVisible();
    await expect(page.locator('#view-start')).toBeHidden();
    expect(await swatchHexes(page)).toEqual(after);
    expect(logs).toEqual([]);
  });

  test('d) saved -> open the tile -> Back to Library -> Extract shows the start view', async ({ page }) => {
    const logs = await extractSample(page);
    await A.save(page);
    await page.locator('#nav-library').click();
    await expect(tiles(page)).toHaveCount(1);
    const id = await tiles(page).first().getAttribute('data-id');
    await tiles(page).first().locator('.library-tile__open').click();
    await expect(page).toHaveURL(new RegExp(`#/palette/${id}$`));
    await expect(page.locator('#view-result')).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/#\/library$/);
    await expect(page.locator('#view-library')).toBeVisible();
    await page.locator('#nav-extract').click();
    await expect(page.locator('#view-start')).toBeVisible();
    await expect(page.locator('#view-result')).toBeHidden();
    expect(logs).toEqual([]);
  });

  test('e) pressing Extract while on the saved result does not clear it', async ({ page }) => {
    const logs = await extractSample(page);
    await A.save(page);
    const before = await swatchHexes(page);
    await page.locator('#nav-extract').click();
    await expect(page.locator('#view-result')).toBeVisible();
    await expect(page.locator('#view-start')).toBeHidden();
    await expect(page.locator('#btn-save')).toContainText('Saved');
    expect(await swatchHexes(page)).toEqual(before);
    expect(logs).toEqual([]);
  });

  // Memory release: revoking the blob URL is not enough while the hidden <img> still shows the decoded photo.
  // renderResult() returns early when result is null (result-view.js:15), so #result-photo keeps its src and the swatch DOM stays.
  // Fixed by Loom (result-view.js resetView()).
  test('f) saved -> leaving releases the photo element (no src left on #result-photo)', async ({ page }) => {
    await extractSample(page);
    await expect(page.locator('#result-photo')).toHaveAttribute('src', /^blob:/);
    await A.save(page);
    await page.locator('#nav-library').click();
    await page.locator('#nav-extract').click();
    await expect(page.locator('#view-start')).toBeVisible();
    await expect(page.locator('#result-photo')).not.toHaveAttribute('src', /./);
  });

  // Regression: save() used to reset the in-memory settings to defaults (stray store.set in the success path).
  test('g) settings (k = 9) survive a save and a reload', async ({ page }) => {
    const logs = await A.openApp(page);
    await page.locator('#btn-settings').click();
    await expect(page.locator('#sheet-settings')).toBeVisible();
    await page.locator('#set-k').fill('9');
    await expect(page.locator('#set-k')).toHaveValue('9');
    await page.locator('#btn-settings-done').click();
    await expect(page.locator('#sheet-settings')).toBeHidden();

    await A.choose(page, A.SAMPLE('sunset.jpg'));
    await A.waitPalette(page);
    await expect(page.locator('#palette-list li.swatch')).toHaveCount(9);
    await A.save(page);

    await page.locator('#btn-settings').click();
    await expect(page.locator('#set-k')).toHaveValue('9');
    await page.locator('#btn-settings-done').click();

    await page.reload();
    await expect(page.locator('#toolbar')).toBeVisible();
    await page.locator('#btn-settings').click();
    await expect(page.locator('#set-k')).toHaveValue('9');
    expect(logs).toEqual([]);
  });
});
