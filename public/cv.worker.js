// public/cv.worker.js: the OpenCV.js engine. Classic worker (opencv.js is UMD and needs importScripts).
// Owner: Forge. Protocol v1: docs/00-architecture.md §5 (constants in /worker/protocol.js).
// Rules: cv is a thenable, so it is never awaited or used to resolve a Promise, and its runtime hook is never reassigned.
// Module is configured BEFORE importScripts.
// One job at a time: every handler is synchronous, so messages are processed strictly in order.
/* global cv, importScripts */
'use strict';

var T0 = performance.now();
// Hard cap before anything touches the heap: a 4096² RGBA image is already 64 MB of the 128 MB initial heap.
// Same limit as LIMITS.maxPixels in worker/extract-palette.js (both reject with BAD_INPUT). Not a wire constant.
var MAX_PIXELS = 4096 * 4096;
var state = { runtime: false, scripts: false, ready: false, dead: false, jobs: 0 };

function P() { return self.PROTOCOL; }
function version() { return (self.PROTOCOL && self.PROTOCOL.VERSION) || 1; }
function post(msg) { msg.v = version(); self.postMessage(msg); }
function heapBytes() {
  try {
    var c = self.cv;
    // 4.13.0 exposes HEAP8/HEAPU8 on the Module (cv); it does not export wasmMemory.
    if (c && c.HEAP8) return c.HEAP8.length;
    if (c && c.HEAPU8) return c.HEAPU8.length;
  } catch (_) { /* fall through */ }
  return 0;
}

// Emscripten config object (NOT WebAssembly.Module). Must exist before opencv.js runs.
self.Module = {
  onRuntimeInitialized: function () { state.runtime = true; maybeReady(); },
  // abort() means the runtime is unusable (OOM, assertion). Mark dead; the client respawns on OOM.
  onAbort: function (what) {
    state.dead = true;
    if (!state.ready) fail('OpenCV aborted during startup: ' + what); // e.g. Wasm compile blocked by CSP
  },
};
// Async instantiate failures surface as unhandled rejections; before ready they become cv-error (no 30 s wait).
self.addEventListener('unhandledrejection', function (ev) {
  if (!state.ready) fail('OpenCV failed to initialize: ' + (ev.reason && ev.reason.message ? ev.reason.message : ev.reason));
});

function fail(message) {
  if (state.ready || state.failed) return;
  state.failed = true;
  post({ type: 'cv-error', message: String(message) });
}

function maybeReady() {
  if (!state.runtime || !state.scripts || state.ready || state.failed) return;
  try {
    if (typeof cv === 'undefined' || typeof cv.Mat !== 'function' || typeof cv.kmeans !== 'function') {
      return fail('OpenCV runtime initialized but cv.Mat/cv.kmeans are missing');
    }
    // TermCriteria_* exist in 4.13.0 (TERM_CRITERIA_* do not). A zero type would silently break kmeans.
    var tc = (cv.TermCriteria_EPS | 0) + (cv.TermCriteria_MAX_ITER | 0);
    if (!(cv.TermCriteria_EPS > 0) || !(cv.TermCriteria_MAX_ITER > 0) || tc === 0) {
      return fail('TermCriteria_EPS/TermCriteria_MAX_ITER are zero or missing');
    }
    if (typeof self.extractPalette !== 'function') return fail('extract-palette.js did not define self.extractPalette');
  } catch (e) {
    return fail('OpenCV readiness check failed: ' + (e && e.message ? e.message : e));
  }
  state.ready = true;
  post({ type: P().RES.CV_READY, opencv: P().OPENCV_VERSION, loadMs: Math.round(performance.now() - T0) });
}

// --- message handling -------------------------------------------------------------------------------------
function reply(id, extra) { extra.id = id; post(extra); }
function replyError(id, code, message) { post({ type: 'error', id: id, code: code, message: String(message) }); }

function isOom(e) {
  if (state.dead) return true;
  if (e && e.code === 'OOM') return true;
  var s = String(e && e.message ? e.message : e);
  return /abort\(|Cannot enlarge memory|Out of memory|OutOfMemory|Insufficient memory|bad_alloc|Array buffer allocation failed/i.test(s);
}

function plainColors(colors) {
  // Structured-cloneable, no heap views: copy every field into plain numbers/strings.
  return colors.map(function (c) {
    return { rgb: [Number(c.rgb[0]), Number(c.rgb[1]), Number(c.rgb[2])], hex: String(c.hex), share: Number(c.share) };
  });
}

function handleExtract(m) {
  var E = P().ERR;
  var w = m.width, h = m.height, buf = m.buffer, params = m.params;
  if (!(Number.isInteger(w) && w > 0 && Number.isInteger(h) && h > 0)) return replyError(m.id, E.BAD_INPUT, 'width/height must be positive integers');
  if (!(buf instanceof ArrayBuffer)) return replyError(m.id, E.BAD_INPUT, 'buffer must be an ArrayBuffer');
  if (w * h > MAX_PIXELS) return replyError(m.id, E.BAD_INPUT, 'image too large: ' + w + '×' + h + ' exceeds ' + MAX_PIXELS + ' pixels (4096×4096); downscale on the main thread first');
  if (buf.byteLength !== w * h * 4) return replyError(m.id, E.BAD_INPUT, 'buffer is ' + buf.byteLength + ' bytes, expected ' + (w * h * 4));
  if (!params || typeof params !== 'object') return replyError(m.id, E.BAD_INPUT, 'params must be an object');

  var t0 = performance.now();
  var sent = {};
  function stage(s) {
    if (sent[s] || P().STAGES.indexOf(s) < 0) return;
    sent[s] = true;
    reply(m.id, { type: 'progress', stage: s });
  }
  stage('received');
  var out;
  try {
    out = self.extractPalette(new Uint8ClampedArray(buf), w, h, {
      k: params.k, colorSpace: params.colorSpace, attempts: params.attempts, alphaThreshold: params.alphaThreshold,
    }, stage);
  } catch (e) {
    var msg = e && e.message ? e.message : String(e);
    if (isOom(e)) { state.dead = true; return replyError(m.id, E.OOM, msg); }
    var code = e && (e.code === E.BAD_INPUT || e.code === E.KMEANS_FAILED || e.code === E.NOT_READY) ? e.code : E.KMEANS_FAILED;
    return replyError(m.id, code, msg);
  }
  if (!out || !Array.isArray(out.colors)) return replyError(m.id, E.KMEANS_FAILED, 'extractPalette returned no colors');
  stage('done');
  state.jobs++;
  reply(m.id, {
    type: 'result', colors: plainColors(out.colors), compactness: Number(out.compactness),
    sampled: Number(out.sampled), ms: Math.round(performance.now() - t0),
  });
}

self.onmessage = function (ev) {
  var m = ev.data;
  var id = m && typeof m === 'object' ? m.id : undefined;
  if (!self.PROTOCOL) return replyError(id, 'PROTOCOL', 'protocol.js not loaded');
  var R = P().REQ, E = P().ERR;
  if (!m || typeof m !== 'object' || m.v !== P().VERSION) return replyError(id, E.PROTOCOL, 'unsupported protocol version: ' + (m && m.v));
  if (m.type !== R.EXTRACT && m.type !== R.PING && m.type !== R.INFO) return replyError(id, E.PROTOCOL, 'unknown type: ' + m.type);
  if (typeof id !== 'string' || !id) return replyError(id, E.PROTOCOL, 'missing id');

  // Liveness: answer ping even before ready, so the client can tell "slow load" from "hung thread".
  if (m.type === R.PING) return reply(id, { type: 'pong', heapBytes: heapBytes() });
  if (state.dead) return replyError(id, E.OOM, 'engine aborted (out of memory); restart required');
  if (!state.ready) return replyError(id, E.NOT_READY, 'OpenCV is not ready yet');
  if (m.type === R.INFO) {
    var build = '';
    try { build = String(cv.getBuildInformation()); } catch (_) { /* keep empty */ }
    return reply(id, { type: 'info', build: build, heapBytes: heapBytes() });
  }
  handleExtract(m);
};

try {
  importScripts('/vendor/opencv-4.13.0/opencv.js', '/worker/protocol.js', '/worker/color-convert.js', '/worker/extract-palette.js');
  // Only the UMD build that initializes the global Module is supported. A MODULARIZE factory (function) or a
  // Promise/thenable-returning shape would never fire our onRuntimeInitialized: fail now instead of waiting 30 s.
  // Never await or resolve it (thenable trap).
  var shape = typeof self.cv;
  if (shape === 'function' || (self.cv && typeof Promise !== 'undefined' && self.cv instanceof Promise)) {
    fail('unsupported opencv.js build shape (cv is a ' + (shape === 'function' ? 'MODULARIZE factory function' : 'Promise') + ')');
  } else {
    state.scripts = true;
    maybeReady(); // in case the runtime initialized synchronously during importScripts
  }
} catch (e) {
  fail('importScripts failed: ' + (e && e.message ? e.message : e));
}
