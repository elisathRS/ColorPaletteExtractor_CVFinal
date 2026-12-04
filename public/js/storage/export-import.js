// JSON export/import (palettes only, no thumbnails) and library reset for the Repair screen.
import { runTx, StorageError, deleteDatabase } from './db.js';
import { normalizePalette } from './palettes-repo.js';
import { addHistoryInTx, addHistory } from './history-repo.js';

export const EXPORT_APP = 'palette-extractor';
export const EXPORT_FORMAT = 1;

/** {app, format:1, exportedAt, palettes:[...]} (oldest first, no thumbnails). */
export async function exportLibrary() {
  const palettes = await runTx(['palettes'], 'readonly', (tx, out) => {
    const r = tx.objectStore('palettes').index('createdAt').getAll();
    r.onsuccess = () => { out.value = r.result; };
  });
  addHistory('export').catch(() => {});                              // best effort, never blocks the export
  return { app: EXPORT_APP, format: EXPORT_FORMAT, exportedAt: Date.now(), palettes };
}

/** application/json Blob for a download link. Also returns a suggested file name. */
export function exportToBlob(data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const d = new Date(data.exportedAt || Date.now()).toISOString().slice(0, 10);
  return { blob, fileName: `palette-library-${d}.json` };
}

/**
 * Validate and write palettes in ONE transaction. `json` is an object or a JSON string.
 * mode 'merge' (default): upsert by id. mode 'replace': clear palettes + thumbnails first.
 * Returns {imported, skipped, total, existing}; `existing` = how many valid records had an id already in the library before this import
 * (counted in the same transaction, before any write; in 'replace' mode it is what the clear is about to overwrite). Invalid records are skipped; a wrong file throws StorageError('INVALID').
 */
export async function importLibrary(json, { mode = 'merge' } = {}) {
  let data = json;
  if (typeof json === 'string') {
    try { data = JSON.parse(json); } catch { throw new StorageError('INVALID', 'This file is not valid JSON.'); }
  }
  if (!data || data.app !== EXPORT_APP || !Array.isArray(data.palettes)) throw new StorageError('INVALID', 'This is not a palette library export.');
  if (data.format !== EXPORT_FORMAT) throw new StorageError('INVALID', `Unsupported export format ${data.format}.`);
  const good = [];
  for (const p of data.palettes) { try { good.push(normalizePalette(p)); } catch { /* counted as skipped */ } }
  let existing = 0;
  await runTx(['palettes', 'thumbnails', 'history'], 'readwrite', (tx) => {
    const s = tx.objectStore('palettes');
    for (const rec of good) { s.getKey(rec.id).onsuccess = (e) => { if (e.target.result !== undefined) existing++; }; } // queued before any write
    if (mode === 'replace') { s.clear(); tx.objectStore('thumbnails').clear(); }
    for (const rec of good) s.put(rec);
    addHistoryInTx(tx, 'import', null);
  });
  return { imported: good.length, skipped: data.palettes.length - good.length, total: data.palettes.length, existing };
}

/**
 * Repair screen "Reset library".
 * default: clear palettes, thumbnails, history (and settings unless keepSettings) in one transaction.
 * {deleteDb:true}: close our connection and delete the whole database (may reject BLOCKED; 'blocked' event is emitted).
 */
export async function resetLibrary({ deleteDb = false, keepSettings = false } = {}) {
  if (deleteDb) { await deleteDatabase(); return { mode: 'deleteDatabase' }; }
  const names = keepSettings ? ['palettes', 'thumbnails', 'history'] : ['palettes', 'thumbnails', 'history', 'settings'];
  await runTx(names, 'readwrite', (tx) => { for (const n of names) tx.objectStore(n).clear(); });
  return { mode: 'clear' };
}
