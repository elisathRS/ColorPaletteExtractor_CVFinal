// #banner-engine and #banner-db, rendered from state. handlers: { retryEngine, openRepair, retryDb, reload }.
import { $ } from './dom.js';
import { COPY } from './copy.js';
import { renderBanner } from './message.js';

/** -> id of the engine state shown: engine-loading | engine-restarting | engine-failed | engine-offline | null. */
export function engineBannerState(engine) {
  if (engine.status === 'loading') return 'engine-loading';
  if (engine.status === 'restarting') return 'engine-restarting';
  if (engine.status === 'error') return navigator.onLine === false ? 'engine-offline' : 'engine-failed';
  return null;
}

export function renderEngineBanner(engine, h) {
  const box = $('banner-engine');
  const id = engineBannerState(engine);
  box.dataset.state = id || '';
  if (!id) return renderBanner(box, {});
  if (id === 'engine-loading') return renderBanner(box, { text: COPY.engineLoading, wait: true });
  if (id === 'engine-restarting') return renderBanner(box, { text: COPY.engineRestarting, wait: true });
  if (id === 'engine-offline') return renderBanner(box, { kind: 'error', text: COPY.engineOffline, buttons: [{ label: 'Try again', id: 'btn-engine-retry', onClick: h.retryEngine, primary: true }] });
  renderBanner(box, { kind: 'error', text: COPY.engineFailed, buttons: [
    { label: 'Try again', id: 'btn-engine-retry', onClick: h.retryEngine, primary: true },
    { label: 'Open Repair', id: 'btn-engine-repair', onClick: h.openRepair }] });
}

const DB_STATE = { failed: 'db-open-failed', blocked: 'db-blocked', outdated: 'db-outdated', version: 'db-version-error', repair: 'repair' };
function dbBannerState(db) { return DB_STATE[db.status] || null; }

export function renderDbBanner(db, h) {
  const box = $('banner-db');
  box.dataset.state = '';
  const set = (state, o) => { box.dataset.state = state; renderBanner(box, o); };
  const state = dbBannerState(db);
  // Safari note (ux-spec 4.2): only while the library can't open
  const safari = $('repair-safari');
  if (safari) safari.hidden = state !== 'db-open-failed' && state !== 'repair';
  switch (db.status) {
    case 'failed': return set('db-open-failed', { kind: 'error', text: COPY.dbOpenFailed, buttons: [
      { label: 'Try again', id: 'btn-db-retry', onClick: h.retryDb, primary: true }, { label: 'Open Repair', id: 'btn-db-repair', onClick: h.openRepair }] });
    case 'blocked': return set('db-blocked', { kind: 'warn', text: COPY.dbBlocked, buttons: [{ label: 'Try again', id: 'btn-db-retry', onClick: h.retryDb, primary: true }] });
    case 'outdated': return set('db-outdated', { kind: 'warn', text: COPY.dbOutdated, buttons: [{ label: 'Reload', id: 'btn-db-reload', onClick: h.reload, primary: true }] });
    case 'version': return set('db-version-error', { kind: 'warn', text: COPY.dbVersionError, buttons: [{ label: 'Reload', id: 'btn-db-reload', onClick: h.reload, primary: true }] });
    case 'repair': return set('repair', { kind: 'error', text: COPY.dbRepair, buttons: [{ label: 'Open Repair', id: 'btn-db-repair', onClick: h.openRepair, primary: true }] });
    default: return renderBanner(box, {});
  }
}

/** Text announced when a banner state appears (ux-spec 3.1 / 3.3). */
export const BANNER_ANNOUNCE = Object.freeze({
  'engine-loading': 'Preparing color engine', 'engine-restarting': 'Restarting color engine', 'engine-failed': 'The color engine didn’t start',
  'engine-offline': 'You’re offline. The color engine can’t load',
  'db-open-failed': 'The library can’t open', 'db-blocked': 'Close other tabs to finish updating', 'db-outdated': 'Reload to keep working',
  'db-version-error': 'A newer version is available. Reload to get it', repair: 'The library can’t open',
});
