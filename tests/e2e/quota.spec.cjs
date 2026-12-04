// Storage full through the UI. CDP Storage.overrideQuotaForOrigin is enforced on writes (not shown by estimate(), verified in
// knowledge/qa-test-engineer/examples/03-quota-cdp), so we fill the origin until a write fails, then save through the UI.
const { test, expect } = require('@playwright/test');
const A = require('./helpers/app.cjs');

test('storage full: save shows the storage-full copy with next steps, and works again after the override is lifted', async ({ page, context, baseURL }) => {
  test.setTimeout(120_000);
  const logs = await A.openApp(page);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: baseURL, quotaSize: 1024 * 1024 });   // 1 MiB

  // fill the quota from a second database, shrinking the chunk each time a write is refused, until even 256 B no longer fits
  const filled = await page.evaluate(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('filler', 1); r.onupgradeneeded = () => r.result.createObjectStore('b', { autoIncrement: true }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const add = (size) => new Promise((res) => {
      const tx = db.transaction('b', 'readwrite'); tx.objectStore('b').add(new Blob([new Uint8Array(size).map((_, i) => (i * 31) & 255)]));
      tx.oncomplete = () => res(null); tx.onabort = () => res(tx.error && tx.error.name);
    });
    let bytes = 0, firstErr = null;
    for (let size = 64 * 1024; size >= 256; size = size >> 1) {
      for (let i = 0; i < 64; i++) { const err = await add(size); if (err) { firstErr = firstErr || err; break; } bytes += size; }
    }
    db.close();
    return { bytes, firstErr };
  });
  expect(filled.firstErr, `filler wrote ${filled.bytes} bytes without hitting the quota`).toBe('QuotaExceededError');

  await A.choose(page, A.FIXTURE);
  await A.waitPalette(page);
  await expect(page.locator('#btn-save')).toHaveAttribute('aria-disabled', 'false');
  await page.locator('#btn-save').click();
  await expect(page.locator('#save-message')).toContainText('Storage is full. Export your library or delete old palettes, then save again.');
  await expect(page.locator('#status-urgent')).toContainText('Storage is full');
  await expect(page.locator('#btn-save-export')).toBeVisible();
  await expect(page.locator('#btn-save-library')).toBeVisible();
  await expect(page.locator('#btn-save')).toHaveText('Save to library');   // not stuck on "Saving…"

  // recover: lift the override, same palette saves (same draft id, no duplicate)
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: baseURL });
  await page.locator('#btn-save').click();
  await expect(page.locator('#toast')).toContainText('Saved to library');
  await page.locator('#nav-library').click();
  await expect(page.locator('#library-grid .library-tile')).toHaveCount(1);
  expect(logs.filter((l) => !/Quota|quota/.test(l)), logs.join('\n')).toEqual([]);
});
