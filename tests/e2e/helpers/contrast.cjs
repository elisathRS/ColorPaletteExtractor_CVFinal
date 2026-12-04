// Measured WCAG contrast of text on translucent glass: screenshot the pixels BEHIND the text (text made transparent, so the backdrop blur,
// tint and edge are included) and compute the ratio against the computed text color. Worst pixel wins.
// Usage: const r = await measureText(page, locator);  r.min is the worst-case ratio, r.mean the average.

const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

/** Solid full-viewport backdrop under the app (white or black "photo"). The sticky toolbar (z 20) and toast sit above it. */
async function setBackdrop(page, color) {
  await page.evaluate((c) => {
    document.getElementById('__bd')?.remove();
    const d = document.createElement('div'); d.id = '__bd';
    d.style.cssText = `position:fixed;inset:0;z-index:0;background:${c};pointer-events:none`;
    document.body.prepend(d);
  }, color);
}

async function settle(page) { await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})))); }

/** @returns {{min:number, mean:number, fg:number[], sample:number, rect:object}} */
async function measureText(page, locator, { kind = 'text' } = {}) {
  await settle(page);
  const info = await locator.evaluate((el, kind) => {
    const range = document.createRange(); range.selectNodeContents(el);
    const r = kind === 'text' ? range.getBoundingClientRect() : el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const c = document.createElement('canvas').getContext('2d'); c.fillStyle = '#000'; c.fillStyle = kind === 'icon' ? cs.color : cs.color;
    const norm = c.fillStyle; // '#rrggbb' or 'rgba(r, g, b, a)'
    return { x: r.x, y: r.y, w: r.width, h: r.height, color: norm, size: cs.fontSize, weight: cs.fontWeight };
  }, kind);
  const parse = (s) => (s.startsWith('#') ? [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16)).concat(1) : s.match(/[\d.]+/g).map(Number).concat(s.startsWith('rgba') ? [] : [1]).slice(0, 4));
  const fg = parse(info.color);
  const clip = { x: Math.max(0, Math.floor(info.x)), y: Math.max(0, Math.floor(info.y)), width: Math.max(2, Math.ceil(info.w)), height: Math.max(2, Math.ceil(info.h)) };
  const style = await page.addStyleTag({ content: '*,*::before,*::after{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;text-decoration-color:transparent!important;caret-color:transparent!important;animation:none!important;transition:none!important}' });
  let png;
  try { png = await page.screenshot({ clip, animations: 'disabled' }); } finally { await style.evaluate((n) => n.remove()); }
  const px = await page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob());
    const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
    return Array.from(g.getImageData(0, 0, bmp.width, bmp.height).data);
  }, png.toString('base64'));
  let min = Infinity, sum = 0, n = 0;
  for (let i = 0; i < px.length; i += 4) {
    const bg = [px[i], px[i + 1], px[i + 2]];
    const a = fg[3];
    const f = [0, 1, 2].map((k) => Math.round(fg[k] * a + bg[k] * (1 - a)));   // text with alpha composites over the pixel
    const r = ratio(f, bg); min = Math.min(min, r); sum += r; n++;
  }
  return { min: +min.toFixed(2), mean: +(sum / n).toFixed(2), fg, sample: n, rect: clip, size: info.size, weight: info.weight };
}

module.exports = { ratio, lum, setBackdrop, measureText, settle };
