// Settings sheet, Repair sheet, Rename dialog and Reset dialog (all native <dialog>, see ui/sheets.js).
import { DB_NAME, DB_VERSION, getDB, setSettings, countPalettes, estimate, persisted, resetLibrary } from '../storage/index.js';
import { store } from './state.js';
import { client, restartEngine } from './engine.js';
import { TIMEOUTS, LIMITS, DEFAULT_SETTINGS, OPENCV_VERSION, clampK } from './config.js';
import { withTimeout } from './async.js';
import { dbCall, flags } from './db-guard.js';
import { exportNow } from './library.js';
import { $, el, clear } from '../ui/dom.js';
import { COPY, RECOVER_INTRO, RECOVER_STEPS, RECOVER_OUTRO, formatBytes } from '../ui/copy.js';
import { setupDialog, openDialog, closeDialog } from '../ui/sheets.js';
import { announce } from '../ui/announce.js';
import { showToast } from '../ui/toast.js';
import { copyText } from './clipboard.js';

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
  try { await dbCall(() => setSettings(patch), TIMEOUTS.saveMs, 'SAVE_TIMEOUT'); msg.hidden = true; }
  catch { msg.textContent = COPY.settingsUnsaved; msg.hidden = false; }   // kept in memory until the page closes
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
  $('btn-rename-cancel').addEventListener('click', () => closeDialog(dlg));
  $('form-rename').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = input.value.trim().slice(0, LIMITS.nameMax);
    if (!name) {                                     // rename-empty: inline, focus stays in the field
      err.textContent = COPY.renameEmpty; err.hidden = false; input.setAttribute('aria-invalid', 'true'); input.focus();
      announce(COPY.renameEmpty); return;
    }
    const ctx = renameCtx;
    if (ctx) { closeDialog(dlg); await ctx.onSave(name); }
  });
}

/** onSave(name) runs after the dialog closes (focus returns to the opener first). */
export function openRename({ name, opener, onSave }) {
  const input = $('input-rename'), err = $('rename-error');
  renameCtx = { onSave };
  input.value = name; input.removeAttribute('aria-invalid'); err.hidden = true;
  openDialog($('dialog-rename'), { opener, focusTarget: input });
  input.select();
}

// ---------------------------------------------------------------- Repair
let repairOpen = false;
function buildHelp() {
  const body = $('repair-help-body');
  clear(body);
  body.append(el('p', {}, el('strong', { text: RECOVER_INTRO })),
    el('ol', {}, RECOVER_STEPS.map(([b, t]) => el('li', {}, el('strong', { text: b }), ' ' + t))),
    el('p', { text: RECOVER_OUTRO }));
}

async function refreshRepair() {
  const s = store.get();
  $('repair-intro').textContent = s.db.status === 'repair' ? COPY.repairIntroRepair : COPY.repairIntro;
  // engine
  const eng = s.engine.status;
  $('repair-engine-status').textContent = eng === 'restarting' ? COPY.engineRestarting : COPY.engineStatus[eng] || COPY.notAvailable;
  const usable = eng === 'ready' || eng === 'busy';
  let heap = null;
  if (usable) { try { heap = (await withTimeout(client.info(), TIMEOUTS.infoMs, 'INFO_TIMEOUT')).heapBytes; } catch { heap = null; } }
  $('repair-engine-memory').textContent = heap ? COPY.engineMemory(Math.round(heap / 1048576)) : `Engine memory: ${COPY.notAvailable}`;
  $('btn-restart-engine').setAttribute('aria-disabled', String(eng === 'restarting'));
  // library
  let count = null;
  try { count = await dbCall(() => countPalettes(), TIMEOUTS.dbListMs, 'LIST_TIMEOUT'); } catch { count = null; }
  $('repair-library-count').textContent = count == null ? `Library: ${COPY.notAvailable}` : COPY.libraryCountRepair(count);
  // storage
  const [est, pers] = await Promise.all([withTimeout(estimate(), TIMEOUTS.infoMs).catch(() => null), withTimeout(persisted(), TIMEOUTS.infoMs).catch(() => null)]);
  $('repair-storage-used').textContent = est ? COPY.storageUsingAbout(formatBytes(est.usage), formatBytes(est.quota)) : COPY.storageUnknown;
  $('repair-storage-persist').textContent = pers === true ? COPY.persistYes : pers === false ? COPY.persistNo : COPY.storageUnknown;
  // technical details
  const info = client.readyInfo;
  const rows = [
    ['OpenCV', `OpenCV ${info?.opencv || OPENCV_VERSION}`],
    ['Engine memory', heap ? `${heap} bytes` : COPY.notAvailable],
    ['Engine restarts', String(client.restarts)],
    ['Database', `${DB_NAME}, version ${DB_VERSION}`],
    ['Site address', location.origin],
    ['Secure page', window.isSecureContext ? 'Yes' : 'No'],
  ];
  const dl = $('repair-details-list'); clear(dl);
  for (const [k, v] of rows) dl.append(el('dt', { text: k }), el('dd', { text: v }));
  dl.dataset.text = rows.map(([k, v]) => `${k}: ${v}`).join('\n');
}

export function initRepair() {
  const dlg = $('sheet-repair');
  setupDialog(dlg);
  buildHelp();
  dlg.addEventListener('close', () => { repairOpen = false; });
  $('btn-repair-close').addEventListener('click', () => closeDialog(dlg));
  $('btn-restart-engine').addEventListener('click', () => {
    if ($('btn-restart-engine').getAttribute('aria-disabled') === 'true') return;
    restartEngine().then(() => repairOpen && refreshRepair());
    refreshRepair();
  });
  $('btn-repair-export').addEventListener('click', async () => {
    const msg = $('repair-export-message');
    try { await exportNow(); msg.hidden = true; } catch { msg.textContent = COPY.exportError; msg.hidden = false; announce(COPY.exportError); }
  });
  $('btn-open-reset').addEventListener('click', (e) => openReset({ opener: e.currentTarget }));
  $('btn-copy-details').addEventListener('click', async () => {
    const ok = await copyText($('repair-details-list').dataset.text || '');
    showToast({ text: ok ? 'Copied details' : COPY.copyError, ms: ok ? TIMEOUTS.toastCopyMs : TIMEOUTS.toastErrorMs, error: !ok });
  });
  store.watch((s) => s.engine, () => { if (repairOpen) refreshRepair(); });
}

export function openRepair({ opener } = {}) {
  repairOpen = true;
  const inRepairState = store.get().db.status === 'repair';
  openDialog($('sheet-repair'), { opener, focusTarget: inRepairState ? '#btn-repair-export' : '#btn-restart-engine' });
  refreshRepair();
}

// ---------------------------------------------------------------- Reset library (two steps)
let resetCtx = { count: 0, mode: 'confirm', onDone: null };

function setResetStep(step) {
  const dlg = $('dialog-reset'), n = resetCtx.count;
  dlg.dataset.step = String(step);
  $('reset-title').textContent = step === 1 ? COPY.reset1Title : COPY.reset2Title(n);
  $('reset-body').textContent = step === 1 ? COPY.reset1Body(n) : COPY.reset2Body;
  $('btn-reset-export').hidden = step !== 1; $('btn-reset-continue').hidden = step !== 1; $('btn-reset-confirm').hidden = step !== 2;
  $('reset-message').hidden = true;
  resetCtx.mode = 'confirm';
  $('btn-reset-confirm').textContent = 'Delete all palettes';
  for (const id of ['btn-reset-export', 'btn-reset-continue', 'btn-reset-cancel', 'btn-reset-confirm']) $(id).disabled = false;
  announce(step === 1 ? COPY.reset1Title : COPY.reset2Title(n));
}

function resetMessage(text, { mode } = {}) {
  const m = $('reset-message'); m.textContent = text; m.hidden = false;
  if (mode) { resetCtx.mode = mode; $('btn-reset-confirm').textContent = mode === 'reload' ? 'Reload' : 'Try again'; }
  announce(text);
}

export function initReset() {
  const dlg = $('dialog-reset');
  setupDialog(dlg, { backdropClose: false });
  $('btn-reset-cancel').addEventListener('click', () => closeDialog(dlg));
  $('btn-reset-export').addEventListener('click', async () => {
    try { await exportNow(); setResetStep(1); } catch { resetMessage(COPY.exportError); }
  });
  $('btn-reset-continue').addEventListener('click', () => { setResetStep(2); $('btn-reset-cancel').focus(); });   // safe choice first
  $('btn-reset-confirm').addEventListener('click', async () => {
    if (resetCtx.mode === 'reload') return location.reload();
    for (const id of ['btn-reset-cancel', 'btn-reset-confirm', 'btn-reset-continue', 'btn-reset-export']) $(id).disabled = true;
    $('reset-body').textContent = COPY.resetting; $('reset-message').hidden = true; announce(COPY.resetting);
    flags.resetting = true;
    try {
      await withTimeout(resetLibrary({ deleteDb: true }), TIMEOUTS.resetMs + 1000, 'RESET_TIMEOUT');
      try { await withTimeout(getDB(), TIMEOUTS.dbOpenMs, 'DB_OPEN_TIMEOUT'); } catch { /* reopened lazily by the next call */ }
      flags.resetting = false;
      closeDialog(dlg); closeDialog($('sheet-repair'));
      resetCtx.onDone?.();
      showToast({ text: COPY.resetDone, ms: TIMEOUTS.toastLongMs });
      announce(COPY.resetDone);
    } catch (e) {
      flags.resetting = false;
      for (const id of ['btn-reset-cancel', 'btn-reset-confirm']) $(id).disabled = false;
      $('reset-body').textContent = COPY.reset2Body;
      if (e?.code === 'BLOCKED' || e?.name === 'TimeoutError') resetMessage(COPY.resetBlocked, { mode: 'retry' });
      else resetMessage(COPY.resetError, { mode: 'reload' });
    }
  });
}

export function openReset({ opener, count, onDone } = {}) {
  resetCtx = { count: count ?? store.get().library.total, mode: 'confirm', onDone: onDone || resetCtx.onDone };
  setResetStep(1);
  openDialog($('dialog-reset'), { opener, focusTarget: '#btn-reset-export' });
}
export const setResetDoneHandler = (fn) => { resetCtx.onDone = fn; };
