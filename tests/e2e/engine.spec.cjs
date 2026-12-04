// Engine-level specs: CvClient + worker + OpenCV.js, no app UI needed.
// Needs: public/js/compute/cv-client.js, protocol.js (Forge), public/cv.worker.js, public/worker/*.js (Forge, Iris),
//        public/vendor/opencv-4.13.0/opencv.js (Harbor), tests/fixtures/four-colors.* (Alex).
const { test, expect } = require('@playwright/test');
const E = require('./helpers/engine.cjs');

const GROWTH_STEP = 32 * 1024 * 1024; // one Emscripten heap growth step (128 MB start, ALLOW_MEMORY_GROWTH); plateau = within this
const PARAMS = { k: 4, colorSpace: 'lab', attempts: 3, alphaThreshold: 128 };

test.describe('engine', () => {
  test.setTimeout(180_000);

  test('known-answer k-means on four-colors.png (k=4)', async ({ page }) => {
    const { bytes, meta } = E.loadFixture('four-colors');
    const logs = await E.openBlank(page);
    await E.loadImage(page, bytes);
    await E.createClient(page, { readyTimeoutMs: 60_000, extractTimeoutMs: 20_000, pingTimeoutMs: 5_000 });
    const readyMs = await E.waitReady(page);
    console.log(`cv-ready after ${readyMs} ms`);

    const res = await E.extract(page, { ...PARAMS, ...(meta.params || {}) });
    const tol = meta.tolerance || { rgbPerChannel: 4, share: 0.02 };
    expect(res.colors, `console: ${logs.join(' | ')}`).toHaveLength(4);

    // shape of the color object contract (00 section 5.3)
    for (const c of res.colors) {
      expect(c.hex).toMatch(/^#[0-9A-F]{6}$/);
      expect(c.rgb).toHaveLength(3);
      c.rgb.forEach((v) => expect(Number.isInteger(v) && v >= 0 && v <= 255).toBe(true));
    }
    const shares = res.colors.map((c) => c.share);
    expect([...shares].sort((a, b) => b - a)).toEqual(shares); // sorted by share, descending
    expect(shares.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 1);

    for (const m of E.matchColors(E.expectedColors(meta), res.colors)) {
      expect(m.maxChannelDiff, `${m.expected.hex} vs ${m.actual && m.actual.hex}`).toBeLessThanOrEqual(tol.rgbPerChannel);
      expect(m.shareDiff, `share of ${m.expected.hex}`).toBeLessThanOrEqual(tol.share);
    }
    expect(res.ms, 'extraction budget < 1 s at 200 px').toBeLessThan(1000);
  });

  test('50 extractions: worker heap plateaus', async ({ page }) => {
    const { bytes } = E.loadFixture('four-colors');
    await E.openBlank(page);
    await E.loadImage(page, bytes);
    await E.createClient(page, { readyTimeoutMs: 60_000, extractTimeoutMs: 20_000 });
    await E.waitReady(page);

    const params = { ...PARAMS, attempts: 1 };
    for (let i = 0; i < 5; i++) await E.extract(page, params); // warm-up: lets the heap reach its working size
    const before = (await E.info(page)).heapBytes;
    for (let i = 0; i < 50; i++) await E.extract(page, params);
    const after = (await E.info(page)).heapBytes;
    console.log(`heapBytes before=${before} after=${after} delta=${after - before}`);
    expect(typeof before).toBe('number');
    expect(after - before, 'heap grew by more than one growth step over 50 runs: likely a cv.Mat leak').toBeLessThanOrEqual(GROWTH_STEP);
  });

  test('watchdog: forced timeout terminates, respawns and becomes ready again', async ({ page }) => {
    const { bytes } = E.loadFixture('four-colors');
    await E.openBlank(page);
    await E.loadImage(page, bytes);
    await E.createClient(page, { readyTimeoutMs: 60_000, extractTimeoutMs: 1, pingTimeoutMs: 5_000 }); // 1 ms: cannot finish
    await E.waitReady(page);

    const r = await E.tryExtract(page, PARAMS);
    expect(r.ok, 'a 1 ms extract timeout must reject').toBe(false);
    console.log(`timeout rejection: ${r.name}: ${r.error}`);

    // after the respawn the client must reach ready again (new worker, cold wasm compile) and answer info()
    const readyMs = await E.waitReady(page);
    console.log(`ready again after ${readyMs} ms`);
    const i = await E.info(page);
    expect(i.heapBytes).toBeGreaterThan(0);
  });

  test('restart(): explicit respawn gives a ready engine (Repair screen path)', async ({ page }) => {
    await E.openBlank(page);
    await E.createClient(page, { readyTimeoutMs: 60_000 });
    await E.waitReady(page);
    await E.restart(page);
    expect((await E.info(page)).heapBytes).toBeGreaterThan(0);
  });
});
