// Storage quota + persistence helpers. requestPersist() must be called from the page (not a worker).
import { setSettings } from './settings-repo.js';

/** {usage, quota, percent} in bytes, or null when unsupported. Values are approximate. */
export async function estimate() {
  try {
    if (!navigator.storage?.estimate) return null;
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    return { usage, quota, percent: quota ? Math.round((usage / quota) * 1000) / 10 : 0 };
  } catch { return null; }
}

/** true | false, or null when unsupported. */
export async function persisted() {
  try { return navigator.storage?.persisted ? await navigator.storage.persisted() : null; } catch { return null; }
}

/** Ask the browser to keep the library. Records persistAsked=true. Resolves to true | false | null (unsupported). */
export async function requestPersist() {
  let granted = null;
  try {
    if (navigator.storage?.persist) granted = (await persisted()) || (await navigator.storage.persist());
  } catch { granted = null; }
  try { await setSettings({ persistAsked: true }); } catch { /* not fatal */ }
  return granted;
}

/**
 * Storage self-test for the Repair details (plain object, never throws, ~1 s). Opens a throwaway database, writes and reads a
 * Blob, and reports each step as 'ok' or 'NAME: message'. Tells "storage disabled" from "our database is the problem".
 */
export async function probeStorage({ timeoutMs = 4000 } = {}) {
  const r = { indexedDB: 'missing', open: null, write: null, blobRead: null, estimate: null, persist: null };
  const msg = (e) => `${e?.name || 'Error'}: ${e?.message || e}`;
  let idb = null; try { idb = indexedDB; r.indexedDB = idb ? 'present' : 'missing'; } catch (e) { r.indexedDB = msg(e); }
  r.estimate = (await estimate()) ? 'ok' : 'unsupported';
  r.persist = typeof navigator !== 'undefined' && navigator.storage?.persist ? 'supported' : 'unsupported';
  if (!idb) return r;
  const NAME = 'palette-extractor-probe';
  const step = (p) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error(`no answer in ${timeoutMs} ms`), { name: 'TimeoutError' })), timeoutMs))]);
  let db;
  try {
    db = await step(new Promise((res, rej) => {
      const q = idb.open(NAME, 1);
      q.onupgradeneeded = () => q.result.createObjectStore('t', { keyPath: 'k' });
      q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error || new Error('open failed')); q.onblocked = () => {};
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
  } catch (e) { const k = r.open === null ? 'open' : r.write === null ? 'write' : 'blobRead'; r[k] = msg(e); }
  finally { try { db?.close(); idb.deleteDatabase(NAME); } catch { /* ignore */ } }
  return r;
}
