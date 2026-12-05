// Repair -> Details must say WHY the library failed (code + raw cause), also when reading `indexedDB` itself throws or open hangs.
const { test, expect } = require('@playwright/test');

async function openRepairFor(page, init) {
  await page.addInitScript(init);
  await page.goto('/');
  await expect(page.locator('#toolbar')).toBeVisible();
  await page.locator('#btn-repair').click();
  await expect(page.locator('#sheet-repair')).toBeVisible();
  await page.locator('#repair-details summary').click();
}

test.describe('Repair details: library failure diagnostics', () => {
  test('(a) window.indexedDB getter throws SecurityError -> "Library error: UNAVAILABLE · SecurityError: ..." and the list still renders', async ({ page }) => {
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await openRepairFor(page, () => {
      Object.defineProperty(window, 'indexedDB', { configurable: true, get() { throw new DOMException('The operation is insecure.', 'SecurityError'); } });
    });
    const list = page.locator('#repair-details-list');
    await expect(list).toContainText('UNAVAILABLE · SecurityError: The operation is insecure.');
    await expect(list).toContainText('Library status');
    await expect(list).toContainText('Site address');                  // rows after the IndexedDB row prove refreshRepair did not throw midway
    const text = await list.evaluate((el) => el.dataset.text);
    expect(text).toMatch(/Library error: UNAVAILABLE · SecurityError: The operation is insecure\./);
    expect(text).toMatch(/Secure page: /);
    expect(errs.filter((m) => /insecure/i.test(m)), 'no uncaught SecurityError from the page').toEqual([]);
  });

  test('(h) a first open that never answers ends in OPEN_TIMEOUT within ~10 s, and Repair shows it', async ({ page }) => {
    test.setTimeout(45_000);
    await openRepairFor(page, () => { IDBFactory.prototype.open = function () { return {}; }; });   // silent request, every attempt
    const list = page.locator('#repair-details-list');
    await expect(list).toContainText('OPEN_TIMEOUT · TimeoutError', { timeout: 20_000 });
    await expect(list).toContainText('Library status');
    await expect(page.locator('#banner-db')).toBeVisible();            // never an infinite spinner: the banner shows the failure
  });
});

// Safari note (ux-spec 4.2): #repair-safari shows only while the library cannot open, and never lives inside the "Need more help?" body.
test.describe('Repair: Safari note visibility', () => {
  const OPEN_FAIL = () => {
    Object.defineProperty(window, 'indexedDB', { configurable: true, get() { throw new DOMException('The operation is insecure.', 'SecurityError'); } });
  };
  const openRepair = async (page) => {
    await page.goto('/');
    await expect(page.locator('#toolbar')).toBeVisible();
    await page.locator('#btn-repair').click();
    await expect(page.locator('#sheet-repair')).toBeVisible();
  };
  const notInHelp = (page) => page.evaluate(() => {
    const s = document.getElementById('repair-safari');
    return { exists: !!s, inHelp: !!s && !!s.closest('#repair-help-body'), inSection: !!s && !!s.closest('#sheet-repair section') };
  });

  test('(s1) library fails to open: #repair-safari is visible with its title and 3 steps, outside #repair-help-body', async ({ page }) => {
    await page.addInitScript(OPEN_FAIL);
    await openRepair(page);
    await expect(page.locator('#banner-db')).toHaveAttribute('data-state', 'db-open-failed');
    const note = page.locator('#repair-safari');
    await expect(note).toBeVisible();
    await expect(note).toContainText('If the library can’t open in Safari');
    await expect(note.locator('ol > li')).toHaveCount(3);
    expect(await notInHelp(page)).toEqual({ exists: true, inHelp: false, inSection: true });
    await expect(page.locator('#repair-help-body #repair-safari')).toHaveCount(0);
  });

  test('(s2) healthy library: #repair-safari is hidden (negative control for s1)', async ({ page }) => {
    await openRepair(page);
    await expect(page.locator('#banner-db')).toHaveAttribute('data-state', '');   // healthy: no db banner state
    await expect(page.locator('#repair-safari')).toBeHidden();
    await expect(page.locator('#repair-safari')).toHaveAttribute('hidden', '');
    expect((await notInHelp(page)).inHelp).toBe(false);
  });

  test('(s3) blocked upgrade: #repair-safari stays hidden (the library will open once the old tab closes)', async ({ context }) => {
    const holder = await context.newPage();
    await holder.goto('/samples/README.md');
    await holder.evaluate(() => new Promise((resolve, reject) => {
      const req = indexedDB.open('palette-extractor', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        const p = db.createObjectStore('palettes', { keyPath: 'id' });
        p.createIndex('createdAt', 'createdAt'); p.createIndex('favorite', 'favorite'); p.createIndex('tags', 'tags', { multiEntry: true });
        db.createObjectStore('thumbnails', { keyPath: 'paletteId' }); db.createObjectStore('settings', { keyPath: 'key' });
        db.createObjectStore('history', { autoIncrement: true }).createIndex('at', 'at');
      };
      req.onsuccess = () => { window.__held = req.result; resolve(); };   // no versionchange handler: it blocks the upgrade
      req.onerror = () => reject(req.error);
    }));
    const a = await context.newPage();
    await a.addInitScript(() => {
      const orig = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function (name) { return name === 'palette-extractor' ? orig.call(this, name, 2) : orig.apply(this, arguments); };
    });
    await openRepair(a);
    await expect(a.locator('#banner-db')).toHaveAttribute('data-state', 'db-blocked');
    await expect(a.locator('#repair-safari')).toBeHidden();
  });

  test('(s4) an open that never answers (OPEN_TIMEOUT) also shows the note', async ({ page }) => {
    test.setTimeout(45_000);
    await page.addInitScript(() => { IDBFactory.prototype.open = function () { return {}; }; });
    await openRepair(page);
    await expect(page.locator('#banner-db')).toHaveAttribute('data-state', 'db-open-failed', { timeout: 20_000 });
    await expect(page.locator('#repair-safari')).toBeVisible();
  });
});
