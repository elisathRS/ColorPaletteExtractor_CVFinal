// Settings: { key, value } rows with defaults. Keep defaults in this one const (Alex may tune k).
import { runTx } from './db.js';

export const SETTINGS_DEFAULTS = Object.freeze({
  k: 6, colorSpace: 'lab', maxSide: 200, attempts: 3, alphaThreshold: 128, persistAsked: false,
});

/** All settings merged over the defaults (plain object). */
export async function getSettings() {
  try {
    const v = await withSoftTimeout(runTx(['settings'], 'readonly', (tx, out) => {
      const req = tx.objectStore('settings').getAll();
      req.onsuccess = () => {
        out.value = { ...SETTINGS_DEFAULTS };
        for (const row of req.result || []) out.value[row.key] = row.value;
      };
    }), SETTINGS_READ_MS);
    lastSettingsError = null;
    return v;
  } catch (e) {
    // A failed settings read must not take the whole library down (Safari). VERSION still propagates: the page must reload.
    if (e?.code === 'VERSION') throw e;
    lastSettingsError = { name: e?.cause?.name || e?.name || 'Error', message: e?.cause?.message || e?.message || String(e) };
    console.warn('settings unreadable, using defaults', e);
    return { ...SETTINGS_DEFAULTS };
  }
}

const SETTINGS_READ_MS = 6000;
let lastSettingsError = null;
/** {name, message} of the last swallowed getSettings() failure (defaults were used), or null. For Repair details. */
export const getLastSettingsError = () => lastSettingsError;
function withSoftTimeout(p, ms) {
  let t;
  return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error('settings read timed out')), ms); })]).finally(() => clearTimeout(t));
}

export async function getSetting(key, fallback) {
  const all = await getSettings();
  return key in all ? all[key] : fallback;
}

/** Write one or more settings in one transaction: setSettings({k: 5, maxSide: 300}). */
export function setSettings(obj) {
  return runTx(['settings'], 'readwrite', (tx) => {
    const s = tx.objectStore('settings');
    for (const [key, value] of Object.entries(obj)) s.put({ key, value });
  });
}

export const setSetting = (key, value) => setSettings({ [key]: value });
