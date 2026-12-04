// public/worker/color-convert.js — classic worker script (loaded with importScripts after opencv.js).
// Owner: Iris (opencvjs-expert). Defines on `self`:
//   self.rgbToHex([r,g,b])   -> '#RRGGBB' (uppercase; channels rounded and clamped to 0–255)
//   self.lab8ToRgb(L, a, b)  -> [r,g,b] ints 0–255. Input uses OpenCV's 8-bit Lab scaling
//                               (L*255/100, a+128, b+128); fractional values are accepted.
// Requires the global `cv` to be ready (typeof cv.Mat === 'function'). Never awaits `cv`.
/* global cv */
(function (root) {
  'use strict';

  /** Round and clamp one channel to an int in 0–255. NaN becomes 0. */
  function clamp255(v) {
    const r = Math.round(v);
    if (!(r >= 0)) return 0; // also catches NaN
    return r > 255 ? 255 : r;
  }

  function rgbToHex(rgb) {
    if (!rgb || rgb.length !== 3) throw new TypeError('rgbToHex expects [r, g, b]');
    return '#' + [rgb[0], rgb[1], rgb[2]]
      .map((v) => clamp255(v).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
  }

  // 8-bit-scaled Lab -> RGB via OpenCV. We undo the 8-bit scaling and convert in float
  // (CV_32FC3, L 0..100, a/b ~ -127..127 -> RGB 0..1), so fractional cluster centers are not
  // quantized twice. Same OpenCV D65 formulas as the 8-bit path (colors.markdown, 4.13.0).
  function lab8ToRgb(L, a, b) {
    // Allocations live inside try: if the second one throws (heap full), the first is still deleted.
    let lab = null;
    let rgb = null;
    try {
      lab = new cv.Mat(1, 1, cv.CV_32FC3);
      rgb = new cv.Mat();
      lab.data32F.set([L * 100 / 255, a - 128, b - 128]);
      cv.cvtColor(lab, rgb, cv.COLOR_Lab2RGB);
      const f = rgb.data32F; // fresh view, read immediately
      return [clamp255(f[0] * 255), clamp255(f[1] * 255), clamp255(f[2] * 255)];
    } finally {
      try { if (lab && !lab.isDeleted()) lab.delete(); } catch (_) { /* never mask the original error */ }
      try { if (rgb && !rgb.isDeleted()) rgb.delete(); } catch (_) { /* never mask the original error */ }
    }
  }

  root.clamp255 = clamp255;
  root.rgbToHex = rgbToHex;
  root.lab8ToRgb = lab8ToRgb;
})(typeof self !== 'undefined' ? self : globalThis);
