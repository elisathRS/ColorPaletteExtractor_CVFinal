// #view-result: unsaved result and saved palette. Rendered from state; palette list and photo are rebuilt only when their source changes.
import { $, el, clear } from './dom.js';
import { COPY, formatBytes } from './copy.js';
import { renderPalette, renderStrip } from './swatches.js';
import { renderBanner, renderProgress, renderPlain, hideMessage } from './message.js';
import { LIMITS } from '../app/config.js';
import { nearDuplicates } from '../color/format.js';

const memo = { colors: undefined, url: undefined, saved: undefined };

const setAria = (node, disabled) => node.setAttribute('aria-disabled', String(!!disabled));

/** No result: drop the photo (src) and the swatches so nothing stays decoded in the hidden view. */
function resetView() {
  const img = $('result-photo');
  img.removeAttribute('src'); img.hidden = true;
  $('result-figure').hidden = true;
  clear($('result-placeholder'));
  const list = $('palette-list'); clear(list); list.hidden = true;
  memo.colors = undefined; memo.url = undefined; memo.saved = undefined;
}

export function renderResult(s, h) {
  const r = s.result, view = $('view-result');
  if (!r) { resetView(); return; }
  const saved = r.mode === 'saved';
  view.dataset.mode = r.mode;
  const phase = s.job.phase, busy = phase === 'decoding' || phase === 'waiting-engine' || phase === 'extracting';
  view.dataset.state = busy ? phase : (s.job.error || (r.colors ? 'palette-ready' : 'idle'));
  $('result-title').textContent = saved ? r.name : COPY.yourPalette;

  // photo (solid, true color): blob URL of the file / camera frame / saved thumbnail
  const img = $('result-photo'), ph = $('result-placeholder');
  if (memo.url !== r.previewUrl || memo.saved !== saved) {
    memo.url = r.previewUrl; memo.saved = saved;
    if (r.previewUrl) { img.src = r.previewUrl; img.hidden = false; } else { img.removeAttribute('src'); img.hidden = true; }
  }
  $('result-figure').hidden = !(r.previewUrl || (saved && r.colors));
  clear(ph); ph.hidden = !(saved && !r.previewUrl && r.colors);
  if (!ph.hidden) ph.append(renderStrip(r.colors, { large: true }));

  // palette
  if (memo.colors !== r.colors) {
    memo.colors = r.colors;
    const list = $('palette-list');
    if (r.colors) renderPalette(list, r.colors, h); else clear(list);
    list.hidden = !r.colors;
  }
  const note = $('palette-note');
  if (r.colors && !busy) {
    const only = r.requestedK && r.colors.length < r.requestedK;
    const near = !only && nearDuplicates(r.colors).length > 0;
    note.textContent = only ? COPY.onlyNColors(r.colors.length) : near ? COPY.nearDuplicates : '';
    note.hidden = !note.textContent;
  } else note.hidden = true;

  renderStatus(s, r, saved, busy, h);

  // saved-mode actions
  $('result-saved-actions').hidden = !saved;
  if (saved) {
    const fav = $('btn-result-favorite');
    fav.setAttribute('aria-pressed', String(r.favorite === 1));
    fav.setAttribute('aria-label', `Favorite “${r.name}”`);
    $('btn-result-rename').setAttribute('aria-label', `Rename “${r.name}”`);
    $('btn-result-delete').setAttribute('aria-label', `Delete “${r.name}”`);
  }
  $('btn-copy-all').disabled = !r.colors;
  $('result-unsaved-tools').hidden = saved;
  if (saved) { $('btn-new-photo').className = 'btn btn--secondary'; return; }

  // unsaved tools
  $('stepper-k-value').textContent = String(r.k);
  $('stepper-k-minus').setAttribute('aria-disabled', String(r.k <= LIMITS.kMin));
  $('stepper-k-plus').setAttribute('aria-disabled', String(r.k >= LIMITS.kMax));
  $('btn-update').disabled = !r.hasPrepared || phase === 'decoding';
  const name = $('input-name');
  name.disabled = !r.colors;
  if (document.activeElement !== name && name.value !== r.name) name.value = r.name;

  const dbOk = s.db.status === 'ready';
  const sv = r.saveStatus;
  const save = $('btn-save');
  save.textContent = sv === 'saving' ? COPY.saving : sv === 'saved' ? COPY.savedLabel : COPY.saveLabel;
  setAria(save, !r.colors || busy || sv === 'saving' || sv === 'saved' || !dbOk);
  save.className = sv === 'saved' ? 'btn btn--secondary btn--saved' : 'btn btn--primary';
  $('btn-new-photo').className = 'btn ' + (sv === 'saved' ? 'btn--primary' : 'btn--secondary');
  renderSaveMessage(s, r, dbOk, h);
}

function renderStatus(s, r, saved, busy, h) {
  const box = $('result-status');
  if (saved) { box.hidden = true; return; }
  const phase = s.job.phase;
  if (phase === 'decoding') return renderProgress(box, COPY.decoding);
  if (phase === 'waiting-engine') return renderProgress(box, COPY.engineLoading);
  if (phase === 'extracting') return renderProgress(box, COPY.extracting);
  const err = s.job.error;
  const solo = !r.colors;                    // Save is the one primary action while a palette is on screen
  const again = { label: 'Try again', id: 'btn-retry', onClick: h.retryExtract, primary: solo };
  const other = { label: 'Choose another photo', id: 'btn-error-new-photo', onClick: h.chooseFile };
  if (err === 'decode-failed') return renderBanner(box, { kind: 'error', text: COPY.decodeFailed, buttons: [{ ...other, primary: true }] });
  if (err === 'extract-timeout') return renderBanner(box, { kind: 'error', text: COPY.extractTimeout, buttons: [again, { label: 'Settings', id: 'btn-error-settings', onClick: h.openSettingsSize }] });
  if (err === 'extract-error') return renderBanner(box, { kind: 'error', text: COPY.extractError, buttons: [again, other] });
  if (err === 'engine-failed') return renderBanner(box, { kind: 'error', text: COPY.engineFailed, buttons: [{ ...again, onClick: h.retryEngineAndExtract }, { label: 'Open Repair', id: 'btn-error-repair', onClick: h.openRepair }] });
  if (r.colors) { clear(box); box.hidden = false; box.append(el('p', { class: 'inline-message', text: COPY.colorsFound(r.colors.length) })); return; }
  hideMessage(box);
}

function renderSaveMessage(s, r, dbOk, h) {
  const box = $('save-message');
  const sv = r.saveStatus;
  if (sv === 'error') {
    return renderBanner(box, { kind: 'error', text: COPY.saveError, buttons: [{ label: 'Try again', id: 'btn-save-retry', onClick: h.save, primary: false }, { label: 'Open Repair', id: 'btn-save-repair', onClick: h.openRepair }] });
  }
  if (sv === 'storage-full') {
    const e = r.storageEstimate;
    return renderBanner(box, { kind: 'error', text: COPY.storageFull, body: e ? COPY.storageUsing(formatBytes(e.usage), formatBytes(e.quota)) : undefined,
      buttons: [{ label: 'Export', id: 'btn-save-export', onClick: h.exportNow, primary: false }, { label: 'Open library', id: 'btn-save-library', onClick: h.openLibrary }] });
  }
  if (r.colors && !dbOk && s.db.status !== 'opening') return renderPlain(box, COPY.savingUnavailable);
  hideMessage(box);
}
