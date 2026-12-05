// Unit tests for the DOM-free parts of the main thread (Loom): timeouts, store, sizing, copy rules, config.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withTimeout, TimeoutError } from '../../public/js/app/async.js';
import { createStore } from '../../public/js/app/state.js';
import { fitSize } from '../../public/js/image/prepare.js';
import { validateFile } from '../../public/js/image/load-file.js';
import { COPY, formatDate, formatBytes, RECOVER_STEPS, SAFARI_STEPS } from '../../public/js/ui/copy.js';
import { clampK, extractTimeoutFor, TIMEOUTS, LIMITS, DEFAULT_SETTINGS } from '../../public/js/app/config.js';

test('withTimeout turns a promise that never settles into a typed timeout', async () => {
  await assert.rejects(withTimeout(new Promise(() => {}), 30, 'X_TIMEOUT'), (e) => e instanceof TimeoutError && e.code === 'X_TIMEOUT');
  assert.equal(await withTimeout(Promise.resolve(5), 100), 5);
});

test('store: watch fires only when the selected value changes', () => {
  const s = createStore({ a: 1, b: 1 });
  const seen = [];
  s.watch((st) => st.a, (a) => seen.push(a));
  s.set({ b: 2 }); s.set({ a: 2 }); s.set({ a: 2 });
  assert.deepEqual(seen, [1, 2]);
  assert.throws(() => { 'use strict'; s.get().a = 9; });
});

test('fitSize never exceeds maxSide and keeps the aspect ratio', () => {
  assert.deepEqual(fitSize(3000, 2000, 200), { width: 200, height: 133 });
  assert.deepEqual(fitSize(100, 50, 200), { width: 100, height: 50 });
  assert.deepEqual(fitSize(4000, 1, 200), { width: 200, height: 1 });
});

test('validateFile: image/* only, at most 30 MB', () => {
  assert.equal(validateFile({ type: 'image/png', size: 10 }), null);
  assert.equal(validateFile({ type: 'text/plain', size: 10 }), 'not-image');
  assert.equal(validateFile({ type: 'image/jpeg', size: LIMITS.maxFileBytes + 1 }), 'too-large');
});

test('config: defaults match docs/color-rules.md, k is clamped, extract timeout scales', () => {
  assert.deepEqual({ ...DEFAULT_SETTINGS }, { k: 6, colorSpace: 'lab', maxSide: 200, attempts: 3, alphaThreshold: 128 });
  assert.equal(clampK(1), 2); assert.equal(clampK(99), 12); assert.equal(clampK('7'), 7); assert.equal(clampK(NaN), 6);
  assert.equal(extractTimeoutFor(200), TIMEOUTS.extractMs);
  assert.ok(extractTimeoutFor(400) > TIMEOUTS.extractMs);
});

test('copy: formats and plural rules', () => {
  assert.equal(formatDate(new Date(2026, 11, 4).getTime()), '4 Dec 2026');
  assert.equal(formatBytes(4.8 * 1024 * 1024), '4.8 MB');
  assert.equal(COPY.colorsFound(1), '1 color found'); assert.equal(COPY.colorsFound(6), '6 colors found');
  assert.equal(COPY.libraryCount(1), '1 palette'); assert.equal(COPY.deleted('Sunset'), 'Deleted “Sunset”');
});

test('copy lint: no technical words or blame words in normal copy (ux-spec §5)', () => {
  const banned = /\b(OpenCV|Wasm|WebAssembly|worker|IndexedDB|quota|k-means|cluster|centroid|Lab|heap|transaction|cache|invalid|illegal|you must|failed to|error occurred)\b|!/i;
  const strings = [];
  const walk = (v) => { if (typeof v === 'string') strings.push(v); else if (typeof v === 'function') { try { strings.push(v(2, 1, 'x')); } catch { /* skip */ } } else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  walk(COPY);
  for (const s of strings) assert.ok(!banned.test(s), `banned word in: ${s}`);
  assert.equal(RECOVER_STEPS.length, 7);
});

test('Safari note copy: exactly 3 steps, each a frozen [lead, text] pair', () => {
  assert.equal(SAFARI_STEPS.length, 3);
  assert.ok(Object.isFrozen(SAFARI_STEPS), 'list is frozen');
  for (const step of SAFARI_STEPS) {
    assert.ok(Object.isFrozen(step), 'step is frozen');
    assert.equal(step.length, 2);
    assert.ok(step.every((t) => typeof t === 'string' && t.length > 0));
  }
});
