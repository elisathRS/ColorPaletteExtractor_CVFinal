// Settings: { key, value } rows with defaults. Keep defaults in this one const (Alex may tune k).
import { runTx } from './db.js';

export const SETTINGS_DEFAULTS = Object.freeze({
  k: 6, colorSpace: 'lab', maxSide: 200, attempts: 3, alphaThreshold: 128, persistAsked: false,
});

/** All settings merged over the defaults (plain object). */
export function getSettings() {
  return runTx(['settings'], 'readonly', (tx, out) => {
    const req = tx.objectStore('settings').getAll();
    req.onsuccess = () => {
      out.value = { ...SETTINGS_DEFAULTS };
      for (const row of req.result) out.value[row.key] = row.value;
    };
  });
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
