import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import * as F from '../../public/js/color/format.js';

const fx = JSON.parse(fs.readFileSync(new URL('../fixtures/four-colors.json', import.meta.url)));

test('hex/rgb formatting and parsing', () => {
  assert.equal(F.formatHex([231, 111, 81]), '#E76F51');
  assert.equal(F.formatHex([0, 0, 0]), '#000000');
  assert.equal(F.formatHex([300, -5, 12.6]), '#FF000D');
  assert.equal(F.formatRgb([231, 111, 81]), 'rgb(231, 111, 81)');
  assert.deepEqual(F.parseHex('#e76f51'), [231, 111, 81]);
  assert.deepEqual(F.parseHex('fa0'), [255, 170, 0]);
  assert.throws(() => F.parseHex('#12345'), TypeError);
});

test('share formatting sums to 100', () => {
  assert.equal(F.formatShare(0.31), '31%');
  assert.equal(F.formatShare(0.0004), '<1%');
  assert.equal(F.formatShare(0), '0%');
  assert.equal(F.formatShare(1), '100%');
  const s = F.formatShares([0.3333, 0.3333, 0.3334]).map((x) => parseInt(x));
  assert.equal(s.reduce((a, b) => a + b, 0), 100);
});

test('WCAG luminance and contrast', () => {
  assert.equal(F.relativeLuminance([255, 255, 255]), 1);
  assert.equal(F.relativeLuminance([0, 0, 0]), 0);
  assert.ok(Math.abs(F.contrastRatio([0, 0, 0], [255, 255, 255]) - 21) < 1e-9);
  assert.ok(Math.abs(F.contrastRatio([119, 119, 119], [255, 255, 255]) - 4.48) < 0.02); // #777 on white
});

test('label text always reaches 4.5:1', () => {
  assert.equal(F.labelTextFor([255, 255, 255]), 'dark');
  assert.equal(F.labelTextFor([0, 0, 0]), 'light');
  assert.equal(F.labelTextFor([38, 70, 83]), 'light');
  let min = Infinity;
  for (let r = 0; r < 256; r += 5) for (let g = 0; g < 256; g += 5) for (let b = 0; b < 256; b += 5) {
    const t = F.labelTextFor([r, g, b]) === 'dark' ? [0, 0, 0] : [255, 255, 255];
    min = Math.min(min, F.contrastRatio([r, g, b], t));
  }
  assert.ok(min >= 4.5, 'min ratio ' + min);
});

test('describeColor and accessible names', () => {
  assert.equal(F.describeColor([38, 70, 83]), 'dark teal');
  assert.equal(F.describeColor([255, 255, 255]), 'white');
  assert.equal(F.describeColor([0, 0, 0]), 'black');
  assert.equal(F.describeColor([128, 128, 128]), 'gray');
  assert.equal(F.describeColor([255, 190, 120]), 'light orange');
  const c = { rgb: [38, 70, 83], hex: '#264653', share: 0.31 };
  assert.equal(F.describeColor([231, 111, 81]), 'orange'); // #E76F51 terracotta, hue 12 deg
  assert.equal(F.describeColor([220, 40, 40]), 'red');
  assert.equal(F.swatchAccessibleName(c, 0, 5), 'Color 1 of 5, #264653, dark teal, 31 percent');
  assert.equal(F.swatchAccessibleName({ rgb: [231, 111, 81], hex: '#E76F51', share: 0.004 }, 4, 5),
    'Color 5 of 5, #E76F51, orange, less than 1 percent');
  assert.equal(F.clipboardText(c), '#264653 · rgb(38, 70, 83) · 31%');
});

test('Lab: OpenCV D65 values, 8-bit scaling, deltaE', () => {
  const [L] = F.rgbToLab([128, 128, 128]);
  assert.ok(Math.abs(L - 53.58) < 0.1, 'gray128 L* ' + L); // verified against real cv.cvtColor
  const w = F.rgbToLab([255, 255, 255]);
  assert.ok(Math.abs(w[0] - 100) < 0.01 && Math.abs(w[1]) < 0.05 && Math.abs(w[2]) < 0.05);
  assert.deepEqual(F.lab8([100, 0, 0]), [255, 128, 128]);
  assert.deepEqual(F.unlab8([255, 128, 128]), [100, 0, 0]);
  assert.equal(F.deltaE76([50, 0, 0], [53, 0, 4]), 5);
  assert.ok(F.deltaERgb([100, 100, 100], [101, 100, 100]) < 3);
});

test('nearDuplicates finds close pairs only', () => {
  const cs = [{ rgb: [100, 100, 100] }, { rgb: [101, 100, 100] }, { rgb: [231, 111, 81] }];
  const d = F.nearDuplicates(cs);
  assert.equal(d.length, 1);
  assert.deepEqual([d[0].i, d[0].j], [0, 1]);
});

test('normalizeColors: contract and ordering', () => {
  const out = F.normalizeColors([{ rgb: [1, 2, 3.4], share: 0.1 }, { rgb: [255, 0, 0], share: 0.9 }]);
  assert.deepEqual(out.map((c) => c.hex), ['#FF0000', '#010203']);
  assert.ok(out.every((c) => /^#[0-9A-F]{6}$/.test(c.hex)));
});

test('fixture: PNG pixels, hex/rgb agree, colors far apart', () => {
  const buf = fs.readFileSync(new URL('../fixtures/four-colors.png', import.meta.url));
  assert.equal(buf.readUInt32BE(16), fx.width);
  assert.equal(buf.readUInt32BE(20), fx.height);
  // collect IDAT, inflate, undo (filter 0 only: our generator writes none)
  const chunks = []; let p = 8;
  while (p < buf.length) { const len = buf.readUInt32BE(p), t = buf.toString('latin1', p + 4, p + 8); if (t === 'IDAT') chunks.push(buf.subarray(p + 8, p + 8 + len)); p += 12 + len; }
  const raw = zlib.inflateSync(Buffer.concat(chunks)), stride = fx.width * 3 + 1;
  const px = (x, y) => [...raw.subarray(y * stride + 1 + x * 3, y * stride + 4 + x * 3)];
  const blocks = [[10, 10], [150, 10], [10, 150], [150, 150]];
  blocks.forEach(([x, y], i) => assert.deepEqual(px(x, y), fx.colors[i].rgb));
  for (const c of fx.colors) assert.equal(F.formatHex(c.rgb), c.hex);
  assert.equal(fx.colors.reduce((s, c) => s + c.share, 0), 1);
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) assert.ok(F.deltaERgb(fx.colors[i].rgb, fx.colors[j].rgb) > 20);
});
