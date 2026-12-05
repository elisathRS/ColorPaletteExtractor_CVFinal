// Safari/WebKit fallbacks for js/storage/*: hung first open retried (3 s soft timeout, up to 3 attempts in 10 s), storage-disabled mapping, raw cause on every failure.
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

  test('(g) the abandoned first request answers late: its connection is closed, the live one is untouched', async ({ context }) => {
    test.setTimeout(30_000);
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(async () => {
      const orig = IDBFactory.prototype.open, origClose = IDBDatabase.prototype.close;
      const closed = []; IDBDatabase.prototype.close = function () { closed.push(this); return origClose.call(this); };
      let calls = 0, lateDb = null, lateFired = false;
      IDBFactory.prototype.open = function (...a) {
        calls++;
        if (calls > 1) return orig.apply(this, a);
        const fake = {}; const self = this;
        // after the 3 s soft timeout and the retry have started, deliver the first request's success to the abandoned handlers
        setTimeout(() => {
          const real = orig.apply(self, a);
          Object.defineProperty(fake, 'result', { get: () => real.result });
          Object.defineProperty(fake, 'transaction', { get: () => real.transaction });
          real.onupgradeneeded = (e) => fake.onupgradeneeded?.(e);
          real.onsuccess = () => { lateDb = real.result; lateFired = true; fake.onsuccess?.(); };
        }, 4600);
        return fake;
      };
      const S = await import('/js/storage/db.js?late');
      const db = await S.getDB();
      await new Promise((res) => { const i = setInterval(() => { if (lateFired) { clearInterval(i); res(); } }, 50); });
      await new Promise((res) => setTimeout(res, 100));
      IDBFactory.prototype.open = orig; IDBDatabase.prototype.close = origClose;
      return { calls, lateClosed: closed.includes(lateDb), liveClosed: closed.includes(db), distinct: db !== lateDb, usable: !!db.transaction('settings').objectStore('settings') };
    });
    expect(r).toEqual({ calls: 2, lateClosed: true, liveClosed: false, distinct: true, usable: true });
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
  test('(a) a throwing window.indexedDB getter -> UNAVAILABLE with the SecurityError as cause (no uncaught throw)', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const e = await page.evaluate(async () => {
      Object.defineProperty(window, 'indexedDB', { configurable: true, get() { throw new DOMException('The operation is insecure.', 'SecurityError'); } });
      const S = await import('/js/storage/db.js?getter');
      const open = await S.openDB().then(() => null, (x) => ({ code: x.code, cn: x.cause?.name, cm: x.cause?.message }));
      const probe = await window.S.probeStorage();
      return { open, indexedDB: probe.indexedDB };
    });
    expect(e.open).toEqual({ code: 'UNAVAILABLE', cn: 'SecurityError', cm: 'The operation is insecure.' });   // the getter's own error, not a generic one
    expect(e.indexedDB).toMatch(/SecurityError/);   // probeStorage reports the getter's error instead of throwing
  });

  test('(b) engines that reject the durability options bag (TypeError) still save', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(async (p) => {
      const orig = IDBDatabase.prototype.transaction; let withOpts = 0;
      IDBDatabase.prototype.transaction = function (s, m, o) { if (o !== undefined) { withOpts++; throw new TypeError('Failed to execute transaction: 3 arguments'); } return orig.call(this, s, m); };
      const rec = await window.S.savePalette(p);
      IDBDatabase.prototype.transaction = orig;
      return { withOpts, id: rec.id, n: (await window.S.listPalettes()).length };
    }, samplePalette());
    expect(r.withOpts).toBeGreaterThan(0);   // the bag was tried first, then dropped
    expect(r.n).toBe(1);
  });

  test('(c) savePalette works with crypto.randomUUID missing (Safari < 15.4); the id is a v4 UUID', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(async (p) => {
      Object.defineProperty(Crypto.prototype, 'randomUUID', { configurable: true, value: undefined });
      const a = await window.S.savePalette(p), b = await window.S.savePalette(p);
      return { a: a.id, b: b.id };
    }, samplePalette());
    const v4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    expect(r.a).toMatch(v4); expect(r.b).toMatch(v4); expect(r.a).not.toBe(r.b);
  });

  test('(d) a v1 database without our stores -> UNKNOWN "incomplete" with a NotFoundError cause, connection closed', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const e = await page.evaluate(async () => {
      await new Promise((res, rej) => { const q = indexedDB.open('palette-extractor', 1); q.onupgradeneeded = () => q.result.createObjectStore('other'); q.onsuccess = () => { q.result.close(); res(); }; q.onerror = () => rej(q.error); });
      const x = await window.S.getDB().then(() => null, (err) => err);
      return x && { code: x.code, msg: x.message, cn: x.cause?.name, cm: x.cause?.message };
    });
    expect(e.code).toBe('UNKNOWN');
    expect(e.msg).toMatch(/incomplete/);
    expect(e.msg).toMatch(/palettes, thumbnails, settings, history/);
    expect(e).toMatchObject({ cn: 'NotFoundError' });
  });

  test('(e) WebKit "connection lost" on the first open (UnknownError) -> one more attempt, the library opens', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(async () => {
      const orig = IDBFactory.prototype.open; let calls = 0; const events = [];
      window.S.onDbEvent((e) => events.push(e.type));
      IDBFactory.prototype.open = function (...a) {
        calls++;
        if (calls > 1) return orig.apply(this, a);
        const fake = { error: new DOMException('Connection to Indexed Database server lost. Refresh the page to try again', 'UnknownError') };
        setTimeout(() => fake.onerror?.({ preventDefault() {} }), 10);
        return fake;
      };
      const db = await window.S.getDB();
      IDBFactory.prototype.open = orig;
      return { calls, stores: [...db.objectStoreNames].length, errors: events.filter((t) => t === 'error').length };
    });
    expect(r).toEqual({ calls: 2, stores: 4, errors: 0 });   // the first failure is quiet: no 'error' event for an attempt we recovered from
  });

  test('(e2) a non-recoverable open error is NOT retried (SecurityError: one attempt)', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(async () => {
      const orig = IDBFactory.prototype.open; let calls = 0;
      IDBFactory.prototype.open = function () { calls++; throw new DOMException('The operation is insecure.', 'SecurityError'); };
      const e = await window.S.getDB().then(() => null, (x) => x.code);
      IDBFactory.prototype.open = orig;
      return { calls, e };
    });
    expect(r).toEqual({ calls: 1, e: 'UNAVAILABLE' });
  });

  test('(f1) getSettings gives up on a read that never answers after ~6 s and returns the defaults', async ({ context }) => {
    test.setTimeout(30_000);
    const { page } = await openStoragePage(context, { patchTx: false });
    const r = await page.evaluate(async () => {
      await window.S.getDB();
      const orig = IDBDatabase.prototype.transaction;      // a transaction that never completes (a real tx would stay open on a pending request)
      IDBDatabase.prototype.transaction = function () { return { objectStore: () => ({ getAll: () => ({}) }), abort() {} }; };
      const t = performance.now();
      const s = await window.S.getSettings();
      IDBDatabase.prototype.transaction = orig;
      return { ms: performance.now() - t, k: s.k };
    });
    expect(r.k).toBe(6);
    expect(r.ms).toBeGreaterThan(5500);
    expect(r.ms).toBeLessThan(8000);
  });

  test('(f2) getSettings does NOT swallow VERSION (the page must reload)', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const code = await page.evaluate(async () => {
      await new Promise((res, rej) => { const q = indexedDB.open('palette-extractor', 5); q.onsuccess = () => { q.result.close(); res(); }; q.onerror = () => rej(q.error); });
      return window.S.getSettings().then(() => 'resolved', (e) => e.code);
    });
    expect(code).toBe('VERSION');
  });

  test('(f3) the defaults fallback never writes: saved settings survive a failed read', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(async () => {
      await window.S.setSettings({ k: 9 });
      const orig = IDBObjectStore.prototype.getAll;
      IDBObjectStore.prototype.getAll = function () { throw new DOMException('boom', 'NotFoundError'); };
      const fallback = await window.S.getSettings();
      IDBObjectStore.prototype.getAll = orig;
      return { fallbackK: fallback.k, savedK: (await window.S.getSettings()).k };
    });
    expect(r).toEqual({ fallbackK: 6, savedK: 9 });
  });

  // ---- ITP hypotheses: each optional API is stubbed to hang or reject; none may block or fail the open ----
  test('(h1) navigator.storage.persist/persisted/estimate that never answer do not delay or fail the open', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(async () => {
      // NOTE: `index.js?itpN` / `db.js?name` query strings give each test a fresh module instance (own connection, trace and
      // generation state), but the origin's IndexedDB is shared, and the page's own window.S instance may hold a connection too.
      const calls = { persist: 0, persisted: 0, estimate: 0 };
      const never = (k) => () => { calls[k]++; return new Promise(() => {}); };
      Object.defineProperty(navigator, 'storage', { configurable: true, value: { persist: never('persist'), persisted: never('persisted'), estimate: never('estimate') } });
      const S = await import('/js/storage/index.js?itp1');
      const t = performance.now();
      const db = await S.getDB();
      const callsAtOpen = { ...calls };   // deterministic spy: nothing optional ran before or during the open
      const s = await S.getSettings();
      const openMs = performance.now() - t;
      const t2 = performance.now(); const est = await S.estimate(); const estMs = performance.now() - t2;
      return { openMs, k: s.k, stores: db.objectStoreNames.length, est, estMs, callsAtOpen };
    });
    expect(r.callsAtOpen).toEqual({ persist: 0, persisted: 0, estimate: 0 });
    expect(r.openMs).toBeLessThan(1500);
    expect(r).toMatchObject({ k: 6, stores: 4, est: null });
    expect(r.estMs).toBeLessThan(4000);
  });

  test('(h2) persist() rejecting (NotAllowedError) resolves null and still records persistAsked; estimate() rejecting gives null', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(async () => {
      const rej = () => Promise.reject(new DOMException('no', 'NotAllowedError'));
      Object.defineProperty(navigator, 'storage', { configurable: true, value: { persist: rej, persisted: () => Promise.resolve(false), estimate: rej } });
      const S = await import('/js/storage/index.js?itp2');
      const granted = await S.requestPersist();
      return { granted, asked: (await S.getSettings()).persistAsked, est: await S.estimate() };
    });
    expect(r).toEqual({ granted: null, asked: true, est: null });
  });

  test('(h3) indexedDB.databases() and the durability option are never touched by the open path', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(async () => {
      let databases = 0, tx = 0;
      IDBFactory.prototype.databases = function () { databases++; return new Promise(() => {}); };
      const o = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (...a) { if (a[2]) tx++; return o.apply(this, a); };
      const S = await import('/js/storage/index.js?itp3');
      await S.getDB(); await S.getSettings();
      IDBDatabase.prototype.transaction = o;
      return { databases, durabilityOnRead: tx };
    });
    expect(r).toEqual({ databases: 0, durabilityOnRead: 0 });
  });

  test('(h4) two silent first opens, third answers: the library opens within the 10 s budget; the open trace says what happened', async ({ context }) => {
    test.setTimeout(30_000);
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(async () => {
      const orig = IDBFactory.prototype.open; let calls = 0;
      IDBFactory.prototype.open = function (...a) { calls++; return calls <= 2 ? {} : orig.apply(this, a); };
      const S = await import('/js/storage/index.js?itp4');
      const t = performance.now(); const db = await S.getDB(); const ms = performance.now() - t;
      IDBFactory.prototype.open = orig;
      return { calls, ms, stores: db.objectStoreNames.length, trace: S.getOpenTrace().join('\n') };
    });
    expect(r.calls).toBe(3);
    expect(r.ms).toBeLessThan(9000);
    expect(r.stores).toBe(4);
    expect(r.trace).toMatch(/open#1 start secure=true framed=false/);
    expect(r.trace).toMatch(/open#2 silent/);
    expect(r.trace).toMatch(/open#3 success/);
  });

  // ---- one 10 s budget for all attempts (the controller wraps the open in 12 s) ----
  test('(i1) attempt 1 silent, attempt 2 blocked -> BLOCKED within the 10 s budget (not ~13 s)', async ({ context }) => {
    test.setTimeout(30_000);
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(async () => {
      const orig = IDBFactory.prototype.open; let calls = 0;
      IDBFactory.prototype.open = function () {
        calls++;
        if (calls === 1) return {};                                   // silent
        const fake = {}; setTimeout(() => fake.onblocked?.(), 50); return fake;   // blocked, never answers
      };
      const S = await import('/js/storage/db.js?budgetblocked');
      const t = performance.now();
      const code = await S.getDB().then(() => 'resolved', (e) => e.code);
      IDBFactory.prototype.open = orig;
      return { code, calls, ms: performance.now() - t };
    });
    expect(r.code).toBe('BLOCKED');
    expect(r.calls).toBe(2);
    expect(r.ms).toBeLessThan(10500);
  });

  test('(i2) three silent attempts -> OPEN_TIMEOUT after exactly 3 calls within the 10 s budget', async ({ context }) => {
    test.setTimeout(30_000);
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(async () => {
      const orig = IDBFactory.prototype.open; let calls = 0;
      IDBFactory.prototype.open = function () { calls++; return {}; };
      const S = await import('/js/storage/db.js?budgetsilent');
      const t = performance.now();
      const e = await S.getDB().then(() => null, (x) => ({ code: x.code, cm: x.cause?.message }));
      IDBFactory.prototype.open = orig;
      return { e, calls, ms: performance.now() - t };
    });
    expect(r.e.code).toBe('OPEN_TIMEOUT');
    expect(r.e.cm).toMatch(/after 3 attempts/);
    expect(r.calls).toBe(3);
    expect(r.ms).toBeLessThan(10500);
  });

  test('(i3) a getDB() that resolves after closeDB() closes its own connection, gets ABORT with openAborted, and does not become the shared one', async ({ context }) => {
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(async () => {
      const S = await import('/js/storage/db.js?generation');
      const origClose = IDBDatabase.prototype.close; const closed = [];
      IDBDatabase.prototype.close = function () { closed.push(this); return origClose.call(this); };
      const origOpen = IDBFactory.prototype.open; let aborted = null;
      IDBFactory.prototype.open = function (...a) { const q = origOpen.apply(this, a); if (!aborted) { aborted = q; q.addEventListener('success', () => { aborted = q.result; }, { once: true }); } return q; };
      const pending = S.getDB().then(() => 'resolved', (e) => ({ code: e.code, flag: e.openAborted }));
      S.closeDB();                                                    // before the open finished
      const first = await pending;
      const fresh = await S.getDB();                                  // a later getDB opens a new, usable connection
      IDBDatabase.prototype.close = origClose; IDBFactory.prototype.open = origOpen;
      return { first, abortedClosed: closed.includes(aborted), freshClosed: closed.includes(fresh), usable: !!fresh.transaction('settings').objectStore('settings') };
    });
    expect(r.first).toEqual({ code: 'ABORT', flag: true });
    expect(r.abortedClosed).toBe(true);                               // the aborted connection itself was closed
    expect(r.freshClosed).toBe(false);
    expect(r.usable).toBe(true);
  });

  test('(i4) attempt 2 upgrading, then a late UnknownError at ~9.5 s: no attempt 3, the open still ends by 10.5 s', async ({ context }) => {
    test.setTimeout(30_000);
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(async () => {
      const orig = IDBFactory.prototype.open; let calls = 0;
      IDBFactory.prototype.open = function () {
        calls++; const fake = {};
        if (calls === 1) return fake;                                 // silent -> abandoned at 3 s
        if (calls === 2) {                                            // progress, then connection lost late
          setTimeout(() => fake.onupgradeneeded?.({ oldVersion: 1 }), 50);
          setTimeout(() => { Object.defineProperty(fake, 'error', { value: new DOMException('Connection to Indexed Database server lost', 'UnknownError') }); fake.onerror?.({}); }, 6200);
          return fake;
        }
        setTimeout(() => fake.onblocked?.(), 50); return fake;        // attempt 3 would be blocked (and overrun)
      };
      const S = await import('/js/storage/db.js?lateunknown');
      const t = performance.now();
      const e = await S.getDB().then(() => null, (x) => ({ code: x.code, cn: x.cause?.name }));
      IDBFactory.prototype.open = orig;
      return { e, calls, ms: performance.now() - t };
    });
    expect(r.calls).toBe(2);
    expect(r.e.code).toBe('UNAVAILABLE');
    expect(r.ms).toBeLessThan(10500);
  });

  test('(i5) hung open, closeDB(), getDB() at once: old caller ABORT + openAborted, no error event, new connection resolves', async ({ context }) => {
    test.setTimeout(30_000);
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(async () => {
      const orig = IDBFactory.prototype.open; let calls = 0;
      IDBFactory.prototype.open = function (...a) { calls++; return calls === 1 ? {} : orig.apply(this, a); };
      const S = await import('/js/storage/db.js?concurrent');
      const events = []; S.onDbEvent((e) => events.push(e.type));
      const old = S.getDB().then(() => 'resolved', (e) => ({ code: e.code, flag: e.openAborted, causeCode: e.cause?.code }));
      S.closeDB();
      const fresh = S.getDB().then((db) => [...db.objectStoreNames].length, (e) => e.code);
      const res = { old: await old, fresh: await fresh, events: events.filter((t) => t === 'error') };
      IDBFactory.prototype.open = orig;
      return res;
    });
    expect(r.old).toMatchObject({ code: 'ABORT', flag: true, causeCode: 'OPEN_TIMEOUT' });
    expect(r.events).toEqual([]);
    expect(r.fresh).toBe(4);
  });

  test('(i6) a timeout after upgradeneeded says "upgrade did not finish" with the total time', async ({ context }) => {
    test.setTimeout(30_000);
    const { page } = await openStoragePage(context);
    const r = await page.evaluate(async () => {
      const orig = IDBFactory.prototype.open; let calls = 0;
      IDBFactory.prototype.open = function () { calls++; const f = {}; if (calls === 1) setTimeout(() => f.onupgradeneeded?.({ oldVersion: 1 }), 50); return f; };
      const S = await import('/js/storage/db.js?upgradetimeout');
      const e = await S.getDB().then(() => null, (x) => ({ code: x.code, cm: x.cause?.message }));
      IDBFactory.prototype.open = orig;
      return e;
    });
    expect(r.code).toBe('OPEN_TIMEOUT');
    expect(r.cm).toMatch(/upgrade did not finish in 10\d{3} ms/);
  });
});
