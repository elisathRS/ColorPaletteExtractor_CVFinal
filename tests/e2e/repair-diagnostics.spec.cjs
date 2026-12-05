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
