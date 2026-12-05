# Tests (Vera)

```bash
npm install                      # dev deps only; never run `playwright install` (Chromium is pre-installed)
npm run test:unit                # node --test "tests/unit/*.test.mjs"
npm run test:e2e                 # npx playwright test --trace off  (starts http-server on :8080, serves public/)
npm test                         # both
npx playwright test --trace off --list
```
Rules: serve over HTTP (never `file://`), fresh context per test, no `waitForTimeout`, no loosened tolerances. k-means is random: match
each expected color to its nearest result. `--trace off` unless debugging one failure.

## Layout
| Path | What |
|---|---|
| `unit/protocol-parity.test.mjs` | `js/compute/protocol.js` (ESM) vs `worker/protocol.js` (classic, run in `node:vm` with a `self` shim): same names, same values |
| `unit/color-format.test.mjs` | Alex's HEX/contrast tests |
| `e2e/engine.spec.cjs` | Engine only (no UI): known-answer k-means, 50-run heap plateau, watchdog respawn, restart |
| `e2e/helpers/engine.cjs` | **All CvClient API calls live here.** Adjust only this file if Forge's API differs |
| `fixtures/four-colors.{png,json}` | Alex's known answer (k=4, +-4 per channel, share 0.25 +- 0.02) |

### Assumed CvClient API (verify after Forge's hand-off)
`new CvClient({ readyTimeoutMs, extractTimeoutMs, pingTimeoutMs })` (named export `CvClient` or default), `ready()` (also resolves again after a
respawn), `extract(imageData, params)` -> `{colors, compactness, sampled, ms}`, `info()` -> `{build, heapBytes}`, `restart()`.
A timeout must reject `extract` and respawn the worker. Pages used are `/samples/README.md` (a blank page on the server origin).
Heap plateau threshold: 32 MiB (one growth step); the test prints before/after `heapBytes`.

## Wave-3 UI specs (need `index.html`, Loom)
| Spec | Plan |
|---|---|
| `smoke-kmeans.spec.cjs` | `setInputFiles` four-colors.png, k=4; `cv-ready` within 30 s; swatches match fixture; live region says "Palette ready" |
| `persistence.spec.cjs` | save, `page.reload()`, library lists the palette with same colors and a thumbnail; also check one `readwrite` tx via IDB inspection in `page.evaluate` |
| `blocked-upgrade.spec.cjs` | two pages, one context. Page B opens `palette-extractor` v2 via `evaluate`; page A must close (`versionchange`) and show "reload"; force `blocked` by a raw connection without handler and assert the blocked message, no hang |
| `quota.spec.cjs` | CDP `Storage.overrideQuotaForOrigin` to a few KB (see `knowledge/qa-test-engineer/examples/03-quota-cdp`), save a palette, assert "Storage full" message. Assert on the failed save, not `estimate()` (it ignores the override) |
| `a11y.spec.cjs` | `@axe-core/playwright` is installed (4.11.0, installs from npm fine): `new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag22aa']).analyze()` on empty, result and error states; plus Tab-only flow upload -> extract -> copy HEX -> save |
| `main-thread.spec.cjs` | `PerformanceObserver({type:'longtask',buffered:true})` around an extraction; none > 200 ms (also report > 50 ms) |
| `webcam.spec.cjs` | launch option `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream`, `grantPermissions(['camera'])`; capture, assert tracks stopped (`readyState==='ended'`). Denied case: no permission -> text message, no infinite spinner |
| `recovery.spec.cjs` | Repair screen: restart engine, export, reset library; engine 404 (route opencv.js to 404) shows error + Retry within timeout |
| `leak` / budgets via UI | extraction < 1 s at 200 px, `heapBytes` plateau after 50 UI runs |

## Wave 3 status (written by Vera)
Server: `tests/server.mjs` applies `public/_headers` (real CSP). Config: projects `chromium` and `webcam` (fake device flags); `TEST_PORT` overrides 8090.
| Spec | What |
|---|---|
| `smoke-kmeans` | start screen, known answer k=4 via UI, both sample photos, not-an-image, broken file |
| `persistence` | save, reload, tile colors + thumbnail, one readwrite tx per save, favorite/rename/delete+Undo |
| `multitab` | db-outdated + db-version-error, db-blocked (recovers), reset-blocked |
| `quota` | CDP quota 1 MiB, storage-full copy, recovery |
| `leak` | 50 UI extractions, Repair "Engine memory" flat, < 1 s per round trip |
| `main-thread` | no long task > 200 ms for 3 photos incl. 12 MP |
| `a11y` | axe WCAG 2.2 AA (light/dark: start, result, library, Settings, Repair, empty library, both info pages, error states) + keyboard-only flow |
| `contrast-glass` | measured contrast of toolbar, toast + Undo, sheet over white/black, light/dark; reducedMotion, forcedColors, contrast:more; F1 expected-fail |
| `webcam` | capture, tracks stopped, Cancel, denied/none/busy/no-answer, capture label contrast |
| `states` | extract-timeout (20 s), extract-error, engine 404 + retry, restart engine, export/import |
| `footer` | 3 links in order + Source code (href, rel noopener, no target); `#btn-footer-reset` is a `<button type=button>` "Reset app data" (no ellipsis by owner request; no aria-label/haspopup, after `.footer__links`); `--danger` color, >= 4.5:1 on `--bg` light/dark, underline (2 px under `contrast: more`); 44x44 and focus ring >= 2 px at 1280 and 320; gap >= 24 px (row) / >= 16 px (wrapped, mid width found by sweep, and 320); Tab order; Enter/Space open step 1 (focus Export first, DB unchanged); Cancel/Esc return focus, sheets closed; focus fallbacks (opener gone / footer button gone -> view h1, never body); IDB-hang click opens the dialog < 1.5 s; contrast:more and forced colors; ring >= 3:1; last tab stop; axe light+dark (color-contrast passes on the button). 25 tests. Full reset from the footer lives in `reset-app-data` |
Helpers: `e2e/helpers/app.cjs` (UI), `contrast.cjs` (pixel contrast), `engine.cjs`, `storage.cjs`.
