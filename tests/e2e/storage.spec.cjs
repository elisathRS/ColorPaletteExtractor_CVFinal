// Storage layer (public/js/storage/*, Ledger) in real Chromium. Each test gets a fresh context = empty IndexedDB.
// Covers docs/00-architecture.md section 7 "Persistence (L5)".
const { test, expect } = require('@playwright/test');
const { openStoragePage, samplePalette, DB_NAME } = require('./helpers/storage.cjs');

// 1x1 PNG (a real, decodable image Blob)
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test.describe('storage: persistence and schema', () => {
  test('schema v1: 4 stores, indexes, no extra stores', async ({ context }) => {
    const { page, logs } = await openStoragePage(context);
    const schema = await page.evaluate(async () => {
      const db = await window.S.getDB();
      const tx = db.transaction([...db.objectStoreNames], 'readonly');
      const out = { name: db.name, version: db.version, stores: {} };
      for (const n of db.objectStoreNames) {
        const s = tx.objectStore(n);
        out.stores[n] = { keyPath: s.keyPath, auto: s.autoIncrement, indexes: [...s.indexNames].sort().map((i) => ({ i, kp: s.index(i).keyPath, multi: s.index(i).multiEntry })) };
      }
      return out;
    });
    expect(schema.name).toBe(DB_NAME);
    expect(schema.version).toBe(1);
    expect(Object.keys(schema.stores).sort()).toEqual(['history', 'palettes', 'settings', 'thumbnails']);
    expect(schema.stores.palettes).toMatchObject({ keyPath: 'id', indexes: [{ i: 'createdAt', kp: 'createdAt', multi: false }, { i: 'favorite', kp: 'favorite', multi: false }, { i: 'tags', kp: 'tags', multi: true }] });
    expect(schema.stores.thumbnails).toMatchObject({ keyPath: 'paletteId', indexes: [] });
    expect(schema.stores.settings).toMatchObject({ keyPath: 'key', indexes: [] });
    expect(schema.stores.history).toMatchObject({ keyPath: null, auto: true, indexes: [{ i: 'at', kp: 'at' }] });
    expect(logs, logs.join('\n')).toEqual([]);
  });

  test('save -> reload -> same colors and thumbnail', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const saved = await page.evaluate(async (b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const rec = await window.S.savePalette(
        { name: 'Test palette', source: { kind: 'upload', fileName: 'a.png', width: 4, height: 4 },
          colors: [{ rgb: [231, 111, 81], hex: '#e76f51', share: 0.7 }, { rgb: [38, 70, 83], hex: '#264653', share: 0.3 }] },
        new Blob([bytes], { type: 'image/png' }));
      return rec;
    }, PNG_B64);
    expect(saved.id).toMatch(/^[0-9a-f-]{36}$/);

    await page.reload();
    await page.evaluate(async () => { window.S = await import('/js/storage/index.js'); });
    const after = await page.evaluate(async (id) => {
      const list = await window.S.listPalettes();
      const blob = await window.S.getThumbnail(id);
      return { list, thumb: blob && { type: blob.type, size: blob.size, head: Array.from(new Uint8Array(await blob.arrayBuffer()).slice(0, 4)) } };
    }, saved.id);
    expect(after.list).toHaveLength(1);
    expect(after.list[0].id).toBe(saved.id);
    expect(after.list[0].colors).toEqual([{ rgb: [231, 111, 81], hex: '#E76F51', share: 0.7 }, { rgb: [38, 70, 83], hex: '#264653', share: 0.3 }]);
    expect(after.thumb).toMatchObject({ type: 'image/png', head: [0x89, 0x50, 0x4e, 0x47] });
    expect(after.thumb.size).toBeGreaterThan(50);
  });

  test('one readwrite transaction per save over palettes+thumbnails+history', async ({ context }) => {
    const { page } = await openStoragePage(context, { patchTx: true });
    await page.evaluate(async () => { await window.S.getDB(); window.__tx.length = 0; });
    const r = await page.evaluate(async (p) => {
      await window.S.savePalette(p, new Blob([new Uint8Array(1000)], { type: 'image/png' }));
      const tx = window.__tx.slice();
      const db = await window.S.getDB();
      const t = db.transaction(['palettes', 'thumbnails', 'history'], 'readonly');
      const count = (n) => new Promise((res) => { const q = t.objectStore(n).count(); q.onsuccess = () => res(q.result); });
      return { tx, palettes: await count('palettes'), thumbs: await count('thumbnails'), history: await count('history') };
    }, samplePalette());
    expect(r.tx).toHaveLength(1);
    expect(r.tx[0].mode).toBe('readwrite');
    expect([...r.tx[0].stores].sort()).toEqual(['history', 'palettes', 'thumbnails']);
    expect(r).toMatchObject({ palettes: 1, thumbs: 1, history: 1 });
  });

  test('save is atomic: a failing thumbnail put rolls back palette and history', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(async (p) => {
      await window.S.getDB();
      const orig = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (v, k) { if (this.name === 'thumbnails') throw new DOMException('boom', 'DataError'); return orig.call(this, v, k); };
      let code = null;
      try { await window.S.savePalette(p, new Blob([new Uint8Array(10)])); } catch (e) { code = e.code; }
      IDBObjectStore.prototype.put = orig;
      return { code, palettes: await window.S.countPalettes(), history: await window.S.countHistory() };
    }, samplePalette());
    expect(r.code).toBe('UNKNOWN');
    expect(r.palettes).toBe(0);
    expect(r.history).toBe(0);
  });

  test('favorite is stored 0|1 and the favorite index sees it', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(async (p) => {
      const S = window.S;
      const a = await S.savePalette({ ...p, name: 'A', favorite: true });          // boolean input is normalized
      const b = await S.savePalette({ ...p, name: 'B' });
      const raw = (await S.getPalette(a.id)).favorite;
      const countFav0 = await S.countPalettes({ favoritesOnly: true });
      await S.setFavorite(b.id, 1);
      const countFav1 = await S.countPalettes({ favoritesOnly: true });
      const favList = (await S.listPalettes({ favoritesOnly: true })).map((x) => x.name).sort();
      await S.setFavorite(a.id, 0);
      return { raw, rawType: typeof raw, countFav0, countFav1, favList, after: await S.countPalettes({ favoritesOnly: true }), total: await S.countPalettes() };
    }, samplePalette());
    expect(r).toMatchObject({ raw: 1, rawType: 'number', countFav0: 1, countFav1: 2, favList: ['A', 'B'], after: 1, total: 2 });
  });

  test('rename, delete + undo (restore), list order newest first, history bounded', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(async (p) => {
      const S = window.S;
      const a = await S.savePalette({ ...p, name: 'old', createdAt: 1000 }, new Blob([new Uint8Array(5)]));
      const b = await S.savePalette({ ...p, name: 'new', createdAt: 2000 });
      const order = (await S.listPalettes()).map((x) => x.name);
      await S.renamePalette(a.id, '  renamed ');
      const name = (await S.getPalette(a.id)).name;
      const del = await S.deletePalette(a.id);
      const gone = await S.getPalette(a.id), goneThumb = await S.getThumbnail(a.id);
      await S.restorePalette(del);
      const back = await S.getPalette(a.id), backThumb = await S.getThumbnail(a.id);
      const bad = await S.renamePalette(a.id, '   ').catch((e) => e.code);
      const missing = await S.deletePalette('nope');
      return { order, name, gone, goneThumb, back: back && back.name, backThumb: backThumb && backThumb.size, bad, missing, b: b.id };
    }, samplePalette());
    expect(r).toMatchObject({ order: ['new', 'old'], name: 'renamed', gone: null, goneThumb: null, back: 'renamed', backThumb: 5, bad: 'INVALID', missing: null });
  });

  test('history is trimmed to 500 inside the save transaction', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const n = await page.evaluate(async (p) => {
      const S = window.S;
      for (let i = 0; i < 510; i++) await S.savePalette({ ...p, name: 'p' + i });
      return { history: await S.countHistory(), palettes: await S.countPalettes() };
    }, samplePalette());
    expect(n).toEqual({ history: 500, palettes: 510 });
  });

  test('invalid records are rejected with INVALID, nothing written', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const codes = await page.evaluate(async (p) => {
      const S = window.S; const out = [];
      for (const bad of [null, { ...p, name: '' }, { ...p, colors: [] }, { ...p, colors: [{ rgb: [1, 2, 300], hex: '#010203', share: 0.5 }] },
        { ...p, colors: [{ rgb: [1, 2, 3], hex: 'red', share: 0.5 }] }, { ...p, colors: [{ rgb: [1, 2, 3], hex: '#010203', share: 2 }] }]) {
        out.push(await S.savePalette(bad).then(() => 'saved', (e) => e.code));
      }
      return { out, count: await S.countPalettes() };
    }, samplePalette());
    expect(codes.out).toEqual(Array(6).fill('INVALID'));
    expect(codes.count).toBe(0);
  });

  test('settings: defaults, merge, persistence across reload', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const d = await page.evaluate(async () => { const S = window.S; const def = await S.getSettings(); await S.setSettings({ k: 8, theme: 'dark' }); return { def, defaults: S.SETTINGS_DEFAULTS }; });
    expect(d.def).toEqual(d.defaults);
    await page.reload();
    const s = await page.evaluate(async () => { const S = await import('/js/storage/index.js'); return { all: await S.getSettings(), maxSide: await S.getSetting('maxSide'), nope: await S.getSetting('nope', 'fb') }; });
    expect(s.all).toMatchObject({ k: 8, theme: 'dark', colorSpace: 'lab' });
    expect(s.maxSide).toBe(200);
    expect(s.nope).toBe('fb');
  });
});

test.describe('storage: export / import', () => {
  test('round trip through a JSON Blob (replace and merge), invalid input rejected', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(async (p) => {
      const S = window.S;
      const a = await S.savePalette({ ...p, name: 'A', createdAt: 1000, favorite: 1 }, new Blob([new Uint8Array(3)]));
      const b = await S.savePalette({ ...p, name: 'B', createdAt: 2000, tags: ['x', 'y'] });
      const before = await S.listPalettes();
      const { blob, fileName } = S.exportToBlob(await S.exportLibrary());
      const text = await blob.text();
      await S.resetLibrary();
      const emptied = await S.countPalettes();
      const res = await S.importLibrary(text, { mode: 'replace' });
      const after = await S.listPalettes();
      const mergeRes = await S.importLibrary(text);                                  // idempotent upsert by id
      const bads = [];
      for (const bad of ['not json', '{}', JSON.stringify({ app: 'palette-extractor', format: 2, palettes: [] }), JSON.stringify({ app: 'other', format: 1, palettes: [] })]) {
        bads.push(await S.importLibrary(bad).then(() => 'ok', (e) => e.code));
      }
      const partial = await S.importLibrary({ app: 'palette-extractor', format: 1, palettes: [after[0], { id: 'x', name: '' }] });
      return { before, after, emptied, res, mergeRes, bads, partial, fileName, mime: blob.type, total: await S.countPalettes(), ids: [a.id, b.id] };
    }, samplePalette());
    expect(r.emptied).toBe(0);
    expect(r.after).toEqual(r.before);                         // identical records, same order
    expect(r.res).toEqual({ imported: 2, skipped: 0, total: 2, existing: 0 });
    expect(r.mergeRes.imported).toBe(2);
    expect(r.mergeRes.existing).toBe(2);
    expect(r.bads).toEqual(['INVALID', 'INVALID', 'INVALID', 'INVALID']);
    expect(r.partial).toEqual({ imported: 1, skipped: 1, total: 2, existing: 1 });
    expect(r.total).toBe(2);
    expect(r.mime).toBe('application/json');
    expect(r.fileName).toMatch(/^palette-library-\d{4}-\d{2}-\d{2}\.json$/);
  });

  test('import normalizes boolean favorites so the index sees them', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const n = await page.evaluate(async (p) => {
      const S = window.S;
      await S.importLibrary({ app: 'palette-extractor', format: 1, palettes: [{ ...p, id: 'abc', createdAt: 1, favorite: true }] });
      return S.countPalettes({ favoritesOnly: true });
    }, samplePalette());
    expect(n).toBe(1);
  });

  test('resetLibrary: clear keeps db; keepSettings; deleteDb removes it', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(async (p) => {
      const S = window.S;
      await S.savePalette(p, new Blob([new Uint8Array(3)])); await S.setSetting('k', 9);
      await S.resetLibrary({ keepSettings: true });
      const keep = { n: await S.countPalettes(), h: await S.countHistory(), k: await S.getSetting('k') };
      await S.resetLibrary();
      const k2 = await S.getSetting('k');
      await S.savePalette(p);
      const res = await S.resetLibrary({ deleteDb: true });
      const dbs = (await indexedDB.databases()).map((d) => d.name);
      const reopened = await S.countPalettes();                                         // reopens a fresh v1
      return { keep, k2, res, dbs, reopened };
    }, samplePalette());
    expect(r.keep).toEqual({ n: 0, h: 0, k: 9 });
    expect(r.k2).toBe(6);
    expect(r.res.mode).toBe('deleteDatabase');
    expect(r.dbs).not.toContain(DB_NAME);
    expect(r.reopened).toBe(0);
  });
});

test.describe('storage: multi-tab (two pages, one context)', () => {
  test('version bump from tab B: tab A gets versionchange -> closed, B upgrades, nobody hangs', async ({ context }) => {
    const a = await openStoragePage(context);
    await a.page.evaluate(async (p) => { await window.S.savePalette(p); }, samplePalette());
    const b = await openStoragePage(context);
    const t0 = Date.now();
    const res = await b.page.evaluate(async () => {
      const db = await window.S.openDB({ version: 2, timeoutMs: 5000 });
      const v = db.version, stores = [...db.objectStoreNames].sort(); db.close();
      return { v, stores };
    });
    const dt = Date.now() - t0;
    expect(res).toEqual({ v: 2, stores: ['history', 'palettes', 'settings', 'thumbnails'] });
    expect(dt, 'upgrade must not wait for the timeout').toBeLessThan(3000);
    expect(await a.page.evaluate(() => window.__events)).toEqual(['versionchange', 'closed']);
    // Old tab: every later call rejects VERSION immediately (no hang, no zombie connection)
    const err = await a.page.evaluate(async () => { const t = performance.now(); const code = await window.S.listPalettes().then(() => 'ok', (e) => e.code); return { code, ms: performance.now() - t }; });
    expect(err.code).toBe('VERSION');
    expect(err.ms).toBeLessThan(1000);
    // Data survived the upgrade
    const n = await b.page.evaluate(async () => { const db = await window.S.openDB({ version: 2 }); const c = await new Promise((r) => { const q = db.transaction('palettes').objectStore('palettes').count(); q.onsuccess = () => r(q.result); }); db.close(); return c; });
    expect(n).toBe(1);
  });

  test('blocked: a tab that ignores versionchange makes the upgrade reject BLOCKED within the timeout', async ({ context }) => {
    const a = await openStoragePage(context);
    // Tab A holds a raw connection and never closes it on versionchange
    await a.page.evaluate(() => new Promise((res, rej) => { const q = indexedDB.open('palette-extractor'); q.onupgradeneeded = () => {}; q.onsuccess = () => { window.__held = q.result; res(); }; q.onerror = () => rej(q.error); }));
    const b = await openStoragePage(context);
    const r = await b.page.evaluate(async () => {
      const t = performance.now();
      const code = await window.S.openDB({ version: 2, timeoutMs: 1500 }).then(() => 'opened', (e) => e.code);
      return { code, ms: performance.now() - t, events: window.__events.slice() };
    });
    expect(r.code).toBe('BLOCKED');
    expect(r.ms).toBeGreaterThanOrEqual(1400);
    expect(r.ms).toBeLessThan(3500);
    expect(r.events).toContain('blocked');
    expect(r.events).toContain('error');
    await a.page.evaluate(() => window.__held.close());
  });

  test('deleteDatabase is BLOCKED (not a hang) while another tab holds a connection', async ({ context }) => {
    const a = await openStoragePage(context);
    await a.page.evaluate(() => new Promise((res, rej) => { const q = indexedDB.open('palette-extractor'); q.onupgradeneeded = () => {}; q.onsuccess = () => { window.__held = q.result; res(); }; q.onerror = () => rej(q.error); }));
    const b = await openStoragePage(context);
    const r = await b.page.evaluate(async () => {
      const t = performance.now();
      const code = await window.S.deleteDatabase({ timeoutMs: 1500 }).then(() => 'deleted', (e) => e.code);
      return { code, ms: performance.now() - t, events: window.__events.slice() };
    });
    expect(r.code).toBe('BLOCKED');
    expect(r.ms).toBeLessThan(3500);
    expect(r.events).toContain('blocked');
  });

  test('VersionError: opening v1 when the DB is already v2 rejects VERSION', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const code = await page.evaluate(async () => {
      await new Promise((res) => { const q = indexedDB.open('palette-extractor', 2); q.onupgradeneeded = () => {}; q.onsuccess = () => { q.result.close(); res(); }; });
      return window.S.openDB().then(() => 'opened', (e) => e.code);
    });
    expect(code).toBe('VERSION');
  });
});

test.describe('storage: quota', () => {
  test('REAL quota abort: CDP override + several MB of Blobs maps to StorageError QUOTA', async ({ context, baseURL }) => {
    const { page } = await openStoragePage(context);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Storage.overrideQuotaForOrigin', { origin: new URL(baseURL).origin, quotaSize: 1024 * 1024 });
    const r = await page.evaluate(async (p) => {
      const S = window.S; const outcomes = [];
      for (let i = 0; i < 12; i++) {
        const bytes = new Uint8Array(2 * 1024 * 1024);
        for (let o = 0; o < bytes.length; o += 65536) crypto.getRandomValues(bytes.subarray(o, o + 65536));   // incompressible
        const code = await S.savePalette({ ...p, name: 'q' + i }, new Blob([bytes], { type: 'image/jpeg' })).then(() => 'ok', (e) => e.code + ':' + (e.cause?.name || ''));
        outcomes.push(code);
        if (code !== 'ok') break;
      }
      return { outcomes, count: await S.countPalettes().catch((e) => e.code) };
    }, samplePalette());
    console.log('real-quota outcomes:', JSON.stringify(r));
    expect(r.outcomes.at(-1), `no real quota abort; outcomes=${r.outcomes.join(',')}`).toMatch(/^QUOTA:QuotaExceededError/);
    expect(r.count, 'the aborted save left nothing behind').toBe(0);
    // Control: removing the override lets the same 2 MB save succeed (proves the abort came from the quota, not the size)
    await cdp.send('Storage.overrideQuotaForOrigin', { origin: new URL(baseURL).origin });
    const ok = await page.evaluate(async (p) => window.S.savePalette(p, new Blob([crypto.getRandomValues(new Uint8Array(65536)), new Uint8Array(2 * 1024 * 1024)])).then(() => 'ok', (e) => e.code), samplePalette());
    expect(ok).toBe('ok');
  });

  test('QUOTA mapping (stubbed put throws QuotaExceededError): rejects QUOTA, no partial write', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(async (p) => {
      const S = window.S; await S.getDB();
      const orig = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (v, k) { if (this.name === 'thumbnails') throw new DOMException('quota', 'QuotaExceededError'); return orig.call(this, v, k); };
      let err = null;
      try { await S.savePalette(p, new Blob([new Uint8Array(10)])); } catch (e) { err = { code: e.code, name: e.name, msg: e.message }; }
      IDBObjectStore.prototype.put = orig;
      // abort path (async QuotaExceededError on the transaction, as the browser reports it)
      const abortErr = S.toStorageError(new DOMException('full', 'QuotaExceededError')).code;
      const mid = { palettes: await S.countPalettes(), history: await S.countHistory() };   // nothing written by the failed save
      return { err, abortErr, mid, ok: await S.savePalette(p).then(() => true) };
    }, samplePalette());
    expect(r.err).toMatchObject({ code: 'QUOTA', name: 'StorageError' });
    expect(r.err.msg).toMatch(/Storage is full/);
    expect(r.abortErr).toBe('QUOTA');
    expect(r.mid).toEqual({ palettes: 0, history: 0 });
    expect(r.ok).toBe(true);           // recovers once the cause is gone
  });
});
