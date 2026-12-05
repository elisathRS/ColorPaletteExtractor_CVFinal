// Guards the reorganized "How it works" page (plan: journey diagram, one h2 per technology, recovery text = Repair text).
// Frozen names (plan §4): p.page__intro, ol.journey > li.journey__step, ol.step-list, aside.callout#privacy, nav.link-cards.
const { test, expect } = require('@playwright/test');

const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
const H2_IDS = ['opencv', 'wasm', 'indexeddb', 'recover', 'where', 'a11y', 'credits'];
const H3_IDS = ['lab', 'worker', 'memory', 'privacy-title', 'updates', 'safari'];
const OLD_IDS = ['page-how', 'opencv', 'kmeans', 'lab', 'wasm', 'worker', 'memory', 'indexeddb', 'privacy', 'updates', 'recover', 'where', 'a11y', 'credits'];

/** Recovery text on the page (ux-spec 7.1 row 6): h2#recover is a direct child of main, so walk its following siblings:
 *  intro = next p, steps = following ol.step-list, outro = ol.nextElementSibling (whitespace-normalized). */
async function pageRecovery(page) {
  return page.evaluate(() => {
    const n = (s) => s.replace(/\s+/g, ' ').trim();
    const h = document.getElementById('recover');
    const intro = h && h.nextElementSibling && h.nextElementSibling.tagName === 'P' ? h.nextElementSibling : null;
    const ol = intro && intro.nextElementSibling && intro.nextElementSibling.matches('ol.step-list') ? intro.nextElementSibling : null;
    const outro = ol && ol.nextElementSibling && ol.nextElementSibling.tagName === 'P' ? ol.nextElementSibling : null;
    return {
      intro: intro ? n(intro.textContent) : null,
      steps: ol ? [...ol.querySelectorAll(':scope > li')].map((li) => n(li.textContent)) : [],
      outro: outro ? n(outro.textContent) : null,
    };
  });
}

/** Safari note on the page: h3#safari title, next p = intro, following ol.step-list li = steps. */
async function pageSafari(page) {
  return page.evaluate(() => {
    const n = (s) => s.replace(/\s+/g, ' ').trim();
    const h = document.getElementById('safari');
    const intro = h.nextElementSibling; const ol = intro.nextElementSibling;
    return { title: n(h.textContent), intro: n(intro.textContent), steps: [...ol.querySelectorAll(':scope > li')].map((li) => n(li.textContent)) };
  });
}

/** Safari note in the running app: #repair-safari (hidden unless the library fails, so read textContent, not innerText). */
async function appSafari(page) {
  await page.goto('/');
  await expect(page.locator('#repair-safari li')).toHaveCount(3, { timeout: 30_000 });
  return page.evaluate(() => {
    const n = (s) => s.replace(/\s+/g, ' ').trim();
    const b = document.getElementById('repair-safari');
    const ps = b.querySelectorAll(':scope > p');
    return { title: n(ps[0].textContent), intro: n(ps[1].textContent), steps: [...b.querySelectorAll(':scope > ol > li')].map((li) => n(li.textContent)) };
  });
}

/** Recovery text in the running app's Repair sheet (#repair-help-body). */
async function appRecovery(page) {
  await page.goto('/');
  await page.locator('#btn-repair').click();
  await expect(page.locator('#repair-help-body li')).toHaveCount(7);
  return page.evaluate(() => {
    const n = (s) => s.replace(/\s+/g, ' ').trim();
    const b = document.getElementById('repair-help-body');
    return {
      intro: n(b.querySelector(':scope > p:first-child').textContent),
      steps: [...b.querySelectorAll('ol > li')].map((li) => n(li.textContent)),
      outro: n(b.querySelector(':scope > p:last-child').textContent),
    };
  });
}

function parity(a, b) {
  const diffs = [];
  if (a.intro !== b.intro) diffs.push(`intro: ${a.intro} | ${b.intro}`);
  if (a.outro !== b.outro) diffs.push(`outro: ${a.outro} | ${b.outro}`);
  if (a.steps.length !== b.steps.length) diffs.push(`step count ${a.steps.length} vs ${b.steps.length}`);
  a.steps.forEach((s, i) => { if (s !== b.steps[i]) diffs.push(`step ${i + 1}: ${s} | ${b.steps[i]}`); });
  return diffs;
}

test('(1) /how-it-works and /how-it-works.html return 200 with the page CSP', async ({ request }) => {
  for (const p of ['/how-it-works', '/how-it-works.html']) {
    const r = await request.get(p);
    expect(r.status(), p).toBe(200);
    expect(r.headers()['content-type']).toContain('text/html');
    const csp = r.headers()['content-security-policy'] || '';
    expect(csp, `${p} CSP`).toContain("default-src 'self'");
    expect(csp, `${p} CSP has no inline-script allowance`).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(csp, `${p} CSP has no eval`).not.toContain('unsafe-eval');
  }
});

for (const path of ['/how-it-works.html', '/how-it-works']) {
  test.describe(`How it works at ${path}`, () => {
    test('(2) main#page-how: header, lead, journey, then the h2/h3 outline in order', async ({ page }) => {
      await page.goto(path);
      await expect(page.locator('main#page-how.page')).toHaveCount(1);
      // Direct-child order of main.
      const kids = await page.evaluate(() => [...document.querySelector('main#page-how').children].map((el) => ({
        tag: el.tagName.toLowerCase(), cls: [...el.classList], id: el.id,
      })));
      const idx = (pred) => kids.findIndex(pred);
      const order = [
        idx((k) => k.cls.includes('page__back')),
        idx((k) => k.tag === 'h1'),
        idx((k) => k.cls.includes('page__lede')),
        idx((k) => k.cls.includes('page__intro')),
        idx((k) => k.tag === 'ol' && k.cls.includes('journey')),
        idx((k) => k.tag === 'h2' && k.id === 'opencv'),
        idx((k) => k.tag === 'h2' && k.id === 'recover'),
        idx((k) => k.tag === 'h3' && k.id === 'safari'),   // after the recovery outro, before "Where it runs"
        idx((k) => k.tag === 'h2' && k.id === 'where'),
      ];
      expect(order.every((i) => i >= 0), `missing header/lead/journey elements, positions ${order}`).toBe(true);
      expect([...order].sort((a, b) => a - b), `wrong order, positions ${order}`).toEqual(order);

      const journey = page.locator('main ol.journey');
      await expect(journey).toHaveAttribute('role', 'list');
      await expect(journey).toHaveAttribute('aria-label', 'The journey of one photo');
      await expect(journey.locator(':scope > li.journey__step')).toHaveCount(4);

      expect(await page.locator('main h2').evaluateAll((els) => els.map((e) => e.id)), 'h2 ids in order').toEqual(H2_IDS);
      // Exactly 6 h3 in main, in this order (no unreviewed extra headings, none without an id).
      await expect(page.locator('main h3')).toHaveCount(6);
      // Safari block (log row 215): h3#safari, one p, ol.step-list with 3 items, at the END of section 6: right after the "Open the app" link p, right before h2#where.
      const shape = await page.evaluate(() => {
        const h = document.getElementById('safari'); const p = h.nextElementSibling; const ol = p && p.nextElementSibling;
        const prev = h.previousElementSibling; const rec = document.getElementById('recover');
        return { p: p && p.tagName, ol: !!ol && ol.matches('ol.step-list'), n: ol ? ol.querySelectorAll(':scope > li').length : -1,
          afterOpenApp: !!prev && prev.tagName === 'P' && !!prev.querySelector('a[href="/"]') && !!(rec.compareDocumentPosition(prev) & Node.DOCUMENT_POSITION_FOLLOWING),
          beforeWhere: !!ol && !!ol.nextElementSibling && ol.nextElementSibling.id === 'where' };
      });
      expect(shape, 'h3#safari block shape').toEqual({ p: 'P', ol: true, n: 3, afterOpenApp: true, beforeWhere: true });
      const h3 = await page.locator('main h3').evaluateAll((els) => els.map((e) => e.id));
      expect(h3, 'h3 ids in order').toEqual(H3_IDS);

      // Callout labelled by its own h3.
      const callout = page.locator('aside.callout#privacy');
      await expect(callout).toHaveCount(1);
      const lab = await callout.evaluate((el) => {
        const t = document.getElementById(el.getAttribute('aria-labelledby') || '');
        return { tag: t && t.tagName, inside: !!t && el.contains(t), text: t && t.textContent.trim() };
      });
      expect(lab.tag, 'aria-labelledby resolves to an H3').toBe('H3');
      expect(lab.inside).toBe(true);
      expect(lab.text).toBeTruthy();

      // Closing cards.
      const nav = page.locator('main nav.link-cards[aria-label="Where to next"]');
      await expect(nav).toHaveCount(1);
      await expect(nav.locator('a.link-card')).toHaveCount(2);
      expect(await nav.locator('a.link-card').evaluateAll((as) => as.map((a) => a.getAttribute('href')))).toEqual(['/', '/resources.html']);
      const closing = await page.evaluate(() => {
        const m = document.querySelector('main#page-how'); const n = m.querySelector('nav.link-cards');
        return n.parentElement === m && n === m.lastElementChild;
      });
      expect(closing, 'link cards close the page').toBe(true);
      await expect(page.locator('nav.page__toc')).toHaveCount(0);
    });

    test('(3) every old id still exists (except the dropped #what)', async ({ page }) => {
      await page.goto(path);
      const missing = await page.evaluate((ids) => ids.filter((i) => !document.getElementById(i)), OLD_IDS);
      expect(missing, 'old ids that vanished').toEqual([]);
      await expect(page.locator('#what')).toHaveCount(0);
      await expect(page.locator('#kmeans')).toHaveJSProperty('tagName', 'LI');
    });

    test('(4) recovery text on the page equals the Repair sheet, word for word', async ({ page, context }) => {
      await page.goto(path);
      const onPage = await pageRecovery(page);
      expect(onPage.steps.length, '#recover ol.step-list li count').toBe(7);
      const app = await appRecovery(await context.newPage());
      expect(app.steps.length).toBe(7);
      expect(parity(onPage, app), 'page vs Repair differences').toEqual([]);
    });

    test('(4b) negative control: one mutated string makes the parity check fail', async ({ page, context }) => {
      await page.route(`**${path}`, async (route) => {
        const res = await route.fetch();
        const body = (await res.text()).replace('<strong>Reset app data</strong>', '<strong>Reset the library</strong>');
        await route.fulfill({ response: res, body });
      });
      await page.goto(path);
      const onPage = await pageRecovery(page);
      const app = await appRecovery(await context.newPage());
      // Meaningful only when the page really has the 7 steps (else any diff is vacuous), and the mutation must then be detected.
      expect(onPage.steps.length, 'page has 7 recovery steps, so the control is not vacuous').toBe(7);
      expect(parity(onPage, app).length, 'mutated page must differ from Repair').toBeGreaterThan(0);
      // And the control itself must catch a mutation in a copy of the Repair text.
      const mutated = { ...app, steps: app.steps.map((s, i) => (i === 5 ? s.replace('Reset app data', 'Reset the library') : s)) };
      expect(parity(app, mutated).length, 'parity() detects a changed step').toBeGreaterThan(0);
      expect(parity(app, { ...app, steps: [...app.steps] }), 'parity() accepts identical text').toEqual([]);
    });

    test('(4c) Safari note on the page equals #repair-safari in the app (title, intro, 3 steps)', async ({ page, context }) => {
      await page.goto(path);
      const onPage = await pageSafari(page);
      expect(onPage.steps.length, '#safari ol.step-list li count').toBe(3);
      const app = await appSafari(await context.newPage());
      expect(app.steps.length).toBe(3);
      expect(onPage, 'page vs Repair Safari note').toEqual(app);
    });

    test('(4d) negative control: a mutated Safari step on the page makes (4c) fail', async ({ page, context }) => {
      await page.route(`**${path}`, async (route) => {
        const res = await route.fetch();
        const body = (await res.text()).replace('<strong>Reload the page.</strong> Then check', '<strong>Reload the page.</strong> Now check');
        await route.fulfill({ response: res, body });
      });
      await page.goto(path);
      const onPage = await pageSafari(page);
      expect(onPage.steps.length, 'not vacuous: page has 3 steps').toBe(3);
      const app = await appSafari(await context.newPage());
      expect(onPage.steps[0], 'mutation reached the page').toContain('Now check');
      expect(onPage).not.toEqual(app);
    });

    test('(5) strict CSP hygiene: no inline style/script, no external loads, no glass in main', async ({ page }) => {
      await page.goto(path);
      await expect(page.locator('[style]')).toHaveCount(0);
      await expect(page.locator('script:not([src])')).toHaveCount(0);
      const ext = await page.evaluate(() => [...document.querySelectorAll('script[src], link[href], img[src], iframe[src], source[src], video[src], audio[src]')]
        .map((el) => el.getAttribute('src') || el.getAttribute('href'))
        .filter((u) => u && !u.startsWith('data:') && new URL(u, location.href).origin !== location.origin));
      expect(ext, 'external src/href loads').toEqual([]);
      await expect(page.locator('main .glass')).toHaveCount(0);
    });

    test('(6) targets: standalone links >= 44 px tall; inline links sit in a sentence (WCAG 2.5.8 inline exception)', async ({ page }) => {
      await page.goto(path);
      const links = await page.$$eval('main a[href]', (as) => as.map((a) => {
        const p = a.closest('p');
        const around = p ? p.textContent.replace(a.textContent, '').replace(/\s+/g, ' ').trim().length : 0;
        return {
          href: a.getAttribute('href'), h: a.getBoundingClientRect().height,
          standalone: a.matches('a.link-card, a.page__back'), inlineInP: !!p && around > 0,
        };
      }));
      expect(links.length).toBeGreaterThan(0);
      const standalone = links.filter((l) => l.standalone);
      // Exact link counts are a DELIBERATE guard against unreviewed links: adding a link to the page must fail here until
      // someone checks its target size, wording and destination, then updates these numbers on purpose.
      expect(standalone.length, 'a.page__back + 2 a.link-card').toBe(3);
      expect(standalone.filter((l) => l.h < 44), 'standalone links shorter than 44 px').toEqual([]);
      const rest = links.filter((l) => !l.standalone);
      expect(rest.length, 'inline links: Open the app, Resources page').toBe(2);
      expect(rest.filter((l) => !l.inlineInP), 'non-standalone links must be inside a p with text around them').toEqual([]);
      // Inline links are 20 px line boxes; WCAG 2.5.8 exempts targets inside a sentence, so no height floor is asserted for them.
    });

    test('(5b) copy facts (ux-spec 7.4), no "we"/"our", OpenCV step list shape', async ({ page }) => {
      await page.goto(path);
      const text = norm(await page.locator('main').innerText());
      for (const f of ['200 pixels', 'about 11 MB', '30 seconds', 'about 20 seconds', 'Reset app data']) expect(text, `fact "${f}"`).toContain(f);
      expect(text.match(/\b(we|our)\b/gi) || [], 'first-person words in main text').toEqual([]);
      const lists = await page.evaluate(() => {
        const ol = document.querySelector('main ol.step-list');
        const h = (id) => document.getElementById(id);
        return {
          n: ol.querySelectorAll(':scope > li').length,
          secondId: ol.querySelectorAll(':scope > li')[1].id,
          between: !!(h('opencv').compareDocumentPosition(ol) & Node.DOCUMENT_POSITION_FOLLOWING) && !!(h('wasm').compareDocumentPosition(ol) & Node.DOCUMENT_POSITION_PRECEDING),
        };
      });
      expect(lists.n, 'first ol.step-list li count').toBe(4);
      expect(lists.secondId, 'second li id').toBe('kmeans');
      expect(lists.between, 'first step list lies between #opencv and #wasm').toBe(true);
    });

    test('(7a) no horizontal scroll at 320 px wide (WCAG 1.4.10 Reflow)', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      await page.goto(path);
      const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
      expect(m.sw, `scrollWidth ${m.sw} > clientWidth ${m.cw}`).toBeLessThanOrEqual(m.cw);
    });

    test('(7b) 200% text at 1280x800: no horizontal scroll, every link visible (WCAG 1.4.4 Resize text)', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(path);
      // NOTE: this scales the root font-size, i.e. only rem-based sizes. It is a PROXY for WCAG 1.4.4, not full proof
      // (px-sized text, and real browser zoom / text-only zoom, are not covered).
      await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
      const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
      expect(m.sw, `scrollWidth ${m.sw} > clientWidth ${m.cw}`).toBeLessThanOrEqual(m.cw);
      const hidden = await page.$$eval('main a[href]', (as) => as.filter((a) => { const r = a.getBoundingClientRect(); const cs = getComputedStyle(a); return r.width < 1 || r.height < 1 || cs.visibility === 'hidden' || cs.display === 'none' || r.right > document.documentElement.clientWidth + 1 || r.left < -1; }).map((a) => a.getAttribute('href')));
      expect(hidden, 'links clipped or hidden at 200% text').toEqual([]);
    });

    test('(6b) keyboard focus on an inline link shows a visible outline', async ({ page }) => {
      await page.goto(path);
      const inline = page.locator('main p a[href]').first();
      await inline.focus();
      await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab'); // real keyboard focus so :focus-visible matches
      await expect(inline).toBeFocused();
      const o = await inline.evaluate((a) => { const cs = getComputedStyle(a); return { style: cs.outlineStyle, w: parseFloat(cs.outlineWidth) }; });
      expect(o.style, 'outline-style on focused inline link').not.toBe('none');
      expect(o.w, 'outline width').toBeGreaterThanOrEqual(2);
    });

    test('(8) journey tiles: one row at 1280 px, one column at 320 px', async ({ page }) => {
      const boxes = async () => page.$$eval('main ol.journey > li.journey__step', (els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top + scrollY) }; }));
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(path);
      const wide = await boxes();
      expect(wide.length).toBe(4);
      expect(new Set(wide.map((b) => b.y)).size, `tiles share one row: ${JSON.stringify(wide)}`).toBe(1);
      expect(new Set(wide.map((b) => b.x)).size, 'four distinct columns').toBe(4);
      await page.setViewportSize({ width: 320, height: 640 });
      const narrow = await boxes();
      expect(new Set(narrow.map((b) => b.x)).size, `one column: ${JSON.stringify(narrow)}`).toBe(1);
      expect(new Set(narrow.map((b) => b.y)).size, 'four rows').toBe(4);
    });

    test('(9) loads with 0 console errors, page errors, CSP violations or failed requests', async ({ page }) => {
      const problems = [];
      page.on('console', (m) => { if (m.type() === 'error' || /content security policy|refused to/i.test(m.text())) problems.push('console: ' + m.text()); });
      page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
      page.on('requestfailed', (r) => problems.push('requestfailed: ' + r.url()));
      await page.addInitScript(() => {
        window.__csp = [];
        document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
      });
      const resp = await page.goto(path);
      expect(resp.status()).toBe(200);
      await expect(page.locator('h1')).toHaveText('How it works');
      expect(await page.evaluate(() => window.__csp), 'CSP violations').toEqual([]);
      expect(problems).toEqual([]);
    });
  });
}
