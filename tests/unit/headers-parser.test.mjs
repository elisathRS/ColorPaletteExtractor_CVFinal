// Unit tests for tests/server.mjs: the _headers parser and the header combining (Netlify joins duplicates with ", ").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHeaders, headersFor } from '../server.mjs';

const FILE = `# comment
/vendor/*
  Cache-Control: immutable

/cv.worker.js
  Content-Security-Policy: default-src 'none'; script-src 'self' 'unsafe-eval'
/
  Content-Security-Policy: default-src 'self'

/*
  X-Content-Type-Options: nosniff
  Content-Security-Policy: frame-ancestors 'none'
`;
const rules = parseHeaders(FILE);

test('parses path lines, indented headers, comments and blank lines', () => {
  assert.equal(rules.length, 4);
  assert.deepEqual(rules[0].headers, [['Cache-Control', 'immutable']]);
  assert.deepEqual(rules[3].headers.map(([k]) => k), ['X-Content-Type-Options', 'Content-Security-Policy']);
});

test('header values keep their own colons and semicolons', () => {
  assert.equal(headersFor(rules, '/cv.worker.js')['Content-Security-Policy'].startsWith("default-src 'none'; script-src 'self' 'unsafe-eval'"), true);
});

test('wildcards match; anchored paths do not over-match', () => {
  assert.equal(headersFor(rules, '/vendor/a/b.js')['Cache-Control'], 'immutable');
  assert.equal(headersFor(rules, '/vendors/a.js')['Cache-Control'], undefined);
  assert.equal(headersFor(rules, '/anything')['X-Content-Type-Options'], 'nosniff');
});

test('two rules that both set a header on one path are comma-joined in file order (last one does not win)', () => {
  const csp = headersFor(rules, '/cv.worker.js')['Content-Security-Policy'];
  assert.equal(csp, "default-src 'none'; script-src 'self' 'unsafe-eval', frame-ancestors 'none'");
  assert.equal(headersFor(rules, '/')['Content-Security-Policy'], "default-src 'self', frame-ancestors 'none'");
});

test('header-name matching is case-insensitive when combining', () => {
  const r = parseHeaders('/a\n  x-foo: 1\n/*\n  X-Foo: 2\n');
  assert.deepEqual(headersFor(r, '/a'), { 'x-foo': '1, 2' });
});
