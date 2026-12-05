// Repair -> Technical details -> Copy details: the "Open trace", "Storage estimate" and "Persistent" rows (public/js/app/panels.js).
// The copied text must help a support request without leaking anything personal (palette names, file names, cookies).
const { test, expect } = require('@playwright/test');
const { samplePalette } = require('./helpers/storage.cjs');

// Capture what "Copy details" writes to the clipboard (deterministic in headless Chromium), before any page script runs.
const CAPTURE_CLIPBOARD = () => {
  window.__copied = null;
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__copied = t; } } });
};
const stubStorage = (storage) => (s) => {
  const never = () => new Promise(() => {});
  const rej = () => Promise.reject(new DOMException('nope', 'NotAllowedError'));
  const fns = { never, rej, yes: () => Promise.resolve(true), no: () => Promise.resolve(false) };
  const out = {};
  for (const [k, v] of Object.entries(s)) out[k] = fns[v];
  Object.defineProperty(navigator, 'storage', { configurable: true, value: out });
};

async function openRepair(page, { inits = [], arg } = {}) {
  await page.addInitScript(CAPTURE_CLIPBOARD);
  for (const f of inits) await page.addInitScript(f, arg);
  await page.goto('/');
  await expect(page.locator('#toolbar')).toBeVisible();
  await page.locator('#btn-repair').click();
  await expect(page.locator('#sheet-repair')).toBeVisible();
  await page.locator('#repair-details summary').click();
}
const row = (page, label) => page.locator('#repair-details-list dt', { hasText: new RegExp(`^${label}$`) }).locator('xpath=following-sibling::dd[1]');
async function copied(page) {
  await page.locator('#btn-copy-details').click();
  await expect(page.locator('#repair-details-message')).toBeVisible();
  const text = await page.evaluate(() => window.__copied);
  expect(text, 'Copy details wrote to the clipboard').toBeTruthy();
  return text;
}

test.describe('Repair details: storage and open-trace rows', () => {
  test('(1) healthy open: the three rows are in the list AND in the copied text, with real values', async ({ page }) => {
    await openRepair(page);
    // estimate() and persisted() answer within the 2.5 s budget; wait for the second render that carries them
    await expect(row(page, 'Storage estimate')).toHaveText(/^\d+(\.\d)? (KB|MB|GB) of \d+(\.\d)? (KB|MB|GB)$/);
    await expect(row(page, 'Persistent')).toHaveText(/^(yes|no)$/);
    await expect(row(page, 'Open trace')).toContainText('open#1 start');
    await expect(row(page, 'Open trace')).toContainText('open#1 success');
    // the engine becoming ready re-renders the list (store.watch); let it settle so copy and list are compared on the same render
    await expect(row(page, 'Engine memory')).toHaveText(/^\d+ bytes$/, { timeout: 60_000 });

    const text = await copied(page);
    expect(text).toMatch(/^Storage estimate: \d+(\.\d)? (KB|MB|GB) of \d+(\.\d)? (KB|MB|GB)$/m);
    expect(text).toMatch(/^Persistent: (yes|no)$/m);
    expect(text).toMatch(/^Open trace: \+\d+ms open#1 start /m);
    expect(text).toMatch(/\+\d+ms open#1 success/);
    // the list and the copy say the same thing
    const listed = await page.locator('#repair-details-list').evaluate((el) => el.dataset.text);
    expect(text).toBe(listed);
  });

  test('(2) estimate() and persisted() never answer: Repair renders at once, then settles on "unavailable" / "unknown" after the timeout', async ({ page }) => {
    test.setTimeout(30_000);
    await page.addInitScript(CAPTURE_CLIPBOARD);
    await page.addInitScript(stubStorage(), { persist: 'never', persisted: 'never', estimate: 'never' });
    await page.goto('/');
    await expect(page.locator('#toolbar')).toBeVisible();
    // record every re-render of the details list with a timestamp
    await page.evaluate(() => {
      window.__renders = [];
      new MutationObserver(() => window.__renders.push(performance.now())).observe(document.getElementById('repair-details-list'), { childList: true });
      window.__t0 = performance.now();
    });
    await page.locator('#btn-repair').click();
    await expect(page.locator('#sheet-repair')).toBeVisible();
    await page.locator('#repair-details summary').click();

    // immediately: the rows exist (renderDetails runs before any await) even though nothing has answered
    await expect(row(page, 'Storage estimate')).toHaveText('unavailable', { timeout: 1000 });
    await expect(row(page, 'Persistent')).toHaveText('unknown', { timeout: 1000 });
    expect(await page.evaluate(() => window.__renders.length), 'first render happened').toBeGreaterThan(0);
    const firstAt = await page.evaluate(() => window.__renders[0] - window.__t0);

    // negative control: the "Used" line is still waiting (empty), so the stub really is silent right now
    await expect(page.locator('#repair-storage-used')).toHaveText('');

    // after the timeout: the final render replaces the first, and the section stops waiting
    await expect(page.locator('#repair-storage-used')).toHaveText('Storage details aren’t available in this browser.', { timeout: 8000 });
    await expect(page.locator('#repair-storage-persist')).toHaveText('Storage details aren’t available in this browser.');
    const renders = await page.evaluate(() => ({ at: window.__renders.slice(), t0: window.__t0 }));
    const last = renders.at[renders.at.length - 1] - renders.t0;
    expect(last - firstAt, 'the final render came after the ~2.5 s timeout, not at once').toBeGreaterThan(2000);
    expect(last - firstAt, '... but within a bounded time (no infinite wait)').toBeLessThan(7000);
    await expect(row(page, 'Storage estimate')).toHaveText('unavailable');
    await expect(row(page, 'Persistent')).toHaveText('unknown');
    const text = await copied(page);
    expect(text).toMatch(/^Storage estimate: unavailable$/m);
    expect(text).toMatch(/^Persistent: unknown$/m);
  });

  for (const [name, persisted, want] of [['true', 'yes', 'yes'], ['false', 'no', 'no']]) {
    test(`(3${name === 'true' ? 'a' : 'b'}) estimate() rejects and persisted() returns ${name}: Persistent shows "${want}", estimate "unavailable"`, async ({ page }) => {
      await openRepair(page, { inits: [stubStorage()], arg: { persist: 'rej', persisted, estimate: 'rej' } });
      await expect(row(page, 'Persistent')).toHaveText(want);
      await expect(row(page, 'Storage estimate')).toHaveText('unavailable');
      const text = await copied(page);
      expect(text).toMatch(new RegExp(`^Persistent: ${want}$`, 'm'));
      expect(text).toMatch(/^Storage estimate: unavailable$/m);
    });
  }

  test('(4) two silent opens, third succeeds: the copied "Open trace" holds the real attempt lines; a healthy open does not', async ({ browser, baseURL }) => {
    test.setTimeout(60_000);
    // negative control first: no stub -> a clean one-attempt trace
    const ctl = await (await browser.newContext({ baseURL })).newPage();
    await openRepair(ctl);
    await expect(row(ctl, 'Open trace')).toContainText('open#1 success');
    const clean = await copied(ctl);
    expect(clean).not.toMatch(/silent/);
    expect(clean).not.toMatch(/open#2/);
    expect(clean).not.toMatch(/Open trace: none/);
    await ctl.context().close();

    // h4 stub (storage-safari-fallbacks.spec.cjs): the first two indexedDB.open calls never answer, the third is real
    const page = await (await browser.newContext({ baseURL })).newPage();
    await page.addInitScript(() => {
      const orig = IDBFactory.prototype.open; let calls = 0;
      IDBFactory.prototype.open = function (...a) { calls++; window.__openCalls = calls; return calls <= 2 ? {} : orig.apply(this, a); };
    });
    await openRepair(page);
    await expect(row(page, 'Open trace')).toContainText('open#3 success', { timeout: 20_000 });
    await expect(page.locator('#banner-db')).not.toHaveAttribute('data-state', 'db-open-failed');
    expect(await page.evaluate(() => window.__openCalls)).toBe(3);

    const text = await copied(page);
    expect(text).toMatch(/^Open trace: \+\d+ms open#1 start secure=true framed=false/m);
    expect(text).toMatch(/^\+\d+ms open#2 silent/m);
    expect(text).toMatch(/^\+\d+ms open#3 success/m);
    expect(text).toMatch(/open#1 silent/);
    const lines = text.split('\n').filter((l) => /^(Open trace: )?\+\d+ms open#/.test(l));
    expect(lines.length, 'one line per attempt event').toBeGreaterThanOrEqual(5);
    await page.context().close();
  });

  test('(5) the copied text has no palette name, file name, source dimensions or cookies (negative control: they exist in the page)', async ({ page, context, baseURL }) => {
    const NAME = 'Zq-Secret-Sunset-Name', FILE = 'holiday-zq-private.jpg', COOKIE_VAL = 'tok-zq-9f8e7d6c', LS = 'ls-zq-value';
    await context.addCookies([{ name: 'sessionzq', value: COOKIE_VAL, url: baseURL }]);
    await openRepair(page);
    // put a palette with identifying data into the real library and set page-side secrets
    await page.evaluate(async ({ p, COOKIE_VAL, LS }) => {
      const S = await import('/js/storage/index.js');
      await S.savePalette(p);
      document.cookie = `docookie=${COOKIE_VAL}; path=/`;
      localStorage.setItem('zq', LS);
    }, { p: samplePalette({ name: NAME, source: { kind: 'upload', fileName: FILE, width: 4321, height: 1234 } }), COOKIE_VAL, LS });
    // control: the secrets really are present in the page and the library
    const present = await page.evaluate(async () => ({ cookie: document.cookie, count: await (await import('/js/storage/index.js')).countPalettes() }));
    expect(present.cookie).toContain('tok-zq-9f8e7d6c');
    expect(present.count).toBe(1);
    // re-open Repair so details are rebuilt after the save
    await page.locator('#btn-repair-close').click();
    await page.locator('#btn-repair').click();
    await expect(row(page, 'Library status')).toBeVisible();
    await expect(row(page, 'Open trace')).toContainText('open#1');
    await expect(row(page, 'Storage estimate')).toHaveText(/ of /);   // settled: the estimate has arrived

    const text = await copied(page);
    for (const secret of [NAME, FILE, COOKIE_VAL, 'sessionzq', 'docookie', LS, '4321', 'holiday', 'Sunset']) {
      expect(text, `copied text must not contain "${secret}"`).not.toContain(secret);
    }
    // the same must hold for what is on screen
    const shown = await page.locator('#repair-details-list').innerText();
    for (const secret of [NAME, FILE, COOKIE_VAL, LS]) expect(shown).not.toContain(secret);
    // the allowed rows are all there (so an empty string cannot pass this test)
    for (const label of ['OpenCV', 'Database', 'Library status', 'Site address', 'Open trace', 'Storage estimate', 'Persistent']) expect(text).toContain(`${label}: `);
  });
});
