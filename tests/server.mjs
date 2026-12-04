// Static test server for public/ that APPLIES public/_headers (Netlify syntax), so the e2e suite runs under the real CSP
// (page: no eval; /cv.worker.js: 'unsafe-eval'). No SPA fallback: unknown paths are 404, like Netlify without a rewrite rule.
// Usage: node tests/server.mjs [port]      (manual runs without headers still work: npx http-server public -p 8080)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
const PORT = Number(process.argv[2] || process.env.PORT || 8090);
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.md': 'text/markdown; charset=utf-8',
};

/** Parse `_headers`: path line at column 0, indented `Name: value` lines. Returns [{ re, headers:[[name,value]] }]. */
export function parseHeaders(text) {
  const rules = [];
  let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    if (/^\S/.test(raw)) {
      const re = new RegExp('^' + raw.trim().replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/:[a-z_]+/gi, '[^/]+') + '$');
      cur = { re, headers: [] }; rules.push(cur);
    } else if (cur) {
      const i = raw.indexOf(':');
      cur.headers.push([raw.slice(0, i).trim(), raw.slice(i + 1).trim()]);
    }
  }
  return rules;
}

const rules = parseHeaders(fs.readFileSync(path.join(ROOT, '_headers'), 'utf8'));

export function startServer(port = PORT) {
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const pathname = decodeURIComponent(url.pathname);
    const file = path.join(ROOT, pathname === '/' ? 'index.html' : pathname);
    const ok = file.startsWith(ROOT) && fs.existsSync(file) && fs.statSync(file).isFile() && path.basename(file) !== '_headers';
    if (!ok) { res.writeHead(404, { 'Content-Type': 'text/plain', 'X-Content-Type-Options': 'nosniff' }); return res.end('Not found'); }
    const h = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' };
    for (const r of rules) if (r.re.test(pathname)) for (const [k, v] of r.headers) h[k] = v;
    h['Cache-Control'] = 'no-store';                      // tests must always see current files (the _headers caching is checked by Harbor)
    res.writeHead(200, h);
    fs.createReadStream(file).pipe(res);
  }).listen(port, '127.0.0.1', () => console.log(`test server on http://127.0.0.1:${port} (applies public/_headers)`));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) startServer();
