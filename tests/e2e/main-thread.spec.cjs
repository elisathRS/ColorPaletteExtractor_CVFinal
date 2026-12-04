// Budget: no main-thread long task > 200 ms during extraction (the k-means work is in the worker). >50 ms tasks are reported.
const { test, expect } = require('@playwright/test');
const A = require('./helpers/app.cjs');

async function bigPhoto(page, w, h) {          // a noisy 12 MP JPEG generated in the page, returned as bytes
  const bytes = await page.evaluate(async ({ w, h }) => {
    const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, w, h); grad.addColorStop(0, '#e76f51'); grad.addColorStop(0.5, '#2a9d8f'); grad.addColorStop(1, '#264653');
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 400; i++) { g.fillStyle = `hsl(${(i * 47) % 360} 70% 50%)`; g.fillRect((i * 97) % w, (i * 61) % h, 300, 200); }
    const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  }, { w, h });
  return { name: 'big.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(bytes) };
}

test.describe('main-thread budget', () => {
  test.describe.configure({ mode: 'serial' });   // also holds if someone runs it with --project=chromium style filters or more files are added
  test.setTimeout(180_000);
  for (const [label, file] of [['sunset.jpg', () => A.SAMPLE('sunset.jpg')], ['four-colors.png', () => A.FIXTURE], ['12 MP photo (4000x3000)', null]]) {
    test(`no long task > 200 ms while extracting ${label}`, async ({ page }) => {
      await A.observeLongTasks(page);
      await A.openApp(page);
      await expect(page.locator('#banner-engine')).toBeHidden({ timeout: A.ENGINE_MS });   // engine already up: measure the extraction, not the load
      await page.evaluate(() => { window.__lt.length = 0; });
      const t0 = Date.now();
      await A.choose(page, file ? file() : await bigPhoto(page, 4000, 3000));
      await A.waitPalette(page);
      const tasks = await A.longTasks(page);
      console.log(`${label}: ${Date.now() - t0} ms to palette, long tasks (>50 ms): ${JSON.stringify(tasks)}`);
      expect(tasks.filter((t) => t.duration > 200), JSON.stringify(tasks)).toEqual([]);
    });
  }
});
