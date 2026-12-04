// Helpers for storage specs. The app shell does not exist yet, so we open a blank static page on the server origin
// (see /samples/README.md trick) and import the storage barrel as an ES module into window.S.
const BLANK_PAGE = '/samples/README.md';
const DB_NAME = 'palette-extractor';

async function openStoragePage(context, { patchTx = false } = {}) {
  const page = await context.newPage();
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  await page.goto(BLANK_PAGE);
  if (patchTx) {
    // Record every transaction() call so a test can count them. Installed before the module loads.
    await page.evaluate(() => {
      window.__tx = [];
      const orig = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (stores, mode, opts) {
        window.__tx.push({ stores: [].concat(stores), mode: mode || 'readonly' });
        return orig.call(this, stores, mode, opts);
      };
    });
  }
  await page.evaluate(async () => {
    window.S = await import('/js/storage/index.js');
    window.__events = [];
    window.S.onDbEvent((e) => window.__events.push(e.type));
  });
  return { page, logs };
}

/** A valid palette record input (ids/timestamps are filled by savePalette when omitted). */
function samplePalette(over = {}) {
  return {
    name: 'Test palette',
    source: { kind: 'upload', fileName: 'a.png', width: 4, height: 4 },
    params: { k: 3, colorSpace: 'lab', maxSide: 200, attempts: 3, opencv: '4.13.0' },
    colors: [
      { rgb: [231, 111, 81], hex: '#E76F51', share: 0.5 },
      { rgb: [38, 70, 83], hex: '#264653', share: 0.3 },
      { rgb: [233, 196, 106], hex: '#E9C46A', share: 0.2 },
    ],
    compactness: 123.4, tags: ['warm'],
    ...over,
  };
}

module.exports = { BLANK_PAGE, DB_NAME, openStoragePage, samplePalette };
