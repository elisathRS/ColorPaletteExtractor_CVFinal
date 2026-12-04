// Event log in the `history` store (out-of-line autoIncrement keys, index `at`). Bounded to HISTORY_MAX entries.
import { runTx } from './db.js';

export const HISTORY_MAX = 500;

/** Inside an existing readwrite tx that includes `history`: add an event and trim to `max`. */
export function addHistoryInTx(tx, type, paletteId = null, max = HISTORY_MAX) {
  const store = tx.objectStore('history');
  store.add({ at: Date.now(), type, paletteId });
  const c = store.count();
  c.onsuccess = () => {
    let extra = c.result - max;
    if (extra <= 0) return;
    const cur = store.index('at').openKeyCursor();                 // oldest first; key cursor gives the primary key
    cur.onsuccess = () => {
      const cursor = cur.result;
      if (cursor && extra-- > 0) { store.delete(cursor.primaryKey); cursor.continue(); }
    };
  };
}

export function addHistory(type, paletteId = null) {
  return runTx(['history'], 'readwrite', (tx) => addHistoryInTx(tx, type, paletteId));
}

/** Newest first. Returns [{at,type,paletteId}]. */
export function listHistory({ limit = 100 } = {}) {
  return runTx(['history'], 'readonly', (tx, out) => {
    out.value = [];
    const req = tx.objectStore('history').index('at').openCursor(null, 'prev');
    req.onsuccess = () => {
      const c = req.result;
      if (c && out.value.length < limit) { out.value.push({ ...c.value }); c.continue(); }
    };
  });
}

export function trimHistory(max = HISTORY_MAX) {
  return runTx(['history'], 'readwrite', (tx, out) => {
    const store = tx.objectStore('history');
    const c = store.count();
    c.onsuccess = () => {
      let extra = c.result - max;
      out.value = Math.max(0, extra);
      if (extra <= 0) return;
      const cur = store.index('at').openKeyCursor();
      cur.onsuccess = () => { const k = cur.result; if (k && extra-- > 0) { store.delete(k.primaryKey); k.continue(); } };
    };
  });
}

export function countHistory() {
  return runTx(['history'], 'readonly', (tx, out) => { const r = tx.objectStore('history').count(); r.onsuccess = () => { out.value = r.result; }; });
}
