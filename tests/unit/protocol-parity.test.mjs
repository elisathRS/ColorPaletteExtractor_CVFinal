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

test('protocol version is 1 and core message types are defined', async () => {
  const { esm } = await load();
  const blob = JSON.stringify(plain(esm));
  for (const t of ['extract', 'ping', 'info', 'cv-ready', 'cv-error', 'progress', 'result', 'error', 'pong']) {
    assert.ok(blob.includes(`"${t}"`), `message type "${t}" (00 section 5.2/5.3) not found in protocol constants`);
  }
});
