---
name: automated-testing
description: "Automated testing for the static palette app with Playwright (bundled Chromium) and unit tests: known-answer k-means fixture, persistence across reload, two-tab DB upgrade, quota simulation, 50-run leak test, protocol constant parity, color formatting. Use when adding a feature, fixing a bug, or deciding whether something is done."
---

# Automated testing (skill S16)

Definition of done: `docs/00-architecture.md` §7. Layout: `tests/e2e/*.spec.cjs` (Playwright), `tests/unit/*.test.mjs` (run by `tests/run-unit.mjs`), `tests/fixtures/*`.

## Test suite (minimum)
| Test | Asserts |
|---|---|
| `e2e/smoke-kmeans.spec.cjs` | Upload `four-colors.png`, k=4: 4 colors within ±4 per channel (sorted), shares ≈ 0.25, `cv-ready` within 30 s |
| `e2e/persistence.spec.cjs` | Save, `page.reload()`, palette still listed with same colors and thumbnail |
| `e2e/multitab.spec.cjs` | Two pages on the same origin. Bumping the version makes the old tab close and the new tab upgrade. Blocked UI shows if forced. No hang |
| `e2e/quota.spec.cjs` | Simulated small quota (CDP `Storage.overrideQuotaForOrigin` or stubbed `put` failure) shows the "Storage full" message |
| `e2e/leak.spec.cjs` | 50 extractions: worker `heapBytes` plateaus |
| `e2e/main-thread.spec.cjs` | No long task > 200 ms on the main thread during extraction (PerformanceObserver `longtask`) |
| `e2e/a11y.spec.cjs` | Keyboard-only flow, axe check |
| `unit/protocol-parity.test.mjs` | `js/compute/protocol.js` and `worker/protocol.js` constants are identical |
| `unit/color-format.test.mjs` | HEX/RGB formatting, contrast text choice |

## Rules
- Serve `public/` over HTTP (e.g. `npx http-server public`), never `file://`, because workers and IndexedDB need an origin.
- Pass `--trace off` unless debugging. Use `deviceScaleFactor: 1` for screenshots only you inspect.
- k-means is random: compare with tolerances, after sorting.
- Fresh browser context per test, so each test starts with an empty IndexedDB.
- A bug fix includes a test that failed before the fix.
