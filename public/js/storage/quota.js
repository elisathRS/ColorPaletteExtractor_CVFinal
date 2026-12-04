// Storage quota + persistence helpers. requestPersist() must be called from the page (not a worker).
import { setSettings, SETTINGS_DEFAULTS } from './settings-repo.js';
void SETTINGS_DEFAULTS;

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
