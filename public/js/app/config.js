// Every constant of the main thread lives here (no magic numbers elsewhere). Timeouts mirror docs/ux-spec.md §3.8.
export const WORKER_URL = '/cv.worker.js';
export const OPENCV_VERSION = '4.13.0';

export const TIMEOUTS = Object.freeze({
  engineStartMs: 30000,   // cv-ready  -> engine-failed / engine-offline
  engineRestartMs: 30000, // restart   -> engine-failed
  decodeMs: 10000,        // reading + shrinking a photo -> decode-failed
  extractMs: 20000,       // base value, scaled by image size (see extractTimeoutFor)
  cameraMs: 15000,        // permission prompt -> camera-no-answer
  cameraStartMs: 10000,   // stream granted but no video frames -> camera-unavailable
  dbOpenMs: 10000,        // library opens -> db-open-failed
  dbListMs: 10000,        // reading the library list
  saveMs: 10000,          // save -> save-error
  exportMs: 15000,        // export -> export-error
  importMs: 15000,        // import -> import-failed
  resetMs: 10000,         // reset -> reset-blocked
  infoMs: 2500,           // Repair: engine info / storage estimate
  undoMs: 6000,           // delete is undoable for this long
  toastMs: 3000, toastCopyMs: 2000, toastLongMs: 6000, toastErrorMs: 5000,
  copiedLabelMs: 1500,    // "Copied" on a swatch
});

export const LIMITS = Object.freeze({
  maxFileBytes: 30 * 1024 * 1024,
  kMin: 2, kMax: 12,
  nameMax: 60,
  pageSize: 50,           // library tiles per page
  thumbSide: 160, thumbQuality: 0.8,
  cameraPreviewSide: 1280,
  sizeOptions: [150, 200, 300, 400],
  attemptOptions: [1, 3, 5],
});

// Same values as docs/color-rules.md and storage SETTINGS_DEFAULTS.
export const DEFAULT_SETTINGS = Object.freeze({ k: 6, colorSpace: 'lab', maxSide: 200, attempts: 3, alphaThreshold: 128 });

/** Extraction limit grows with the photo size setting (200 px is the baseline). */
export const extractTimeoutFor = (maxSide) => Math.round(TIMEOUTS.extractMs * Math.max(1, maxSide / 200));
export const clampK = (k) => Math.max(LIMITS.kMin, Math.min(LIMITS.kMax, Math.round(Number(k)) || DEFAULT_SETTINGS.k));
