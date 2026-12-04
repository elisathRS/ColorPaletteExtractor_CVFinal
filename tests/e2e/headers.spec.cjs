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

  test('/ carries the page CSP without eval, and no stacked second policy', async ({ request }) => {
    const r = await request.get('/');
    expect(r.status()).toBe(200);
    const csp = r.headers()['content-security-policy'];
    expect(csp, 'no CSP on /').toBeTruthy();
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain('unsafe-eval');
    expect(csp, 'two policies were comma-joined: a CSP rule overlaps another').not.toContain(', ');
    expect(r.headers()['x-content-type-options']).toBe('nosniff');
  });
});
