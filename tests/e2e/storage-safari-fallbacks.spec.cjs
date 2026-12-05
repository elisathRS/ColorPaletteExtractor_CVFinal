// Safari/WebKit fallbacks for js/storage/*: hung first open retried once, storage-disabled mapping, raw cause on every failure.
const { test, expect } = require('@playwright/test');
const { openStoragePage, samplePalette } = require('./helpers/storage.cjs');

test.describe('storage: Safari fallbacks', () => {
  test('a first indexedDB.open that never answers is abandoned and retried once; the library opens', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(async () => {
      const orig = IDBFactory.prototype.open; let calls = 0;
      IDBFactory.prototype.open = function (...a) { calls++; return calls === 1 ? { /* silent fake request */ } : orig.apply(this, a); };
      const t = performance.now();
      const S = await import('/js/storage/db.js?hang');
      const db = await S.getDB();
      IDBFactory.prototype.open = orig;
      return { calls, ms: performance.now() - t, stores: [...db.objectStoreNames].sort() };
    });
    expect(r.calls).toBe(2);
    expect(r.ms).toBeLessThan(8000);
    expect(r.stores).toEqual(['history', 'palettes', 'settings', 'thumbnails']);
  });

  test('indexedDB.open throwing SecurityError -> UNAVAILABLE with .cause name+message', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const e = await page.evaluate(async () => {
      IDBFactory.prototype.open = function () { throw new DOMException('The operation is insecure.', 'SecurityError'); };
      const S = await import('/js/storage/db.js?sec');
      return S.openDB().then(() => null, (x) => ({ code: x.code, cn: x.cause?.name, cm: x.cause?.message }));
    });
    expect(e).toEqual({ code: 'UNAVAILABLE', cn: 'SecurityError', cm: 'The operation is insecure.' });
  });

  test('open error without an error object still has a cause; WebKit "connection lost" is UNAVAILABLE', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(async () => {
      const S = await import('/js/storage/db.js?noerr');
      const lost = S.toStorageError(new DOMException('Connection to Indexed Database server lost. Refresh the page to try again', 'UnknownError'), { phase: 'open' });
      const none = S.toStorageError(null);
      return { lost: [lost.code, lost.cause.name], none: [none.code, !!none.cause.name, !!none.cause.message] };
    });
    expect(r.lost).toEqual(['UNAVAILABLE', 'UnknownError']);
    expect(r.none).toEqual(['ABORT', true, true]);
  });

  test('getSettings falls back to defaults when the settings read fails; the library list still works', async ({ context }) => {
    const { page } = await openStoragePage(context, { patchTx: false });
    const r = await page.evaluate(async (p) => {
      const S = window.S; await S.savePalette(p);
      const orig = IDBObjectStore.prototype.getAll;
      IDBObjectStore.prototype.getAll = function () { throw new DOMException('boom', 'NotFoundError'); };
      const settings = await S.getSettings();
      IDBObjectStore.prototype.getAll = orig;
      return { k: settings.k, n: (await S.listPalettes()).length };
    }, samplePalette());
    expect(r).toEqual({ k: 6, n: 1 });
  });

  test('probeStorage reports every step ok in a working browser', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(() => window.S.probeStorage());
    expect(r).toMatchObject({ indexedDB: 'present', open: 'ok', write: 'ok', blobRead: 'ok' });
  });
});
