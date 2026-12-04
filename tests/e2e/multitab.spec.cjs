// Two-tab DB upgrade and blocked states through the UI (ux-spec 3.3: db-outdated, db-version-error, db-blocked, repair, reset-blocked).
const { test, expect } = require('@playwright/test');
const A = require('./helpers/app.cjs');

const SCHEMA_V1 = `(db) => {
  const p = db.createObjectStore('palettes', { keyPath: 'id' });
  p.createIndex('createdAt', 'createdAt'); p.createIndex('favorite', 'favorite'); p.createIndex('tags', 'tags', { multiEntry: true });
  db.createObjectStore('thumbnails', { keyPath: 'paletteId' }); db.createObjectStore('settings', { keyPath: 'key' });
  db.createObjectStore('history', { autoIncrement: true }).createIndex('at', 'at');
}`;

/** In a blank same-origin page: open palette-extractor at `version` and keep the connection open WITHOUT a versionchange handler. */
async function holdConnection(page, version = 1) {
  await page.goto('/samples/README.md');
  await page.evaluate(({ version, schema }) => new Promise((resolve, reject) => {
    const req = indexedDB.open('palette-extractor', version);
    req.onupgradeneeded = (e) => { if (e.oldVersion === 0) (0, eval)(schema)(req.result); };
    req.onsuccess = () => { window.__held = req.result; resolve(); };   // deliberately no db.onversionchange
    req.onerror = () => reject(req.error);
  }), { version, schema: SCHEMA_V1 });
}

test.describe('multi-tab', () => {
  test.setTimeout(90_000);

  test('tab B bumps the DB version: tab A shows db-outdated, Save disabled, Reload leads to db-version-error; nothing hangs', async ({ context }) => {
    const a = await context.newPage();
    const logs = await A.openApp(a);
    await A.choose(a, A.FIXTURE);                       // a palette is on screen in tab A, ready to save
    await A.waitPalette(a);
    await expect(a.locator('#btn-save')).toHaveAttribute('aria-disabled', 'false');

    const b = await context.newPage();
    await b.goto('/samples/README.md');
    await b.evaluate(() => new Promise((resolve, reject) => {
      const req = indexedDB.open('palette-extractor', 2);   // a "newer deploy"
      req.onsuccess = () => { window.__db2 = req.result; resolve(); };
      req.onerror = () => reject(req.error);
      req.onblocked = () => { /* tab A must close, so this should be short-lived */ };
    }));

    await expect(a.locator('#banner-db')).toHaveAttribute('data-state', 'db-outdated');
    await expect(a.locator('#banner-db')).toContainText('This app was updated in another tab. Reload to keep working.');
    await expect(a.locator('#btn-save')).toHaveAttribute('aria-disabled', 'true');
    await a.locator('#btn-save').click({ force: true });                 // disabled save does nothing (no hang, no crash)
    await expect(a.locator('#btn-save')).toHaveText('Save to library');
    await expect(a.locator('#status')).toContainText('Saving isn’t available right now');

    // Reload against DB v2 with the v1 app: VersionError -> db-version-error (still no hang)
    await a.locator('#btn-db-reload').click();
    await expect(a.locator('#banner-db')).toHaveAttribute('data-state', 'db-version-error', { timeout: 15_000 });
    await expect(a.locator('#banner-db')).toContainText('A newer version of this app is available. Reload to get it.');
    // finding-free: extraction (no DB) still works in the reloaded tab
    await A.choose(a, A.FIXTURE);
    await A.waitPalette(a);
    expect(logs.filter((l) => !/VersionError|version|IDBDatabase|IDBFactory/i.test(l)), logs.join('\n')).toEqual([]);
  });

  test('db-blocked: an old tab holds the DB while this tab needs an upgrade, then recovers when the old tab closes', async ({ context }) => {
    // Simulates a deploy that bumps DB_VERSION to 2 (the app is v1 today): tab A's open is rewritten to version 2 only in this test.
    const holder = await context.newPage();
    await holdConnection(holder, 1);

    const a = await context.newPage();
    await a.addInitScript(() => {
      const orig = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function (name, v) { return name === 'palette-extractor' ? orig.call(this, name, 2) : orig.apply(this, arguments); };
    });
    await A.openApp(a);
    await expect(a.locator('#banner-db')).toHaveAttribute('data-state', 'db-blocked');
    await expect(a.locator('#banner-db')).toContainText('Close other tabs of this app to finish updating.');
    // the rest of the app still works while blocked: extraction, no save
    await A.choose(a, A.FIXTURE);
    await A.waitPalette(a);
    await expect(a.locator('#btn-save')).toHaveAttribute('aria-disabled', 'true');
    // old tab closes its connection -> upgrade proceeds -> banner goes away -> Save enabled
    await holder.evaluate(() => window.__held.close());
    await expect(a.locator('#banner-db')).toBeHidden({ timeout: 15_000 });
    await expect(a.locator('#btn-save')).toHaveAttribute('aria-disabled', 'false');
  });

  test('reset-blocked: Reset library with another tab holding the DB says "Close other tabs", then works after it closes', async ({ context }) => {
    test.setTimeout(120_000);
    const a = await context.newPage();
    await A.openApp(a);
    await A.choose(a, A.FIXTURE);
    await A.waitPalette(a);
    await A.save(a);
    await a.locator('#btn-repair').click();
    await expect(a.locator('#sheet-repair')).toBeVisible();

    // The app's own connection closes on versionchange, so hold a connection that ignores it only AFTER the reset started? A deleteDatabase
    // is blocked by any connection that does not close. Tab B opens a raw v1 connection without a handler (app tab A also stays open).
    const b = await context.newPage();
    await holdConnection(b, 1);

    await a.locator('#btn-open-reset').click();
    await a.locator('#btn-reset-continue').click();
    await a.locator('#btn-reset-confirm').click();
    await expect(a.locator('#reset-message')).toHaveText('Close other tabs of this app, then try again.', { timeout: 20_000 });
    await expect(a.locator('#btn-reset-confirm')).toHaveText('Try again');
    await expect(a.locator('#btn-reset-cancel')).toBeEnabled();         // no dead end: Cancel works

    await b.evaluate(() => window.__held.close());                       // the queued delete now proceeds
    await a.locator('#btn-reset-confirm').click();
    await expect(a.locator('#dialog-reset')).not.toHaveAttribute('open', '', { timeout: 20_000 });
    await expect(a.locator('#toast')).toContainText('Library reset');
    await a.locator('#nav-library').click();
    await expect(a.locator('#library-empty')).toBeVisible();
  });
});
