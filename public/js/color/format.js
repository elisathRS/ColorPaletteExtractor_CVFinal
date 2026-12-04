// Color formatting and contrast helpers (main thread, pure functions, no DOM, no deps).
// Owner: Alex. Color object contract (frozen): { rgb:[r,g,b], hex:'#RRGGBB', share }, sorted by share descending.
// Rules: docs/color-rules.md. Sources: WCAG 2.2 relative luminance; OpenCV colors.markdown (4.13.0).

export const clamp255 = (v) => Math.max(0, Math.min(255, Math.round(Number(v) || 0)));

/** [r,g,b] -> '#RRGGBB' (uppercase; values rounded and clamped). */
export const formatHex = (rgb) => '#' + [rgb[0], rgb[1], rgb[2]].map((v) => clamp255(v).toString(16).padStart(2, '0')).join('').toUpperCase();

/** [r,g,b] -> 'rgb(231, 111, 81)'. */
export const formatRgb = (rgb) => `rgb(${clamp255(rgb[0])}, ${clamp255(rgb[1])}, ${clamp255(rgb[2])})`;

/** '#RGB' | '#RRGGBB' (with or without '#') -> [r,g,b]. Throws TypeError on bad input. */
export function parseHex(hex) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) throw new TypeError('Bad hex: ' + hex);
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}

/** share 0..1 -> '31%'. Rounds to whole percent; shares under 0.5% show '<1%'. */
export function formatShare(share) {
  const pct = Math.max(0, Math.min(1, Number(share) || 0)) * 100;
  if (pct > 0 && pct < 0.5) return '<1%';
  return Math.round(pct) + '%';
}

/**
 * Whole-percent labels for a list of shares that sum to exactly 100 (largest remainder method).
 * Use it when the labels are shown together so they add up. Returns strings like '31%'.
 */
export function formatShares(shares) {
  const total = shares.reduce((s, v) => s + Math.max(0, v), 0) || 1;
  const raw = shares.map((v) => (Math.max(0, v) / total) * 100);
  const floor = raw.map(Math.floor);
  let left = 100 - floor.reduce((a, b) => a + b, 0);
  raw.map((v, i) => [v - floor[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1])
    .forEach(([, i]) => { if (left-- > 0) floor[i]++; });
  return floor.map((p) => p + '%');
}

// sRGB transfer function (IEC 61966-2-1); WCAG 2.2 quotes the 0.04045 threshold.
const toLinear = (c8) => { const c = c8 / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };

/** WCAG 2.2 relative luminance, 0..1. */
export const relativeLuminance = (rgb) => 0.2126 * toLinear(rgb[0]) + 0.7152 * toLinear(rgb[1]) + 0.0722 * toLinear(rgb[2]);

/** WCAG 2.2 contrast ratio, 1..21. */
export function contrastRatio(a, b) {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Which text color reads better on this swatch: 'dark' (black text) or 'light' (white text). Always >= 4.58:1. */
export function labelTextFor(rgb) {
  return contrastRatio(rgb, [0, 0, 0]) >= contrastRatio(rgb, [255, 255, 255]) ? 'dark' : 'light';
}

function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60; if (h < 0) h += 360;
  return { h, s, l };
}

/** Short plain-language name: 'dark teal', 'light orange', 'gray', 'white'... For accessible names, not for design. */
export function describeColor(rgb) {
  const { h, s, l } = rgbToHsl(rgb.map(clamp255));
  if (l >= 0.95) return 'white';
  if (l <= 0.07) return 'black';
  const tone = l < 0.3 ? 'dark ' : l > 0.7 ? 'light ' : '';
  if (s < 0.12) return tone ? tone + 'gray' : 'gray';
  let name;
  if (h < 10 || h >= 345) name = 'red';
  else if (h < 40) name = l < 0.45 && s < 0.9 ? 'brown' : 'orange';
  else if (h < 65) name = 'yellow';
  else if (h < 160) name = 'green';
  else if (h < 200) name = 'teal';
  else if (h < 255) name = 'blue';
  else if (h < 290) name = 'purple';
  else name = 'pink';
  return tone + name;
}

/** Accessible name (ux-spec 6.4): 'Color 1 of 5, #E76F51, orange, 31 percent'. index is 0-based; shares under 0.5% read 'less than 1 percent'. */
export function swatchAccessibleName(color, index, total) {
  const pct = Math.max(0, Math.min(1, Number(color.share) || 0)) * 100;
  const share = pct < 0.5 ? 'less than 1 percent' : Math.round(pct) + ' percent';
  return `Color ${index + 1} of ${total}, ${color.hex || formatHex(color.rgb)}, ${describeColor(color.rgb)}, ${share}`;
}

/** Text copied by the "Copy" action: '#E76F51 · rgb(231, 111, 81) · 31%'. */
export function clipboardText(color) {
  return `${color.hex || formatHex(color.rgb)} · ${formatRgb(color.rgb)} · ${formatShare(color.share)}`;
}

/** Text for a whole palette: one clipboardText per line. */
export const paletteClipboardText = (colors) => colors.map(clipboardText).join('\n');

/** Validate/normalize to the frozen color object, sorted by share descending (ties by hex). */
export function normalizeColors(colors) {
  return colors
    .map((c) => ({ rgb: c.rgb.map(clamp255), hex: formatHex(c.rgb), share: c.share }))
    .sort((a, b) => b.share - a.share || a.hex.localeCompare(b.hex));
}

// ---- Lab (for tests and the near-duplicate hint) ----
// OpenCV float convention: D65 white (Xn=0.950456, Zn=1.088754), sRGB linearized first, L 0..100, a/b ~ -127..127.
// NOT CSS lab() (that is D50): never paste these numbers into CSS, send the HEX instead.
const M = [[0.412453, 0.357580, 0.180423], [0.212671, 0.715160, 0.072169], [0.019334, 0.119193, 0.950227]];
const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);

/** [r,g,b] 0..255 -> [L,a,b] float, D65 (matches cv.cvtColor on CV_32F within 0.15). */
export function rgbToLab(rgb) {
  const lin = rgb.map(toLinear);
  const [X, Y, Z] = M.map((r) => r[0] * lin[0] + r[1] * lin[1] + r[2] * lin[2]);
  const x = X / 0.950456, y = Y, z = Z / 1.088754;
  const L = y > 0.008856 ? 116 * Math.cbrt(y) - 16 : 903.3 * y;
  return [L, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

/** OpenCV 8-bit Lab encoding (L*255/100, a+128, b+128) and its inverse. */
export const lab8 = ([L, a, b]) => [Math.round((L * 255) / 100), Math.round(a + 128), Math.round(b + 128)];
export const unlab8 = ([L8, a8, b8]) => [(L8 * 100) / 255, a8 - 128, b8 - 128];

/** ΔE76: Euclidean distance in Lab. Just-noticeable difference is about 2.3. */
export const deltaE76 = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

/** ΔE76 between two RGB colors. */
export const deltaERgb = (a, b) => deltaE76(rgbToLab(a), rgbToLab(b));

/** Pairs of palette colors closer than `threshold` (default 3): [{i, j, deltaE}], for the "try fewer colors" hint. */
export function nearDuplicates(colors, threshold = 3) {
  const out = [];
  for (let i = 0; i < colors.length; i++) for (let j = i + 1; j < colors.length; j++) {
    const d = deltaERgb(colors[i].rgb, colors[j].rgb);
    if (d < threshold) out.push({ i, j, deltaE: d });
  }
  return out;
}
