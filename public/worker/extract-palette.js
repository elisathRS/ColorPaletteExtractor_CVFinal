// public/worker/extract-palette.js — classic worker script (importScripts after opencv.js and color-convert.js).
// Owner: Iris (opencvjs-expert). Contract: docs/handoff-log.md row 4, docs/00-architecture.md §4.2 / §5.3.
//
//   self.extractPalette(rgba, width, height, params, onStage)
//     rgba    Uint8ClampedArray (or Uint8Array / ArrayBuffer), length === width*height*4, RGBA order (not BGR)
//     params  { k = 6, colorSpace = 'lab' | 'rgb', attempts = 3, alphaThreshold = 128 }
//     onStage optional (stage) => void, called with 'preprocessed' then 'clustering' (between OpenCV calls)
//   -> { colors: [{ rgb:[r,g,b], hex:'#RRGGBB', share }], compactness, sampled }   (plain arrays, share desc)
//   throws Error with .code: 'BAD_INPUT' | 'KMEANS_FAILED' | 'OOM' | 'NOT_READY'
//
// OpenCV.js 4.13.0 facts this relies on (knowledge/opencvjs-expert, verified by running):
//   - cv.Mat has no reshape(): N×3 CV_32F samples are filled with data32F.set(...).
//   - cv.TERM_CRITERIA_* is undefined: use cv.TermCriteria_EPS + cv.TermCriteria_MAX_ITER (asserted non-zero).
//   - C++ exceptions arrive as a number (pointer): cv.exceptionFromPtr(n).msg gives the text.
//   - mat.data* getters return a fresh heap view per access; any allocation may grow the heap and detach
//     older views, so views are read right before use and results are copied out immediately.
// Never awaits or resolves `cv` (it is a thenable).
/* global cv */
(function (root) {
  'use strict';

  const LIMITS = Object.freeze({
    maxSide: 400, maxPixels: 4096 * 4096, kMin: 2, kMax: 12, attemptsMin: 1, attemptsMax: 5,
    maxIter: 20, epsilon: 1.0,
  });
  const DEFAULTS = Object.freeze({ k: 6, colorSpace: 'lab', attempts: 3, alphaThreshold: 128 });
  const OOM_RE = /Cannot enlarge memory|Aborted\(|abort\(|bad_alloc|Insufficient memory|out of memory|Array buffer allocation failed/i;

  function codedError(code, message, cause) {
    const e = new Error(message);
    e.code = code;
    if (cause !== undefined) e.cause = cause;
    return e;
  }
  const badInput = (msg) => codedError('BAD_INPUT', msg);

  /** Text of anything OpenCV.js / Emscripten may throw (numbers are C++ exception pointers). */
  function describeThrown(e) {
    if (typeof e === 'number') {
      try {
        const x = cv.exceptionFromPtr(e);
        if (x && x.msg) return String(x.msg);
      } catch (_) { /* heap may be unusable; fall through */ }
      return 'OpenCV exception (ptr ' + e + ')';
    }
    if (e && typeof e.message === 'string') return e.message;
    return String(e);
  }

  /** Map any thrown value to an Error with a protocol code. Errors that already have a code pass through. */
  function classify(e) {
    if (e instanceof Error && typeof e.code === 'string') return e;
    const msg = describeThrown(e);
    // Emscripten aborts are WebAssembly.RuntimeError("Aborted(...)"); after one, the module is unusable.
    const isWasmFault = typeof WebAssembly !== 'undefined' && e instanceof WebAssembly.RuntimeError;
    if (isWasmFault || OOM_RE.test(msg)) return codedError('OOM', msg, e);
    return codedError('KMEANS_FAILED', msg, e);
  }

  function intParam(value, name, def, lo, hi) {
    if (value === undefined || value === null) return def;
    if (typeof value !== 'number' || !Number.isFinite(value)) throw badInput(name + ' must be a finite number');
    const r = Math.round(value);
    return r < lo ? lo : r > hi ? hi : r;
  }

  function parseParams(params) {
    if (params === undefined || params === null) params = {};
    if (typeof params !== 'object') throw badInput('params must be an object');
    const colorSpace = params.colorSpace === undefined || params.colorSpace === null ? DEFAULTS.colorSpace : params.colorSpace;
    if (colorSpace !== 'lab' && colorSpace !== 'rgb') throw badInput("colorSpace must be 'lab' or 'rgb'");
    return {
      k: intParam(params.k, 'k', DEFAULTS.k, LIMITS.kMin, LIMITS.kMax),
      attempts: intParam(params.attempts, 'attempts', DEFAULTS.attempts, LIMITS.attemptsMin, LIMITS.attemptsMax),
      alphaThreshold: intParam(params.alphaThreshold, 'alphaThreshold', DEFAULTS.alphaThreshold, 0, 255),
      colorSpace,
    };
  }

  function checkPixels(rgba, width, height) {
    if (!Number.isInteger(width) || !Number.isInteger(height)) throw badInput('width and height must be integers');
    if (width <= 0 || height <= 0) throw badInput('empty image (' + width + '×' + height + ')');
    // Hard cap before any Mat allocation: a 4096² RGBA Mat is already 64 MB of the 128 MB initial heap.
    if (width * height > LIMITS.maxPixels) {
      throw badInput('image too large: ' + width + '×' + height + ' exceeds ' + LIMITS.maxPixels + ' pixels (4096×4096); downscale on the main thread first');
    }
    let px = rgba;
    if (px instanceof ArrayBuffer) px = new Uint8Array(px);
    if (!ArrayBuffer.isView(px) || px.BYTES_PER_ELEMENT !== 1) throw badInput('pixels must be a Uint8ClampedArray (RGBA)');
    const expected = width * height * 4;
    if (px.length !== expected) {
      throw badInput('size mismatch: got ' + px.length + ' bytes, expected ' + expected + ' for ' + width + '×' + height + ' RGBA');
    }
    return px;
  }

  function safeStage(onStage, stage) {
    if (typeof onStage !== 'function') return;
    try { onStage(stage); } catch (_) { /* progress is best-effort */ }
  }

  function extractPalette(rgba, width, height, params, onStage) {
    const px = checkPixels(rgba, width, height);
    const p = parseParams(params);
    if (typeof cv === 'undefined' || typeof cv.Mat !== 'function') throw codedError('NOT_READY', 'OpenCV is not ready');
    const termType = cv.TermCriteria_EPS + cv.TermCriteria_MAX_ITER;
    if (!termType) throw codedError('KMEANS_FAILED', 'cv.TermCriteria_EPS/MAX_ITER missing in this opencv.js build');
    const useLab = p.colorSpace === 'lab';

    const mats = [];
    const track = (m) => (mats.push(m), m);
    try {
      // 1) RGBA pixels -> CV_8UC4. matFromImageData only reads {data, width, height}, so no ImageData needed.
      let src = track(cv.matFromImageData({ data: px, width, height }));

      // 2) Defensive downscale (the main thread should already have done this).
      const longSide = Math.max(width, height);
      if (longSide > LIMITS.maxSide) {
        const s = LIMITS.maxSide / longSide;
        const small = track(new cv.Mat());
        cv.resize(src, small, new cv.Size(Math.max(1, Math.round(width * s)), Math.max(1, Math.round(height * s))), 0, 0, cv.INTER_AREA);
        src = small;
      }
      if (!src.isContinuous()) throw codedError('KMEANS_FAILED', 'expected a continuous RGBA Mat');
      const P = src.rows * src.cols;

      // 3) Alpha mask (copied into JS, so it cannot go stale).
      const keep = new Uint8Array(P);
      let n = 0;
      {
        const a = src.data; // fresh view, no OpenCV call until the loop ends
        for (let i = 0, j = 3; i < P; i++, j += 4) if (a[j] >= p.alphaThreshold) { keep[i] = 1; n++; }
      }
      if (n === 0) throw badInput('all pixels are transparent (alpha < ' + p.alphaThreshold + ')');

      // 4) RGBA -> RGB (8-bit), optionally -> float CIE Lab (L 0..100, a/b ~ ±127).
      //    Float Lab, not 8-bit Lab: 8-bit stores L*255/100 but a+128, so Euclidean distance would weigh L 2.55×.
      const rgb = track(new cv.Mat());
      cv.cvtColor(src, rgb, cv.COLOR_RGBA2RGB);
      let space = rgb;
      if (useLab) {
        const rgbF = track(new cv.Mat());
        rgb.convertTo(rgbF, cv.CV_32FC3, 1 / 255, 0);
        space = track(new cv.Mat());
        cv.cvtColor(rgbF, space, cv.COLOR_RGB2Lab);
      }
      if (!space.isContinuous()) throw codedError('KMEANS_FAILED', 'expected a continuous color Mat');

      // 5) N×3 CV_32F samples (no Mat.reshape in 4.13.0). Pack kept pixels in JS if some were dropped.
      let packed = null;
      if (n !== P) {
        packed = new Float32Array(n * 3);
        const v = useLab ? space.data32F : space.data; // fresh view, read before the next allocation
        for (let i = 0, o = 0; i < P; i++) {
          if (!keep[i]) continue;
          const b = i * 3;
          packed[o++] = v[b]; packed[o++] = v[b + 1]; packed[o++] = v[b + 2];
        }
      }
      const samples = track(new cv.Mat(n, 3, cv.CV_32F));
      // Views are taken after the allocation above (it may have grown the heap).
      samples.data32F.set(packed || (useLab ? space.data32F : space.data));
      safeStage(onStage, 'preprocessed');

      // A single usable pixel: cv.kmeans reads a 1-row Mat as `cols` 1-D samples (kmeans.cpp:
      // N = rows > 1 ? rows : cols), so it would cluster 3 scalars. The answer is the pixel itself.
      if (n === 1) {
        const v = useLab ? space.data32F : space.data;
        let i = 0; while (!keep[i]) i++;
        const x = v[i * 3], y = v[i * 3 + 1], z = v[i * 3 + 2];
        safeStage(onStage, 'clustering');
        const triplet = useLab
          ? root.lab8ToRgb(x * 255 / 100, y + 128, z + 128)
          : [root.clamp255(x), root.clamp255(y), root.clamp255(z)];
        return { colors: [{ rgb: triplet, hex: root.rgbToHex(triplet), share: 1 }], compactness: 0, sampled: 1 };
      }

      // 6) k-means++ with EPS + MAX_ITER.
      const kEff = Math.min(p.k, n);
      const labels = track(new cv.Mat());
      const centers = track(new cv.Mat());
      const criteria = new cv.TermCriteria(termType, LIMITS.maxIter, LIMITS.epsilon);
      safeStage(onStage, 'clustering');
      const compactness = cv.kmeans(samples, kEff, labels, criteria, p.attempts, cv.KMEANS_PP_CENTERS, centers);

      // 7) Copy results out of the Wasm heap before any further OpenCV call.
      const lab = labels.data32S.slice();
      const c = Array.from(centers.data32F);
      if (lab.length !== n || c.length !== kEff * 3) {
        throw codedError('KMEANS_FAILED', 'unexpected kmeans output: ' + lab.length + ' labels, ' + c.length + ' center values');
      }

      const counts = new Array(kEff).fill(0);
      for (let i = 0; i < n; i++) counts[lab[i]]++;
      // Centers that round to the same HEX are the same swatch (k > distinct colors splits a flat
      // color into several clusters): merge them by summing counts. Different HEX stays separate,
      // even when ΔE is tiny (near-duplicates are a UI hint, never merged silently).
      const byHex = new Map();
      for (let i = 0; i < kEff; i++) {
        if (!counts[i]) continue; // empty cluster (fewer distinct colors than k)
        const x = c[i * 3], y = c[i * 3 + 1], z = c[i * 3 + 2];
        const triplet = useLab
          ? root.lab8ToRgb(x * 255 / 100, y + 128, z + 128) // float Lab -> OpenCV 8-bit scaling -> RGB
          : [root.clamp255(x), root.clamp255(y), root.clamp255(z)];
        const hex = root.rgbToHex(triplet);
        const prev = byHex.get(hex);
        if (prev) prev.count += counts[i];
        else byHex.set(hex, { rgb: triplet, hex, count: counts[i] });
      }
      const colors = [];
      for (const v of byHex.values()) colors.push({ rgb: v.rgb, hex: v.hex, share: v.count / n });
      colors.sort((u, w) => (w.share - u.share) || (u.hex < w.hex ? -1 : u.hex > w.hex ? 1 : 0));
      return { colors, compactness: Number(compactness), sampled: n };
    } catch (e) {
      throw classify(e);
    } finally {
      for (const m of mats) {
        try { if (!m.isDeleted()) m.delete(); } catch (_) { /* never mask the original error */ }
      }
    }
  }

  extractPalette.LIMITS = LIMITS;
  extractPalette.DEFAULTS = DEFAULTS;
  root.extractPalette = extractPalette;
})(typeof self !== 'undefined' ? self : globalThis);
