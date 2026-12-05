// All user-facing strings, from docs/ux-spec.md §3-§5. Curly quotes and the ellipsis character are intentional.
// Never put technical words (OpenCV, worker, IndexedDB...) here, except in TECH_* used by the Repair details.
export const COPY = Object.freeze({
  appName: 'Color Palette Extractor',
  privacyLine: 'Photos and palettes stay on this device.',
  libraryNote: 'Your library lives only in this browser on this device. Clearing site data or using a private window removes it. Export a backup now and then.',
  libraryStatement: 'Your library lives only in this browser on this device.',

  // 3.1 engine
  engineLoading: 'Preparing color engine…',
  engineFailed: 'The color engine didn’t start. Try again, or open Repair.',
  engineOffline: 'You’re offline, so the color engine can’t load. Connect to the internet and try again.',
  engineRestarting: 'Restarting color engine…',
  engineRestarted: 'Color engine restarted',
  // 3.2 photo
  emptyTitle: 'Choose a photo to extract its colors',
  emptyBody: 'Palettes you save appear here. Your library lives only in this browser on this device.',
  notAnImage: 'This file isn’t a photo. Choose a JPEG, PNG or WebP image.',
  tooLarge: 'This photo is larger than 30 MB. Choose a smaller one.',
  notAnImageAnnounce: 'This file isn’t a photo',
  tooLargeAnnounce: 'This photo is too large',
  decoding: 'Reading photo…',
  decodeFailed: 'Can’t read this photo. Try a JPEG, PNG or WebP image.',
  extracting: 'Finding colors…',
  extractTimeout: 'This took too long. Try fewer colors or a smaller size.',
  extractTimeoutAnnounce: 'Extraction took too long',
  extractError: 'Couldn’t find colors in this photo. Try another photo or fewer colors.',
  onlyNColors: (n) => `This photo has only ${n} main color${n === 1 ? '' : 's'}.`,
  nearDuplicates: 'Two colors look almost the same. Try fewer colors.',
  colorsFound: (n) => `${n} color${n === 1 ? '' : 's'} found`,
  paletteReady: (n) => `Palette ready, ${n} color${n === 1 ? '' : 's'}`,
  paletteLabel: (n) => `Palette, ${n} color${n === 1 ? '' : 's'}`,
  yourPalette: 'Your palette',
  yourPhoto: 'Your photo',
  // 3.3 saving, library
  saving: 'Saving…', saveLabel: 'Save to library', savedLabel: 'Saved',
  saved: 'Saved to library',
  saveError: 'Couldn’t save this palette. Try again.',
  deleteError: 'Couldn’t delete this palette. Try again.',
  renameError: 'Couldn’t rename this palette. Try again.',
  favoriteError: 'Couldn’t change this favorite. Try again.',
  restoreError: 'Couldn’t undo the delete. Try again.',
  undoHint: (mac) => `Press ${mac ? 'Command' : 'Control'} Z to undo.`,
  copiedDetails: 'Copied details',
  exportedContinue: 'Library exported. You can continue now.',
  resetCountUnknown: 'Delete all app data?',
  resetBlockedBody: 'If you close them, the app data will be deleted then.',
  storageFull: 'Storage is full. Export your library or delete old palettes, then save again.',
  storageUsing: (used, total) => `Using ${used} of ${total}.`,
  savingUnavailable: 'Saving isn’t available right now.',
  libraryLoading: 'Loading library…',
  libraryCount: (n) => `${n} palette${n === 1 ? '' : 's'}`,
  noFavorites: 'No favorites yet.',
  dbOpenFailed: 'The library can’t open. This can happen in a private window or when the browser blocks storage. You can still find colors.',
  dbBlocked: 'Close other tabs of this app to finish updating.',
  dbOutdated: 'This app was updated in another tab. Reload to keep working.',
  dbVersionError: 'A newer version of this app is available. Reload to get it.',
  dbRepair: 'The library can’t open. Open Repair to export what you can or reset app data.',
  repairIntroRepair: 'The library can’t open. Export what you can, then reset app data.',
  repairIntro: 'Something not working? Try these steps in order.',
  // 3.4
  deleted: (name) => `Deleted “${name}”`,
  restored: (name) => `Restored “${name}”`,
  renamedTo: (name) => `Renamed to “${name}”`,
  renameEmpty: 'Enter a name for this palette.',
  favOn: (name) => `Added “${name}” to favorites`,
  favOff: (name) => `Removed “${name}” from favorites`,
  copied: (hex) => `Copied ${hex}`,
  copiedAll: (n) => `Copied ${n} color${n === 1 ? '' : 's'}`,
  copyError: 'Couldn’t copy. Select the code and copy it yourself.',
  copyHint: 'Copies the HEX code',
  // 3.5
  exportEmpty: 'Nothing to export yet.',
  exporting: 'Exporting…',
  exportDone: 'Library exported',
  exportDoneBody: (file) => `Saved as ${file}. Small preview pictures aren’t included.`,
  exportError: 'Couldn’t export the library. Try again.',
  importing: 'Importing…',
  imported: (n, dup) => `Imported ${n} palette${n === 1 ? '' : 's'}${dup ? ` · ${dup} ${dup === 1 ? 'was' : 'were'} already in your library` : ''}`,
  importFailed: 'This file isn’t a palette backup. Choose a file you exported from this app.',
  importNewer: 'This backup is from a newer version of the app. Reload this page and try again.',
  importFailedAnnounce: 'Can’t import this file',
  // 3.6 camera
  cameraPurpose: 'The camera takes one photo to find its colors. It never leaves this device.',
  cameraInsecure: 'The camera needs a secure page (https). Choose a photo instead.',
  cameraAsking: 'Waiting for camera permission…',
  cameraAskingBody: 'Allow camera access in the address bar.',
  cameraReady: 'Point the camera at what you want to capture.',
  cameraReadyAnnounce: 'Camera is on. Press Take photo',
  cameraNoAnswer: 'The camera didn’t respond. Allow camera access in your browser’s address bar, or choose a photo instead.',
  cameraDenied: 'Camera access is off. Turn it on in your browser’s site settings, or choose a photo instead.',
  cameraNone: 'No camera found. Connect a camera or choose a photo instead.',
  cameraBusy: 'The camera is in use by another app. Close it, then try again, or choose a photo instead.',
  cameraUnavailable: 'The camera can’t start. Choose a photo instead.',
  cameraAnnounce: {
    'camera-no-answer': 'The camera didn’t respond', 'camera-denied': 'Camera access is off', 'camera-none': 'No camera found',
    'camera-busy': 'The camera is in use by another app', 'camera-unavailable': 'The camera can’t start',
  },
  cameraPhotoName: (date) => `Camera photo, ${date}`,
  // 3.7 reset
  reset1Title: 'Reset app data?',
  reset1Body: () => 'This deletes all saved palettes and settings from this browser. This can’t be undone. Export first to keep a backup.',
  reset2Title: () => 'Delete all app data?',
  reset2Body: 'This deletes every saved palette, preview and setting from this browser. This can’t be undone.',
  resetting: 'Deleting…',
  resetConfirm: 'Delete all app data',
  resetBlocked: 'Close other tabs of this app, then try again.',
  resetPending: 'Other tabs of this app are still open. Close the other tabs and the reset finishes by itself.',
  kMin: (n) => `Minimum is ${n} colors`,
  kMax: (n) => `Maximum is ${n} colors`,
  resetDone: 'All app data deleted. The app is empty now.',
  resetError: 'Couldn’t delete the app data. Close other tabs and reload the page.',
  storageUnknown: 'Storage details aren’t available in this browser.',
  persistYes: 'Protected. The browser keeps your saved palettes unless you clear site data.',
  persistNo: 'Not protected. The browser may remove saved palettes if the device runs low on space. Export a backup now and then.',
  // repair
  engineStatus: { ready: 'Ready', loading: 'Starting…', restarting: 'Starting…', error: 'Didn’t start', busy: 'Ready' },
  engineMemory: (mb) => `Engine memory: ${mb} MB`,
  notAvailable: 'Not available',
  restartExplain: 'Fixes a stuck or slow color engine. Your saved palettes are not touched.',
  exportExplain: 'Makes a backup file you can import later.',
  resetExplain: 'Deletes all saved palettes and settings in this browser.',
  storageUsingAbout: (used, total) => `Using about ${used} of ${total}`,
  libraryCountRepair: (n) => `${n} palette${n === 1 ? '' : 's'} saved in this browser.`,
  // settings
  settingsFooter: 'Changes apply to the next photo.',
  kHint: 'More colors show finer detail. Fewer colors give a simpler palette.',
  spaceHint: 'Natural matches how people see color. Simple is a little faster.',
  sizeHint: 'Larger sizes can find finer colors but take longer.',
  accuracyHint: 'Careful takes longer and may give steadier results.',
  accuracyLabels: { 1: 'Fast (1 try)', 3: 'Balanced (3 tries, recommended)', 5: 'Careful (5 tries)' },
  sizeLabel: (px) => (px === 200 ? '200 px (recommended)' : `${px} px`),
  settingsUnsaved: 'Couldn’t save the settings. They apply until you close this page.',
});

// 4.1 How to recover (rendered in Repair; how-it-works.html has the same text as static HTML).
export const RECOVER_INTRO = 'If something is stuck or looks wrong, try these steps in order.';
export const RECOVER_STEPS = Object.freeze([
  ['Wait a moment.', 'The first start downloads about 11 MB, which can take a while on a slow connection. After 30 seconds the app tells you if it didn’t start.'],
  ['Try again.', 'Use the Try again button, or open Repair and choose Restart engine. Your saved palettes are not touched.'],
  ['Reload the page.', 'This always clears a stuck color engine. Your library stays.'],
  ['Close other tabs of this app.', 'An older tab can block an update. Then reload.'],
  ['Export your library', 'from Repair. This makes a backup file.'],
  ['Reset app data', 'in Repair or Settings. This deletes all saved palettes and settings in this browser, so export first.'],
  ['Still stuck?', 'Advanced: in Chrome press F12, open the Application tab, choose Storage, tick IndexedDB and select Clear site data. This deletes all saved palettes for this site. Export first if you can.'],
]);
export const RECOVER_OUTRO = 'Your library lives only in this browser on this device. No copy exists on a server.';

// 4.2 Safari note (Repair shows it only while the library can't open; how-it-works.html has the same text as static HTML).
export const SAFARI_TITLE = 'If the library can’t open in Safari';
export const SAFARI_INTRO = 'This can happen in Safari on a Mac. Try these in order.';
export const SAFARI_STEPS = Object.freeze([
  Object.freeze(['Reload the page.', 'Then check the library again.']),
  Object.freeze(['Export what you can.', 'Choose Export library in Repair. This makes a backup file.']),
  Object.freeze(['Test one setting, only if you want to.', 'Choose Safari → Settings… → Privacy, untick “Prevent cross-site tracking” and reload the page. If the library opens, that setting was the cause. Tick it again afterward, because it protects your privacy on every website.']),
]);

// Camera state id -> text (error name mapping lives in image/webcam.js).
export const CAMERA_TEXT = Object.freeze({
  'camera-no-answer': COPY.cameraNoAnswer, 'camera-denied': COPY.cameraDenied, 'camera-none': COPY.cameraNone,
  'camera-busy': COPY.cameraBusy, 'camera-unavailable': COPY.cameraUnavailable,
});

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 4 Dec 2026 (fixed format, so it does not depend on the browser locale). */
export const formatDate = (ms) => { const d = new Date(ms); return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
/** 4.8 MB / 2.0 GB / 120 KB. */
export function formatBytes(n) {
  if (!Number.isFinite(n)) return '';
  if (n >= 1024 ** 3) return (n / 1024 ** 3).toFixed(1) + ' GB';
  if (n >= 1024 ** 2) return (n / 1024 ** 2).toFixed(1) + ' MB';
  return Math.max(1, Math.round(n / 1024)) + ' KB';
}
