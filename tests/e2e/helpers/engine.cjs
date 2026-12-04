// All CvClient API calls for engine-level specs live in THIS file, so only it needs adjusting
// if Forge's API differs from docs/00-architecture.md section 5 (see tests/README.md "Assumed CvClient API").
//
// Assumed API (js/compute/cv-client.js, ES module):
//   export class CvClient { constructor({ readyTimeoutMs, extractTimeoutMs, pingTimeoutMs, workerUrl? });
//     ready(): Promise<{opencv, loadMs}|any>   resolves on cv-ready (again after a respawn)
//     extract(imageData, params): Promise<{colors:[{rgb,hex,share}], compactness, sampled, ms}>
//     info(): Promise<{build, heapBytes}>
//     restart(): Promise<void>|void }
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../../..');
const BLANK_PAGE = '/samples/README.md'; // any static file on the server origin; avoids loading the real app UI
const CLIENT_MODULE = '/js/compute/cv-client.js';

function loadFixture(name = 'four-colors') {
  const png = path.join(ROOT, 'tests/fixtures', `${name}.png`);
  const json = path.join(ROOT, 'tests/fixtures', `${name}.json`);
  for (const f of [png, json]) if (!fs.existsSync(f)) throw new Error(`missing fixture ${path.relative(ROOT, f)} (owner: Alex)`);
  const meta = JSON.parse(fs.readFileSync(json, 'utf8'));
  return { bytes: Array.from(fs.readFileSync(png)), meta };
}

/** Open a blank page on the server origin and collect console errors / page errors for evidence. */
async function openBlank(page) {
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  await page.goto(BLANK_PAGE);
  return logs;
}

/** Decode PNG bytes (sent from Node) into window.__img = {width,height,data}. Returns {width,height}. */
async function loadImage(page, bytes) {
  return page.evaluate(async (arr) => {
    const bmp = await createImageBitmap(new Blob([new Uint8Array(arr)], { type: 'image/png' }));
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(bmp, 0, 0);
    const im = g.getImageData(0, 0, bmp.width, bmp.height);
    window.__img = { width: im.width, height: im.height, data: Array.from(im.data) };
    return { width: im.width, height: im.height };
  }, bytes);
}

/** Create window.__cv = new CvClient(opts). Does NOT wait for ready. */
async function createClient(page, opts = {}) {
  await page.evaluate(async ({ url, opts }) => {
    const mod = await import(url);
    const Cls = mod.CvClient || mod.default;
    if (!Cls) throw new Error(`${url} exports no CvClient (exports: ${Object.keys(mod)})`);
    window.__cv = new Cls(opts);
  }, { url: CLIENT_MODULE, opts });
}

/** Wait for ready; returns elapsed ms measured in the page. */
async function waitReady(page) {
  return page.evaluate(async () => { const t = performance.now(); await window.__cv.ready(); return Math.round(performance.now() - t); });
}

/** Run one extraction on window.__img (fresh ImageData each call, because the buffer is transferred). */
async function extract(page, params) {
  return page.evaluate(async (params) => {
    const { width, height, data } = window.__img;
    const im = new ImageData(new Uint8ClampedArray(data), width, height);
    const r = await window.__cv.extract(im, params);
    return { colors: r.colors, compactness: r.compactness, sampled: r.sampled, ms: r.ms };
  }, params);
}

/** extract() that returns {ok:false,error} instead of throwing (for watchdog tests). */
async function tryExtract(page, params) {
  return page.evaluate(async (params) => {
    const { width, height, data } = window.__img;
    try {
      const r = await window.__cv.extract(new ImageData(new Uint8ClampedArray(data), width, height), params);
      return { ok: true, colors: r.colors };
    } catch (e) { return { ok: false, error: String((e && (e.code || e.message)) || e), name: e && e.name }; }
  }, params);
}

async function info(page) { return page.evaluate(() => window.__cv.info()); }
async function restart(page) { return page.evaluate(async () => { await window.__cv.restart(); await window.__cv.ready(); }); }

/** Expected colors from the fixture JSON as [{rgb, share}], tolerant of small schema variations. */
function expectedColors(meta) {
  const list = Array.isArray(meta) ? meta : meta.colors;
  return list.map((c) => ({ rgb: c.rgb || c, hex: c.hex, share: c.share ?? 1 / list.length }));
}

/** Match each expected color to its nearest result (k-means order is random). Returns per-color diffs. */
function matchColors(expected, actual) {
  const pool = actual.slice();
  return expected.map((e) => {
    let best = -1, bd = Infinity;
    pool.forEach((a, i) => { const d = Math.max(...a.rgb.map((v, j) => Math.abs(v - e.rgb[j]))); if (d < bd) { bd = d; best = i; } });
    const a = pool.splice(best, 1)[0];
    return { expected: e, actual: a, maxChannelDiff: bd, shareDiff: Math.abs((a?.share ?? 0) - e.share) };
  });
}

/** window.__img = size x size deterministic RGBA noise (worst case for k-means: every pixel differs; no downscale at size <= 400). */
async function loadNoise(page, size = 400) {
  return page.evaluate((n) => {
    const data = new Uint8ClampedArray(n * n * 4);
    let s = 12345;
    for (let i = 0; i < data.length; i += 4) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0; data[i] = s >>> 24;
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0; data[i + 1] = s >>> 24;
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0; data[i + 2] = s >>> 24;
      data[i + 3] = 255;
    }
    window.__img = { width: n, height: n, data: Array.from(data) };
    return { width: n, height: n };
  }, size);
}

/** Serve extract-palette.js with `self.extractPalette` wrapped/replaced. `body` runs inside the new function (args: rgba,w,h,p,stage; `real` = original).
 *  No file in public/ is edited: the patch exists only in this browser context. */
async function routeExtract(context, body) {
  const original = fs.readFileSync(path.join(ROOT, 'public/worker/extract-palette.js'), 'utf8');
  await context.route('**/worker/extract-palette.js', (r) => r.fulfill({
    status: 200, contentType: 'text/javascript',
    body: original + `\n;(function(){ var real = self.extractPalette; self.extractPalette = function(rgba, w, h, p, stage){ ${body} }; })();`,
  }));
}

/** Serve js/compute/cv-client.js with one literal replaced (a mutant). Throws if the replacement did not apply. */
async function routeClientMutant(context, from, to) {
  const original = fs.readFileSync(path.join(ROOT, 'public/js/compute/cv-client.js'), 'utf8');
  const body = original.replace(from, to);
  if (body === original) throw new Error(`mutation target not found in cv-client.js: ${from}`);
  await context.route('**/js/compute/cv-client.js', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body }));
}

/** Count Worker.prototype.terminate() calls in every page of this context (window.__terminated). Call BEFORE page.goto. */
async function spyTerminate(context) {
  await context.addInitScript(() => {
    window.__terminated = 0;
    const real = Worker.prototype.terminate;
    Worker.prototype.terminate = function () { window.__terminated++; return real.call(this); };
  });
}

/** Heap growth over `runs` extractions after a warm-up. heapBytes = HEAP8.length, which only ever grows (128 -> 256 -> 512 MB: it doubles). */
async function heapGrowth(page, params, { runs = 200, warmup = 5 } = {}) {
  for (let i = 0; i < warmup; i++) await extract(page, params);
  const before = (await info(page)).heapBytes;
  for (let i = 0; i < runs; i++) await extract(page, params);
  const after = (await info(page)).heapBytes;
  return { before, after, delta: after - before };
}

module.exports = { loadNoise, routeExtract, routeClientMutant, spyTerminate, heapGrowth, ROOT, BLANK_PAGE, loadFixture, openBlank, loadImage, createClient, waitReady, extract, tryExtract, info, restart, expectedColors, matchColors };
