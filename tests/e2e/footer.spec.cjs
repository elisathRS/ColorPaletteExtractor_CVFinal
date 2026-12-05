// Footer: 3 links (How it works, Resources, Source code) + the red "Reset app data" button (#btn-footer-reset; no ellipsis by owner request).
// Strings and rules: Atlas plan "Footer: Source code link + red Reset app data" (Wren/Sable hand-offs), ux-spec 2.1, 2.2, 3.7, 6.1.
const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default || require('@axe-core/playwright');
const A = require('./helpers/app.cjs');

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const REPO = 'https://github.com/elisathRS/ColorPaletteExtractor_CVFinal';
const LABEL = 'Reset app data';
const RESET = '#btn-footer-reset';
test.setTimeout(150_000);

/** Raw IndexedDB read. Does not create the DB if absent. */
async function dbState(page) {
  return page.evaluate(async () => {
    const names = (await indexedDB.databases()).map((d) => d.name);
    if (!names.includes('palette-extractor')) return { exists: false, palettes: 0, thumbnails: 0, settings: 0, history: 0 };
    const db = await new Promise((res, rej) => { const r = indexedDB.open('palette-extractor'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const out = { exists: true };
    for (const s of ['palettes', 'thumbnails', 'settings', 'history']) {
      out[s] = await new Promise((res) => { const q = db.transaction(s).objectStore(s).count(); q.onsuccess = () => res(q.result); });
    }
    db.close();
    return out;
  });
}

/** Resolve a CSS color expression (e.g. 'var(--danger)') to [r,g,b] through the computed style, in the page's current theme. */
function resolveColor(page, expr) {
  return page.evaluate((e) => {
    const el = document.createElement('span');
    el.style.color = e;
    document.body.appendChild(el);
    const c = getComputedStyle(el).color;
    el.remove();
    return (c.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
  }, expr);
}
const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

/** Rects of the 3 links and the button (CSS px). */
function rects(page) {
  return page.evaluate((sel) => {
    const r = (el) => { const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom }; };
    return { links: [...document.querySelectorAll('#footer .footer__links a')].map(r), reset: r(document.querySelector(sel)), vw: innerWidth, sw: document.documentElement.scrollWidth };
  }, RESET);
}
/** Shortest edge-to-edge distance between two rects (0 if they touch/overlap). */
const dist = (a, b) => Math.hypot(Math.max(0, a.x - b.r, b.x - a.r), Math.max(0, a.y - b.b, b.y - a.b));
const nearestLinkGap = (m) => Math.min(...m.links.map((l) => dist(m.reset, l)));
/** Row layout = the button's vertical span overlaps the links' span; wrapped = it sits below. */
const isWrapped = (m) => m.reset.y >= Math.max(...m.links.map((l) => l.b)) - 0.5;
const linksOneRow = (m) => new Set(m.links.map((l) => Math.round(l.y))).size === 1;

test.describe('Footer', () => {
  test('exactly 3 links in order; Source code opens the repo in the same tab with rel noopener', async ({ page }) => {
    await A.openApp(page);
    const links = page.locator('#footer a');
    await expect(links).toHaveCount(3);
    await expect(page.locator('#footer .footer__links a')).toHaveText(['How it works', 'Resources', 'Source code']);
    const src = page.locator('#footer .footer__links a').nth(2);
    await expect(src).toHaveAttribute('href', REPO);
    expect(await src.getAttribute('rel')).toContain('noopener');
    expect(await src.evaluate((a) => a.hasAttribute('target')), 'no target attribute').toBe(false);
    // negative control: the other two stay internal pages
    await expect(page.locator('#footer .footer__links a').nth(0)).toHaveAttribute('href', '/how-it-works.html');
    await expect(page.locator('#footer .footer__links a').nth(1)).toHaveAttribute('href', '/resources.html');
  });

  test('reset control is a real button: type=button, exact label, no aria-label / aria-haspopup, after and outside .footer__links', async ({ page }) => {
    await A.openApp(page);
    const b = page.locator(RESET);
    await expect(b).toHaveCount(1);
    expect(await b.evaluate((e) => e.tagName)).toBe('BUTTON');
    await expect(b).toHaveAttribute('type', 'button');
    expect(await b.textContent()).toBe(LABEL);
    expect(await b.textContent(), 'no trailing ellipsis or dots (owner request)').not.toMatch(/(\u2026|\.)\s*$/);
    await expect(b).toHaveAccessibleName(LABEL);
    expect(await b.evaluate((e) => e.hasAttribute('aria-label')), 'no aria-label').toBe(false);
    expect(await b.evaluate((e) => e.hasAttribute('aria-haspopup')), 'no aria-haspopup').toBe(false);
    const pos = await b.evaluate((e) => {
      const links = document.querySelector('#footer .footer__links');
      return { inside: !!e.closest('.footer__links'), contains: links.contains(e), after: !!(links.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING) };
    });
    expect(pos).toEqual({ inside: false, contains: false, after: true });
    // negative control: the three links ARE inside .footer__links
    expect(await page.locator('#footer .footer__links a').count()).toBe(3);
  });

  for (const scheme of ['light', 'dark']) {
    test(`reset button color is --danger with >= 4.5:1 on --bg and an underline (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await A.openApp(page);
      const b = page.locator(RESET);
      const color = await b.evaluate((e) => (getComputedStyle(e).color.match(/[\d.]+/g) || []).slice(0, 3).map(Number));
      const danger = await resolveColor(page, 'var(--danger)');
      const bg = await resolveColor(page, 'var(--bg)');
      expect(color).toEqual(danger);
      expect(ratio(color, bg), `contrast ${scheme}`).toBeGreaterThanOrEqual(4.5);
      const deco = await b.evaluate((e) => { const s = getComputedStyle(e); return { line: s.textDecorationLine, w: parseFloat(s.textDecorationThickness) }; });
      expect(deco.line).toContain('underline');
      // negative controls: the meter can fail (bg on itself is 1:1) and the color is not just the accent
      expect(ratio(bg, bg)).toBeLessThan(4.5);
      expect(color).not.toEqual(await resolveColor(page, 'var(--accent)'));
    });
  }

  test('underline is 2 px under prefers-contrast: more, and the color is unchanged', async ({ page }) => {
    await A.openApp(page);
    const b = page.locator(RESET);
    const normal = await b.evaluate((e) => parseFloat(getComputedStyle(e).textDecorationThickness));
    await page.emulateMedia({ contrast: 'more' });
    const more = await b.evaluate((e) => { const s = getComputedStyle(e); return { line: s.textDecorationLine, w: parseFloat(s.textDecorationThickness), c: s.color }; });
    expect(more.line).toContain('underline');
    expect(more.w).toBeGreaterThanOrEqual(2);
    expect(more.c).toBe(`rgb(${(await resolveColor(page, 'var(--danger)')).join(', ')})`);
    // negative control: the "more" rule is what changed it (default is thinner or auto)
    expect(Number.isNaN(normal) || normal < 2, `default thickness ${normal} should be below 2 px`).toBe(true);
  });

  for (const width of [1280, 320]) {
    test(`all 4 controls are >= 44x44 and the focus ring is >= 2 px at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await A.openApp(page);
      const m = await rects(page);
      for (const [i, c] of [...m.links, m.reset].entries()) {
        expect(c.w, `control ${i} width`).toBeGreaterThanOrEqual(44);
        expect(c.h, `control ${i} height`).toBeGreaterThanOrEqual(44);
      }
      expect(m.links.length + 1).toBe(4);
      expect(m.sw, 'no horizontal scroll').toBeLessThanOrEqual(m.vw);
      // focus ring on each of the 4 controls
      await page.locator('#footer').scrollIntoViewIfNeeded();
      for (const sel of ['#footer .footer__links a:nth-child(1)', '#footer .footer__links a:nth-child(2)', '#footer .footer__links a:nth-child(3)', RESET]) {
        await page.locator(sel).focus();
        await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab'); // make it keyboard focus-visible
        const o = await page.locator(sel).evaluate((e) => { const s = getComputedStyle(e); return { matches: e.matches(':focus-visible'), style: s.outlineStyle, w: parseFloat(s.outlineWidth) }; });
        expect(o.matches, `${sel} :focus-visible`).toBe(true);
        expect(o.style).not.toBe('none');
        expect(o.w, `${sel} ring width`).toBeGreaterThanOrEqual(2);
      }
      // negative control: an unfocused control shows no ring
      await page.evaluate(() => document.activeElement.blur());
      expect(await page.locator(RESET).evaluate((e) => !e.matches(':focus-visible') && getComputedStyle(e).outlineStyle === 'none')).toBe(true);
    });
  }

  test('gap to the nearest link: >= 24 px in a row (1280), >= 16 px when only the button wraps (mid width), >= 16 px at 320', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await A.openApp(page);
    let m = await rects(page);
    expect(isWrapped(m), 'at 1280 the button shares the row').toBe(false);
    expect(nearestLinkGap(m), 'row gap').toBeGreaterThanOrEqual(24);

    // mid-row width: still one row, 24 px gap
    await page.setViewportSize({ width: 700, height: 800 });
    m = await rects(page);
    if (!isWrapped(m)) expect(nearestLinkGap(m), 'row gap at 700').toBeGreaterThanOrEqual(24);
    else expect(nearestLinkGap(m), 'wrapped gap at 700').toBeGreaterThanOrEqual(16);

    // sweep every width: wherever only the button wrapped (links on one row), gap >= 16; need at least 3 such widths
    const onlyButtonWrapped = [];
    for (let w = 1100; w >= 320; w -= 10) {
      await page.setViewportSize({ width: w, height: 800 });
      m = await rects(page);
      if (isWrapped(m) && linksOneRow(m)) {
        onlyButtonWrapped.push(w);
        expect(nearestLinkGap(m), `wrapped gap at ${w} px`).toBeGreaterThanOrEqual(16);
      } else if (!isWrapped(m)) {
        expect(nearestLinkGap(m), `row gap at ${w} px`).toBeGreaterThanOrEqual(24);
      }
    }
    expect(onlyButtonWrapped.length, `widths where only the button wraps: ${onlyButtonWrapped}`).toBeGreaterThanOrEqual(3);

    await page.setViewportSize({ width: 320, height: 800 });
    m = await rects(page);
    expect(isWrapped(m), 'at 320 the button is below the links').toBe(true);
    expect(nearestLinkGap(m), 'gap at 320').toBeGreaterThanOrEqual(16);
    // links never overlap each other or the button at 320
    const all = [...m.links, m.reset];
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      expect(!(all[i].x < all[j].r && all[j].x < all[i].r && all[i].y < all[j].b && all[j].y < all[i].b), `controls ${i}/${j} overlap`).toBe(true);
    }
  });

  test('Tab order: How it works, Resources, Source code, then #btn-footer-reset', async ({ page }) => {
    await A.openApp(page);
    await page.locator('#footer .footer__links a').first().focus();
    const seq = [];
    const id = () => page.evaluate(() => { const e = document.activeElement; return e.id || e.textContent.trim(); });
    seq.push(await id());
    for (let i = 0; i < 3; i++) { await page.keyboard.press('Tab'); seq.push(await id()); }
    expect(seq).toEqual(['How it works', 'Resources', 'Source code', 'btn-footer-reset']);
    // negative control: Shift+Tab goes back to Source code
    await page.keyboard.press('Shift+Tab');
    expect(await id()).toBe('Source code');
  });

  for (const key of ['Enter', 'Space']) {
    test(`${key} on the button opens reset step 1, focus on Export first, nothing deleted`, async ({ page }) => {
      await A.openApp(page);
      await expect(page.locator('#banner-engine')).toBeHidden({ timeout: A.ENGINE_MS });
      // negative control: the dialog is closed until activated, and merely focusing the button does not open it
      await expect(page.locator('#dialog-reset')).toBeHidden();
      await page.locator(RESET).focus();
      await expect(page.locator('#dialog-reset')).toBeHidden();
      const before = await dbState(page);
      await page.keyboard.press(key);
      await expect(page.locator('#dialog-reset')).toBeVisible();
      await expect(page.locator('#dialog-reset')).toHaveAttribute('data-step', '1');
      await expect(page.locator('#reset-title')).toHaveText('Reset app data?');
      await expect(page.locator('#btn-reset-export')).toBeFocused();
      expect(await dbState(page)).toEqual(before);
    });
  }

  test('Cancel and Esc close the dialog, return focus to the footer button, leave sheets closed and data intact', async ({ page }) => {
    await A.openApp(page);
    await expect(page.locator('#banner-engine')).toBeHidden({ timeout: A.ENGINE_MS });
    await A.choose(page, A.FIXTURE);
    await A.waitPalette(page);
    await A.save(page);
    await expect.poll(() => dbState(page).then((s) => s.palettes)).toBe(1);
    const before = await dbState(page);
    const sheetsClosed = async () => {
      for (const id of ['#sheet-settings', '#sheet-repair']) {
        await expect(page.locator(id)).toBeHidden();
        expect(await page.locator(id).evaluate((d) => d.open === true || d.hasAttribute('open')), `${id} open`).toBe(false);
      }
    };

    await page.locator(RESET).click();
    await expect(page.locator('#dialog-reset')).toBeVisible();
    await page.locator('#btn-reset-cancel').click();
    await expect(page.locator('#dialog-reset')).toBeHidden();
    await expect(page.locator(RESET)).toBeFocused();
    await sheetsClosed();
    expect(await dbState(page)).toEqual(before);

    await page.locator(RESET).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#dialog-reset')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#dialog-reset')).toBeHidden();
    await expect(page.locator(RESET)).toBeFocused();
    await sheetsClosed();
    expect(await dbState(page)).toEqual(before);

    // Esc and Cancel also work from step 2, and nothing is deleted
    await page.locator(RESET).click();
    await page.locator('#btn-reset-continue').click();
    await expect(page.locator('#dialog-reset')).toHaveAttribute('data-step', '2');
    await page.keyboard.press('Escape');
    await expect(page.locator('#dialog-reset')).toBeHidden();
    await expect(page.locator(RESET)).toBeFocused();
    expect(await dbState(page)).toEqual(before);
    // negative control: the seed really existed (the equality above is not vacuous)
    expect(before.palettes).toBe(1);
  });

  test('contrast: more keeps >= 4.5:1; forced colors keep the underline and drop --danger', async ({ page }) => {
    await A.openApp(page);
    await page.emulateMedia({ contrast: 'more' });
    const bg = await resolveColor(page, 'var(--bg)');
    const c = await page.locator(RESET).evaluate((e) => (getComputedStyle(e).color.match(/[\d.]+/g) || []).slice(0, 3).map(Number));
    expect(ratio(c, bg), 'contrast under contrast:more').toBeGreaterThanOrEqual(4.5);
    await page.emulateMedia({ contrast: 'no-preference', forcedColors: 'active' });
    const f = await page.locator(RESET).evaluate((e) => { const s = getComputedStyle(e); return { line: s.textDecorationLine, color: (s.color.match(/[\d.]+/g) || []).slice(0, 3).map(Number) }; });
    expect(f.line).toContain('underline');
    expect(f.color, 'forced colors replace --danger').not.toEqual(await resolveColor(page, 'var(--danger)'));
    // negative control: without forced colors the color IS --danger
    await page.emulateMedia({ forcedColors: 'none' });
    expect(await page.locator(RESET).evaluate((e) => (getComputedStyle(e).color.match(/[\d.]+/g) || []).slice(0, 3).map(Number))).toEqual(await resolveColor(page, 'var(--danger)'));
  });

  for (const scheme of ['light', 'dark']) {
    test(`focus ring color has >= 3:1 against --bg (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await A.openApp(page);
      await page.locator(RESET).focus();
      await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab');
      const ring = await page.locator(RESET).evaluate((e) => { const s = getComputedStyle(e); return { ok: e.matches(':focus-visible'), c: (s.outlineColor.match(/[\d.]+/g) || []).slice(0, 3).map(Number) }; });
      expect(ring.ok).toBe(true);
      expect(ratio(ring.c, await resolveColor(page, 'var(--bg)')), 'ring vs --bg').toBeGreaterThanOrEqual(3);
    });
  }

  test('#btn-footer-reset is the last tab stop: Tab leaves the app controls', async ({ page }) => {
    await A.openApp(page);
    await page.locator(RESET).focus();
    await page.keyboard.press('Tab');
    const where = await page.evaluate(() => { const e = document.activeElement; return { inFooter: !!(e && e.closest && e.closest('#footer')), id: e && e.id, tag: e && e.tagName }; });
    expect(where.inFooter, JSON.stringify(where)).toBe(false);
    expect(where.id).not.toBe('btn-footer-reset');
    // negative control: from the first link, Tab stays inside the footer
    await page.locator('#footer .footer__links a').first().focus();
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement.closest('#footer'))).toBe(true);
  });

  // Atlas decision: opener === footer button -> that button; opener gone/hidden -> the visible view h1; never body, never the footer button as a stand-in.
  const focusDesc = (page) => page.evaluate(() => { const e = document.activeElement; return { id: e.id, tag: e.tagName, body: e === document.body, inView: !!e.closest('.view:not([hidden])') }; });
  const expectH1 = async (page) => {
    await expect(page.locator('#dialog-reset')).toBeHidden();
    await expect.poll(() => page.evaluate(() => document.activeElement.id), 'focus left the closed dialog').not.toBe('btn-reset-cancel');
    await page.waitForTimeout(300); // let the close handler settle: focus must not drift to body afterwards
    expect(await focusDesc(page), 'focus on the visible view h1').toEqual({ id: expect.any(String), tag: 'H1', body: false, inView: true });
    await expect(page.locator(RESET)).not.toBeFocused();
  };

  test('focus fallback, Repair opener gone (sheet closed behind the dialog): the visible view h1, never body or the footer button', async ({ page }) => {
    await A.openApp(page);
    await page.locator('#btn-repair').click();
    await expect(page.locator('#sheet-repair')).toBeVisible();
    await page.locator('#btn-open-reset').click();
    await expect(page.locator('#dialog-reset')).toBeVisible();
    await page.locator('#sheet-repair').evaluate((d) => d.close());   // the opener now sits in a closed dialog
    await page.locator('#btn-reset-cancel').click();
    await expectH1(page);
  });

  test('focus fallback, footer was the opener but its button is now hidden: the visible view h1', async ({ page }) => {
    await A.openApp(page);
    await page.locator(RESET).click();
    await expect(page.locator('#dialog-reset')).toBeVisible();
    await page.locator(RESET).evaluate((b) => { b.hidden = true; b.style.display = 'none'; });
    await page.locator('#btn-reset-cancel').click();
    await expectH1(page);
  });

  test('negative control: footer is the opener and still visible -> focus returns to the footer button, not the h1', async ({ page }) => {
    await A.openApp(page);
    await page.locator(RESET).click();
    await expect(page.locator('#dialog-reset')).toBeVisible();
    await page.locator('#btn-reset-cancel').click();
    await expect(page.locator(RESET)).toBeFocused();
  });

  test('link-to-link boxes at 320 px: no overlap, >= 16 px apart horizontally on the same row', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await A.openApp(page);
    const m = await rects(page);
    let sameRowPairs = 0;
    for (let i = 0; i < m.links.length; i++) for (let j = i + 1; j < m.links.length; j++) {
      const a = m.links[i], b = m.links[j];
      expect(a.x < b.r && b.x < a.r && a.y < b.b && b.y < a.b, `links ${i}/${j} overlap`).toBe(false);
      if (Math.abs(a.y - b.y) < 1) { sameRowPairs++; expect(Math.max(b.x - a.r, a.x - b.r), `horizontal gap links ${i}/${j}`).toBeGreaterThanOrEqual(16); }
    }
    expect(sameRowPairs, 'at least one adjacent pair shares a row at 320 (the gap check is not vacuous)').toBeGreaterThan(0);
  });

  // A read that never completes. `kind` selects which layer hangs: 'open' (connection never opens) or 'tx' (connection opens, every read request never fires).
  for (const kind of ['open', 'tx']) {
    test(`IndexedDB ${kind} hangs: clicking the footer button still opens step 1 in < 1.5 s and changes no app state`, async ({ page }) => {
      await page.addInitScript((k) => {
        window.__hang = false;
        const hangReq = () => new EventTarget();                      // a request that never fires success/error
        if (k === 'open') {
          IDBFactory.prototype.open = function () { return hangReq(); };
        } else {
          // db.js may already hold the connection: make every store method hang instead (count/get/getAll/openCursor/openKeyCursor/index().*)
          const hangStore = () => new Proxy({}, { get: (_t, prop) => (prop === 'then' ? undefined : (prop === 'index' ? () => hangStore() : () => hangReq())) });
          const realTx = IDBDatabase.prototype.transaction;
          IDBDatabase.prototype.transaction = function (...a) {
            const tx = realTx.apply(this, a);
            if (!window.__hang) return tx;
            // the real tx has no requests and would auto-commit (resolving the app's promise with undefined): swallow its completion handlers so the app waits forever
            return new Proxy(tx, {
              get: (t, prop) => (prop === 'objectStore' ? () => hangStore() : prop === 'addEventListener' ? () => {} : (typeof t[prop] === 'function' ? t[prop].bind(t) : t[prop])),
              set: (t, prop, v) => { if (/^on(complete|abort|error)$/.test(String(prop))) return true; t[prop] = v; return true; },
            });
          };
        }
      }, kind);
      await A.openApp(page);
      if (kind === 'tx') await expect(page.locator('#banner-engine')).toBeHidden({ timeout: A.ENGINE_MS });
      const state = () => page.evaluate(() => ({ hash: location.hash, views: [...document.querySelectorAll('.view')].map((v) => `${v.id}:${v.hidden}:${v.dataset.state || ''}`), open: [...document.querySelectorAll('dialog')].filter((d) => d.open).map((d) => d.id) }));
      const before = await state();
      expect(before.open, 'negative control: nothing open before the click').toEqual([]);
      await page.evaluate(() => { window.__hang = true; });           // from now on every read hangs (the page has already loaded its library)
      if (kind === 'tx') {
        // negative control: the stub really hangs a count read on the live connection (not a no-op)
        const hung = await page.evaluate(async () => {
          const db = await new Promise((res) => { const r = indexedDB.open('palette-extractor'); r.onsuccess = () => res(r.result); r.onerror = () => res(null); });
          if (!db) return 'no-db';
          const rq = db.transaction('palettes').objectStore('palettes').count();
          const outcome = await Promise.race([new Promise((res) => { rq.onsuccess = () => res('resolved'); rq.onerror = () => res('error'); }), new Promise((res) => setTimeout(() => res('hung'), 300))]);
          db.close();
          return outcome;
        });
        expect(hung, 'stubbed count() must never fire').toBe('hung');
      }
      const t0 = Date.now();
      await page.locator(RESET).click();
      await expect(page.locator('#dialog-reset')).toBeVisible({ timeout: 1500 });
      expect(Date.now() - t0, 'ms from click to dialog').toBeLessThan(1500);
      await expect(page.locator('#dialog-reset')).toHaveAttribute('data-step', '1');
      const after = await state();
      expect({ ...after, open: [] }).toEqual({ ...before, open: [] });
      expect(after.open).toEqual(['dialog-reset']);
    });
  }

  test('late delete from the footer: focus is never on body between Delete and the toast, and ends on the footer button', async ({ page }) => {
    await A.openApp(page);
    await expect(page.locator('#banner-engine')).toBeHidden({ timeout: A.ENGINE_MS });
    await page.locator(RESET).click();
    await page.locator('#btn-reset-continue').click();
    await expect(page.locator('#dialog-reset')).toHaveAttribute('data-step', '2');
    await page.evaluate(() => { window.__bodyFocus = 0; window.__iv = setInterval(() => { if (document.activeElement === document.body) window.__bodyFocus++; }, 5); });
    await page.locator('#btn-reset-confirm').click();
    await expect(page.locator('#toast')).toContainText('All app data deleted. The app is empty now.', { timeout: 20_000 });
    await expect(page.locator(RESET)).toBeFocused();
    const n = await page.evaluate(() => { clearInterval(window.__iv); return window.__bodyFocus; });
    expect(n, 'samples with focus on body').toBe(0);
  });

  test('Settings opener gone (sheet closed behind the dialog): the visible view h1, never body or the footer button', async ({ page }) => {
    await A.openApp(page);
    await page.locator('#btn-settings').click();
    await expect(page.locator('#sheet-settings')).toBeVisible();
    await page.locator('#btn-settings-reset-data').click();
    await expect(page.locator('#dialog-reset')).toBeVisible();
    await page.locator('#sheet-settings').evaluate((d) => d.close());
    await page.locator('#btn-reset-cancel').click();
    await expectH1(page);
  });

  test('axe: start view with the new footer has no violations (light and dark)', async ({ page }) => {
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme });
      await A.openApp(page);
      await expect(page.locator(RESET)).toBeVisible();
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
      const r = await new AxeBuilder({ page }).withTags(TAGS).analyze();
      expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`), `axe ${scheme}`).toEqual([]);
      // negative control: axe really scanned the footer
      const cc = r.passes.find((p) => p.id === 'color-contrast');
      expect(cc && cc.nodes.some((n) => n.target.join(' ').includes('btn-footer-reset')), 'color-contrast passed on #btn-footer-reset').toBeTruthy();
    }
  });
});
