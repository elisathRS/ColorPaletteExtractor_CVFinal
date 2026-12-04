// IndexedDB connection for the palette library. Schema v1 is frozen (docs/03-indexeddb-storage.md §2).
// One shared connection per page. Plain ES module, no dependencies, no IDB types leak to callers.

export const DB_NAME = 'palette-extractor';
export const DB_VERSION = 1;
export const OPEN_TIMEOUT_MS = 10000;

/** Error with a stable `.code`: QUOTA | BLOCKED | VERSION | OPEN_TIMEOUT | UNAVAILABLE | INVALID | ABORT | UNKNOWN. */
export class StorageError extends Error {
  constructor(code, message, cause) {
    super(message);
    this.name = 'StorageError';
    this.code = code;
    if (cause) this.cause = cause;
  }
}

/** Map any thrown/DOMException value to a StorageError (idempotent). */
export function toStorageError(e) {
  if (e instanceof StorageError) return e;
  const name = e?.name || '';
  const msg = String(e?.message || '');
  if (name === 'QuotaExceededError' || e?.code === 22 || /quota/i.test(msg) || /quota/i.test(String(e?.inner?.name || ''))) {
    return new StorageError('QUOTA', 'Storage is full. Delete old palettes or export your library.', e);
  }
  if (name === 'VersionError') return new StorageError('VERSION', 'This copy of the app is older than the saved library. Reload to get the latest version.', e);
  if (name === 'SecurityError' || (name === 'InvalidStateError' && /open|private|disabled/i.test(msg))) {
    return new StorageError('UNAVAILABLE', 'Storage is not available in this browser mode (private browsing or blocked).', e);
  }
  if (!e) return new StorageError('ABORT', 'The save was cancelled before it finished.');
  if (name === 'AbortError') return new StorageError('ABORT', 'The operation was cancelled before it finished.', e);
  return new StorageError('UNKNOWN', msg || 'Storage error', e);
}

// ---- events: 'blocked' | 'versionchange' | 'closed' | 'error' | 'deleted' ----------------------------------------
const listeners = new Set();
/** Subscribe to DB events. cb({type, ...detail}). Returns an unsubscribe function. */
export function onDbEvent(cb) { listeners.add(cb); return () => listeners.delete(cb); }
function emit(type, detail = {}) {
  for (const cb of [...listeners]) { try { cb({ type, ...detail }); } catch (e) { console.error(e); } }
}

// ---- migrations: fall-through, never edit an old case --------------------------------------------------
function upgrade(db, tx, oldVersion) {
  switch (oldVersion) {
    case 0: {
      const p = db.createObjectStore('palettes', { keyPath: 'id' });
      p.createIndex('createdAt', 'createdAt');
      p.createIndex('favorite', 'favorite');                      // values 0 | 1 (booleans are not valid keys)
      p.createIndex('tags', 'tags', { multiEntry: true });
      db.createObjectStore('thumbnails', { keyPath: 'paletteId' });
      db.createObjectStore('settings', { keyPath: 'key' });
      db.createObjectStore('history', { autoIncrement: true }).createIndex('at', 'at');
    }
    // Future: add `case 1:` ONLY together with DB_VERSION = 2 (the switch falls through to every later case).
  }
  void tx;
}

// ---- shared connection ----------------------------------------------------------------------------------
let dbPromise = null;   // shared open promise
let current = null;     // live IDBDatabase
let stale = false;      // closed because another tab upgraded/deleted: page must reload

/**
 * Open the database (a new connection; most callers want getDB()).
 * Rejects: UNAVAILABLE, VERSION, BLOCKED / OPEN_TIMEOUT (after timeoutMs), UNKNOWN. Emits 'blocked' immediately.
 * `version` / `name` overrides exist for tests only.
 */
export function openDB({ name = DB_NAME, version = DB_VERSION, timeoutMs = OPEN_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined' || !indexedDB) {
      const err = new StorageError('UNAVAILABLE', 'IndexedDB is not available in this browser.');
      emit('error', { error: err });
      return reject(err);
    }
    let settled = false, blocked = false, req;
    const fail = (err) => { if (settled) return; settled = true; clearTimeout(timer); emit('error', { error: err }); reject(err); };
    const timer = setTimeout(() => {
      fail(blocked
        ? new StorageError('BLOCKED', 'Close other tabs of this app to finish updating.')
        : new StorageError('OPEN_TIMEOUT', 'The library did not open in time.'));
    }, timeoutMs);
    try { req = indexedDB.open(name, version); } catch (e) { return fail(toStorageError(e)); }
    req.onupgradeneeded = (e) => upgrade(req.result, req.transaction, e.oldVersion);
    req.onblocked = () => { blocked = true; emit('blocked'); };
    req.onerror = (e) => { e.preventDefault?.(); fail(toStorageError(req.error)); };
    req.onsuccess = () => {
      const db = req.result;
      if (settled) { db.close(); return; }                         // we already gave up: do not leak a connection
      settled = true; clearTimeout(timer);
      db.onversionchange = (ev) => {
        db.close();
        if (current === db) { current = null; dbPromise = null; stale = true; }
        emit('versionchange', { oldVersion: ev.oldVersion, newVersion: ev.newVersion });
        emit('closed', { reason: ev.newVersion === null ? 'deleted' : 'versionchange' });
      };
      db.onclose = () => {                                         // browser closed it abnormally (disk error, cleared data)
        if (current === db) { current = null; dbPromise = null; emit('closed', { reason: 'abnormal' }); }
      };
      resolve(db);
    };
  });
}

/** The one shared connection. Rejects with code VERSION if this tab was closed by another tab's upgrade. */
export function getDB() {
  if (stale) return Promise.reject(new StorageError('VERSION', 'The app was updated in another tab. Reload to keep working.'));
  if (!dbPromise) {
    dbPromise = openDB().then((db) => { current = db; return db; }, (err) => { dbPromise = null; throw err; });
  }
  return dbPromise;
}

/** Close the shared connection (it reopens on the next getDB()). */
export function closeDB() {
  if (current) { current.close(); current = null; }
  dbPromise = null;
}

/**
 * Delete the whole database (Repair screen). Closes our connection first. Rejects with BLOCKED after timeoutMs
 * if another tab keeps a connection open ('blocked' is emitted right away).
 *
 * CAVEAT: the browser cannot cancel an IDBFactory.deleteDatabase request. After the BLOCKED timeout the request stays
 * queued and WILL delete the library as soon as the other tab closes its connection. So the rejected error carries
 * `.pending = true`, and when the queued delete finally succeeds we emit onDbEvent({type:'deleted', late:true}).
 * The UI should say "The reset is still waiting; closing the other tab will erase the library." (additive: old callers ignore both.)
 */
export function deleteDatabase({ name = DB_NAME, timeoutMs = OPEN_TIMEOUT_MS } = {}) {
  closeDB();
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new StorageError('UNAVAILABLE', 'IndexedDB is not available.'));
    let blocked = false, timedOut = false;
    const req = indexedDB.deleteDatabase(name);
    const timer = setTimeout(() => {
      timedOut = true;
      const err = new StorageError('BLOCKED', 'Close other tabs of this app. The reset is still queued and will erase the library when they close.');
      err.pending = true;
      reject(err);
    }, timeoutMs);
    req.onblocked = () => { blocked = true; emit('blocked'); };
    req.onsuccess = () => {
      clearTimeout(timer); stale = false;
      if (timedOut) emit('deleted', { late: true }); else { resolve({ blockedFirst: blocked }); emit('deleted', { late: false }); }
    };
    req.onerror = () => { clearTimeout(timer); if (!timedOut) reject(toStorageError(req.error)); };
  });
}

/**
 * Run `work(tx, out)` in ONE transaction. Issue every request synchronously or from request callbacks inside `work`;
 * never await non-IDB work in it. Put the return value in `out.value`. Resolves with out.value on `complete`.
 * Rejects with a StorageError (QUOTA etc.) on abort or a synchronous throw.
 */
export async function runTx(storeNames, mode, work) {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    let tx;
    try { tx = db.transaction(storeNames, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined); }
    catch (e) { return reject(toStorageError(e)); }
    const out = { value: undefined };
    let failure = null;
    tx.oncomplete = () => resolve(out.value);
    tx.onabort = () => reject(failure || toStorageError(tx.error));
    tx.onerror = () => {};                                         // the abort handler is the single rejection path
    try { work(tx, out); }
    catch (e) { failure = toStorageError(e); try { tx.abort(); } catch { /* already finished */ } }
  });
}

/** Promise-free request helper for use inside runTx callbacks: on(req, cb). */
export function on(req, cb) { req.onsuccess = () => cb(req.result); }
