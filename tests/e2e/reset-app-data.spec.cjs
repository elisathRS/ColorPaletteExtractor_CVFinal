// "Reset app data..." (Settings danger section + Repair): two-step dialog -> resetLibrary({deleteDb:true}).
const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default || require('@axe-core/playwright');
const A = require('./helpers/app.cjs');

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
test.setTimeout(150_000);

/** Raw IndexedDB read (DevTools-equivalent). Does not create the DB if absent. */
async function dbState(page) {
  return page.evaluate(async () => {
    const names = (await indexedDB.databases()).map((d) => d.name);
    if (!names.includes('palette-extractor')) return { exists: false, palettes: 0, thumbnails: 0, settings: 0, history: 0 };
    const db = await new Promise((res, rej) => { const r = indexedDB.open('palette-extractor'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const out = { exists: true };
    for (const s of ['palettes', 'thumbnails', 'settings', 'history']) {
      out[s] = await new Promise((res) => { const q = db.transaction(s).objectStore(s).count(); q.onsuccess = () => res(q.result); });
    }
    db.close();
    return out;
  });
}

async function seed(page) {
  const logs = await A.openApp(page);
  await expect(page.locator('#banner-engine')).toBeHidden({ timeout: A.ENGINE_MS });
  for (const f of [A.SAMPLE('sunset.jpg'), A.FIXTURE]) {
    await A.choose(page, f);
    await A.waitPalette(page);
    await A.save(page);
    await page.locator('#toast').waitFor({ state: 'detached', timeout: 10_000 }).catch(() => {});
  }
  await expect.poll(() => dbState(page).then((s) => s.palettes)).toBe(2);
  return logs;
}

async function changeK(page) {
  await page.locator('#btn-settings').click();
  await expect(page.locator('#sheet-settings')).toBeVisible();
  await page.locator('#set-k').fill('9');
  await expect(page.locator('#set-k')).toHaveValue('9');
}

async function runReset(page, opener) {
  await expect(page.locator('#dialog-reset')).toBeVisible();
  await expect(page.locator('#reset-title')).toHaveText('Reset app data?');
  await page.locator('#btn-reset-continue').click();
  await expect(page.locator('#reset-title')).toHaveText('Delete all app data?');
  await page.locator('#btn-reset-confirm').click();
  await expect(page.locator('#toast')).toContainText('All app data deleted. The app is empty now.', { timeout: 20_000 });
}

test.describe('Reset app data', () => {
  test('Settings: 2 palettes + k changed -> reset -> empty, defaults, DB has 0 palettes after reload', async ({ page }) => {
    const logs = await seed(page);
    // learn the default k from a pristine page in the same origin is impossible after changing; read it before changing
    await page.locator('#btn-settings').click();
    const defaultK = await page.locator('#set-k').inputValue();
    await page.keyboard.press('Escape');
    await changeK(page);
    expect(await page.locator('#set-k').inputValue()).not.toBe(defaultK);
    await expect.poll(() => dbState(page).then((s) => s.settings)).toBeGreaterThan(0);

    await page.locator('#btn-settings-reset-data').click();
    await runReset(page);
    // the reset dialog closed; focus returns to the opener
    await expect(page.locator('#dialog-reset')).toBeHidden();
    await expect(page.locator('#btn-settings-reset-data')).toBeFocused();

    await page.reload();
    await expect(page.locator('#toolbar')).toBeVisible();
    await expect(page.locator('#banner-engine')).toBeHidden({ timeout: A.ENGINE_MS });
    await page.locator('#nav-library').click();
    await expect(page.locator('#library-grid .library-tile')).toHaveCount(0);
    await page.locator('#btn-settings').click();
    await expect(page.locator('#set-k')).toHaveValue(defaultK);

    const s = await dbState(page);
    expect(s.palettes, JSON.stringify(s)).toBe(0);
    expect(s.thumbnails).toBe(0);
    expect(s.history).toBe(0);
    expect(logs, logs.join('\n')).toEqual([]);
  });

  test('Repair: same flow from #btn-open-reset, focus returns to the opener', async ({ page }) => {
    await seed(page);
    await page.locator('#btn-repair').click();
    await expect(page.locator('#sheet-repair')).toBeVisible();
    await expect(page.locator('#btn-open-reset')).toHaveText('Reset app data…');
    await page.locator('#btn-open-reset').click();
    await runReset(page);
    await expect(page.locator('#dialog-reset')).toBeHidden();
    await expect(page.locator('#btn-open-reset')).toBeFocused();

    await page.reload();
    await expect(page.locator('#toolbar')).toBeVisible();
    await page.locator('#nav-library').click();
    await expect(page.locator('#library-grid .library-tile')).toHaveCount(0);
    expect((await dbState(page)).palettes).toBe(0);
  });

  test('Footer: #btn-footer-reset opens the same flow, full reset, focus returns to the footer button, 0 palettes after reload', async ({ page }) => {
    const logs = await seed(page);
    expect((await dbState(page)).palettes).toBe(2); // negative control: data existed before the reset
    await page.locator('#btn-footer-reset').click();
    await expect(page.locator('#dialog-reset')).toHaveAttribute('data-step', '1');
    await runReset(page);
    await expect(page.locator('#toast')).toContainText('All app data deleted. The app is empty now.');
    await expect(page.locator('#dialog-reset')).toBeHidden();
    await expect(page.locator('#btn-footer-reset')).toBeFocused();
    expect(await page.evaluate(() => document.activeElement === document.body), 'focus is never dropped on body').toBe(false);
    for (const id of ['#sheet-settings', '#sheet-repair']) await expect(page.locator(id)).toBeHidden();

    await page.reload();
    await expect(page.locator('#toolbar')).toBeVisible();
    await expect(page.locator('#banner-engine')).toBeHidden({ timeout: A.ENGINE_MS });
    await page.locator('#nav-library').click();
    await expect(page.locator('#library-grid .library-tile')).toHaveCount(0);
    const s = await dbState(page);
    expect(s.palettes, JSON.stringify(s)).toBe(0);
    expect(s.thumbnails).toBe(0);
    expect(s.history).toBe(0);
    expect(logs, logs.join('\n')).toEqual([]);
  });

  test('Cancel (step 1 and step 2) leaves data intact and returns focus to the opener', async ({ page }) => {
    await seed(page);
    await changeK(page);
    const opener = page.locator('#btn-settings-reset-data');

    await opener.click();
    await expect(page.locator('#reset-title')).toHaveText('Reset app data?');
    await page.locator('#btn-reset-cancel').click();
    await expect(page.locator('#dialog-reset')).toBeHidden();
    await expect(opener).toBeFocused();

    await opener.click();
    await page.locator('#btn-reset-continue').click();
    await expect(page.locator('#reset-title')).toHaveText('Delete all app data?');
    await page.locator('#btn-reset-cancel').click();
    await expect(page.locator('#dialog-reset')).toBeHidden();
    await expect(opener).toBeFocused();

    const s = await dbState(page);
    expect(s.palettes).toBe(2);
    await page.reload();
    await expect(page.locator('#toolbar')).toBeVisible();
    await page.locator('#nav-library').click();
    await expect(page.locator('#library-grid .library-tile')).toHaveCount(2);
    await page.locator('#btn-settings').click();
    await expect(page.locator('#set-k')).toHaveValue('9');
  });

  test('axe: Settings sheet with the danger section, and both reset steps', async ({ page }) => {
    await A.openApp(page);
    await page.locator('#btn-settings').click();
    await expect(page.locator('#btn-settings-reset-data')).toBeVisible();
    await expect(page.locator('#btn-settings-reset-data')).toHaveText('Reset app data…');
    const check = async (label) => {
      // the dialog's open transition is not always listed in getAnimations(): settle before sampling colors (axe is not loosened)
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
      await page.waitForTimeout(1000);
      const r = await new AxeBuilder({ page }).withTags(TAGS).analyze();
      expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`), `axe on ${label}`).toEqual([]);
    };
    await check('settings');
    await page.locator('#btn-settings-reset-data').click();
    await check('reset step 1');
    await page.locator('#btn-reset-continue').click();
    await check('reset step 2');
  });
});
