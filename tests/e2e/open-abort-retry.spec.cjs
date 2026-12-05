// initDb() (public/js/app/controller.js) treats an ABORT caused by closeDB()/deleteDatabase() mid-open (err.openAborted === true,
// set by public/js/storage/db.js) as non-fatal: no banner, wait for flags.resetting, retry initDb(true) ONCE. Anything else -> banner.
// Reset is driven the way the Reset dialog does it (flags.resetting + resetLibrary({deleteDb:true})): the dialog itself first awaits
// countPalettes(), which waits on the very open we need to keep in flight, so it cannot be clicked mid-open. The dialog UI is covered by reset-app-data.spec.cjs.
const { test, expect } = require('@playwright/test');
const { openStoragePage, samplePalette } = require('./helpers/storage.cjs');

/** Init script: the first `silent` calls of indexedDB.open('palette-extractor') never answer; records calls and every #banner-db state ever shown. */
const STUB = ({ silent, closeOnCall }) => {
  const orig = IDBFactory.prototype.open;
  window.__calls = 0; window.__banners = new Set();
  IDBFactory.prototype.open = function (name, ...rest) {
    if (name !== 'palette-extractor') return orig.call(this, name, ...rest);
    const n = ++window.__calls;
    if (n === closeOnCall) setTimeout(() => import('/js/storage/index.js').then((S) => S.closeDB()), 500);   // interrupts THIS open
    return n <= silent ? {} : orig.call(this, name, ...rest);
  };
  setInterval(() => { const b = document.getElementById('banner-db'); if (b && b.dataset.state) window.__banners.add(b.dataset.state); }, 40);
};

async function gotoApp(page, arg) {
  await page.addInitScript(STUB, arg);
  await page.goto('/');
  await expect(page.locator('#toolbar')).toBeVisible();
}
const libStatus = async (page) => {
  const dd = page.locator('#repair-details-list dt', { hasText: /^Library status$/ }).locator('xpath=following-sibling::dd[1]');
  return dd.textContent();
};
async function openRepairDetails(page) {
  await page.locator('#btn-repair').click();
  await expect(page.locator('#sheet-repair')).toBeVisible();
  await page.locator('#repair-details summary').click();
}
/** What the Reset dialog's confirm button does, minus the dialog. */

const resetLikeDialog = async () => {
  const [{ flags }, S] = await Promise.all([import('/js/app/db-guard.js'), import('/js/storage/index.js')]);
  flags.resetting = true;
  try { await S.resetLibrary({ deleteDb: true }); return 'deleted'; }
  catch (e) { return `${e.code}${e.pending ? ' pending' : ''}`; }
  finally { flags.resetting = false; }
};

test.describe('initDb: open interrupted by closeDB()/deleteDatabase()', () => {
  test('(a) Reset app data during a slow open: no banner, status ends ready, library empty, default settings', async ({ page, context }) => {
    test.setTimeout(60_000);
    const seed = await openStoragePage(context);                       // a library with 1 palette and k=9, saved before the app loads
    await seed.page.evaluate(async (p) => { await window.S.savePalette(p); await window.S.setSettings({ k: 9 }); }, samplePalette());
    expect(await seed.page.evaluate(() => window.S.countPalettes())).toBe(1);
    await seed.page.close();

    await gotoApp(page, { silent: 1 });                                // the app's first open never answers
    const outcome = await page.evaluate(resetLikeDialog);            // reset runs while that open is in flight
    expect(outcome).toBe('deleted');
    await openRepairDetails(page);
    await expect.poll(() => libStatus(page), { timeout: 20_000 }).toBe('ready');   // the stale open aborts (~3 s), the retry opens the new empty DB
    expect(await page.evaluate(() => [...window.__banners]), 'no "can\'t open" banner at any moment').toEqual([]);
    expect(await page.evaluate(() => window.__calls), 'one abandoned open + one retry').toBe(2);
    const after = await page.evaluate(async () => { const S = await import('/js/storage/index.js'); return { n: await S.countPalettes(), k: (await S.getSettings()).k }; });
    expect(after).toEqual({ n: 0, k: 6 });
    await page.locator('#btn-repair-close').click();
    await page.locator('#btn-settings').click();
    await expect(page.locator('#set-k')).toHaveValue('6');
  });

  test('(b) a blocked reset that fails mid-open: the db status does not stay on "opening"', async ({ page, context }) => {
    test.setTimeout(90_000);
    const holder = await context.newPage();                            // keeps a v1 connection open and ignores versionchange: the delete is blocked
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
      req.onsuccess = () => { window.__held = req.result; resolve(); };
      req.onerror = () => reject(req.error);
    }));
    await gotoApp(page, { silent: 1 });
    // (Repair stays closed until the end: it calls countPalettes() -> getDB() on every refresh, which would add opens of its own to the count.)
    expect(await page.evaluate(() => window.__calls), 'control: the app\'s first open is in flight').toBe(1);
    const outcome = await page.evaluate(resetLikeDialog);              // ~10 s, then BLOCKED (pending)
    expect(outcome).toBe('BLOCKED pending');
    // the stale open aborted meanwhile, initDb waited for the reset, retried once; that retry queues behind the pending delete and times out
    await expect.poll(() => page.locator('#banner-db').getAttribute('data-state'), { timeout: 40_000, message: 'a terminal banner, not a spinner' }).toMatch(/^(repair|db-open-failed)$/);
    // The retry's open queues silently behind the pending delete, so getDB() itself makes up to 3 attempts (soft timeouts): count
    // getDB() runs (each starts with "open#1 start") instead of raw open calls. Expected: the initial run + exactly one initDb retry.
    const runs = await page.evaluate(async () => (await import('/js/storage/index.js')).getOpenTrace().filter((l) => /open#1 start/.test(l)).length);
    expect(runs, 'initial open + exactly one retry').toBe(2);
    await openRepairDetails(page);
    await expect.poll(() => libStatus(page)).not.toBe('opening');
    expect(['repair', 'failed']).toContain(await libStatus(page));
  });

  test('(c) closeDB() mid-open without a reset: one silent retry, the library opens (no banner)', async ({ page }) => {
    test.setTimeout(30_000);
    await gotoApp(page, { silent: 1, closeOnCall: 1 });
    await openRepairDetails(page);
    await expect.poll(() => libStatus(page), { timeout: 15_000 }).toBe('ready');
    expect(await page.evaluate(() => [...window.__banners])).toEqual([]);
    expect(await page.evaluate(() => window.__calls)).toBe(2);
    await expect(page.locator('#banner-db')).toHaveAttribute('data-state', '');
  });

  test('(d) two consecutive open-aborts: the banner shows and there is no loop (negative control: (c) shows none after one)', async ({ page }) => {
    test.setTimeout(45_000);
    // both opens are silent, and each is interrupted by a closeDB() call
    await page.addInitScript(() => {
      const orig = IDBFactory.prototype.open;
      window.__calls = 0;
      IDBFactory.prototype.open = function (name, ...rest) {
        if (name !== 'palette-extractor') return orig.call(this, name, ...rest);
        const n = ++window.__calls;
        if (n <= 2) { setTimeout(() => import('/js/storage/index.js').then((S) => S.closeDB()), 500); return {}; }
        return orig.call(this, name, ...rest);
      };
    });
    await page.goto('/');
    await expect(page.locator('#toolbar')).toBeVisible();
    await expect(page.locator('#banner-db')).toHaveAttribute('data-state', 'db-open-failed', { timeout: 25_000 });
    expect(await page.evaluate(() => window.__calls), 'exactly two opens: the original and one retry').toBe(2);
    await page.waitForTimeout(4000);                                   // a loop would keep opening; the wait is deliberate (absence check)
    expect(await page.evaluate(() => window.__calls), 'no third open').toBe(2);
    await expect(page.locator('#banner-db')).toHaveAttribute('data-state', 'db-open-failed');
    await openRepairDetails(page);                                     // opened last: Repair itself reopens the library
    await expect.poll(() => libStatus(page)).toBe('failed');
    await expect(page.locator('#repair-details-list')).toContainText('ABORT');
  });

  test('(e) a transaction ABORT in savePalette / getSettings is not an open-abort: no flag, no reopen, no retry', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(async (p) => {
      const S = window.S; await S.getDB();
      let opens = 0, txs = 0;
      const oOpen = IDBFactory.prototype.open, oTx = IDBDatabase.prototype.transaction, oPut = IDBObjectStore.prototype.put, oGetAll = IDBObjectStore.prototype.getAll;
      IDBFactory.prototype.open = function (...a) { opens++; return oOpen.apply(this, a); };
      IDBDatabase.prototype.transaction = function (...a) { txs++; return oTx.apply(this, a); };
      IDBObjectStore.prototype.put = function () { throw new DOMException('aborted by test', 'AbortError'); };
      IDBObjectStore.prototype.getAll = function () { throw new DOMException('aborted by test', 'AbortError'); };
      const out = {};
      txs = 0;
      const e = await S.savePalette(p).then(() => null, (x) => x);
      out.save = { code: e?.code, openAborted: e?.openAborted === true, txs, opens };
      txs = 0;
      const s = await S.getSettings().then((v) => ({ k: v.k }), (x) => ({ code: x.code, openAborted: x.openAborted === true }));
      out.settings = { ...s, txs, opens };
      IDBFactory.prototype.open = oOpen; IDBDatabase.prototype.transaction = oTx; IDBObjectStore.prototype.put = oPut; IDBObjectStore.prototype.getAll = oGetAll;
      out.stillOpen = (await S.getDB()).objectStoreNames.length;   // the connection survived: nothing closed it
      return out;
    }, samplePalette());
    expect(r.save).toEqual({ code: 'ABORT', openAborted: false, txs: 1, opens: 0 });   // ABORT is real, but not flagged, one transaction, no reopen
    expect(r.settings.openAborted).not.toBe(true);
    expect(r.settings.txs, 'getSettings tried once').toBe(1);
    expect(r.settings.opens).toBe(0);
    expect(r.stillOpen).toBe(4);
  });
});
