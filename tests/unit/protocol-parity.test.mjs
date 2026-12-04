// Run: node --test "tests/unit/*.test.mjs"
// Asserts public/js/compute/protocol.js (ES module) and public/worker/protocol.js (classic script) define identical constants.
// Contract: docs/00-architecture.md section 5.1. The classic copy attaches its constants to `self` (e.g. self.PROTOCOL = {...}).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const esmPath = path.join(root, 'public/js/compute/protocol.js');
const classicPath = path.join(root, 'public/worker/protocol.js');

function need(file) {
  assert.ok(fs.existsSync(file), `MISSING ${path.relative(root, file)}: owner Forge (webassembly-expert) has not delivered it yet`);
}

// Plain data only: functions are compared by name (their source may legitimately differ between module and classic syntax).
// JSON round trip: objects made inside node:vm have another realm's Object.prototype, which strict deepEqual would reject.
const plain = (o) => JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v !== 'function'))));
const fnNames = (o) => Object.entries(o).filter(([, v]) => typeof v === 'function').map(([k]) => k).sort();

async function load() {
  need(esmPath); need(classicPath);
  const esm = await import(pathToFileURL(esmPath).href);
  const self = {};
  const ctx = vm.createContext({ self, globalThis: self, console });
  vm.runInContext(fs.readFileSync(classicPath, 'utf8'), ctx, { filename: classicPath });
  const e = { ...esm };
  delete e.default; // `export default X` is an alias of a named export, not a separate constant
  return { esm: e, classic: { ...self } };
}

test('both protocol files exist and export something', async () => {
  const { esm, classic } = await load();
  assert.ok(Object.keys(esm).length > 0, 'js/compute/protocol.js exports nothing');
  assert.ok(Object.keys(classic).length > 0, 'worker/protocol.js set nothing on self (expected e.g. self.PROTOCOL = {...})');
});

test('constants are identical (same names, same values)', async () => {
  const { esm, classic } = await load();
  const e = plain(esm), c = plain(classic);
  assert.deepEqual(Object.keys(e).sort(), Object.keys(c).sort(),
    'ES module exports and classic self.* names differ (a constant exists in only one copy)');
  for (const k of Object.keys(e)) {
    assert.deepEqual(c[k], e[k], `constant "${k}" differs between js/compute/protocol.js and worker/protocol.js`);
  }
});

test('helper functions exist in both copies', async () => {
  const { esm, classic } = await load();
  assert.deepEqual(fnNames(classic), fnNames(esm), 'function names differ between the two protocol copies');
});

const bodyOf = (file) => {
  const t = fs.readFileSync(file, 'utf8');
  const count = (m) => t.split(m).length - 1;
  assert.equal(count('// BEGIN PROTOCOL'), 1, `${path.relative(root, file)}: "// BEGIN PROTOCOL" must appear exactly once`);
  assert.equal(count('// END PROTOCOL'), 1, `${path.relative(root, file)}: "// END PROTOCOL" must appear exactly once`);
  const i = t.indexOf('// BEGIN PROTOCOL'), j = t.indexOf('// END PROTOCOL');
  assert.ok(i < j, `${path.relative(root, file)}: BEGIN must come before END`);
  return t.slice(i, j);
};

test('text between BEGIN/END PROTOCOL markers is byte-for-byte identical in both files', () => {
  need(esmPath); need(classicPath);
  const a = bodyOf(esmPath), b = bodyOf(classicPath);
  assert.ok(a.length > 200, 'marker body suspiciously short');
  assert.equal(a, b, 'protocol bodies differ: edit both files (and 00 section 5)');
});

test('VERSION === 1 in both copies', async () => {
  const { esm, classic } = await load();
  assert.equal(esm.PROTOCOL.VERSION, 1);
  assert.equal(classic.PROTOCOL.VERSION, 1);
});

test('message types and the five worker error codes exist in both copies', async () => {
  const { esm, classic } = await load();
  for (const [name, P] of [['js/compute/protocol.js', esm.PROTOCOL], ['worker/protocol.js', classic.PROTOCOL]]) {
    assert.deepEqual(Object.values(P.REQ).sort(), ['extract', 'info', 'ping'], `${name} REQ`);
    for (const t of ['cv-ready', 'cv-error', 'progress', 'result', 'error', 'pong', 'info']) {
      assert.ok(Object.values(P.RES).includes(t), `${name}: response type "${t}" missing`);
    }
    assert.deepEqual(Object.values(P.ERR).sort(), ['BAD_INPUT', 'KMEANS_FAILED', 'NOT_READY', 'OOM', 'PROTOCOL'], `${name} ERR codes`);
  }
});
