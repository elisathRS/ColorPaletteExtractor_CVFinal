// Guards the test server itself: `reuseExistingServer` on :8090 may attach to a server that does not apply public/_headers,
// which would silently run the whole suite without the real CSP. These assertions fail loudly in that case.
const { test, expect } = require('@playwright/test');

test.describe('served headers (the suite runs under the real CSP)', () => {
  test('/cv.worker.js carries the worker-only CSP with unsafe-eval', async ({ request }) => {
    const r = await request.get('/cv.worker.js');
    expect(r.status()).toBe(200);
    const csp = r.headers()['content-security-policy'];
    expect(csp, 'no CSP on /cv.worker.js: wrong server on this port, or _headers not applied').toBe("default-src 'none'; script-src 'self' 'unsafe-eval'");
  });

  // Every HTML path Netlify can serve (Pretty URLs make the extension-less ones the live links). Headers match the requested path,
  // so each needs its own rule in public/_headers.
  const PAGES = ['/', '/index.html', '/how-it-works', '/how-it-works.html', '/resources', '/resources.html'];
  const directive = (csp, name) => {
    const d = csp.split(';').map((x) => x.trim()).find((x) => x.split(/\s+/)[0] === name);
    return d ? d.split(/\s+/).slice(1) : null;
  };
  const policies = {};

  for (const p of PAGES) {
    test(`${p} carries the page CSP (no eval, no unsafe-inline scripts, no stacked policy)`, async ({ request }) => {
      const r = await request.get(p);
      expect(r.status()).toBe(200);
      expect(r.headers()['content-type']).toContain('text/html');
      const csp = r.headers()['content-security-policy'];
      expect(csp, `no CSP on ${p}: add it to public/_headers (rules match the requested path)`).toBeTruthy();
      expect(csp, 'two policies were comma-joined: a CSP rule overlaps another').not.toContain(', ');
      policies[p] = csp;

      const script = directive(csp, 'script-src');
      expect(script, 'script-src missing').not.toBeNull();
      expect(script).toContain("'self'");
      expect(script).not.toContain("'unsafe-inline'");
      expect(script).not.toContain("'unsafe-eval'");
      expect(csp).not.toContain('unsafe-eval');

      // A hash or nonce in style-src makes browsers IGNORE 'unsafe-inline' there, which would break the Netlify badge CSS.
      const style = directive(csp, 'style-src');
      expect(style, 'style-src missing').not.toBeNull();
      expect(style).toContain("'unsafe-inline'");
      expect(style.filter((t) => /^'(sha(256|384|512)|nonce)-/.test(t)), "hash/nonce in style-src disables 'unsafe-inline'").toEqual([]);

      expect(directive(csp, 'frame-ancestors')).toEqual(["'none'"]);
      expect(directive(csp, 'object-src')).toEqual(["'none'"]);
      expect(r.headers()['x-content-type-options']).toBe('nosniff');
    });
  }

  test('all six HTML paths carry the same CSP', async ({ request }) => {
    for (const p of PAGES) if (!policies[p]) policies[p] = (await request.get(p)).headers()['content-security-policy'];
    const base = policies['/'];
    for (const p of PAGES) expect(policies[p], `${p} differs from /`).toBe(base);
  });
});
