# 03 · IndexedDB: storing palettes, settings and history

> Scope: a schema for the palette library, versioning/upgrades, transactions, and storage limits.
> Data must survive a page refresh. IndexedDB is per-origin, persistent, and available in
> both the page and workers.

## 1. Key facts (MDN *IndexedDB API*, *Using IndexedDB*, *Basic terminology*)

- **Opening & versions.** `indexedDB.open(name, version)`. If the DB doesn't exist, or the version
  is higher than the stored one, `onupgradeneeded` fires. It is "**the only place where you can
  alter the structure of the database**" (create/delete object stores and indexes). Versions are
  integers: "2.1 and 2.4 are both rounded to 2. Attempting to upgrade between numbers that round to
  the same integer will not fire an onupgradeneeded event."
- **Object stores & keys.** A store has an optional **key path** (in-line keys) and/or **key generator**
  (`autoIncrement`). "If the object store has a key path, it is using in-line keys; otherwise, it is
  using out-of-line keys." A key path is a JS identifier, dotted path, or array of them, without spaces.
  "Generators are not shared between stores."
- **Values** can be anything structured-cloneable: booleans, numbers, strings, dates, objects, arrays,
  typed arrays, **Blobs/Files**. Functions, DOM nodes and class instances with methods can't be stored.
- **Transactions** have three modes: `readonly`, `readwrite`, `versionchange`. "By default, where no mode
  is specified, transactions open in readonly mode." "You can concurrently run multiple readonly
  transactions with overlapping scopes, but you can have only one readwrite transaction for an object
  store." Scope transactions to the stores you need.
- **Auto-commit / lifetime.** "Transactions are tied very closely to the event loop. If you make a
  transaction and return to the event loop without using it then the transaction will become inactive.
  **The only way to keep the transaction active is to make a request on it.**"
  → Don't `await fetch()`, `await worker result`, `await setTimeout` etc. *inside* a transaction. Do the
  slow work first, then open the transaction and issue all requests. Otherwise you get
  `TransactionInactiveError`.
- **Durability.** `complete` may fire after the OS was told to write but before a disk flush. That is
  fine for this app.
- **Reading many**: `store.getAll()`, `index.getAll(range, count)`, or cursors
  (`openCursor()` → `cursor.continue()`; result is `undefined` at the end). Use cursors with
  direction `'prev'` on a `createdAt` index to list "newest first" and page through a large library.
- **Same-origin.** The database belongs to the origin (scheme + host + port). A Netlify deploy-preview
  URL and the production domain are **different origins with separate libraries**.

## 2. Schema for the Color Palette Extractor

Database **`palette-extractor`**, current version **1**.

| Store | Key | Indexes | Purpose |
|---|---|---|---|
| `palettes` | keyPath `id` (UUID string from `crypto.randomUUID()`) | `createdAt`; `favorite`; `tags` (`multiEntry: true`) | The library |
| `thumbnails` | keyPath `paletteId` | – | Small JPEG/WebP `Blob` preview (≈ 20–60 KB). Kept separate so listing palettes stays fast |
| `settings` | keyPath `key` | – | `{ key: 'k', value: 6 }`, `colorSpace`, `maxSide`, `attempts`, `theme`, `persistAsked` … |
| `history` | `autoIncrement: true` (out-of-line) | `at` | Event log: `{ at, type: 'save'|'rename'|'delete'|'restore'|'export'|'import', paletteId }` |

Palette record (store plain data only; no class instances, no `cv.Mat`, no typed-array views into the Wasm heap):

```js
{
  id: 'b1f0…',                       // UUID
  schema: 1,                         // record format version (independent of DB version)
  name: 'Sunset at the pier',
  createdAt: 1764815400000,          // Date.now(); index for sorting
  updatedAt: 1764815400000,
  source: { kind: 'upload' | 'webcam', fileName: 'IMG_2041.jpg', width: 4032, height: 3024 },
  params: { k: 6, colorSpace: 'lab', maxSide: 200, attempts: 3, opencv: '4.13.0' },
  colors: [                          // sorted by share, dominant first
    { rgb: [231, 111, 81], hex: '#E76F51', share: 0.31 },
    { rgb: [ 38,  70, 83], hex: '#264653', share: 0.22 },
    // …
  ],
  compactness: 123456.7,
  favorite: 0,                       // 0 | 1 — NOT true/false: booleans are not valid IndexedDB keys, so they never appear in the index
  tags: ['warm', 'beach']
}
```

**`favorite` is `0 | 1`.** Booleans are not valid IndexedDB keys, so records with `true/false` are stored but silently left out of the
`favorite` index (`index('favorite').count()` = 0). Verified in `knowledge/indexeddb-expert/examples/01-open-migrate-save-list`.

Store both `rgb` and `hex`. HEX is derived, but storing it makes export and search trivial, and it is tiny.

## 3. Open + upgrade code (with version migrations)

```js
const DB_NAME = 'palette-extractor';
const DB_VERSION = 1;

export function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (event) => {
      const db = req.result;
      const tx = req.transaction;                 // the versionchange transaction
      // Fall-through migrations: each step upgrades from the previous version.
      switch (event.oldVersion) {
        case 0: {
          const p = db.createObjectStore('palettes', { keyPath: 'id' });
          p.createIndex('createdAt', 'createdAt');
          p.createIndex('favorite', 'favorite');
          p.createIndex('tags', 'tags', { multiEntry: true });
          db.createObjectStore('thumbnails', { keyPath: 'paletteId' });
          db.createObjectStore('settings', { keyPath: 'key' });
          const h = db.createObjectStore('history', { autoIncrement: true });
          h.createIndex('at', 'at');
        }
        // case 1: { tx.objectStore('palettes').createIndex('name', 'name'); }   // future v2
        // case 2: { /* migrate records with a cursor on tx.objectStore(...) */ } // future v3
      }
      // Caveat: a fall-through switch runs EVERY later case. Add `case N` only in the same change that bumps DB_VERSION to N+1,
      // or use the bounded form: for (let v = oldVersion; v < newVersion; v++) MIGRATIONS[v](db, tx);
      // (verified: knowledge/indexeddb-expert/examples/02-two-tabs-blocked-versionchange)
    };

    req.onblocked = () => {
      // Another tab still has an older connection open and has not closed it.
      // Show UI: "Close other tabs of this app to finish updating." Do NOT spin forever.
      window.dispatchEvent(new CustomEvent('db-blocked'));
    };

    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {               // a newer tab wants to upgrade: let it
        db.close();
        window.dispatchEvent(new CustomEvent('db-outdated')); // "A new version is ready, please reload"
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error);       // e.g. VersionError if this code is older than the DB
  });
}
```

From MDN, on version changes while the app is open in another tab: "When you call open() with a
greater version than the actual version of the database, all other open databases must explicitly
acknowledge the request before you can start making changes to the database (an `onblocked` event is
fired until they are closed or reloaded)." … "Make sure to add a handler to be notified if another
page requests a version change. We must close the database … **If you don't do this then the upgrade
won't happen until the user closes the tab.**" Also handle **`VersionError`**: an old cached copy of the
app opening a DB that a newer deploy already upgraded.

## 4. Transaction helpers

```js
const tx = (db, stores, mode = 'readonly') => db.transaction(stores, mode);
const done = (t) => new Promise((res, rej) => {
  t.oncomplete = () => res();
  t.onabort = () => rej(t.error || new DOMException('Aborted', 'AbortError'));
  t.onerror = () => rej(t.error);
});
const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

// Save palette + thumbnail + history atomically (all or nothing)
export async function savePalette(db, palette, thumbBlob) {
  // thumbnail Blob must already exist BEFORE opening the transaction (no awaits of non-IDB work inside)
  const t = tx(db, ['palettes', 'thumbnails', 'history'], 'readwrite');
  t.objectStore('palettes').put(palette);
  if (thumbBlob) t.objectStore('thumbnails').put({ paletteId: palette.id, blob: thumbBlob });
  t.objectStore('history').add({ at: Date.now(), type: 'extract', paletteId: palette.id });
  return done(t);
}

export async function listPalettes(db, limit = 50) {
  const idx = tx(db, ['palettes']).objectStore('palettes').index('createdAt');
  const out = [];
  return new Promise((res, rej) => {
    const r = idx.openCursor(null, 'prev');      // newest first
    r.onsuccess = () => { const c = r.result; if (c && out.length < limit) { out.push(c.value); c.continue(); } else res(out); };
    r.onerror = () => rej(r.error);
  });
}

export async function deletePalette(db, id) {
  const t = tx(db, ['palettes', 'thumbnails', 'history'], 'readwrite');
  t.objectStore('palettes').delete(id);
  t.objectStore('thumbnails').delete(id);
  t.objectStore('history').add({ at: Date.now(), type: 'delete', paletteId: id });
  return done(t);
}

export const getSetting = async (db, key, fallback) =>
  (await reqP(tx(db, ['settings']).objectStore('settings').get(key)))?.value ?? fallback;
export const setSetting = (db, key, value) => {
  const t = tx(db, ['settings'], 'readwrite'); t.objectStore('settings').put({ key, value }); return done(t);
};
```

Notes:
- Use **one connection per page**, opened at startup and reused. Don't open/close per operation.
- Use `put` for upserts and `add` when a duplicate key must fail (`ConstraintError`).
- Keep the **history** store bounded (e.g. trim to the last 500 entries with a cursor on `at`).
- An **export/import JSON** feature (palettes without thumbnails) is cheap insurance against
  "Clear site data" and eviction.

## 5. Storage limits, persistence and eviction (MDN *Storage quotas and eviction criteria*)

- Quotas apply **per origin**. Data is **best-effort** by default. It persists "as long as the origin is
  below its quota, the device has enough storage space, and the user doesn't choose to delete the
  data". **Persistent** data "is only evicted … if the user chooses to".
- **Chrome/Chromium**: "an origin can store up to **60% of the total disk size** in both persistent and
  best-effort modes." Firefox: best-effort is the smaller of 10% of disk or 10 GiB (group limit);
  persistent is up to 50%. Safari (macOS 14 / iOS 17+): ~60% for browser apps.
- **Eviction** happens under storage pressure, with LRU order across origins (persistent origins are
  skipped), or when total browser storage exceeds its cap (Chrome uses at most 80% of the disk).
  Safari also evicts proactively for origins that aren't used regularly.
- **Private/Incognito**: different quotas apply, and data is usually deleted when the session ends.
  Tell users their library will not survive Incognito.
- Check usage: `const { usage, quota } = await navigator.storage.estimate();` The values are
  approximate ("between compression, deduplication, and obfuscation … they will be imprecise").
- Request persistence (page only, HTTPS only; Chrome decides silently based on engagement):

  ```js
  if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
    const granted = await navigator.storage.persist();   // true/false
    await setSetting(db, 'persistGranted', granted);
  }
  ```

- **Quota errors**: a write over quota fails with `QuotaExceededError`, which surfaces as the
  transaction's `abort`. Catch it in `done(t)`, then show "Storage full – delete old palettes or
  export your library", plus the `estimate()` numbers.
- Size budgeting: a palette record is < 2 KB. A thumbnail Blob is ~20–60 KB. **Never store the original
  photo** (multi-MB) unless the user explicitly opts in. With thumbnails, 1,000 palettes ≈ 50 MB,
  which is well inside quota.

## 6. Debugging in Chrome

Application panel → IndexedDB → `palette-extractor` (shows origin and version) → click a store to see
entries. The view does **not** live-update, so click **Refresh**. Details and the delete/clear steps are in
[05-troubleshooting-hangs-devtools.md](05-troubleshooting-hangs-devtools.md).

## 7. Implementation (`public/js/storage/`)

Barrel `index.js` re-exports everything. Plain objects and Promises only. Failures reject with `StorageError` (`.code`):
`QUOTA`, `BLOCKED`, `VERSION`, `OPEN_TIMEOUT`, `UNAVAILABLE`, `INVALID`, `ABORT`, `UNKNOWN`.

- `db.js`: `openDB({version,timeoutMs})` (10 s timeout; fall-through `upgrade()`), shared `getDB()`, `closeDB()`, `deleteDatabase()`,
  `runTx(stores, mode, work)` (resolves on `complete`, a synchronous throw aborts the tx), `onDbEvent(cb)` with events
  `blocked`, `versionchange`, `closed`, `error`, `deleted` (`{late}`). After `versionchange` the connection is closed and every later call rejects `VERSION` until reload.
  **`deleteDatabase()` caveat:** a delete request cannot be cancelled. If another tab blocks it, the call rejects `BLOCKED` after the timeout with
  `err.pending = true`, but the request stays queued and **erases the library later, when the other tab closes**. When that happens
  `onDbEvent` emits `{type:'deleted', late:true}` (`late:false` for a normal, in-time delete). The UI must tell the user the reset is still pending.
- `palettes-repo.js`: `savePalette`, `getPalette`, `getThumbnail`, `listPalettes`, `countPalettes`, `renamePalette`, `setFavorite`, `deletePalette`, `restorePalette`.
  Save fills `id`, `schema:1`, `favorite:0`, `tags:[]`, timestamps, validates `name` and `colors[{rgb,hex,share}]`.
- `settings-repo.js`: `SETTINGS_DEFAULTS` (one const), `getSettings`, `getSetting`, `setSettings`, `setSetting`.
- `history-repo.js`: `addHistory`, `listHistory`, `trimHistory`, `countHistory`; `HISTORY_MAX = 500`. The save transaction trims inside itself.
  History types used: `save`, `rename`, `delete`, `restore`, `export`, `import` (the `type` value is free text, not part of the frozen schema).
- `quota.js`: `estimate()`, `persisted()`, `requestPersist()` (page only; sets `persistAsked`).
- `export-import.js`: `exportLibrary()`, `exportToBlob()`, `importLibrary(json, {mode:'merge'|'replace'})` -> `{imported, skipped, total, existing}`, `resetLibrary({deleteDb, keepSettings})`.
  `existing` = valid records whose id was already stored before the import (`getKey` requests queued first in the same readwrite tx, so
  they see the pre-import state; also in `replace` mode). Additive: `imported`/`skipped`/`total` unchanged; new records = `imported - existing`.

Tested in Chromium (Playwright): reload persistence, one readwrite tx per save, favorite index count, export/import round trip, two-tab bump,
`VersionError`, blocked timeout, quota mapping via a stubbed `put` that throws `QuotaExceededError`.
**Verified (real quota abort):** CDP `Storage.overrideQuotaForOrigin` with 1 MiB on the page origin, then saving a palette with a 2 MB random Blob
thumbnail rejects `StorageError{code:'QUOTA'}` (cause `QuotaExceededError`); the palette count stays 0 (nothing half-saved); after removing the override
the same save succeeds. Test: `tests/e2e/storage.spec.cjs`. (Earlier note: a 1-byte override did not stop a 3 MB save; use a realistic 1 MiB limit and an incompressible Blob.)

### 7.1 Safari / WebKit hardening (schema v1 and the error codes are unchanged)
Safari could not be run here (no WebKit installed), so the items below are **inferred from documented WebKit behavior and covered by Chromium
tests that simulate the failure**, not verified in Safari. Bug report: banner "The library can't open" (status `failed`) in a normal macOS Safari window, Try again does not help.
- **Every `StorageError` has `.cause` with `.name` and `.message`** (the raw DOMException/Error). When the platform gives no error object
  (`req.error === null`, `tx.error === null`, timeouts, `indexedDB` undefined) the cause is a synthetic `Error` (`name` = `TimeoutError`, `NotSupportedError`,
  `UnknownError`, ... or the code; `cause.synthetic === true` for the fallback). Transaction failures also carry `err.op` (e.g. `settings:readonly`).
- **Hung first open:** the total open budget is 10 s (`OPEN_TIMEOUT_MS`), counted from the first attempt. `getDB()` makes up to three attempts. Attempts 1 and 2 are abandoned after 3 s of silence (250 ms pause between them); attempt 3 gets the remaining time and only runs when at least 3 s are left (otherwise the last error is rethrown, so the open still ends by 10 s even after a late `UnknownError`). Every attempt's hard timeout is `OPEN_TIMEOUT_MS - elapsed`, so a `blocked` attempt always ends with BLOCKED by 10 s (before the controller's 12 s wrapper). An attempt that has seen `blocked` or `upgradeneeded` is not silent and is never abandoned early. A slow (>3 s) first open or upgrade is abandoned and retried harmlessly: the abandoned request closes its own connection if it succeeds later, a late `blocked` from it is ignored, and an upgrade it started is simply finished. The final timeout cause reads "no event after N attempts (total N ms)". `closeDB()` and `deleteDatabase()` bump an open-generation token: a `getDB()` that resolves afterwards closes its connection and rejects with ABORT instead of becoming the shared connection.
  WebKit's "connection to the IDB server lost" (`UnknownError`) is retried the same way. A late success of the abandoned request closes its own connection.
  **Generations:** `closeDB()` / `deleteDatabase()` bump a generation counter. A `getDB()` started before the bump ends with `ABORT` and `err.openAborted === true` (stable flag; the original error is `err.cause`) whether its open succeeds late (the connection is closed), fails or times out. A stale generation never emits the `'error'` event; every attempt runs quiet and `getDB()` emits `'error'` once, only for the current generation. Timeout causes say "upgrade did not finish" when `upgradeneeded` fired without `blocked`, and report the total elapsed time at the moment the timer fires.
  A request that stays queued in the browser also blocks the retry (the page then needs a reload); that case ends as `OPEN_TIMEOUT`.
- **Storage disabled** (`SecurityError`, `NotAllowedError`, `NotSupportedError`, `InvalidStateError` / `UnknownError` while opening) maps to `UNAVAILABLE`.
  Touching `indexedDB` is wrapped in `try`, so a throwing getter cannot escape as an uncaught error.
- **Incomplete v1 file:** if the open succeeds but a required store is missing, the open rejects (`UNKNOWN`, cause `NotFoundError`, "missing: ...") instead of failing later on every read. Fix: Repair -> Reset library.
- `getSettings()` returns the defaults if the settings read fails or takes longer than 6 s; only `VERSION` still rejects. `getLastSettingsError()` returns `{name,message}` of the swallowed failure (or `null`) for Repair.
- `db.transaction(..., {durability:'strict'})` falls back to the two-argument form if an engine throws `TypeError` on the options bag.
- `palettes-repo.js` no longer needs `crypto.randomUUID()` (Safari 15.4+): it falls back to `getRandomValues`.
- `probeStorage()` (`quota.js`) writes and reads a Blob in a throwaway database and reports each step (`indexedDB`, `open`, `write`, `blobRead`, `estimate`, `persist`) for the Repair details.
- Tests: `tests/e2e/storage-safari-fallbacks.spec.cjs`.

#### ITP ("Prevent cross-site tracking") note
Report: the library opens with ITP off and fails with ITP on (macOS Safari, normal window, `https://colorpaleextractor.netlify.app`). No WebKit here, so **nothing below is verified in Safari**.
- **Audit of our code (verified by reading it):** before and during `indexedDB.open` the app calls nothing optional: no `persist()`, `persisted()`, `estimate()`, `indexedDB.databases()`, `localStorage`, cookies, `requestStorageAccess`, service worker or iframe. `persist()` runs only after a successful save; `estimate()` only on a quota error and in Repair. The durability option is used only on readwrite transactions, never in the open. The page is first-party, so the ITP rules for third-party storage partitioning do not apply to our own code.
- **What the changes do:** `estimate()`, `persisted()` and `requestPersist()` (`quota.js`) now each have their own timeout (2.5 s, `persist()` 8 s) and resolve `null` on reject, throw or silence, so a hanging Safari promise cannot freeze Repair or skip `persistAsked`. `getDB()` now makes up to three attempts inside the same 10 s budget (3 s, 3 s, then the rest if at least 3 s remain). Tests `(h1)`-`(h4)` stub each API to hang or reject in Chromium.
- **Open trace:** `getOpenTrace()` (db.js) returns lines like `+12ms open#1 start secure=true framed=false ready=complete visible=visible`, then `upgradeneeded` / `blocked` / `error <name>: <message>` / `silent for 3000ms, abandoned` / `success ... stores=4 v1`. It holds no personal data. The UI should add it to Repair -> Copy details.
- **Likely cause, unverified (ranked):** (1) a WebKit-side IndexedDB failure or hang that only appears with ITP on (the IDB server connection is lost or silent; WebKit has a history of silent first opens and "Connection to Indexed Database server lost", which our retry already covers). (2) Something other than our code in the page interferes, such as the Netlify free-tier badge script `/.netlify/scripts/hud` (an `about:srcdoc` iframe); Harbor checks this. (3) ITP's script-writable-storage cap deleting data and leaving a partial v1 file (the "incomplete library" error); unlikely because unticking the setting fixes it at once. (4) Our own optional calls: ruled out by the audit above.
- **If still uncertain, ask the owner (Safari Web Inspector, Develop menu -> the page):** in the Console run `await import('/js/storage/db.js').then(m => m.getOpenTrace())` after a failed load (or read Repair -> Copy details: code, cause name and message). Console tab: look for `library open failed` and the error name. Also try `indexedDB.open('x',1).onerror = e => console.log(e.target.error)` and `await navigator.storage.estimate()`. Storage tab: is `palette-extractor` listed, and with how many object stores? Network tab: is `/.netlify/scripts/hud` loaded, and are any requests blocked? Compare with the badge script blocked (content blocker) and ITP on.

## Sources

- MDN: *IndexedDB API*, *Using IndexedDB*, *IndexedDB key characteristics and basic terminology*,
  `IDBOpenDBRequest: blocked event`, `IDBDatabase: versionchange event`,
  *Storage quotas and eviction criteria*, `StorageManager.estimate()`, `StorageManager.persist()`.
- Chrome DevTools: *View and change IndexedDB data*.
