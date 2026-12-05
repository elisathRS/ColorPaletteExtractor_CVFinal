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
    // Every failure path carries a raw cause ({name, message}) for the Repair details list. Synthetic when the
    // platform gave us nothing (e.g. an abort with tx.error === null); `synthetic: true` marks those.
    this.cause = cause || Object.assign(new Error(message), { name: code, synthetic: true });
  }
}

/** A DOMException-like {name, message} for failures the platform reported without an error object. */
const rawCause = (name, message) => Object.assign(new Error(message), { name });

/** Wrap anything thrown (Error, DOMException, string, undefined) into something with .name and .message. */
function asCause(e) {
  if (e && typeof e === 'object' && ('name' in e || 'message' in e)) return e;
  return rawCause('Error', String(e ?? 'unknown error'));
}

/** Map any thrown/DOMException value to a StorageError (idempotent). `phase: 'open'` widens the "storage unavailable" mapping. */
export function toStorageError(e, { phase = '' } = {}) {
  if (e instanceof StorageError) return e;
  if (!e) return new StorageError('ABORT', 'The save was cancelled before it finished.');
  const cause = asCause(e);
  const name = cause.name || '';
  const msg = String(cause.message || '');
  if (name === 'QuotaExceededError' || e?.code === 22 || /quota/i.test(msg) || /quota/i.test(String(e?.inner?.name || ''))) {
    return new StorageError('QUOTA', 'Storage is full. Delete old palettes or export your library.', cause);
  }
  if (name === 'VersionError') return new StorageError('VERSION', 'This copy of the app is older than the saved library. Reload to get the latest version.', cause);
  // Storage disabled or unreachable: Safari "Block all cookies"/Lockdown (SecurityError), WebKit's lost IDB server
  // (UnknownError "Connection to Indexed Database server lost"), Firefox private mode (InvalidStateError "mutation").
  if (name === 'SecurityError' || name === 'NotAllowedError' || name === 'NotSupportedError'
    || (name === 'InvalidStateError' && (phase === 'open' || /open|private|disabled|mutation|not allow/i.test(msg)))
    || (name === 'UnknownError' && (phase === 'open' || /indexed ?database|connection|server|lost|backing store/i.test(msg)))) {
    return new StorageError('UNAVAILABLE', 'Storage is not available in this browser mode (private browsing or blocked).', cause);
  }
  if (name === 'AbortError') return new StorageError('ABORT', 'The operation was cancelled before it finished.', cause);
  return new StorageError('UNKNOWN', msg || 'Storage error', cause);
}

// ---- open trace: a short log of what indexedDB.open did, for Repair -> Copy details (no personal data) ----------
const trace = [];
const t0page = typeof performance !== 'undefined' ? performance.now() : 0;
function note(msg) {
  try { trace.push(`+${Math.round(performance.now() - t0page)}ms ${msg}`); if (trace.length > 40) trace.shift(); } catch { /* ignore */ }
}
/** Lines like "+12ms open#1 called", newest last. Plain strings. */
export function getOpenTrace() { return [...trace]; }
function pageContext() {
  try { return `secure=${window.isSecureContext} framed=${window.top !== window.self} ready=${document.readyState} visible=${document.visibilityState}`; } catch (e) { return `context unreadable (${e?.name})`; }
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
let gen = 0;            // open generation: closeDB()/deleteDatabase() bump it so a late open does not become `current`
let stale = false;      // closed because another tab upgraded/deleted: page must reload

/**
 * Open the database (a new connection; most callers want getDB()).
 * Rejects: UNAVAILABLE, VERSION, BLOCKED / OPEN_TIMEOUT (after timeoutMs), UNKNOWN. Emits 'blocked' immediately.
 * `version` / `name` overrides exist for tests only.
 */
export function openDB({ name = DB_NAME, version = DB_VERSION, timeoutMs = OPEN_TIMEOUT_MS, softMs = 0, quiet = false, attempt = 1, startedAt = 0 } = {}) {
  return new Promise((resolve, reject) => {
    let idb, idbErr = null;
    try { idb = typeof indexedDB === 'undefined' ? null : indexedDB; } catch (e) { idb = null; idbErr = e; }   // touching `indexedDB` can itself throw SecurityError
    let settled = false, blocked = false, sawEvent = false, req, timer = 0, soft = 0;
    const fail = (err) => { if (settled) return; settled = true; clearTimeout(timer); clearTimeout(soft); if (!quiet) emit('error', { error: err }); reject(err); };
    if (idbErr) return fail(toStorageError(idbErr, { phase: 'open' }));   // keep the real error (e.g. SecurityError)
    if (!idb) return fail(new StorageError('UNAVAILABLE', 'IndexedDB is not available in this browser.', rawCause('NotSupportedError', 'indexedDB is undefined or blocked')));
    note(`open#${attempt} start ${pageContext()}`);
    timer = setTimeout(() => {
      note(`open#${attempt} hard timeout ${timeoutMs}ms blocked=${blocked}`);
      const total = Date.now() - (startedAt || (Date.now() - timeoutMs));   // computed now, when the timer fires
      const where = attempt > 1 ? `after ${attempt} attempts (total ${total} ms)` : `in ${total} ms`;
      fail(blocked
        ? new StorageError('BLOCKED', 'Close other tabs of this app to finish updating.', rawCause('BlockedError', 'indexedDB.open was blocked by another connection'))
        : new StorageError('OPEN_TIMEOUT', 'The library did not open in time.', rawCause('TimeoutError', sawEvent
          ? `indexedDB.open upgrade did not finish ${where}`
          : `indexedDB.open fired no event ${where}`)));
    }, timeoutMs);
    // Soft timeout: a first open that never answers (seen in WebKit) is abandoned early so getDB() can try once more.
    soft = softMs > 0 ? setTimeout(() => {
      if (blocked || sawEvent) return;   // blocked or upgrading is progress, not silence
      note(`open#${attempt} silent for ${softMs}ms, abandoned`);
      const err = new StorageError('OPEN_TIMEOUT', 'The library did not open in time.', rawCause('TimeoutError', `indexedDB.open fired no event in ${softMs} ms`));
      err.soft = true; fail(err);
    }, softMs) : 0;
    try { req = idb.open(name, version); } catch (e) { return fail(toStorageError(e, { phase: 'open' })); }
    req.onupgradeneeded = (e) => { sawEvent = true; note(`open#${attempt} upgradeneeded from v${e.oldVersion}`); upgrade(req.result, req.transaction, e.oldVersion); };
    req.onblocked = () => {
      if (settled) return;                                         // late event from an abandoned attempt
      note(`open#${attempt} blocked`); blocked = true; sawEvent = true; emit('blocked');
    };
    req.onerror = (e) => {
      e?.preventDefault?.();
      let err = null; try { err = req.error || e?.target?.error || null; } catch { /* ignore */ }
      note(`open#${attempt} error ${err?.name || 'none'}: ${String(err?.message || '').slice(0, 120)}`);
      fail(toStorageError(err || rawCause('UnknownError', 'indexedDB.open failed without an error object'), { phase: 'open' }));
    };
    req.onsuccess = () => {
      const db = req.result;
      note(`open#${attempt} success${settled ? ' (late, closed)' : ''} stores=${[...db.objectStoreNames].length} v${db.version}`);
      if (settled) { db.close(); return; }                         // we already gave up: do not leak a connection
      const missing = REQUIRED_STORES.filter((s) => !db.objectStoreNames.contains(s));
      if (missing.length && version === DB_VERSION && name === DB_NAME) {   // v1 file without our stores (older/partial copy): say so, offer Repair -> Reset
        db.close();
        return fail(new StorageError('UNKNOWN', `The saved library is incomplete (missing: ${missing.join(', ')}). Reset the library in Repair.`,
          rawCause('NotFoundError', `object stores missing: ${missing.join(', ')}`)));
      }
      settled = true; clearTimeout(timer); clearTimeout(soft);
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

const REQUIRED_STORES = ['palettes', 'thumbnails', 'settings', 'history'];
const SOFT_TRY_MS = 3000;       // an attempt that is silent this long is abandoned (two such attempts, then one with the rest of the budget)
const RETRY_DELAY_MS = 250;
const MIN_LAST_MS = 3000;

/** ABORT for a generation change (closeDB()/deleteDatabase() ran while this open was in flight). `openAborted` is the stable flag for callers. */
function abortedOpen(cause) {
  const e = new StorageError('ABORT', 'The library was closed while it was opening.', cause || undefined);
  e.openAborted = true;
  return e;
}

/**
 * Up to three attempts inside the OPEN_TIMEOUT_MS budget. An attempt is repeated only for a silent hang (soft timeout) or
 * WebKit's "connection lost" (UnknownError), and only while at least MIN_LAST_MS of the budget is left (otherwise the last
 * error is rethrown, so the whole open ends by 10 s). Every attempt is quiet: getDB() emits 'error' once. When the
 * generation `g` changed (closeDB() ran) the caller gets ABORT with `openAborted = true` and the original error as `.cause`.
 */
async function openWithRetry(g) {
  const t0 = Date.now();
  const left = () => OPEN_TIMEOUT_MS - (Date.now() - t0);
  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (g !== gen) throw abortedOpen(lastErr);
    if (attempt > 1 && left() < MIN_LAST_MS) throw lastErr;
    const last = attempt === 3;
    try { return await openDB({ timeoutMs: Math.max(1, left()), softMs: last ? 0 : SOFT_TRY_MS, quiet: true, attempt, startedAt: t0 }); }
    catch (err) {
      lastErr = err;
      if (g !== gen) throw abortedOpen(err);
      const retry = err.soft || (err.code === 'UNAVAILABLE' && err.cause?.name === 'UnknownError');
      if (!retry || last) throw err;
    }
    await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
  }
}

/** The one shared connection. Rejects with code VERSION if this tab was closed by another tab's upgrade. */
export function getDB() {
  if (stale) return Promise.reject(new StorageError('VERSION', 'The app was updated in another tab. Reload to keep working.'));
  if (!dbPromise) {
    const g = gen;
    dbPromise = openWithRetry(g).then((db) => {
      if (g !== gen) { db.close(); throw abortedOpen(); }
      current = db; return db;
    }, (err) => {
      if (g === gen) { dbPromise = null; emit('error', { error: err }); }   // a stale generation never emits
      throw err;
    });
  }
  return dbPromise;
}

/** Close the shared connection (it reopens on the next getDB()). */
export function closeDB() {
  gen++;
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
    let blocked = false, timedOut = false, req;
    try { req = indexedDB.deleteDatabase(name); } catch (e) { return reject(toStorageError(e, { phase: 'open' })); }   // also covers `indexedDB` undefined (ReferenceError)
    const timer = setTimeout(() => {
      timedOut = true;
      const err = new StorageError('BLOCKED', 'Close other tabs of this app. The reset is still queued and will erase the library when they close.', rawCause('BlockedError', 'indexedDB.deleteDatabase was blocked'));
      err.pending = true;
      reject(err);
    }, timeoutMs);
    req.onblocked = () => { blocked = true; emit('blocked'); };
    req.onsuccess = () => {
      clearTimeout(timer); stale = false;
      if (timedOut) emit('deleted', { late: true }); else { resolve({ blockedFirst: blocked }); emit('deleted', { late: false }); }
    };
    req.onerror = () => { clearTimeout(timer); if (!timedOut) reject(toStorageError(req.error || rawCause('UnknownError', 'deleteDatabase failed without an error object'))); };
  });
}

/**
 * Run `work(tx, out)` in ONE transaction. Issue every request synchronously or from request callbacks inside `work`;
 * never await non-IDB work in it. Put the return value in `out.value`. Resolves with out.value on `complete`.
 * Rejects with a StorageError (QUOTA etc.) on abort or a synchronous throw.
 */
export async function runTx(storeNames, mode, work) {
  const db = await getDB();
  const op = `${[].concat(storeNames).join('+')}:${mode}`;
  const tag = (err) => { if (err && !err.op) err.op = op; return err; };   // which transaction failed, for Repair details
  return new Promise((resolve, reject) => {
    let tx;
    try {
      try { tx = mode === 'readwrite' ? db.transaction(storeNames, mode, { durability: 'strict' }) : db.transaction(storeNames, mode); }
      catch (e) { if (e?.name === 'TypeError') tx = db.transaction(storeNames, mode); else throw e; }   // engines that reject the options bag
    } catch (e) { return reject(tag(toStorageError(e))); }
    const out = { value: undefined };
    let failure = null;
    tx.oncomplete = () => resolve(out.value);
    tx.onabort = () => reject(tag(failure || toStorageError(tx.error)));
    tx.onerror = () => {};                                         // the abort handler is the single rejection path
    try { work(tx, out); }
    catch (e) { failure = toStorageError(e); try { tx.abort(); } catch { /* already finished */ } }
  });
}

/** Promise-free request helper for use inside runTx callbacks: on(req, cb). */
export function on(req, cb) { req.onsuccess = () => cb(req.result); }
