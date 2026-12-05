// Storage quota + persistence helpers. requestPersist() must be called from the page (not a worker).
import { setSettings } from './settings-repo.js';

const OPTIONAL_MS = 2500;
/** Resolve to `fallback` when `p` rejects, throws synchronously or stays silent for `ms`. Optional storage calls must never block anything. */
function optional(fn, fallback, ms = OPTIONAL_MS) {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(fallback), ms);
    try { Promise.resolve(fn()).then((v) => { clearTimeout(t); resolve(v); }, () => { clearTimeout(t); resolve(fallback); }); }
    catch { clearTimeout(t); resolve(fallback); }
  });
}

/** {usage, quota, percent} in bytes, or null when unsupported, failing or silent for 2.5 s (Safari). Approximate values. */
export async function estimate() {
  const r = await optional(() => (navigator.storage?.estimate ? navigator.storage.estimate() : null), null);
  if (!r) return null;
  const { usage = 0, quota = 0 } = r;
  return { usage, quota, percent: quota ? Math.round((usage / quota) * 1000) / 10 : 0 };
}

/** true | false, or null when unsupported, failing or silent for 2.5 s. */
export function persisted() {
  return optional(() => (navigator.storage?.persisted ? navigator.storage.persisted() : null), null);
}

/**
 * Ask the browser to keep the library (page only; never awaited by the open path). Resolves to true | false | null
 * (unsupported, rejected or silent for 8 s). Records persistAsked=true either way; a settings failure is not fatal.
 */
export async function requestPersist() {
  const granted = await optional(async () => {
    if (!navigator.storage?.persist) return null;
    return (await navigator.storage.persisted?.()) || (await navigator.storage.persist());
  }, null, 8000);   // Firefox may show a prompt, so allow longer; nothing waits on this
  try { await setSettings({ persistAsked: true }); } catch { /* not fatal */ }
  return granted;
}

/**
 * Storage self-test for the Repair details (plain object, never throws, ≤ ~15 s, usually under 1 s). Opens a throwaway database, writes and reads a
 * Blob, and reports each step as 'ok' or 'NAME: message'. Tells "storage disabled" from "our database is the problem".
 */
export async function probeStorage({ timeoutMs = 4000 } = {}) {
  const r = { indexedDB: 'missing', open: null, write: null, blobRead: null, estimate: null, persist: null };
  const msg = (e) => `${e?.name || 'Error'}: ${e?.message || e}`;
  let idb = null; try { idb = indexedDB; r.indexedDB = idb ? 'present' : 'missing'; } catch (e) { r.indexedDB = msg(e); }
  r.estimate = (await estimate()) ? 'ok' : 'unsupported or silent';
  r.persist = typeof navigator !== 'undefined' && navigator.storage?.persist ? 'supported' : 'unsupported';
  if (!idb) return r;
  const NAME = 'palette-extractor-probe';
  const timers = [];
  const step = (p) => new Promise((res, rej) => {
    const t = setTimeout(() => rej(Object.assign(new Error(`no answer in ${timeoutMs} ms`), { name: 'TimeoutError' })), timeoutMs);
    timers.push(t);
    p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); });
  });
  let abandoned = false;   // set once the open step timed out: a late connection must be closed, not leaked
  let db;
  try {
    db = await step(new Promise((res, rej) => {
      const q = idb.open(NAME, 1);
      q.onupgradeneeded = () => q.result.createObjectStore('t', { keyPath: 'k' });
      q.onsuccess = () => { if (abandoned) { q.result.close(); return; } res(q.result); }; q.onerror = () => rej(q.error || new Error('open failed')); q.onblocked = () => {};
    }));
    r.open = 'ok';
    await step(new Promise((res, rej) => {
      const tx = db.transaction('t', 'readwrite'); tx.objectStore('t').put({ k: 1, blob: new Blob(['x'], { type: 'text/plain' }) });
      tx.oncomplete = res; tx.onerror = tx.onabort = () => rej(tx.error || new Error('write aborted'));
    }));
    r.write = 'ok';
    await step(new Promise((res, rej) => {
      const q = db.transaction('t').objectStore('t').get(1);
      q.onsuccess = () => (q.result?.blob?.size === 1 ? res() : rej(new Error('blob came back empty'))); q.onerror = () => rej(q.error);
    }));
    r.blobRead = 'ok';
  } catch (e) { if (r.open === null) abandoned = true; const k = r.open === null ? 'open' : r.write === null ? 'write' : 'blobRead'; r[k] = msg(e); }
  finally { timers.forEach(clearTimeout); try { db?.close(); idb.deleteDatabase(NAME); } catch { /* ignore */ } }
  return r;
}
