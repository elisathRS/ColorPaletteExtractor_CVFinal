// Helpers for UI specs (the real app at /). Only ids and data-* from docs/ux-spec.md section 2.2 / Loom's hand-off are used.
const path = require('node:path');
const { expect } = require('@playwright/test');

const ROOT = path.resolve(__dirname, '../../..');
const FIXTURE = path.join(ROOT, 'tests/fixtures/four-colors.png');
const SAMPLE = (n) => path.join(ROOT, 'public/samples', n);
const ENGINE_MS = 60_000;

/** Open the app and collect console errors / page errors (CSP violations show up here too). */
async function openApp(page, hash = '') {
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error') logs.push(`[error] ${m.text()}`); });
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  await page.goto('/' + hash);
  await expect(page.locator('#toolbar')).toBeVisible();
  return logs;
}

/** Choose a file (path or {name,mimeType,buffer}) through the hidden file input. */
async function choose(page, file) { await page.locator('#file-input').setInputFiles(file); }

async function waitPalette(page, timeout = ENGINE_MS) {
  await expect(page.locator('#view-result')).toHaveAttribute('data-state', 'palette-ready', { timeout });
}

/** Read the swatches: [{hex, rgb:[r,g,b], share (0..1 from the text), name}] in DOM order. */
async function readSwatches(page) {
  return page.locator('#palette-list li.swatch').evaluateAll((lis) => lis.map((li) => ({
    hex: li.dataset.hex,
    rgb: (li.querySelector('.swatch__rgb').textContent.match(/\d+/g) || []).map(Number),
    share: parseFloat(li.querySelector('.swatch__share').textContent) / 100,
    name: li.querySelector('.swatch__chip').getAttribute('aria-label'),
  })));
}

/** Wait until the DB is open: Save becomes enabled once a palette exists, so tests call this after waitPalette. */
async function save(page) {
  const btn = page.locator('#btn-save');
  await expect(btn).toHaveAttribute('aria-disabled', 'false');
  await btn.click();
  await expect(page.locator('#toast')).toContainText('Saved to library');
}

/** Press Tab until `selector` has focus (keyboard-only reach). Returns the number of presses. */
async function tabTo(page, selector, max = 60) {
  for (let i = 1; i <= max; i++) {
    await page.keyboard.press('Tab');
    if (await page.evaluate((s) => !!document.activeElement && document.activeElement.matches(s), selector)) return i;
  }
  throw new Error(`Tab did not reach ${selector} within ${max} presses; focus is on ${await page.evaluate(() => document.activeElement && (document.activeElement.id || document.activeElement.tagName))}`);
}

/** Install a longtask observer BEFORE page scripts run. Read with longTasks(page). */
async function observeLongTasks(page) {
  await page.addInitScript(() => {
    window.__lt = [];
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push({ start: Math.round(e.startTime), duration: Math.round(e.duration) }); }).observe({ type: 'longtask', buffered: true }); } catch { /* unsupported */ }
  });
}
const longTasks = (page) => page.evaluate(() => window.__lt.slice());

module.exports = { ROOT, FIXTURE, SAMPLE, ENGINE_MS, openApp, choose, waitPalette, readSwatches, save, tabTo, observeLongTasks, longTasks };
