// Palette library CRUD. Every write is ONE readwrite transaction; resolves on `complete`. Returns plain objects.
import { runTx, StorageError } from './db.js';
import { addHistoryInTx } from './history-repo.js';

const HEX = /^#[0-9A-Fa-f]{6}$/;
const invalid = (msg) => new StorageError('INVALID', `Invalid palette: ${msg}`);

/** crypto.randomUUID() needs Safari 15.4+; fall back to getRandomValues (v4 UUID). */
function newId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Fill defaults and validate. Returns a new plain record; throws StorageError('INVALID'). */
export function normalizePalette(input, { now = Date.now() } = {}) {
  if (!input || typeof input !== 'object') throw invalid('not an object');
  const r = { ...input };
  r.id = r.id ?? newId();
  if (typeof r.id !== 'string' || !r.id) throw invalid('id');
  r.schema = 1;
  if (typeof r.name !== 'string' || !r.name.trim()) throw invalid('name is required');
  r.createdAt = r.createdAt ?? now;
  r.updatedAt = r.updatedAt ?? r.createdAt;
  if (!Number.isFinite(r.createdAt) || !Number.isFinite(r.updatedAt)) throw invalid('createdAt/updatedAt');
  if (!Array.isArray(r.colors) || r.colors.length === 0) throw invalid('colors');
  r.colors = r.colors.map((c, i) => {
    const ok = c && Array.isArray(c.rgb) && c.rgb.length === 3 && c.rgb.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
      && typeof c.hex === 'string' && HEX.test(c.hex) && Number.isFinite(c.share) && c.share >= 0 && c.share <= 1;
    if (!ok) throw invalid(`colors[${i}] needs rgb[3] 0-255, hex #RRGGBB, share 0-1`);
    return { rgb: [...c.rgb], hex: c.hex.toUpperCase(), share: c.share };
  });
  r.favorite = r.favorite ? 1 : 0;                                  // 0|1, never boolean (not a valid key)
  r.tags = Array.isArray(r.tags) ? r.tags.filter((t) => typeof t === 'string') : [];
  return r;
}

/** Save palette + thumbnail (Blob or null) + history in ONE transaction. Resolves with the stored record. */
export async function savePalette(record, thumbnailBlob = null) {
  const rec = normalizePalette(record);                             // all prep happens BEFORE the transaction
  await runTx(['palettes', 'thumbnails', 'history'], 'readwrite', (tx) => {
    tx.objectStore('palettes').put(rec);
    if (thumbnailBlob) tx.objectStore('thumbnails').put({ paletteId: rec.id, blob: thumbnailBlob });
    addHistoryInTx(tx, 'save', rec.id);
  });
  return rec;
}

export function getPalette(id) {
  return runTx(['palettes'], 'readonly', (tx, out) => {
    const r = tx.objectStore('palettes').get(id);
    r.onsuccess = () => { out.value = r.result ?? null; };
  });
}

export function getThumbnail(id) {
  return runTx(['thumbnails'], 'readonly', (tx, out) => {
    const r = tx.objectStore('thumbnails').get(id);
    r.onsuccess = () => { out.value = r.result?.blob ?? null; };
  });
}

/** Newest first. Options: {limit=50, offset=0, favoritesOnly=false, tag}. */
export function listPalettes({ limit = 50, offset = 0, favoritesOnly = false, tag } = {}) {
  return runTx(['palettes'], 'readonly', (tx, out) => {
    out.value = [];
    let skip = offset;
    const req = tx.objectStore('palettes').index('createdAt').openCursor(null, 'prev');
    req.onsuccess = () => {
      const c = req.result;
      if (!c || out.value.length >= limit) return;
      const v = c.value;
      if ((!favoritesOnly || v.favorite === 1) && (!tag || v.tags?.includes(tag))) {
        if (skip > 0) skip--; else out.value.push(v);
      }
      c.continue();
    };
  });
}

/** Count all palettes, or only favorites ({favoritesOnly:true}, via the favorite index). */
export function countPalettes({ favoritesOnly = false } = {}) {
  return runTx(['palettes'], 'readonly', (tx, out) => {
    const s = tx.objectStore('palettes');
    const r = favoritesOnly ? s.index('favorite').count(1) : s.count();
    r.onsuccess = () => { out.value = r.result; };
  });
}

/** Read-modify-write one palette in a single transaction. Resolves with the updated record, or null if missing. */
function update(id, historyType, mutate) {
  return runTx(['palettes', 'history'], 'readwrite', (tx, out) => {
    const s = tx.objectStore('palettes');
    const g = s.get(id);
    g.onsuccess = () => {
      const cur = g.result;
      if (!cur) { out.value = null; return; }
      const next = { ...cur, ...mutate(cur), updatedAt: Date.now() };
      s.put(next);
      if (historyType) addHistoryInTx(tx, historyType, id);
      out.value = next;
    };
  });
}

export function renamePalette(id, name) {
  if (typeof name !== 'string' || !name.trim()) return Promise.reject(invalid('name is required'));
  return update(id, 'rename', () => ({ name: name.trim() }));
}

export function setFavorite(id, value) {
  return update(id, null, () => ({ favorite: value ? 1 : 0 }));
}

/** Delete palette + thumbnail. Resolves with {palette, thumbnail} (feed to restorePalette for Undo) or null if missing. */
export function deletePalette(id) {
  return runTx(['palettes', 'thumbnails', 'history'], 'readwrite', (tx, out) => {
    const p = tx.objectStore('palettes'), t = tx.objectStore('thumbnails');
    const gp = p.get(id);
    gp.onsuccess = () => {
      if (!gp.result) { out.value = null; return; }
      const gt = t.get(id);                                        // requests made from a callback keep the tx alive
      gt.onsuccess = () => {
        out.value = { palette: gp.result, thumbnail: gt.result?.blob ?? null };
        p.delete(id); t.delete(id);
        addHistoryInTx(tx, 'delete', id);
      };
    };
  });
}

/** Undo for deletePalette: put the palette (and thumbnail) back exactly as it was. */
export async function restorePalette({ palette, thumbnail = null }) {
  const rec = normalizePalette(palette);
  rec.updatedAt = palette.updatedAt ?? rec.updatedAt;
  await runTx(['palettes', 'thumbnails', 'history'], 'readwrite', (tx) => {
    tx.objectStore('palettes').put(rec);
    if (thumbnail) tx.objectStore('thumbnails').put({ paletteId: rec.id, blob: thumbnail });
    addHistoryInTx(tx, 'restore', rec.id);
  });
  return rec;
}
