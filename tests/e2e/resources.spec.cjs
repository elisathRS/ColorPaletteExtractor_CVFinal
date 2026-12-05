// Guards the Resources page (plan: start-here cards + >= 8 themed link groups). Frozen class names:
// nav.link-cards > ul > li > a.link-card ; section.link-group[aria-labelledby] > h2[id] + ul.link-list[role=list] > li.link-list__item > a + .link-list__desc
const { test, expect } = require('@playwright/test');

const REPO = 'https://github.com/elisathRS/ColorPaletteExtractor_CVFinal';
// The 24 external URLs that existed before the redesign (git show HEAD:public/resources.html). None may be dropped.
const EXISTING_URLS = [
  `${REPO}/blob/main/docs/00-architecture.md`,
  `${REPO}/blob/main/docs/01-opencvjs-api-and-loading.md`,
  `${REPO}/blob/main/docs/02-webassembly-memory-and-workers.md`,
  `${REPO}/blob/main/docs/03-indexeddb-storage.md`,
  `${REPO}/blob/main/docs/04-netlify-deployment.md`,
  `${REPO}/blob/main/docs/05-troubleshooting-hangs-devtools.md`,
  `${REPO}/blob/main/docs/ux-spec.md`,
  'https://docs.opencv.org/4.13.0/d5/d10/tutorial_js_root.html',
  'https://docs.opencv.org/4.13.0/d0/d84/tutorial_js_usage.html',
  'https://docs.opencv.org/4.13.0/opencv.js',
  'https://docs.opencv.org/4.13.0/d1/d5c/tutorial_py_kmeans_opencv.html',
  'https://docs.opencv.org/4.13.0/de/d4d/tutorial_py_kmeans_understanding.html',
  'https://developer.mozilla.org/en-US/docs/WebAssembly',
  'https://webassembly.org/',
  'https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers',
  'https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia',
  'https://developer.mozilla.org/en-US/docs/Web/API/Window/createImageBitmap',
  'https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API/Using_IndexedDB',
  'https://developer.mozilla.org/en-US/docs/Web/API/Storage_API',
  'https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria',
  'https://developer.chrome.com/docs/devtools/storage/indexeddb',
  'https://docs.netlify.com/manage/routing/headers/',
  'https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP',
  'https://playwright.dev/',
  'https://developer.apple.com/design/human-interface-guidelines/',
  'https://www.w3.org/TR/WCAG22/',
  REPO,
];
const GUIDE = 'https://cvfinal-doc-scanner.netlify.app/guide/';

test('the fixed list holds the 24 pre-redesign URLs plus the repo root (guards the list itself)', () => {
  // 24 existing links on the page: 7 repo docs + 16 external + the repo root = 24 distinct hrefs besides the guide
  expect(new Set(EXISTING_URLS).size).toBe(EXISTING_URLS.length);
  expect(EXISTING_URLS.length).toBeGreaterThanOrEqual(24);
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
      await expect(page.locator('main')).toContainText("These links open other websites. This app doesn't send them anything.");
    });

    test('every pre-existing URL is still an a[href]', async ({ page }) => {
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
  });
}
