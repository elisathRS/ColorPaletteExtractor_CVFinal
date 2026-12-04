// Runs the suite with the real Playwright Test runner: npx playwright test --trace off
import { spawnSync } from 'node:child_process'; import path from 'node:path';
import { createRequire } from 'node:module'; import { fileURLToPath } from 'node:url';
import { REPO, check, done } from '../../../_verify/lib.mjs';
const nm = path.join(REPO, 'knowledge/_verify/node_modules');
// Use the SAME @playwright/test copy the specs will require(): Node resolves it from this folder upward
// (a repo-root node_modules wins over NODE_PATH). Two copies => "did not expect test() to be called here".
// NODE_PATH is only the fallback when nothing is found on the upward walk.
const here = path.dirname(fileURLToPath(import.meta.url));
let cli;
try { cli = path.join(path.dirname(createRequire(path.join(here, 'x.cjs')).resolve('@playwright/test')), 'cli.js'); }  // 'exports' hides cli.js, so resolve the entry and take its dir
catch { cli = path.join(nm, '@playwright/test/cli.js'); }
console.log('playwright cli:', cli);
const r = spawnSync(process.execPath, [cli, 'test', '--config', 'playwright.config.cjs', '--trace', 'off'],
  { encoding: 'utf8', env: { ...process.env, NODE_PATH: nm, CI: '' } });
const out = r.stdout + r.stderr; console.log(out.trim());
check(r.status === 0, 'npx playwright test exits 0');
check(/4 passed/.test(out), 'all 4 tests passed');
done();
