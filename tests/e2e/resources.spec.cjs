// Guards the Resources page (plan: start-here cards + >= 8 themed link groups). Frozen class names:
// nav.link-cards > ul > li > a.link-card ; section.link-group[aria-labelledby] > h2[id] + ul.link-list[role=list] > li.link-list__item > a + .link-list__desc
const { test, expect } = require('@playwright/test');

// The 28 external URLs of the pre-redesign page (git show HEAD~4:public/resources.html, incl. guide and repo root). None may be dropped.
const EXISTING_URLS = [
  "https://cvfinal-doc-scanner.netlify.app/guide/",
  "https://developer.apple.com/design/human-interface-guidelines/",
  "https://developer.chrome.com/docs/devtools/storage/indexeddb",
  "https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API/Using_IndexedDB",
  "https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia",
  "https://developer.mozilla.org/en-US/docs/Web/API/Storage_API",
  "https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria",
  "https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers",
  "https://developer.mozilla.org/en-US/docs/Web/API/Window/createImageBitmap",
  "https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP",
  "https://developer.mozilla.org/en-US/docs/WebAssembly",
  "https://docs.netlify.com/manage/routing/headers/",
  "https://docs.opencv.org/4.13.0/d0/d84/tutorial_js_usage.html",
  "https://docs.opencv.org/4.13.0/d1/d5c/tutorial_py_kmeans_opencv.html",
  "https://docs.opencv.org/4.13.0/d5/d10/tutorial_js_root.html",
  "https://docs.opencv.org/4.13.0/de/d4d/tutorial_py_kmeans_understanding.html",
  "https://docs.opencv.org/4.13.0/opencv.js",
  "https://github.com/elisathRS/ColorPaletteExtractor_CVFinal",
  "https://github.com/elisathRS/ColorPaletteExtractor_CVFinal/blob/main/docs/00-architecture.md",
  "https://github.com/elisathRS/ColorPaletteExtractor_CVFinal/blob/main/docs/01-opencvjs-api-and-loading.md",
  "https://github.com/elisathRS/ColorPaletteExtractor_CVFinal/blob/main/docs/02-webassembly-memory-and-workers.md",
  "https://github.com/elisathRS/ColorPaletteExtractor_CVFinal/blob/main/docs/03-indexeddb-storage.md",
  "https://github.com/elisathRS/ColorPaletteExtractor_CVFinal/blob/main/docs/04-netlify-deployment.md",
  "https://github.com/elisathRS/ColorPaletteExtractor_CVFinal/blob/main/docs/05-troubleshooting-hangs-devtools.md",
  "https://github.com/elisathRS/ColorPaletteExtractor_CVFinal/blob/main/docs/ux-spec.md",
  "https://playwright.dev/",
  "https://webassembly.org/",
  "https://www.w3.org/TR/WCAG22/",
];
const GUIDE = 'https://cvfinal-doc-scanner.netlify.app/guide/';

test('the fixed list holds the 28 pre-redesign URLs, no duplicates (guards the list itself)', () => {
  expect(new Set(EXISTING_URLS).size).toBe(28);
  expect(EXISTING_URLS.length).toBe(28);
});

for (const path of ['/resources.html', '/resources']) {
  test.describe(`Resources page at ${path}`, () => {
    test('loads without console errors, CSP violations or failed requests', async ({ page }) => {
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
      await expect(page.locator('h1')).toBeVisible();
      expect(await page.evaluate(() => window.__csp), 'CSP violations').toEqual([]);
      expect(problems).toEqual([]);
    });

    test('keeps the header: back link, H1 and the lede word for word', async ({ page }) => {
      await page.goto(path);
      await expect(page.locator('.page__back')).toBeVisible();
      await expect(page.locator('main.page.page--links')).toHaveCount(1);
      await expect(page.locator('main')).toContainText("These links open other websites. This app doesn\u2019t send them anything.");
    });

    test('all 28 pre-existing URLs are still an a[href]', async ({ page }) => {
      await page.goto(path);
      const hrefs = await page.$$eval('a[href]', (as) => as.map((a) => a.getAttribute('href')));
      const missing = EXISTING_URLS.filter((u) => !hrefs.includes(u));
      expect(missing, 'URLs dropped from the page').toEqual([]);
    });

    test('Start here: exactly 3 link cards, course guide among them, each tap-sized', async ({ page }) => {
      await page.goto(path);
      const nav = page.locator('nav.link-cards');
      await expect(nav).toHaveAttribute('aria-label', 'Start here');
      await expect(nav.locator('a.link-card')).toHaveCount(3);
      await expect(page.locator('a.link-card')).toHaveCount(3);
      await expect(page.locator(`.link-cards a[href="${GUIDE}"]`)).toHaveCount(1);
      await expect(nav.locator('ul[role=list] > li')).toHaveCount(3);
      for (const card of await page.locator('a.link-card').all()) {
        const box = await card.boundingBox();
        expect(box, 'card has a box').not.toBeNull();
        expect(box.height, 'card height >= 44px').toBeGreaterThanOrEqual(44);
        await expect(card.locator('.link-card__title')).not.toBeEmpty();
        await expect(card.locator('.link-card__desc')).not.toBeEmpty();
      }
    });

    test('>= 8 link groups, each labelled by its H2 and holding a real list', async ({ page }) => {
      await page.goto(path);
      const groups = page.locator('section.link-group');
      expect(await groups.count()).toBeGreaterThanOrEqual(8);
      const info = await groups.evaluateAll((els) => els.map((el) => {
        const id = el.getAttribute('aria-labelledby');
        const target = id ? document.getElementById(id) : null;
        const ul = el.querySelector('ul[role=list]');
        return { id, tag: target && target.tagName, text: target && target.textContent.trim(), inside: !!target && el.contains(target), items: ul ? ul.querySelectorAll(':scope > li').length : 0 };
      }));
      for (const g of info) {
        expect(g.id, 'aria-labelledby present').toBeTruthy();
        expect(g.tag, `aria-labelledby="${g.id}" resolves to an H2`).toBe('H2');
        expect(g.text, 'H2 has text').toBeTruthy();
        expect(g.inside, 'H2 inside its section').toBe(true);
        expect(g.items, `group "${g.text}" has list items`).toBeGreaterThanOrEqual(1);
      }
      expect(new Set(info.map((g) => g.id)).size, 'unique heading ids').toBe(info.length);
    });

    test('every list item has a link and a non-empty description', async ({ page }) => {
      await page.goto(path);
      const items = await page.$$eval('.link-list__item', (els) => els.map((el) => ({
        link: !!el.querySelector('a[href]'),
        name: (el.querySelector('a') || {}).textContent?.trim() || '',
        desc: (el.querySelector('.link-list__desc') || {}).textContent?.trim() || '',
      })));
      expect(items.length).toBeGreaterThanOrEqual(30);
      for (const it of items) {
        expect(it.link, 'item has a link').toBe(true);
        expect(it.name, 'link has text').not.toBe('');
        expect(it.desc, `"${it.name}" has a description`).not.toBe('');
      }
    });

    test('external links have rel noopener; internal links stay same-origin; no target', async ({ page }) => {
      await page.goto(path);
      const links = await page.$$eval('main a[href]', (as) => as.map((a) => ({ href: a.getAttribute('href'), rel: a.getAttribute('rel') || '', target: a.getAttribute('target'), ext: a.origin !== location.origin })));
      expect(links.some((l) => l.ext)).toBe(true);
      for (const l of links) {
        if (l.ext) expect(l.rel, `rel on ${l.href}`).toContain('noopener');
        expect(l.target, `target on ${l.href}`).toBeNull();
      }
    });

    test('no <script> and no inline style attributes (strict CSP)', async ({ page }) => {
      await page.goto(path);
      await expect(page.locator('script')).toHaveCount(0);
      await expect(page.locator('[style]')).toHaveCount(0);
    });

    test('link counts: 39 in cards + groups, 40 a[href] in main (incl. the back link)', async ({ page }) => {
      await page.goto(path);
      await expect(page.locator('nav.link-cards a, section.link-group a')).toHaveCount(39);
      await expect(page.locator('main a[href]')).toHaveCount(40);
    });

    test('every list link and card is >= 44 px tall', async ({ page }) => {
      await page.goto(path);
      const heights = await page.$$eval('.link-list__item a, a.link-card', (as) => as.map((a) => ({ href: a.getAttribute('href'), h: a.getBoundingClientRect().height })));
      expect(heights.length).toBe(39);
      const short = heights.filter((x) => x.h < 44);
      expect(short, 'links shorter than 44 px').toEqual([]);
    });

    test('no horizontal scroll at 320 px wide (WCAG 1.4.10 Reflow)', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      await page.goto(path);
      const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
      expect(m.sw, `scrollWidth ${m.sw} > clientWidth ${m.cw}`).toBeLessThanOrEqual(m.cw);
    });

    test('200% text at 1280x800: no horizontal scroll, every link visible (WCAG 1.4.4 Resize text)', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(path);
      await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
      const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
      expect(m.sw, `scrollWidth ${m.sw} > clientWidth ${m.cw}`).toBeLessThanOrEqual(m.cw);
      const hidden = await page.$$eval('main a[href]', (as) => as.filter((a) => { const r = a.getBoundingClientRect(); const cs = getComputedStyle(a); return r.width < 1 || r.height < 1 || cs.visibility === 'hidden' || cs.display === 'none' || r.right > document.documentElement.clientWidth + 1 || r.left < -1; }).map((a) => a.getAttribute('href')));
      expect(hidden, 'links clipped or hidden at 200% text').toEqual([]);
    });
  });
}
