// Library: list, favorite, rename, delete with Undo, export and import. UI never touches IndexedDB directly: only storage/index.js.
import {
  listPalettes, countPalettes, getThumbnail, getPalette, setFavorite, renamePalette, deletePalette, restorePalette,
  exportLibrary, exportToBlob, importLibrary,
} from '../storage/index.js';
import { store } from './state.js';
import { TIMEOUTS, LIMITS } from './config.js';
import { dbCall } from './db-guard.js';
import { withTimeout } from './async.js';
import { announce } from '../ui/announce.js';
import { showToast, toastActionButton, closeToast } from '../ui/toast.js';
import { COPY } from '../ui/copy.js';
import { focusTile } from '../ui/library-view.js';
import { $ } from '../ui/dom.js';
import { go } from './nav.js';

const urls = new Map();          // paletteId -> blob: URL (revoked when the tile is removed)
let dirty = true;                // the list must be reloaded the next time the library opens
let pendingUndo = null;          // { palette, thumbnail, index }

const lib = () => store.get().library;
const setLib = (patch) => store.set({ library: { ...lib(), ...patch } });
export const markLibraryDirty = () => { dirty = true; };
export const libraryNeedsLoad = () => dirty;

function revokeAll() { for (const u of urls.values()) URL.revokeObjectURL(u); urls.clear(); }
function urlFor(id, blob) {
  if (!blob) return null;
  const u = URL.createObjectURL(blob); urls.set(id, u); return u;
}

/** Load the first page (or the next one with append). Never leaves the view waiting: 10 s -> error state. */
export async function loadLibrary({ append = false } = {}) {
  const dbStatus = store.get().db.status;
  if (dbStatus === 'opening') return;                                     // initDb() loads the list as soon as the library opens
  if (dbStatus !== 'ready') { setLib({ status: 'error', items: [], total: 0 }); return; }
  const cur = lib();
  if (!append) setLib({ status: 'loading' });
  try {
    const offset = append ? cur.items.length : 0;
    const [page, total] = await dbCall(() => Promise.all([
      listPalettes({ limit: LIMITS.pageSize, offset, favoritesOnly: cur.favoritesOnly }),
      countPalettes({ favoritesOnly: cur.favoritesOnly }),
    ]), TIMEOUTS.dbListMs, 'LIST_TIMEOUT');
    const blobs = await withTimeout(Promise.all(page.map((p) => getThumbnail(p.id).catch(() => null))), TIMEOUTS.dbListMs, 'LIST_TIMEOUT');
    if (!append) revokeAll();
    const added = page.map((p, i) => ({ palette: p, thumbUrl: urlFor(p.id, blobs[i]) }));
    dirty = false;
    setLib({ status: 'ready', items: append ? [...cur.items, ...added] : added, total });
  } catch (e) {
    console.warn('library load failed', e);
    if (store.get().db.status === 'ready' && e?.code !== 'VERSION') store.set({ db: { status: 'failed', message: e.message } });
    setLib({ status: 'error', items: [], total: 0 });
  }
}

export function setFavoritesOnly(on) { setLib({ favoritesOnly: !!on }); return loadLibrary(); }

const findItem = (id) => lib().items.find((i) => i.palette.id === id);

/** Called by the result view too, so both stay in sync. Returns the updated palette or null. */
export async function toggleFavorite(id, current) {
  const it = findItem(id);
  const next = (it ? it.palette.favorite : current) ? 0 : 1;
  const name = it ? it.palette.name : store.get().result?.name;
  let updated;
  try { updated = await dbCall(() => setFavorite(id, next), TIMEOUTS.saveMs, 'SAVE_TIMEOUT'); } catch { showToast({ text: COPY.saveError, ms: TIMEOUTS.toastErrorMs, error: true }); return null; }
  if (!updated) return null;
  const removed = lib().favoritesOnly && next === 0 && it;
  if (it) {
    if (removed) setLib({ items: lib().items.filter((x) => x.palette.id !== id), total: Math.max(0, lib().total - 1) });
    else setLib({ items: lib().items.map((x) => (x.palette.id === id ? { ...x, palette: updated } : x)) });
  }
  const r = store.get().result;
  if (r && r.id === id) store.set({ result: { ...r, favorite: next } });
  announce(next ? COPY.favOn(name) : COPY.favOff(name));
  return updated;
}

/** Rename; resolves with the updated palette (or null on failure). */
export async function renameTo(id, name) {
  let updated;
  try { updated = await dbCall(() => renamePalette(id, name), TIMEOUTS.saveMs, 'SAVE_TIMEOUT'); } catch { showToast({ text: COPY.saveError, ms: TIMEOUTS.toastErrorMs, error: true }); return null; }
  if (!updated) return null;
  if (findItem(id)) setLib({ items: lib().items.map((x) => (x.palette.id === id ? { ...x, palette: updated } : x)) });
  const r = store.get().result;
  if (r && r.id === id) store.set({ result: { ...r, name: updated.name } });
  showToast({ text: COPY.renamedTo(updated.name), ms: TIMEOUTS.toastMs });
  announce(COPY.renamedTo(updated.name));
  return updated;
}

/** Delete at once (the record is kept in memory for Undo for 6 s). `from`: 'library' | 'result'. */
export async function removePalette(id, { from = 'library' } = {}) {
  const items = lib().items, index = items.findIndex((i) => i.palette.id === id);
  let rec;
  try { rec = await dbCall(() => deletePalette(id), TIMEOUTS.saveMs, 'SAVE_TIMEOUT'); } catch { showToast({ text: COPY.saveError, ms: TIMEOUTS.toastErrorMs, error: true }); return; }
  if (!rec) return;
  const name = rec.palette.name;
  pendingUndo = { ...rec, index: index < 0 ? 0 : index };
  if (index >= 0) {
    const u = urls.get(id); if (u) { URL.revokeObjectURL(u); urls.delete(id); }
    setLib({ items: items.filter((i) => i.palette.id !== id), total: Math.max(0, lib().total - 1) });
  } else markLibraryDirty();
  if (from === 'result') { store.set({ result: null }); go('#/library'); }
  // focus: next tile's open button, else the previous, else the Undo button
  const rest = lib().items;
  const near = rest[index] || rest[index - 1];
  showToast({ text: COPY.deleted(name), ms: TIMEOUTS.undoMs, action: { label: 'Undo', id: 'toast-undo', onClick: () => undoDelete() }, onClose: (reason) => { if (reason === 'timeout') pendingUndo = null; } });
  announce(`${COPY.deleted(name)}. Undo available`);
  if (near) focusTile(near.palette.id, 'open'); else toastActionButton()?.focus();
}

export async function undoDelete() {
  const u = pendingUndo;
  if (!u) return false;
  pendingUndo = null; closeToast('action');
  try { await dbCall(() => restorePalette({ palette: u.palette, thumbnail: u.thumbnail }), TIMEOUTS.saveMs, 'SAVE_TIMEOUT'); } catch { showToast({ text: COPY.saveError, ms: TIMEOUTS.toastErrorMs, error: true }); return false; }
  const current = lib();
  if (current.status === 'ready' && (!current.favoritesOnly || u.palette.favorite === 1)) {
    const items = [...current.items];
    items.splice(Math.min(u.index, items.length), 0, { palette: u.palette, thumbUrl: urlFor(u.palette.id, u.thumbnail) });
    setLib({ items, total: current.total + 1 });
    focusTile(u.palette.id, 'open');
    $('library-grid').querySelector(`[data-id="${u.palette.id}"]`)?.scrollIntoView({ block: 'nearest' });
  } else markLibraryDirty();
  showToast({ text: COPY.restored(u.palette.name), ms: TIMEOUTS.toastMs });
  announce(COPY.restored(u.palette.name));
  return true;
}
export const hasUndo = () => !!pendingUndo;

// ---- export / import ---------------------------------------------------------------------------
function download(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = fileName; a.hidden = true;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/** Export as JSON download. Throws on failure (caller shows its inline message). Resolves {count, fileName}. */
export async function exportNow() {
  const data = await dbCall(() => exportLibrary(), TIMEOUTS.exportMs, 'EXPORT_TIMEOUT');
  const { blob, fileName } = exportToBlob(data);
  download(blob, fileName);
  const count = data.palettes.length;
  showToast({ text: COPY.exportDone, body: COPY.exportDoneBody(fileName), ms: TIMEOUTS.toastLongMs });
  announce(`${COPY.exportDone}, ${COPY.libraryCount(count)}`);
  return { count, fileName };
}

/** How many palettes in the file already exist (by id). Best effort, for the "were already in your library" note. */
async function countExisting(text) {
  try {
    const ids = (JSON.parse(text).palettes || []).map((p) => p && p.id).filter((x) => typeof x === 'string').slice(0, 2000);
    const found = await Promise.all(ids.map((id) => getPalette(id).then((p) => (p ? 1 : 0), () => 0)));
    return found.reduce((a, b) => a + b, 0);
  } catch { return 0; }
}

/** Import a JSON backup file. Resolves {imported, skipped, total, duplicates}; throws StorageError-like errors with .importKind. */
export async function importFromFile(file) {
  if (!file || file.size > LIMITS.maxFileBytes) throw Object.assign(new Error('bad file'), { importKind: 'invalid' });
  const run = async () => {
    const text = await file.text();
    const duplicates = await countExisting(text);
    const res = await importLibrary(text);
    return { ...res, duplicates };
  };
  try {
    const res = await dbCall(run, TIMEOUTS.importMs, 'IMPORT_TIMEOUT');
    markLibraryDirty();
    return res;
  } catch (e) {
    const m = /Unsupported export format (\d+)/.exec(e?.message || '');
    e.importKind = e?.code === 'QUOTA' ? 'quota' : m && Number(m[1]) > 1 ? 'newer' : 'invalid';
    throw e;
  }
}
