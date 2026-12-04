// Engine-level specs: CvClient + worker + OpenCV.js, no app UI needed.
// Needs: public/js/compute/cv-client.js, protocol.js (Forge), public/cv.worker.js, public/worker/*.js (Forge, Iris),
//        public/vendor/opencv-4.13.0/opencv.js (Harbor), tests/fixtures/four-colors.* (Alex).
const { test, expect } = require('@playwright/test');
const E = require('./helpers/engine.cjs');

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

  // ---- leak: 400x400 noise (no downscale, ~640 KB RGBA + 1.9 MB samples per run) x 300 runs --------------------------------------
  // heapBytes = HEAP8.length only grows, and by doubling (128 -> 256 -> 512 MB), so the assertion is "no growth at all".
  // A leaked 480 KB Mat per run adds up to 144 MB over 300 runs: enough to force a growth step (the old 200 px / 50 run test could not see it).
  // Known limit: a leak below ~400 KB per run stays inside the 128 MB initial heap and is not seen.
  const LEAK_PARAMS = { ...PARAMS, attempts: 1 };
  async function leakRun(page, context, leakBody) {
    if (leakBody) await E.routeExtract(context, leakBody);
    await E.openBlank(page);
    await E.loadNoise(page, 400);
    await E.createClient(page, { readyTimeoutMs: 60_000, extractTimeoutMs: 20_000 });
    await E.waitReady(page);
    const g = await E.heapGrowth(page, LEAK_PARAMS, { runs: 300 });
    console.log(`${leakBody ? 'CONTROL (leaks 480 KB/run)' : 'real engine'}: heapBytes before=${g.before} after=${g.after} delta=${g.delta}`);
    expect(typeof g.before).toBe('number');
    return g;
  }

  test('300 extractions of 400x400 noise: worker heap does not grow (no cv.Mat leak)', async ({ page, context }) => {
    test.setTimeout(300_000);
    const g = await leakRun(page, context);
    expect(g.delta, 'heap grew over 300 runs: likely a cv.Mat leak in extract-palette.js').toBe(0);
  });

  test('negative control: a leaked 480 KB Mat per run IS detected by the same measurement', async ({ page, context }) => {
    test.setTimeout(300_000);
    const g = await leakRun(page, context, 'new cv.Mat(400, 400, cv.CV_8UC3); return real.apply(this, arguments);');
    expect(g.delta, 'the leak detector is blind: a deliberate leak did not grow the heap').toBeGreaterThan(0);
  });

  // ---- watchdog: hang the worker for real (routed while(true){}), no 1 ms trick -------------------------------------------
  const RAW_EXTRACT = { v: 1, id: 'raw-hang', type: 'extract', width: 2, height: 2, buffer: null, params: { k: 2, colorSpace: 'rgb', attempts: 1, alphaThreshold: 128 } };

  async function watchdogExtract(page, context, { mutant } = {}) {
    await E.spyTerminate(context);
    await E.routeExtract(context, 'while (true) {}');
    if (mutant) await E.routeClientMutant(context, 'this._worker.terminate();', '/* terminate removed */');
    const { bytes } = E.loadFixture('four-colors');
    await E.openBlank(page);
    await E.loadImage(page, bytes);
    await E.createClient(page, { readyTimeoutMs: 60_000, extractTimeoutMs: 2_000, pingTimeoutMs: 5_000 });
    await E.waitReady(page);
    const t0 = Date.now();
    const r = await E.tryExtract(page, PARAMS);
    const ms = Date.now() - t0;
    await E.waitReady(page);
    const i = await E.info(page);
    const terminated = await page.evaluate(() => window.__terminated);
    console.log(`${mutant ? 'MUTANT' : 'real'} extract hang: rejected after ${ms} ms with ${r.error}; restarts=${i.restarts}; terminate() calls=${terminated}`);
    return { r, ms, restarts: i.restarts, terminated, heapBytes: i.heapBytes };
  }

  test('watchdog: a worker hung in extract is terminated at the 2 s timeout, respawned and ready again', async ({ page, context }) => {
    const w = await watchdogExtract(page, context);
    expect(w.r.ok).toBe(false);
    expect(w.r.error, 'rejection code').toBe('TIMEOUT');
    expect(w.ms, 'rejected at the 2 s timeout, not earlier or much later').toBeGreaterThanOrEqual(1900);
    expect(w.ms).toBeLessThan(10_000);
    expect(w.restarts, 'restarts').toBe(1);
    expect(w.terminated, 'Worker.prototype.terminate() calls').toBe(1);
    expect(w.heapBytes).toBeGreaterThan(0);
  });

  test('negative control: a client that skips terminate() is caught by the watchdog assertions', async ({ page, context }) => {
    const w = await watchdogExtract(page, context, { mutant: true });
    expect(w.terminated, 'mutant must show 0 terminate() calls (the real test expects 1)').toBe(0);
  });

  test('ping watchdog: a hung worker that is not mid-request is restarted when the 2 s ping gets no pong', async ({ page, context }) => {
    await E.spyTerminate(context);
    await E.routeExtract(context, 'while (true) {}');
    await E.openBlank(page);
    await E.createClient(page, { readyTimeoutMs: 60_000, extractTimeoutMs: 60_000, pingTimeoutMs: 2_000 });
    await E.waitReady(page);
    // hang the worker behind the client's back (no in-flight request, so only the ping watchdog can notice)
    await page.evaluate((raw) => { raw.buffer = new ArrayBuffer(16); window.__cv._worker.postMessage(raw, [raw.buffer]); }, RAW_EXTRACT);
    const t0 = Date.now();
    const r = await page.evaluate(() => window.__cv.ping().then(() => ({ ok: true }), (e) => ({ ok: false, code: e.code })));
    const ms = Date.now() - t0;
    expect(r.ok, 'ping to a hung worker must reject').toBe(false);
    expect(r.code).toBe('TIMEOUT');
    expect(ms).toBeGreaterThanOrEqual(1900);
    expect(ms).toBeLessThan(10_000);
    await E.waitReady(page);
    const i = await E.info(page);
    console.log(`ping watchdog: rejected after ${ms} ms; restarts=${i.restarts}; terminate() calls=${await page.evaluate(() => window.__terminated)}`);
    expect(i.restarts).toBe(1);
    expect(await page.evaluate(() => window.__terminated)).toBe(1);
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
