// Settings sheet, Repair sheet, Rename dialog and Reset dialog (all native <dialog>, see ui/sheets.js).
import { DB_NAME, DB_VERSION, getDB, setSettings, countPalettes, estimate, persisted, resetLibrary, getLastSettingsError, getOpenTrace } from '../storage/index.js';
import { store } from './state.js';
import { client, restartEngine } from './engine.js';
import { TIMEOUTS, LIMITS, DEFAULT_SETTINGS, OPENCV_VERSION, clampK } from './config.js';
import { withTimeout } from './async.js';
import { dbCall, flags } from './db-guard.js';
import { exportNow } from './library.js';
import { $, el, clear } from '../ui/dom.js';
import { COPY, RECOVER_INTRO, RECOVER_STEPS, RECOVER_OUTRO, SAFARI_TITLE, SAFARI_INTRO, SAFARI_STEPS, formatBytes } from '../ui/copy.js';
import { setupDialog, openDialog, closeDialog } from '../ui/sheets.js';
import { announce } from '../ui/announce.js';
import { showToast } from '../ui/toast.js';
import { copyText } from './clipboard.js';

/** One inline feedback line (data-role="feedback"): text + state, also announced. Empty text hides it. */
function feedback(node, text, state = '') {
  node.textContent = text || ''; node.hidden = !text;
  if (state) node.dataset.state = state; else delete node.dataset.state;
  if (text) announce(text, { urgent: state === 'error' });
}

// ---------------------------------------------------------------- Settings
function fillSettings(settings) {
  const k = $('set-k');
  k.value = String(settings.k); $('set-k-value').textContent = String(settings.k);
  $('set-space').value = settings.colorSpace;
  $('set-size').value = String(settings.maxSide);
  $('set-accuracy').value = String(settings.attempts);
}

async function applySetting(patch) {
  const next = { ...store.get().settings, ...patch };
  store.set({ settings: next });
  const msg = $('settings-message');
  try { await dbCall(() => setSettings(patch), TIMEOUTS.saveMs, 'SAVE_TIMEOUT'); feedback(msg, ''); }
  catch { feedback(msg, COPY.settingsUnsaved, 'warn'); }   // kept in memory until the page closes
}

export function initSettings() {
  const dlg = $('sheet-settings');
  setupDialog(dlg);
  $('set-k-hint').textContent = COPY.kHint; $('set-space-hint').textContent = COPY.spaceHint;
  $('set-size-hint').textContent = COPY.sizeHint; $('set-accuracy-hint').textContent = COPY.accuracyHint;
  for (const px of LIMITS.sizeOptions) $('set-size').append(el('option', { value: px, text: COPY.sizeLabel(px) }));
  for (const n of LIMITS.attemptOptions) $('set-accuracy').append(el('option', { value: n, text: COPY.accuracyLabels[n] }));
  $('set-k').addEventListener('input', (e) => { const k = clampK(e.target.value); $('set-k-value').textContent = String(k); });
  $('set-k').addEventListener('change', (e) => applySetting({ k: clampK(e.target.value) }));
  $('set-space').addEventListener('change', (e) => applySetting({ colorSpace: e.target.value === 'rgb' ? 'rgb' : 'lab' }));
  $('set-size').addEventListener('change', (e) => applySetting({ maxSide: Number(e.target.value) }));
  $('set-accuracy').addEventListener('change', (e) => applySetting({ attempts: Number(e.target.value) }));
  $('btn-settings-reset').addEventListener('click', async () => {
    const d = { k: DEFAULT_SETTINGS.k, colorSpace: DEFAULT_SETTINGS.colorSpace, maxSide: DEFAULT_SETTINGS.maxSide, attempts: DEFAULT_SETTINGS.attempts };
    fillSettings({ ...store.get().settings, ...d });
    await applySetting(d);
  });
  $('btn-settings-reset-data').addEventListener('click', (e) => openReset({ opener: e.currentTarget }));
  $('btn-settings-done').addEventListener('click', () => closeDialog(dlg));
}

export function openSettings({ opener, focus } = {}) {
  fillSettings(store.get().settings);
  openDialog($('sheet-settings'), { opener, focusTarget: focus || '#set-k' });
}

// ---------------------------------------------------------------- Rename
let renameCtx = null;
export function initRename() {
  const dlg = $('dialog-rename'), input = $('input-rename'), err = $('rename-error');
  setupDialog(dlg);
  input.addEventListener('input', () => { input.removeAttribute('aria-invalid'); feedback(err, ''); });
  $('btn-rename-cancel').addEventListener('click', () => closeDialog(dlg));
  $('form-rename').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = input.value.trim().slice(0, LIMITS.nameMax);
    if (!name) {                                     // rename-empty: inline, focus stays in the field
      feedback(err, COPY.renameEmpty, 'error'); input.setAttribute('aria-invalid', 'true'); input.focus(); return;
    }
    const ctx = renameCtx;
    if (ctx) { closeDialog(dlg); await ctx.onSave(name); }
  });
}

/** onSave(name) runs after the dialog closes (focus returns to the opener first). */
export function openRename({ name, opener, onSave }) {
  const input = $('input-rename'), err = $('rename-error');
  renameCtx = { onSave };
  input.value = name; input.removeAttribute('aria-invalid'); feedback(err, '');
  openDialog($('dialog-rename'), { opener, focusTarget: input });
  input.select();
}

// ---------------------------------------------------------------- Repair
let repairOpen = false;
function buildHelp() {
  const body = $('repair-help-body');
  clear(body);
  body.append(el('p', {}, el('strong', { text: RECOVER_INTRO })),
    el('ol', { class: 'step-list' }, RECOVER_STEPS.map(([b, t]) => el('li', {}, el('strong', { text: b }), ' ' + t))),
    el('p', { text: RECOVER_OUTRO }));
}

function buildSafari() {
  const box = $('repair-safari');
  clear(box);
  box.append(el('p', { id: 'repair-safari-title' }, el('strong', { text: SAFARI_TITLE })),
    el('p', { text: SAFARI_INTRO }),
    el('ol', { class: 'step-list' }, SAFARI_STEPS.map(([b, t]) => el('li', {}, el('strong', { text: b }), ' ' + t))));
}

function libraryError(db) {
  if (!db.code && !db.causeName && !db.causeMessage && !db.message) return 'None';
  const cause = db.causeName || db.causeMessage ? [db.causeName, db.causeMessage].filter(Boolean).join(': ') : (db.message || '');
  return [db.code, cause].filter(Boolean).join(' · ');
}

function idbAvailable() {
  try { return typeof indexedDB !== 'undefined' && indexedDB ? 'Yes' : 'No'; } catch (e) { return `No (${e?.name || 'Error'})`; }
}

function settingsReadStatus() {
  try {
    const e = getLastSettingsError();
    return e ? [e.name, e.message].filter(Boolean).join(': ') || 'Error' : 'OK';
  } catch { return 'OK'; }
}

function openTraceText() {
  try { const t = getOpenTrace(); return Array.isArray(t) && t.length ? t.map(String).join('\n') : 'none'; } catch { return 'none'; }
}

function storageRows(st) {
  const est = st?.est, pers = st?.pers;
  let e = 'unavailable';
  try { if (est && Number.isFinite(est.usage) && Number.isFinite(est.quota)) e = `${formatBytes(est.usage)} of ${formatBytes(est.quota)}`; } catch { e = 'unavailable'; }
  return [['Storage estimate', e], ['Persistent', pers === true ? 'yes' : pers === false ? 'no' : 'unknown']];
}

function renderDetails(heap, st) {
  const s = store.get(), info = client.readyInfo;
  const rows = [
    ['OpenCV', `OpenCV ${info?.opencv || OPENCV_VERSION}`],
    ['Engine memory', heap ? `${heap} bytes` : COPY.notAvailable],
    ['Engine restarts', String(client.restarts)],
    ['Database', `${DB_NAME}, version ${DB_VERSION}`],
    ['Library status', s.db.status || 'None'],
    ['Library error', libraryError(s.db)],
    ['Settings read', settingsReadStatus()],
    ['Browser', navigator.userAgent],
    ['IndexedDB available', idbAvailable()],
    ['Site address', location.origin],
    ['Secure page', window.isSecureContext ? 'Yes' : 'No'],
    ['Open trace', openTraceText()],
    ...storageRows(st),
  ];
  const dl = $('repair-details-list'); clear(dl);
  for (const [k, v] of rows) dl.append(el('dt', { text: k }), el('dd', { text: v }));
  dl.dataset.text = rows.map(([k, v]) => `${k}: ${v}`).join('\n');
}

async function refreshRepair() {
  renderDetails(null);          // details always render, even if a later await fails
  let heap = null, st = null;
  try { await refreshRepairBody((h) => { heap = h; }, (v) => { st = v; }); } finally { renderDetails(heap, st); }
}

async function refreshRepairBody(setHeap, setStorage) {
  const s = store.get();
  $('repair-intro').textContent = s.db.status === 'repair' ? COPY.repairIntroRepair : COPY.repairIntro;
  // engine
  const eng = s.engine.status;
  $('repair-engine-status').textContent = eng === 'restarting' ? COPY.engineRestarting : COPY.engineStatus[eng] || COPY.notAvailable;
  const usable = eng === 'ready' || eng === 'busy';
  let heap = null;
  if (usable) { try { heap = (await withTimeout(client.info(), TIMEOUTS.infoMs, 'INFO_TIMEOUT')).heapBytes; } catch { heap = null; } }
  setHeap(heap);
  $('repair-engine-memory').textContent = heap ? COPY.engineMemory(Math.round(heap / 1048576)) : `Engine memory: ${COPY.notAvailable}`;
  $('btn-restart-engine').setAttribute('aria-disabled', String(eng === 'restarting'));
  // library
  let count = null;
  try { count = await dbCall(() => countPalettes(), TIMEOUTS.dbListMs, 'LIST_TIMEOUT'); } catch { count = null; }
  $('repair-library-count').textContent = count == null ? `Library: ${COPY.notAvailable}` : COPY.libraryCountRepair(count);
  // storage
  const [est, pers] = await Promise.all([withTimeout(estimate(), TIMEOUTS.infoMs).catch(() => null), withTimeout(persisted(), TIMEOUTS.infoMs).catch(() => null)]);
  setStorage({ est, pers });
  $('repair-storage-used').textContent = est ? COPY.storageUsingAbout(formatBytes(est.usage), formatBytes(est.quota)) : COPY.storageUnknown;
  $('repair-storage-persist').textContent = pers === true ? COPY.persistYes : pers === false ? COPY.persistNo : COPY.storageUnknown;
}

export function initRepair() {
  const dlg = $('sheet-repair');
  setupDialog(dlg);
  buildHelp();
  buildSafari();
  dlg.addEventListener('close', () => { repairOpen = false; });
  dlg.addEventListener('close', () => { for (const id of ['repair-engine-message', 'repair-export-message', 'repair-details-message']) feedback($(id), ''); });
  $('btn-repair-close').addEventListener('click', () => closeDialog(dlg));
  $('btn-restart-engine').addEventListener('click', () => {
    if ($('btn-restart-engine').getAttribute('aria-disabled') === 'true') return;
    const msg = $('repair-engine-message');
    feedback(msg, '');
    restartEngine().then((ok) => {
      if (!repairOpen) return;
      if (ok) feedback(msg, COPY.engineRestarted); else feedback(msg, COPY.engineFailed, 'error');
      refreshRepair();
    });
    refreshRepair();
  });
  $('btn-repair-export').addEventListener('click', async () => {
    const msg = $('repair-export-message');
    try { const r = await exportNow({ quiet: true }); feedback(msg, `${COPY.exportDone}. ${COPY.exportDoneBody(r.fileName)}`); }
    catch { feedback(msg, COPY.exportError, 'error'); }
  });
  $('btn-open-reset').addEventListener('click', (e) => openReset({ opener: e.currentTarget }));
  $('btn-footer-reset').addEventListener('click', (e) => openReset({ opener: e.currentTarget }));
  $('btn-copy-details').addEventListener('click', async () => {
    const ok = await copyText($('repair-details-list').dataset.text || '');
    if (ok) feedback($('repair-details-message'), COPY.copiedDetails); else feedback($('repair-details-message'), COPY.copyError, 'error');
  });
  store.watch((s) => s.engine, () => { if (repairOpen) refreshRepair(); });
  store.watch((s) => s.db, () => { if (repairOpen) refreshRepair(); });
}

export function openRepair({ opener } = {}) {
  repairOpen = true;
  const inRepairState = store.get().db.status === 'repair';
  openDialog($('sheet-repair'), { opener, focusTarget: inRepairState ? '#btn-repair-export' : '#btn-restart-engine' });
  refreshRepair();
}

// ---------------------------------------------------------------- Reset library (two steps)
let resetCtx = { count: 0, mode: 'confirm', onDone: null };

let resetStepAnnounce = false;
function setResetStep(step) {
  const dlg = $('dialog-reset');
  dlg.dataset.step = String(step);
  $('reset-title').textContent = step === 1 ? COPY.reset1Title : COPY.reset2Title();
  $('reset-body').textContent = step === 1 ? COPY.reset1Body() : COPY.reset2Body;
  $('reset-message').hidden = true;
  resetCtx.mode = 'confirm';
  $('btn-reset-confirm').textContent = COPY.resetConfirm;
  for (const id of ['btn-reset-export', 'btn-reset-continue', 'btn-reset-cancel', 'btn-reset-confirm']) $(id).disabled = false;
  if (step !== 1 || resetStepAnnounce) announce($('reset-title').textContent);
}

function resetMessage(text, { mode, state = 'error' } = {}) {
  feedback($('reset-message'), text, state);
  if (mode) { resetCtx.mode = mode; $('btn-reset-confirm').textContent = mode === 'reload' ? 'Reload' : mode === 'close' ? 'Close' : 'Try again'; }
}

export function initReset() {
  const dlg = $('dialog-reset');
  setupDialog(dlg, { backdropClose: false });
  dlg.addEventListener('cancel', (e) => { if (flags.resetting) e.preventDefault(); });   // Esc does nothing while deleting
  dlg.addEventListener('close', () => {                   // runs after setupDialog's focus restore: never leave focus on body
    // Check one frame later: at 'close' time focus can still point at a button inside the now-closed dialog or sheet.
    requestAnimationFrame(() => {
      const a = document.activeElement;
      const visible = (el) => el.checkVisibility
        ? el.checkVisibility({ checkVisibilityCSS: true, visibilityProperty: true })
        : !!(el.offsetParent || el.getClientRects().length);
      const stranded = !a || a === document.body || !!a.closest('dialog:not([open])') || !visible(a);
      if (!stranded) return;
      const footerBtn = document.getElementById('btn-footer-reset');
      const candidates = [
        resetCtx.opener === footerBtn && footerBtn?.isConnected && visible(footerBtn) ? footerBtn : null,
        document.querySelector('.view:not([hidden]) h1'),
        document.getElementById('main'),   // last resort when no view is visible (tabindex="-1" in index.html); otherwise focus stays where it is
      ];
      for (const el of candidates) {
        if (!el) continue;
        el.focus();
        if (document.activeElement === el) break;   // focus() silently does nothing on hidden elements: try the next one
      }
    });
  });
  $('btn-reset-cancel').addEventListener('click', () => closeDialog(dlg));
  $('btn-reset-export').addEventListener('click', async () => {
    try { await exportNow({ quiet: true }); resetMessage(COPY.exportedContinue, { state: 'ok' }); $('btn-reset-continue').focus(); } catch { resetMessage(COPY.exportError); }
  });
  $('btn-reset-continue').addEventListener('click', () => { resetStepAnnounce = true; setResetStep(2); $('btn-reset-cancel').focus(); });   // safe choice first
  $('btn-reset-confirm').addEventListener('click', async () => {
    if (resetCtx.mode === 'reload') return location.reload();
    if (resetCtx.mode === 'close') return closeDialog(dlg);
    for (const id of ['btn-reset-cancel', 'btn-reset-confirm', 'btn-reset-continue', 'btn-reset-export']) $(id).disabled = true;
    $('reset-body').textContent = COPY.resetting; feedback($('reset-message'), ''); announce(COPY.resetting);
    $('reset-title').focus();                                              // the focused button is now disabled
    flags.resetting = true;
    try {
      await withTimeout(resetLibrary({ deleteDb: true }), TIMEOUTS.resetMs + 1000, 'RESET_TIMEOUT');
      try { await withTimeout(getDB(), TIMEOUTS.dbOpenMs, 'DB_OPEN_TIMEOUT'); } catch { /* reopened lazily by the next call */ }
      flags.resetting = false;
      closeDialog(dlg);                                  // focus returns to the button that opened it (Settings, Repair or the footer button)
      resetCtx.onDone?.(); fillSettings(store.get().settings); if (repairOpen) refreshRepair();
      showToast({ text: COPY.resetDone, ms: TIMEOUTS.toastLongMs });
      announce(COPY.resetDone);
    } catch (e) {
      flags.resetting = false;
      for (const id of ['btn-reset-cancel', 'btn-reset-confirm']) $(id).disabled = false;
      $('reset-body').textContent = COPY.reset2Body;
      $('btn-reset-confirm').focus();
      if (e?.pending) resetMessage(COPY.resetPending, { mode: 'close', state: 'warn' });
      else if (e?.code === 'BLOCKED' || e?.name === 'TimeoutError') resetMessage(`${COPY.resetBlocked} ${COPY.resetBlockedBody}`, { mode: 'retry', state: 'warn' });
      else resetMessage(COPY.resetError, { mode: 'reload' });
    }
  });
}

/** Opens at once, never waiting on the library (it may be blocked or broken). No reset copy uses the count, so it stays null unless passed. */
export function openReset({ opener, count = null, onDone } = {}) {
  resetCtx = { count, mode: 'confirm', onDone: onDone || resetCtx.onDone, opener: opener || null };
  resetStepAnnounce = false;
  setResetStep(1);
  openDialog($('dialog-reset'), { opener, focusTarget: '#btn-reset-export' });
}
export const setResetDoneHandler = (fn) => { resetCtx.onDone = fn; };
