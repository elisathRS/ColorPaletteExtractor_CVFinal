// Unit test for public/worker/extract-palette.js + color-convert.js against the real OpenCV.js 4.13.0 in Node.
// Owner: Iris (opencvjs-expert).
// Run:  OPENCV_JS=/path/to/opencv.js node tests/unit/extract-palette.node.test.cjs
//       (falls back to public/vendor/opencv-4.13.0/opencv.js only if OPENCV_JS is set to it; skips when unset)
// Loads opencv.js the way knowledge/opencvjs-expert/examples/03-mat-basics-node does (global Module, then require).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const OPENCV_JS = process.env.OPENCV_JS;
if (!OPENCV_JS) {
  console.log('SKIP: set OPENCV_JS=/path/to/opencv.js (official 4.13.0 build) to run this test.');
  process.exit(0);
}
if (!fs.existsSync(OPENCV_JS)) {
  console.error('FAIL: OPENCV_JS does not exist: ' + OPENCV_JS);
  process.exit(1);
}

const ROOT = path.resolve(__dirname, '..', '..');
let failures = 0;
function check(cond, msg) {
  console.log((cond ? 'PASS ' : 'FAIL ') + msg);
  if (!cond) { failures++; process.exitCode = 1; }
}

// ---- helpers -------------------------------------------------------------------------------
/** w×h RGBA image made of vertical bands; bands = [{ rgb:[r,g,b], frac, alpha? }]. */
function bands(w, h, spec) {
  const px = new Uint8ClampedArray(w * h * 4);
  const edges = []; let acc = 0;
  for (const b of spec) { acc += b.frac; edges.push(Math.round(acc * w)); }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let i = 0; while (x >= edges[i]) i++;
    const b = spec[i], o = (y * w + x) * 4;
    px[o] = b.rgb[0]; px[o + 1] = b.rgb[1]; px[o + 2] = b.rgb[2]; px[o + 3] = b.alpha ?? 255;
  }
  return px;
}
/** 4 flat quadrant blocks (each exactly 25 %). */
function quadrants(w, h, cols) {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = cols[(y < h / 2 ? 0 : 2) + (x < w / 2 ? 0 : 1)], o = (y * w + x) * 4;
    px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = 255;
  }
  return px;
}
const maxDiff = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
/** Greedy match of expected colors to result colors; returns worst channel error and matched shares. */
function match(result, expected) {
  const pool = result.colors.slice();
  let worst = 0; const shares = [];
  for (const e of expected) {
    let bi = 0, bd = Infinity;
    pool.forEach((c, i) => { const d = maxDiff(c.rgb, e); if (d < bd) { bd = d; bi = i; } });
    worst = Math.max(worst, bd); shares.push(pool[bi] ? pool[bi].share : NaN); pool.splice(bi, 1);
  }
  return { worst, shares };
}
function codeOf(fn) { try { fn(); return 'no error'; } catch (e) { return e && e.code ? e.code : 'uncoded:' + e; } }
const isPlain = (r) => Array.isArray(r.colors) && r.colors.every((c) => Array.isArray(c.rgb) && c.rgb.every(Number.isInteger)
  && /^#[0-9A-F]{6}$/.test(c.hex) && typeof c.share === 'number') && typeof r.compactness === 'number' && Number.isInteger(r.sampled);
const sortedDesc = (r) => r.colors.every((c, i) => i === 0 || r.colors[i - 1].share >= c.share);
const sumShares = (r) => r.colors.reduce((s, c) => s + c.share, 0);

// ---- the test ------------------------------------------------------------------------------
function run() {
  const cv = globalThis.cv;
  globalThis.self = globalThis; // classic-worker shim
  for (const f of ['public/worker/color-convert.js', 'public/worker/extract-palette.js']) {
    vm.runInThisContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), { filename: f });
  }
  const { extractPalette, lab8ToRgb, rgbToHex } = self;
  check(typeof extractPalette === 'function' && typeof lab8ToRgb === 'function' && typeof rgbToHex === 'function',
    'scripts define self.extractPalette, self.lab8ToRgb, self.rgbToHex');
  check(cv.TermCriteria_EPS + cv.TermCriteria_MAX_ITER === 3 && cv.TERM_CRITERIA_EPS === undefined,
    'TermCriteria_EPS + TermCriteria_MAX_ITER === 3 (TERM_CRITERIA_* undefined in 4.13.0)');

  // color-convert.js
  check(rgbToHex([231, 111, 81]) === '#E76F51' && rgbToHex([0, 0, 0]) === '#000000' && rgbToHex([300, -4, 15.6]) === '#FF0010',
    'rgbToHex: uppercase, padded, rounded and clamped');
  {
    // lab8ToRgb must agree with OpenCV's own 8-bit Lab2RGB on integer inputs (within ±1).
    const probes = [[0, 0, 0], [255, 255, 255], [231, 111, 81], [38, 70, 83], [255, 0, 0], [0, 128, 255], [17, 200, 9]];
    let worst = 0, worstRt = 0, worstRefRt = 0;
    for (const rgb of probes) {
      const m = cv.matFromArray(1, 1, cv.CV_8UC3, rgb), lab = new cv.Mat(), back = new cv.Mat();
      try {
        cv.cvtColor(m, lab, cv.COLOR_RGB2Lab); const L = Array.from(lab.data);
        cv.cvtColor(lab, back, cv.COLOR_Lab2RGB); const ref = Array.from(back.data);
        const mine = lab8ToRgb(L[0], L[1], L[2]);
        worst = Math.max(worst, maxDiff(mine, ref));
        worstRt = Math.max(worstRt, maxDiff(mine, rgb)); worstRefRt = Math.max(worstRefRt, maxDiff(ref, rgb));
      } finally { m.delete(); lab.delete(); back.delete(); }
    }
    check(worst <= 1, `lab8ToRgb matches OpenCV 8-bit COLOR_Lab2RGB within ±1 (worst ${worst})`);
    // 8-bit Lab itself is lossy for saturated colors (a/b step = 1); we must be no worse than OpenCV's own 8U round trip.
    check(worstRt <= worstRefRt + 1, `8-bit Lab round trip: lab8ToRgb worst ${worstRt} vs OpenCV 8U Lab2RGB worst ${worstRefRt} (quantization, why the pipeline clusters in float Lab)`);
    const red = lab8ToRgb(53.240966796875 * 255 / 100, 80.09375 + 128, 67.203125 + 128);
    check(red.join() === '255,0,0', `lab8ToRgb accepts fractional 8-bit-scaled Lab (red -> [${red}])`);
  }

  // (a) known answer: 4 flat blocks, k=4, lab and rgb
  const FOUR = [[231, 111, 81], [38, 70, 83], [233, 196, 106], [42, 157, 143]];
  const quad = quadrants(200, 160, FOUR);
  for (const colorSpace of ['lab', 'rgb']) {
    const stages = [];
    const r = extractPalette(quad, 200, 160, { k: 4, colorSpace, attempts: 3, alphaThreshold: 128 }, (s) => stages.push(s));
    const m = match(r, FOUR);
    check(r.colors.length === 4 && m.worst <= 4, `[${colorSpace}] 4 blocks, k=4: 4 colors within ±4/channel (worst ${m.worst}) ${r.colors.map((c) => c.hex).join(' ')}`);
    check(m.shares.every((s) => Math.abs(s - 0.25) <= 0.01), `[${colorSpace}] shares ≈ 0.25 (${m.shares.map((s) => s.toFixed(3)).join(', ')})`);
    check(isPlain(r) && sortedDesc(r) && Math.abs(sumShares(r) - 1) < 1e-9 && r.sampled === 200 * 160,
      `[${colorSpace}] plain result, sorted by share desc, shares sum to 1, sampled=${r.sampled}`);
    check(stages.join() === 'preprocessed,clustering', `[${colorSpace}] onStage called with ${stages.join(',')}`);
  }
  // unequal shares 40/30/20/10 (ordering)
  {
    const spec = [{ rgb: [38, 70, 83], frac: 0.4 }, { rgb: [231, 111, 81], frac: 0.3 }, { rgb: [233, 196, 106], frac: 0.2 }, { rgb: [42, 157, 143], frac: 0.1 }];
    const r = extractPalette(bands(200, 100, spec), 200, 100, { k: 4, colorSpace: 'lab' });
    const ok = r.colors.length === 4 && spec.every((s, i) => maxDiff(r.colors[i].rgb, s.rgb) <= 4 && Math.abs(r.colors[i].share - s.frac) <= 0.01);
    check(ok, `40/30/20/10 bands come back in share order: ${r.colors.map((c) => c.hex + ' ' + c.share.toFixed(2)).join(', ')}`);
  }
  // defensive downscale (> 400 px long side, INTER_AREA)
  {
    const r = extractPalette(quadrants(800, 600, FOUR), 800, 600, { k: 4, colorSpace: 'rgb' });
    const m = match(r, FOUR);
    check(r.sampled === 400 * 300 && m.worst <= 4 && m.shares.every((s) => Math.abs(s - 0.25) <= 0.01),
      `800×600 is downscaled to 400×300 (sampled=${r.sampled}), colors within ±4 (worst ${m.worst})`);
  }
  // alpha threshold: half the image transparent is ignored
  {
    const spec = [{ rgb: [255, 0, 255], frac: 0.5, alpha: 10 }, { rgb: [231, 111, 81], frac: 0.25 }, { rgb: [38, 70, 83], frac: 0.25 }];
    const r = extractPalette(bands(100, 50, spec), 100, 50, { k: 2, colorSpace: 'lab', alphaThreshold: 128 });
    const m = match(r, [[231, 111, 81], [38, 70, 83]]);
    check(r.sampled === 2500 && r.colors.length === 2 && m.worst <= 4 && m.shares.every((s) => Math.abs(s - 0.5) <= 0.01),
      `pixels with alpha < 128 are dropped (sampled=${r.sampled}, ${r.colors.map((c) => c.hex).join(' ')})`);
    const r0 = extractPalette(bands(100, 50, spec), 100, 50, { k: 3, colorSpace: 'rgb', alphaThreshold: 0 });
    check(r0.sampled === 5000 && r0.colors.some((c) => maxDiff(c.rgb, [255, 0, 255]) <= 4), 'alphaThreshold 0 keeps every pixel');
  }
  // clamping k / attempts, k > usable pixels, fewer distinct colors than k
  {
    const r12 = extractPalette(bands(64, 64, Array.from({ length: 16 }, (_, i) => ({ rgb: [i * 16, 255 - i * 16, (i * 37) % 256], frac: 1 / 16 }))), 64, 64, { k: 99, attempts: 99 });
    check(r12.colors.length === 12, `k=99 clamps to 12 (got ${r12.colors.length} colors), attempts=99 clamps to 5 without error`);
    const r2 = extractPalette(quad, 200, 160, { k: 0, attempts: 0, colorSpace: 'rgb' });
    check(r2.colors.length === 2, `k=0 clamps to 2 (got ${r2.colors.length}), attempts=0 clamps to 1`);
    const one = extractPalette(new Uint8ClampedArray([10, 20, 30, 255]), 1, 1, { k: 4 });
    check(one.colors.length === 1 && maxDiff(one.colors[0].rgb, [10, 20, 30]) <= 2 && one.colors[0].share === 1 && one.sampled === 1,
      `1×1 image with k=4: k reduced to 1 usable pixel -> ${JSON.stringify(one.colors)}`);
    const lone = new Uint8ClampedArray(4 * 4 * 4); lone.set([200, 100, 50, 255], 4 * 9);
    const l1 = extractPalette(lone, 4, 4, { k: 6, colorSpace: 'rgb' });
    check(l1.sampled === 1 && l1.colors.length === 1 && l1.colors[0].hex === '#C86432', `one opaque pixel in a 4×4 transparent image -> ${l1.colors[0].hex}`);
    const pair = new Uint8ClampedArray(4 * 4 * 4); pair.set([200, 100, 50, 255], 0); pair.set([10, 20, 250, 255], 60);
    const l2 = extractPalette(pair, 4, 4, { k: 6, colorSpace: 'lab' });
    const ml2 = match(l2, [[200, 100, 50], [10, 20, 250]]);
    check(l2.sampled === 2 && l2.colors.length === 2 && ml2.worst <= 2, `two opaque pixels, k=6 -> k reduced to 2 (worst ${ml2.worst})`);
    const two = bands(50, 50, [{ rgb: [200, 30, 30], frac: 0.5 }, { rgb: [30, 30, 200], frac: 0.5 }]);
    const r6 = extractPalette(two, 50, 50, { k: 6 });
    const m = match(r6, [[200, 30, 30], [30, 30, 200]]);
    check(r6.colors.length >= 2 && r6.colors.length <= 6 && m.worst <= 4 && Math.abs(sumShares(r6) - 1) < 1e-9 && r6.colors.every((c) => c.share > 0),
      `2 distinct colors with k=6: no empty clusters reported (${r6.colors.length} colors, ${r6.colors.map((c) => c.hex).join(' ')})`);
    // Centers with identical HEX after rounding are merged (Alex/Atlas decision): 2 flat colors, k=6 -> exactly 2.
    for (const colorSpace of ['lab', 'rgb']) {
      let worstLen = 0, worstErr = 0, worstSum = 0, ok = true;
      for (let t = 0; t < 10; t++) {
        const r = extractPalette(two, 50, 50, { k: 6, colorSpace, attempts: 3 });
        const mm = match(r, [[200, 30, 30], [30, 30, 200]]);
        const hexes = new Set(r.colors.map((c) => c.hex));
        if (r.colors.length !== 2 || hexes.size !== 2 || !sortedDesc(r)) ok = false;
        worstLen = Math.max(worstLen, r.colors.length); worstErr = Math.max(worstErr, mm.worst);
        worstSum = Math.max(worstSum, Math.abs(sumShares(r) - 1));
        if (!mm.shares.every((s) => Math.abs(s - 0.5) <= 0.01)) ok = false;
      }
      check(ok && worstErr <= 4 && worstSum < 1e-9,
        `[${colorSpace}] 2 flat colors, k=6, 10 runs: same-HEX centers merged -> exactly 2 colors, shares 0.5/0.5 sum to 1 (max len ${worstLen}, worst ${worstErr})`);
    }
    // Near-duplicates with different HEX are NOT merged: 4 colors 2 apart in R, k=4 in rgb -> 4 distinct HEX.
    {
      const near = bands(80, 20, [0, 1, 2, 3].map((d) => ({ rgb: [100 + d * 2, 120, 140], frac: 0.25 })));
      const r = extractPalette(near, 80, 20, { k: 4, colorSpace: 'rgb' });
      check(r.colors.length === 4 && new Set(r.colors.map((c) => c.hex)).size === 4,
        `near-duplicates (different HEX) stay unmerged: ${r.colors.map((c) => c.hex).join(' ')}`);
    }
    const flat = extractPalette(bands(40, 40, [{ rgb: [90, 90, 90], frac: 1 }]), 40, 40, { k: 5, colorSpace: 'rgb' });
    check(flat.colors.every((c) => c.share > 0) && Math.abs(sumShares(flat) - 1) < 1e-9 && maxDiff(flat.colors[0].rgb, [90, 90, 90]) === 0,
      `flat 1-color image with k=5 does not throw (${flat.colors.length} non-empty colors)`);
  }

  // (b) BAD_INPUT
  const px4 = new Uint8ClampedArray(2 * 2 * 4).fill(255);
  const bad = [
    ['size mismatch', () => extractPalette(px4, 3, 2, {})],
    ['empty 0×0 image', () => extractPalette(new Uint8ClampedArray(0), 0, 0, {})],
    ['negative width', () => extractPalette(px4, -2, -2, {})],
    ['non-integer width', () => extractPalette(px4, 2.5, 2, {})],
    ['width as string', () => extractPalette(px4, '2', 2, {})],
    ['all pixels transparent', () => extractPalette(new Uint8ClampedArray(16), 2, 2, { alphaThreshold: 128 })],
    ['pixels missing', () => extractPalette(null, 2, 2, {})],
    ['pixels as Float32Array', () => extractPalette(new Float32Array(16), 2, 2, {})],
    ["colorSpace 'hsv'", () => extractPalette(px4, 2, 2, { colorSpace: 'hsv' })],
    ["k = 'six'", () => extractPalette(px4, 2, 2, { k: 'six' })],
    ['k = NaN', () => extractPalette(px4, 2, 2, { k: NaN })],
    ['params not an object', () => extractPalette(px4, 2, 2, 'k=4')],
  ];
  for (const [name, fn] of bad) { const c = codeOf(fn); check(c === 'BAD_INPUT', `BAD_INPUT: ${name} (${c})`); }
  check(codeOf(() => extractPalette(px4.buffer, 2, 2, {})) === 'no error', 'an ArrayBuffer of the right size is accepted');
  // Input cap: width*height > 4096*4096 -> BAD_INPUT before any Mat allocation (counted via a matFromImageData spy).
  {
    const orig = cv.matFromImageData; let calls = 0;
    cv.matFromImageData = function () { calls++; return orig.apply(this, arguments); };
    const msgOf = (fn) => { try { fn(); return 'no error'; } catch (e) { return e.code + ': ' + e.message; } };
    try {
      const big = msgOf(() => extractPalette(new Uint8ClampedArray(4), 4097, 4096, {}));
      const wide = msgOf(() => extractPalette(new Uint8ClampedArray(4), 16_777_217, 1, {}));
      const edge = msgOf(() => extractPalette(new Uint8ClampedArray(4), 4096, 4096, {}));
      check(/^BAD_INPUT: image too large/.test(big) && /^BAD_INPUT: image too large/.test(wide) && calls === 0,
        `4097×4096 and 16777217×1 rejected as too large with no Mat allocated (matFromImageData calls: ${calls})`);
      check(/^BAD_INPUT: size mismatch/.test(edge), `4096×4096 passes the cap (fails later only on buffer size: ${edge.slice(0, 40)}…)`);
    } finally { cv.matFromImageData = orig; }
  }

  // KMEANS_FAILED / OOM classification (stub cv.kmeans to throw what OpenCV.js / Emscripten throw)
  {
    const realKmeans = cv.kmeans;
    try {
      cv.kmeans = () => { const a = new cv.Mat(1, 1, cv.CV_8UC1), b = new cv.Mat(); try { cv.cvtColor(a, b, cv.COLOR_RGB2Lab); } finally { a.delete(); b.delete(); } };
      let err; try { extractPalette(quad, 200, 160, { k: 4 }); } catch (e) { err = e; }
      check(err && err.code === 'KMEANS_FAILED' && /OpenCV\(4\.13\.0\)/.test(err.message),
        `numeric OpenCV exception -> KMEANS_FAILED with exceptionFromPtr text ("${err && err.message.slice(0, 60)}…")`);
      cv.kmeans = () => { throw new WebAssembly.RuntimeError('Aborted(Cannot enlarge memory arrays to size 1073741824 bytes)'); };
      err = undefined; try { extractPalette(quad, 200, 160, { k: 4 }); } catch (e) { err = e; }
      check(err && err.code === 'OOM', `Emscripten abort "Cannot enlarge memory" -> OOM (${err && err.code})`);
    } finally { cv.kmeans = realKmeans; }
  }

  // (c) leak test: 50 runs (mixed paths, including failures). Heap length must stay flat, and a probe
  // allocation must land at the same address before and after (dlmalloc reuses freed blocks), which
  // catches leaks far smaller than one heap growth step.
  const probeAddr = () => { const m = new cv.Mat(256, 256, cv.CV_8UC4); try { return m.data.byteOffset; } finally { m.delete(); } };
  const big = quadrants(400, 300, FOUR);
  extractPalette(big, 400, 300, { k: 6, colorSpace: 'lab' }); // warm-up (first-use allocations)
  const heap0 = cv.HEAPU8.length, addr0 = probeAddr();
  const heaps = [], ms = [];
  for (let i = 0; i < 50; i++) {
    const t = process.hrtime.bigint();
    extractPalette(big, 400, 300, { k: 6, colorSpace: i % 2 ? 'rgb' : 'lab', attempts: 3 });
    ms.push(Number(process.hrtime.bigint() - t) / 1e6);
    if (i % 10 === 0) codeOf(() => extractPalette(new Uint8ClampedArray(16), 2, 2, {})); // failure path too
    heaps.push(cv.HEAPU8.length);
  }
  const addr1 = probeAddr();
  check(heaps.every((h) => h === heap0), `50 runs: cv.HEAPU8.length flat at ${heap0} bytes (min ${Math.min(...heaps)}, max ${Math.max(...heaps)})`);
  check(addr0 === addr1, `50 runs: probe Mat allocates at the same heap address before/after (${addr0} vs ${addr1}) -> no leaked Mats`);

  // timing, typical app input (200×150, k=6, attempts=3)
  {
    const img = quadrants(200, 150, FOUR); const t = [];
    for (let i = 0; i < 10; i++) { const s = process.hrtime.bigint(); extractPalette(img, 200, 150, { k: 6, attempts: 3, colorSpace: 'lab' }); t.push(Number(process.hrtime.bigint() - s) / 1e6); }
    t.sort((a, b) => a - b);
    console.log(`INFO timing 200×150 lab k=6 attempts=3: median ${t[5].toFixed(1)} ms; 400×300 median ${ms.sort((a, b) => a - b)[25].toFixed(1)} ms`);
  }

  console.log(failures ? `${failures} check(s) failed` : 'ALL CHECKS PASSED');
}

// Same loading pattern as the official Node tutorial: define Module first, then require. Never await cv.
globalThis.Module = { onRuntimeInitialized() { setImmediate(() => { try { run(); } catch (e) { console.error('FAIL (uncaught):', e); process.exitCode = 1; } }); } };
globalThis.cv = require(path.resolve(OPENCV_JS));
