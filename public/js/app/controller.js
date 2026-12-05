// Controller (L2): the only writer of state. Wires views, engine (cv-client), image input and storage.
// Rules: one extraction at a time (job token), every wait goes through withTimeout or a client/storage timeout, every failure has a state.
import { getDB, onDbEvent, getSettings, savePalette, getPalette, getThumbnail, estimate, requestPersist, addHistory } from '../storage/index.js';
import { store } from './state.js';
import { go, registerRoute, currentHash } from './nav.js';
import { client, restartEngine } from './engine.js';
import { TIMEOUTS, LIMITS, DEFAULT_SETTINGS, OPENCV_VERSION, extractTimeoutFor, clampK } from './config.js';
import { withTimeout, sleep } from './async.js';
import { dbCall, dbErrorState, flags } from './db-guard.js';
import * as library from './library.js';
import * as panels from './panels.js';
import { copyText } from './clipboard.js';
import { validateFile, probeSize, firstImageFile } from '../image/load-file.js';
import { prepare, resizeTo, fitSize, cloneImageData } from '../image/prepare.js';
import { makeThumbnail, makePreview } from '../image/thumbnail.js';
import { cameraSupported, requestCamera, startPreview, stopStream, captureFrame, cameraStateFor } from '../image/webcam.js';
import { formatRgb, paletteClipboardText } from '../color/format.js';
import { $, focusEl } from '../ui/dom.js';
import { COPY, CAMERA_TEXT, formatDate } from '../ui/copy.js';
import { announce } from '../ui/announce.js';
import { closeDialog } from '../ui/sheets.js';
import { showToast, toastActionButton } from '../ui/toast.js';
import { renderBanner, renderPlain, hideMessage } from '../ui/message.js';
import { renderEngineBanner, renderDbBanner, engineBannerState, BANNER_ANNOUNCE } from '../ui/banners.js';
import { renderResult } from '../ui/result-view.js';
import { renderLibrary, focusTile } from '../ui/library-view.js';
import { flashCopied } from '../ui/swatches.js';

const VIEW_IDS = { start: 'view-start', camera: 'view-camera', result: 'view-result', library: 'view-library' };
const TITLE_IDS = { start: 'start-title', camera: 'camera-title', result: 'result-title', library: 'library-title' };

let jobSeq = 0;          // token of the current photo/extraction job; older jobs are dropped
let photo = null;        // { previewUrl, prepared:ImageData, thumb:Blob|null, source:{kind,fileName,width,height} } (never persisted)
let held = null;         // unsaved result kept while a saved palette is shown
let savedUrl = null;     // blob URL of the saved palette's preview
const cam = { stream: null, seq: 0 };

const setResult = (patch) => store.set({ result: { ...store.get().result, ...patch } });
const setJob = (phase, error = null) => store.set({ job: { phase, error } });
const isBusy = () => ['decoding', 'waiting-engine', 'extracting'].includes(store.get().job.phase);
const modalOpen = () => !!document.querySelector('dialog[open]');

// =================================================================== views and routing
function showView(view, { focus = false, title = COPY.appName } = {}) {
  store.set({ view });
  document.title = title === COPY.appName ? COPY.appName : `${title} · ${COPY.appName}`;
  if (focus && !modalOpen()) focusEl($(TITLE_IDS[view]));
  if (focus) window.scrollTo(0, 0);
}
function applyView({ view, result }) {
  for (const [v, id] of Object.entries(VIEW_IDS)) $(id).hidden = v !== view;
  const inLibrary = view === 'library' || (view === 'result' && result?.mode === 'saved');
  const set = (id, on) => (on ? $(id).setAttribute('aria-current', 'page') : $(id).removeAttribute('aria-current'));
  set('nav-extract', !inLibrary); set('nav-library', inLibrary);
}

function clearSavedView() {
  const r = store.get().result;
  if (r && r.mode === 'saved') store.set({ result: held });
  held = null;
  if (savedUrl) { URL.revokeObjectURL(savedUrl); savedUrl = null; }
}

/** A result that was saved is done: once the user leaves Extract, release the photo and start fresh next time. */
function dropSavedDraft() {
  const r = store.get().result;
  if (!r || r.mode !== 'unsaved' || r.saveStatus !== 'saved') return;
  jobSeq++;
  releasePhoto();                                  // revokes the preview URL, drops prepared ImageData and thumbnail
  held = null;
  store.set({ result: null, job: { phase: 'idle', error: null } });
}

async function route({ focus = false, focusId } = {}) {
  const h = currentHash();
  if (h !== '#/camera') stopCamera();
  if (h === '#/library' || h === '#/start' || h === '#/camera' || h.startsWith('#/palette/')) dropSavedDraft();
  if (h.startsWith('#/palette/')) return showSaved(decodeURIComponent(h.slice(10)), { focus });
  if (h === '#/library') { clearSavedView(); return showLibrary({ focus, focusId }); }
  if (h === '#/camera') {
    if (cam.stream || store.get().camera.status !== 'idle') return showView('camera', { focus, title: 'Camera' });
    history.replaceState(null, '', '#/start');
    return showView('start', { focus });
  }
  clearSavedView();
  if (h === '#/start') return showView('start', { focus });
  return store.get().result ? showView('result', { focus }) : showView('start', { focus });
}

async function showLibrary({ focus, focusId } = {}) {
  showView('library', { focus: focus && !focusId, title: 'Library' });
  const lib = store.get().library;
  if (library.libraryNeedsLoad() || lib.status !== 'ready') await library.loadLibrary();
  if (focusId) focusTile(focusId, 'open', $('library-title'));
}

async function showSaved(id, { focus }) {
  const cur = store.get().result;
  if (cur && cur.mode === 'unsaved') held = cur;
  try {
    const [palette, blob] = await dbCall(() => Promise.all([getPalette(id), getThumbnail(id).catch(() => null)]), TIMEOUTS.dbListMs, 'LIST_TIMEOUT');
    if (!palette) throw new Error('missing');
    if (savedUrl) URL.revokeObjectURL(savedUrl);
    savedUrl = blob ? URL.createObjectURL(blob) : null;
    store.set({ result: { mode: 'saved', id: palette.id, name: palette.name, colors: palette.colors, k: palette.params?.k ?? palette.colors.length, requestedK: null,
      previewUrl: savedUrl, hasPrepared: false, saveStatus: 'saved', favorite: palette.favorite, createdAt: palette.createdAt }, job: { phase: 'idle', error: null } });
    showView('result', { focus, title: palette.name });
  } catch {
    history.replaceState(null, '', '#/library');
    return showLibrary({ focus });
  }
}

// =================================================================== start view: choosing photos
function showStartMessage({ id, text, announceText, buttons }) {
  $('start-message').dataset.state = id;
  renderBanner($('start-message'), { kind: 'error', text, buttons, inline: true });
  announce(announceText || text);
}
const openPicker = () => $('file-input').click();

async function handleFile(file) {
  const problem = validateFile(file);
  if (problem) {
    go('#/start');
    const tooLarge = problem === 'too-large';
    showStartMessage({ id: 'unsupported-file', text: tooLarge ? COPY.tooLarge : COPY.notAnImage, announceText: tooLarge ? COPY.tooLargeAnnounce : COPY.notAnImageAnnounce,
      buttons: [{ label: 'Choose another photo', id: 'btn-start-retry', onClick: openPicker, primary: true }] });
    return;
  }
  hideMessage($('start-message'));
  return startPhoto({ kind: 'upload', file });
}

/** After a failure, move focus to the result title (the error banner follows it in reading order). */
function focusAfterError() { if (!modalOpen()) focusEl($('result-title')); }

const defaultName = (fileName) => (String(fileName || '').replace(/\.[^.]*$/, '').trim() || 'Photo').slice(0, LIMITS.nameMax);

function releasePhoto() {
  if (photo?.previewUrl) URL.revokeObjectURL(photo.previewUrl);
  photo = null;
}

function freshResult(name, previewUrl) {
  return { mode: 'unsaved', id: null, draftId: null, name, colors: null, k: store.get().settings.k, requestedK: null, compactness: null, previewUrl,
    hasPrepared: false, saveStatus: 'idle', storageEstimate: null, favorite: 0 };
}

/** source: { kind:'upload', file } | { kind:'webcam', bitmap }. Decode -> downscale -> thumbnail -> extract. */
async function startPhoto(source) {
  const seq = ++jobSeq;
  clearSavedView(); held = null;
  stopCamera();
  releasePhoto();
  const { settings } = store.get();
  const isCam = source.kind === 'webcam';
  const previewUrl = isCam ? null : URL.createObjectURL(source.file);
  photo = { previewUrl, prepared: null, thumb: null, source: { kind: source.kind, fileName: isCam ? null : source.file.name, width: 0, height: 0 } };
  store.set({ result: freshResult(isCam ? COPY.cameraPhotoName(formatDate(Date.now())) : defaultName(source.file.name), previewUrl) });
  setJob('decoding');
  go('#/extract');
  announce(COPY.decoding.replace('…', ''));
  try {
    const out = await withTimeout(decodeAndPrepare(source, settings.maxSide, seq), TIMEOUTS.decodeMs, 'DECODE_TIMEOUT');
    if (seq !== jobSeq) return;
    Object.assign(photo, { prepared: out.imageData, thumb: out.thumb });
    photo.source.width = out.srcWidth; photo.source.height = out.srcHeight;
    setResult({ hasPrepared: true });
  } catch (e) {
    if (seq !== jobSeq) return;
    console.warn('decode failed', e);
    if (photo?.previewUrl) URL.revokeObjectURL(photo.previewUrl);
    photo = null;
    setResult({ previewUrl: null, hasPrepared: false });
    setJob('idle', 'decode-failed');
    announce('Can’t read this photo');
    focusAfterError();
    return;
  }
  return runExtract(seq, { first: true });
}

async function decodeAndPrepare(source, maxSide, seq) {
  const src = source.bitmap || source.file;
  const bitmaps = [source.bitmap].filter(Boolean);
  try {
    const size = source.bitmap ? { width: source.bitmap.width, height: source.bitmap.height } : await probeSize(src);
    if (source.kind === 'webcam') {
      const blob = await makePreview(source.bitmap).catch(() => null);
      if (blob && seq === jobSeq && photo) { photo.previewUrl = URL.createObjectURL(blob); setResult({ previewUrl: photo.previewUrl }); }
    }
    // decode + shrink straight to the target sizes (no full-size canvas on the main thread)
    const [small, tiny] = await Promise.all([resizeTo(src, fitSize(size.width, size.height, maxSide)), resizeTo(src, fitSize(size.width, size.height, LIMITS.thumbSide))]);
    bitmaps.push(small, tiny);
    const { imageData } = prepare(small, maxSide);                        // <= maxSide, before the engine
    const thumb = await makeThumbnail(tiny).catch(() => null);            // before any DB transaction
    return { imageData, thumb, srcWidth: size.width, srcHeight: size.height };
  } finally { for (const b of bitmaps) b.close(); }
}

// =================================================================== extraction
const ENGINE_DOWN = new Set(['LOAD_TIMEOUT', 'LOAD_FAILED', 'WORKER_CRASHED', 'NOT_READY', 'RESTARTED', 'DISPOSED']);
function failureFor(e) {
  if (e?.code === 'TIMEOUT') return ['extract-timeout', COPY.extractTimeoutAnnounce];
  if (ENGINE_DOWN.has(e?.code)) return ['engine-failed', 'The color engine didn’t start'];
  return ['extract-error', 'Couldn’t find colors in this photo'];
}

async function runExtract(seq, { first = false, k } = {}) {
  const s = store.get();
  if (!photo?.prepared) return;
  const params = { k: k ?? s.result.k, colorSpace: s.settings.colorSpace, attempts: s.settings.attempts, alphaThreshold: s.settings.alphaThreshold };
  const ready = s.engine.status === 'ready' || s.engine.status === 'busy';
  setJob(ready ? 'extracting' : 'waiting-engine');
  announce(ready ? 'Finding colors' : 'Preparing color engine');
  try {
    const out = await client.extract(cloneImageData(photo.prepared), params, { timeoutMs: extractTimeoutFor(s.settings.maxSide) });
    if (seq !== jobSeq) return;                                           // a newer photo/update won
    setResult({ colors: out.colors, compactness: out.compactness, requestedK: params.k, draftId: crypto.randomUUID(), saveStatus: 'idle', storageEstimate: null });
    setJob('idle');
    announce(COPY.paletteReady(out.colors.length));
    if (first && !modalOpen()) focusEl($('result-title'));
    if (store.get().db.status === 'ready') addHistory('extract').catch(() => {});
  } catch (e) {
    if (seq !== jobSeq) return;
    const [id, say] = failureFor(e);
    console.warn('extract failed', e?.code, e?.message);
    setJob('idle', id);
    announce(say);
    focusAfterError();
  }
}

function retryExtract() { runExtract(++jobSeq); }
function updatePalette() {
  const r = store.get().result;
  if (!r || r.mode !== 'unsaved' || !photo?.prepared) return;
  if (r.saveStatus === 'saved') setResult({ saveStatus: 'idle' });          // a changed palette is unsaved again (kept when leaving)
  runExtract(++jobSeq, { k: r.k });
}
function retryEngineAndExtract() {
  const seq = ++jobSeq;
  restartEngine();                       // client queues the next extract until ready (bounded by the 30 s start limit)
  runExtract(seq);
}

// engine becomes busy -> the job moved from "Preparing color engine" to "Finding colors"
function onEngineStatus(engine) {
  const job = store.get().job;
  if (job.phase === 'waiting-engine' && engine.status === 'busy') { setJob('extracting'); announce('Finding colors'); }
}

// =================================================================== saving
async function save() {
  const s = store.get(), r = s.result;
  if (!r || r.mode !== 'unsaved' || !r.colors || !photo) return;
  if ($('btn-save').getAttribute('aria-disabled') === 'true') {
    if (s.db.status !== 'ready' && s.db.status !== 'opening') announce(COPY.savingUnavailable);
    return;
  }
  const name = ($('input-name').value.trim() || r.name).slice(0, LIMITS.nameMax);
  setResult({ name, saveStatus: 'saving' });
  announce('Saving');
  const record = {
    id: r.draftId,                                                         // same id on retry: put() is idempotent, no duplicates
    name, source: { ...photo.source },
    params: { k: r.requestedK, colorSpace: s.settings.colorSpace, maxSide: s.settings.maxSide, attempts: s.settings.attempts, opencv: OPENCV_VERSION },
    colors: r.colors, compactness: r.compactness, favorite: 0, tags: [],
  };
  try {
    const rec = await dbCall(() => savePalette(record, photo.thumb), TIMEOUTS.saveMs, 'SAVE_TIMEOUT');
    setResult({ saveStatus: 'saved', id: rec.id, name: rec.name });
    library.markLibraryDirty();
    showToast({ text: COPY.saved, ms: TIMEOUTS.toastLongMs, action: { label: 'View', id: 'toast-view', onClick: () => go('#/library', { focus: true, focusId: rec.id }) } });
    announce(COPY.saved);
    if (!store.get().settings.persistAsked) requestPersist().then(() => store.set({ settings: { ...store.get().settings, persistAsked: true } }), () => {});
  } catch (e) {
    if (e?.code === 'QUOTA') {
      const est = await estimate();
      setResult({ saveStatus: 'storage-full', storageEstimate: est });
      announce(COPY.storageFull, { urgent: true });
    } else if (e?.code === 'VERSION') {
      setResult({ saveStatus: 'idle' });                                   // the banner already says Reload
    } else {
      setResult({ saveStatus: 'error' });
      announce(COPY.saveError, { urgent: true });
    }
  }
}

// =================================================================== copy
async function copy(text, toastText, li) {
  const ok = await copyText(text);
  if (ok) { flashCopied(li); showToast({ text: toastText, ms: TIMEOUTS.toastCopyMs }); announce(toastText); }
  else { showToast({ text: COPY.copyError, ms: TIMEOUTS.toastErrorMs, error: true }); announce('Couldn’t copy'); }
}
const resultHandlers = {
  onCopyHex: (c, i, li) => copy(c.hex, COPY.copied(c.hex), li),
  onCopyRgb: (c) => copy(formatRgb(c.rgb), COPY.copied(formatRgb(c.rgb))),
};

// =================================================================== camera
function setCamera(status, message = null) { store.set({ camera: { status, message } }); }

function renderCamera({ status, message }) {
  const box = $('camera-message'), stage = $('camera-stage');
  stage.hidden = status !== 'ready';
  $('btn-capture').hidden = status !== 'ready';
  if (status === 'asking') { renderBanner(box, { text: COPY.cameraAsking, body: COPY.cameraAskingBody, wait: true }); box.dataset.state = 'camera-asking'; }
  else if (status === 'ready') { renderPlain(box, COPY.cameraReady); }
  else if (message) {
    const choose = { label: 'Choose photo', id: 'btn-camera-choose', onClick: () => { stopCamera(); go('#/start'); openPicker(); } };
    const again = { label: 'Try again', id: 'btn-camera-retry', onClick: () => openCamera() };
    const order = message.id === 'camera-no-answer' || message.id === 'camera-busy' ? [{ ...again, primary: true }, choose] : [{ ...choose, primary: true }, again];
    renderBanner(box, { kind: 'error', text: CAMERA_TEXT[message.id], buttons: order });
    box.dataset.state = message.id;
  } else hideMessage(box);
  if (status === 'ready') { box.dataset.state = 'camera-ready'; }
}

function stopCamera() {
  cam.seq++;
  stopStream(cam.stream);
  cam.stream = null;
  const v = $('camera-preview');
  if (v.srcObject) v.srcObject = null;
  if (store.get().camera.status !== 'idle') setCamera('idle');
}

async function openCamera() {
  if (!cameraSupported()) { announce(COPY.cameraInsecure); return; }
  stopCamera();
  const seq = cam.seq;
  setCamera('asking');
  go('#/camera', { focus: true });
  announce('Waiting for camera permission');
  let stream = null;
  try {
    stream = await requestCamera();
    if (seq !== cam.seq) { stopStream(stream); return; }                  // cancelled while the prompt was open
    cam.stream = stream;
    await startPreview($('camera-preview'), stream);
    if (seq !== cam.seq) return;
    setCamera('ready');
    announce(COPY.cameraReadyAnnounce);
    focusEl($('btn-capture'));
  } catch (e) {
    if (seq !== cam.seq) { stopStream(stream); return; }
    stopStream(stream); cam.stream = null;
    const id = cameraStateFor(e);
    setCamera(id, { id });
    announce(COPY.cameraAnnounce[id]);
  }
}

async function capture() {
  if (!cam.stream) return;
  let bitmap;
  try { bitmap = await captureFrame($('camera-preview')); }
  catch { stopCamera(); setCamera('camera-unavailable', { id: 'camera-unavailable' }); announce(COPY.cameraAnnounce['camera-unavailable']); return; }
  stopCamera();                                                            // tracks stop at once: the camera light goes off
  await startPhoto({ kind: 'webcam', bitmap });
}

// =================================================================== db
let libErrorShown = false;
let bannerSeen = { engine: '', db: '' };      // last banner state announced, so each change is announced once
// getDB() rejects with ABORT ("closed while it was opening") when a reset/restart closed the library mid-open. That is not a failure:
// wait for the reset to finish (bounded), then open once more. Transaction ABORTs never come from the getDB() await, so they are untouched.
const isOpenAbort = (e) => e?.openAborted === true;       // marker set by storage/db.js when closeDB()/deleteDatabase() interrupts an open
async function initDb(retried = false) {
  store.set({ db: { status: 'opening' } });
  try {
    try { await withTimeout(getDB(), TIMEOUTS.dbOpenMs + 2000, 'DB_OPEN_TIMEOUT'); }
    catch (e) {
      if (!isOpenAbort(e) || retried) throw e;
      for (let t = 0; flags.resetting && t < TIMEOUTS.resetMs + 2000; t += 100) await sleep(100);
      return initDb(true);
    }
    const saved = await dbCall(() => getSettings(), TIMEOUTS.dbOpenMs, 'DB_OPEN_TIMEOUT');
    store.set({ db: { status: 'ready' }, settings: sanitizeSettings(saved) });
    if (store.get().view === 'library' || store.get().library.status !== 'ready') library.loadLibrary();
  } catch (e) {
    console.warn('library open failed', e);
    if (store.get().db.status !== 'outdated') store.set({ db: dbErrorState(e) });
    store.set({ library: { ...store.get().library, status: 'error', items: [], total: 0 } });
  }
}

function sanitizeSettings(s) {
  return {
    ...store.get().settings, ...s,
    k: clampK(s.k), colorSpace: s.colorSpace === 'rgb' ? 'rgb' : 'lab',
    maxSide: LIMITS.sizeOptions.includes(s.maxSide) ? s.maxSide : DEFAULT_SETTINGS.maxSide,
    attempts: LIMITS.attemptOptions.includes(s.attempts) ? s.attempts : DEFAULT_SETTINGS.attempts,
  };
}

function onDb(ev) {
  if (ev.type === 'deleted' && ev.late) {                                   // a blocked reset finished after the other tabs closed
    flags.resetting = false;
    closeDialog($('dialog-reset')); closeDialog($('sheet-repair')); closeDialog($('sheet-settings'));   // late path: the opener may be gone, so close the sheets
    afterReset(); initDb();
    showToast({ text: COPY.resetDone, ms: TIMEOUTS.toastLongMs }); announce(COPY.resetDone);
    return;
  }
  if (flags.resetting) return;
  const st = store.get().db.status;
  if (ev.type === 'blocked' && (st === 'opening' || st === 'blocked' || st === 'failed')) store.set({ db: { ...store.get().db, status: 'blocked' } });
  else if (ev.type === 'versionchange') store.set({ db: { ...store.get().db, status: 'outdated' } });
  else if (ev.type === 'closed' && ev.reason === 'abnormal' && st === 'ready') store.set({ db: { ...store.get().db, status: 'failed' } });
}

// =================================================================== library actions + sheets
function openRepair() { panels.openRepair({ opener: document.activeElement }); }

const libraryHandlers = {
  open: (id) => go(`#/palette/${encodeURIComponent(id)}`, { focus: true }),
  fav: async (id) => { await library.toggleFavorite(id); focusTile(id, 'fav', $('filter-favorites')); },
  rename: (id) => {
    const it = store.get().library.items.find((i) => i.palette.id === id);
    if (!it) return;
    panels.openRename({ name: it.palette.name, opener: document.activeElement, onSave: async (name) => { await library.renameTo(id, name); focusTile(id, 'rename'); } });
  },
  del: (id) => library.removePalette(id),
};

function showLibraryMessage(opts) {
  const box = $('library-message');
  if (!opts) return hideMessage(box);
  renderBanner(box, { kind: 'error', ...opts });
}

async function doExport(where) {
  if (where === 'library') {
    if ($('btn-export').getAttribute('aria-disabled') === 'true') return;
    store.set({ library: { ...store.get().library, busy: 'export' } }); announce('Exporting');
  }
  try { await library.exportNow(); showLibraryMessage(null); }
  catch (e) {
    console.warn('export failed', e);
    if (where === 'library') {
      showLibraryMessage({ text: COPY.exportError, buttons: [{ label: 'Try again', id: 'btn-export-retry', onClick: () => doExport('library'), primary: true }, { label: 'Open Repair', id: 'btn-export-repair', onClick: openRepair }] });
    } else showToast({ text: COPY.exportError, ms: TIMEOUTS.toastErrorMs, error: true });
    announce(COPY.exportError);
  } finally { if (where === 'library') store.set({ library: { ...store.get().library, busy: null } }); }
}

async function doImport(file) {
  if (!file) return;
  store.set({ library: { ...store.get().library, busy: 'import' } }); announce('Importing');
  try {
    const res = await library.importFromFile(file);
    showLibraryMessage(null);
    showToast({ text: COPY.imported(res.imported, res.duplicates), ms: TIMEOUTS.toastLongMs });
    announce(`Imported ${COPY.libraryCount(res.imported)}`);
    await library.loadLibrary();
  } catch (e) {
    console.warn('import failed', e);
    const again = { label: 'Choose another file', id: 'btn-import-retry', onClick: () => $('input-import').click(), primary: true };
    if (e.importKind === 'quota') {
      showLibraryMessage({ text: COPY.storageFull, buttons: [{ label: 'Export', id: 'btn-import-export', onClick: () => doExport('library'), primary: true }] });
      announce(COPY.storageFull, { urgent: true });
    } else if (e.importKind === 'newer') {
      showLibraryMessage({ text: COPY.importNewer, buttons: [{ label: 'Reload', id: 'btn-import-reload', onClick: () => location.reload(), primary: true }, again] });
      announce(COPY.importFailedAnnounce);
    } else {
      showLibraryMessage({ text: COPY.importFailed, buttons: [again] });
      announce(COPY.importFailedAnnounce);
    }
  } finally { store.set({ library: { ...store.get().library, busy: null } }); $('input-import').value = ''; }
}

function afterReset() {
  library.markLibraryDirty();
  store.set({ settings: { ...DEFAULT_SETTINGS } });
  store.set({ library: { ...store.get().library, status: 'ready', items: [], total: 0, favoritesOnly: false }, db: { status: 'ready' } });
  if (store.get().view === 'library') library.loadLibrary();
}

// =================================================================== rendering glue
function scheduleRender() {
  if (scheduleRender.q) return;
  scheduleRender.q = true;
  queueMicrotask(() => { scheduleRender.q = false; renderResult(store.get(), resultUi); });
}
const resultUi = {
  ...resultHandlers,
  retryExtract, retryEngineAndExtract, save,
  chooseFile: openPicker,
  openRepair,
  openSettingsSize: () => panels.openSettings({ opener: document.activeElement, focus: '#set-size' }),
  exportNow: () => doExport('result'),
  openLibrary: () => go('#/library', { focus: true }),
};

function wireStore() {
  store.watch((s) => s.view, () => applyView(store.get()));
  store.watch((s) => s.result, () => { applyView(store.get()); scheduleRender(); });
  store.watch((s) => s.job, scheduleRender);
  store.watch((s) => s.db, scheduleRender);
  store.watch((s) => s.camera, (c) => renderCamera(c));
  store.watch((s) => s.library, (lib) => {
    renderLibrary(lib, libraryHandlers);
    if (lib.status === 'error') {
      const st = store.get().db.status;
      renderBanner($('library-message'), { kind: 'error', text: st === 'outdated' ? COPY.dbOutdated : st === 'version' ? COPY.dbVersionError : COPY.dbOpenFailed });
      libErrorShown = true;
    } else if (libErrorShown) { libErrorShown = false; hideMessage($('library-message')); }
  });
  store.watch((s) => s.engine, (engine) => {
    renderEngineBanner(engine, bannerHandlers);
    const id = engineBannerState(engine) || '';
    if (id !== bannerSeen.engine) { bannerSeen = { ...bannerSeen, engine: id }; if (id) announce(BANNER_ANNOUNCE[id]); }
    onEngineStatus(engine);
  });
  store.watch((s) => s.db, (db) => {
    renderDbBanner(db, bannerHandlers);
    const id = $('banner-db').dataset.state || '';
    if (id !== bannerSeen.db) { bannerSeen = { ...bannerSeen, db: id }; if (id) announce(BANNER_ANNOUNCE[id], { urgent: id === 'db-open-failed' }); }
  });
}

const bannerHandlers = {
  retryEngine: () => { restartEngine(); },
  openRepair,
  retryDb: () => initDb(),
  reload: () => location.reload(),
};

// =================================================================== events
const isTextField = (t) => t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);

function wireEvents() {
  // navigation
  for (const [id, hash] of [['nav-extract', '#/extract'], ['nav-library', '#/library']]) {
    $(id).addEventListener('click', (e) => { e.preventDefault(); go(hash, { focus: true }); });
  }
  window.addEventListener('hashchange', () => route({ focus: true }));
  $('btn-settings').addEventListener('click', (e) => panels.openSettings({ opener: e.currentTarget }));
  $('btn-repair').addEventListener('click', (e) => panels.openRepair({ opener: e.currentTarget }));

  // start
  $('btn-choose-photo').addEventListener('click', openPicker);
  $('btn-empty-choose').addEventListener('click', () => { go('#/start'); openPicker(); });
  $('file-input').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) handleFile(f); });
  for (const id of ['btn-use-camera', 'btn-empty-camera']) {
    $(id).addEventListener('click', () => {
      if ($(id).getAttribute('aria-disabled') === 'true') { announce(COPY.cameraInsecure); return; }
      openCamera();
    });
  }
  const dz = $('drop-zone');
  window.addEventListener('dragenter', (e) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); dz.dataset.dragging = 'true'; } });
  window.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; dz.dataset.dragging = 'true'; } });
  window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) delete dz.dataset.dragging; });
  window.addEventListener('drop', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault(); delete dz.dataset.dragging;
    const f = firstImageFile(e.dataTransfer);
    if (f) handleFile(f);
  });
  document.addEventListener('paste', (e) => {
    if (isTextField(e.target) || modalOpen()) return;
    const f = firstImageFile(e.clipboardData);
    if (f && f.type.startsWith('image/')) { e.preventDefault(); handleFile(f); }
  });

  // camera
  $('btn-capture').addEventListener('click', capture);
  const leaveCamera = () => { stopCamera(); go('#/start', { focus: true }); };
  $('btn-camera-cancel').addEventListener('click', leaveCamera);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && store.get().view === 'camera' && !modalOpen()) leaveCamera(); });
  window.addEventListener('pagehide', stopCamera);

  // result
  $('btn-copy-all').addEventListener('click', () => { const c = store.get().result?.colors; if (c) copy(paletteClipboardText(c), COPY.copiedAll(c.length)); });
  for (const [id, d] of [['stepper-k-minus', -1], ['stepper-k-plus', 1]]) {
    $(id).addEventListener('click', () => {
      const r = store.get().result;
      if (r?.mode !== 'unsaved') return;
      if ($(id).getAttribute('aria-disabled') === 'true') { announce(d < 0 ? COPY.kMin(LIMITS.kMin) : COPY.kMax(LIMITS.kMax)); return; }
      setResult({ k: clampK(r.k + d) });
    });
  }
  $('btn-update').addEventListener('click', updatePalette);
  $('btn-save').addEventListener('click', save);
  $('input-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
  $('btn-new-photo').addEventListener('click', () => go('#/start', { focus: true }));
  $('btn-result-favorite').addEventListener('click', async () => { const r = store.get().result; await library.toggleFavorite(r.id, r.favorite); $('btn-result-favorite').focus(); });
  $('btn-result-rename').addEventListener('click', (e) => {
    const r = store.get().result;
    panels.openRename({ name: r.name, opener: e.currentTarget, onSave: async (name) => { await library.renameTo(r.id, name); $('btn-result-rename').focus(); } });
  });
  $('btn-result-delete').addEventListener('click', () => { const r = store.get().result; library.removePalette(r.id, { from: 'result' }); });

  // library
  $('filter-favorites').addEventListener('click', () => library.setFavoritesOnly(!store.get().library.favoritesOnly));
  $('btn-library-more').addEventListener('click', () => library.loadLibrary({ append: true }));
  $('btn-export').addEventListener('click', () => doExport('library'));
  $('btn-import').addEventListener('click', () => { if ($('btn-import').getAttribute('aria-disabled') !== 'true') $('input-import').click(); });
  $('input-import').addEventListener('change', (e) => doImport(e.target.files[0]));

  // undo with Ctrl/Cmd+Z while the Undo toast is visible
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && library.hasUndo() && toastActionButton() && !isTextField(e.target)) { e.preventDefault(); library.undoDelete(); }
  });
}

// =================================================================== boot
export function init() {
  // camera-insecure: explain, never silently dead
  if (!cameraSupported()) {
    $('btn-use-camera').setAttribute('aria-disabled', 'true'); $('btn-empty-camera').setAttribute('aria-disabled', 'true');
    $('camera-purpose').textContent = COPY.cameraInsecure;
  }
  panels.initSettings(); panels.initRename(); panels.initRepair(); panels.initReset();
  panels.setResetDoneHandler(afterReset);
  registerRoute(route);
  wireStore();
  wireEvents();
  onDbEvent(onDb);
  window.addEventListener('online', () => renderEngineBanner(store.get().engine, bannerHandlers));
  window.addEventListener('offline', () => renderEngineBanner(store.get().engine, bannerHandlers));
  route({ focus: false });
  initDb();
  announce('');
}
