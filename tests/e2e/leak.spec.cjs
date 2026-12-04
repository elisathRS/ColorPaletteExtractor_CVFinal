// 50 extractions through the UI ("Update palette" re-runs k-means on the same photo); Repair > Technical details reports engine heap bytes.
const { test, expect } = require('@playwright/test');
const A = require('./helpers/app.cjs');

// The heap doubles when it grows (128 -> 256 -> 512 MB), so the assertion is "no growth". Detection power is proven in
// engine.spec.cjs (400x400 noise, 200 runs, with a negative control); this UI test guards the real wiring end to end.

async function heapBytes(page) {
  await page.locator('#btn-repair').click();
  const row = page.locator('#repair-details-list dd').nth(1);          // "Engine memory"
  await expect(row).toHaveText(/^\d+ bytes$/, { timeout: 10_000 });
  const n = parseInt(await row.textContent(), 10);
  await page.locator('#btn-repair-close').click();
  await expect(page.locator('#sheet-repair')).not.toHaveAttribute('open', '');
  return n;
}

test('50 UI extractions: engine heap plateaus and extraction stays under 1 s', async ({ page }) => {
  test.setTimeout(240_000);
  await A.openApp(page);
  await A.choose(page, A.SAMPLE('sunset.jpg'));
  await A.waitPalette(page);

  const rerun = async () => {
    await page.locator('#palette-list li').first().evaluate((li) => { li.__old = true; });
    await page.locator('#btn-update').click();
    await page.waitForFunction(() => { const li = document.querySelector('#palette-list li'); return li && !li.__old; }, null, { timeout: 15_000 });
    await expect(page.locator('#view-result')).toHaveAttribute('data-state', 'palette-ready');
  };
  for (let i = 0; i < 5; i++) await rerun();                               // warm-up
  const before = await heapBytes(page);
  const t0 = Date.now();
  for (let i = 0; i < 50; i++) await rerun();
  const perRun = Math.round((Date.now() - t0) / 50);
  const after = await heapBytes(page);
  console.log(`UI leak test: heap before=${before} after=${after} delta=${after - before}; ${perRun} ms per UI round trip`);
  expect(after - before, 'engine heap grew over 50 runs').toBe(0);
  expect(perRun, 'click-to-palette round trip (200 px, k=6, attempts=3) under 1 s').toBeLessThan(1000);
});
