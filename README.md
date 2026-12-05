# Color Palette Extractor

Upload a photo, or take one with your webcam, and get its main colors as a palette: RGB, HEX and the share of the image each color covers. Palettes are saved in a library that survives a page refresh.

Everything runs in the browser. The k-means clustering uses OpenCV.js 4.13.0 (OpenCV compiled to WebAssembly) inside a Web Worker. There is no server, no account, no API key and no build step.

> Status: not deployed yet. The Netlify steps in section 4 are ready to follow.

## 1. What it does

1. **Photo or webcam.** Choose a file (or drag one in), or capture one frame from the camera.
2. The image is shrunk to about 200 to 400 px on its longest side.
3. OpenCV.js runs k-means on the pixels inside a Web Worker, so the page stays responsive.
4. You get a palette: swatches with RGB, HEX and the share of the image.
5. Save it to the library. IndexedDB keeps it in this browser after a refresh.

**Privacy.** Images and palettes never leave the device. The site has no analytics, no third-party scripts and no fonts or CDNs from other origins. Links on the Resources page open other sites only when you click them.

**Browser support.** The tested target is Chromium (end-to-end tests run in Chromium through Playwright). The app needs Web Workers, WebAssembly, IndexedDB and `getUserMedia`. Firefox and Safari are *unverified*. The camera needs HTTPS or `http://localhost`.

## 2. Run locally

```bash
npm install                        # dev tools only (tests, static server). The site itself has no build step.
npx http-server public -p 8080     # same as: npm run serve (caching off)
```

Open http://localhost:8080. Do not open the HTML files with `file://`, because workers and IndexedDB need http.

`http-server` does not apply `public/_headers`. The CSP and cache headers are therefore not active locally. Check them on the deployed site (section 4).

To run locally with the headers applied, use `npm run serve:test`. It starts `tests/server.mjs` on port 8090, applies `public/_headers` (unlike `http-server`) and returns 404 for unknown paths, with no SPA fallback. Playwright starts this server automatically.

## 3. Tests

```bash
npm run test:unit                  # unit tests: node tests/run-unit.mjs runs node --test on tests/unit/*.test.{mjs,cjs}. OPENCV_JS defaults to the vendored opencv.js
npx playwright test --trace off    # end-to-end tests in Chromium, on the serve:test server (headers applied). Two projects: `chromium` and `webcam` (fake camera). Chromium is pre-installed: do not run `playwright install`.
npm test                           # runs unit and then end-to-end
```

Rerun the verified knowledge examples (results go to `knowledge/_verify/RESULTS.md`):

```bash
cd knowledge/_verify && npm install && cd ../..
OPENCV_JS=public/vendor/opencv-4.13.0/opencv.js node knowledge/_verify/run-all.mjs
```

## 4. Deploy to Netlify

The site is the static folder `public/`. `netlify.toml` already sets `publish = "public"` and has no build command. Pick one of these three ways.

**A. Connect the GitHub repo (recommended, continuous deploy)**

1. In Netlify, choose **Add new site → Import an existing project → GitHub**, then pick `https://github.com/elisathRS/ColorPaletteExtractor_CVFinal`.
2. Production branch: `main`.
3. Build command: leave it **empty**. Publish directory: `public`. Netlify reads this from `netlify.toml`, so confirm it shows `public`.
4. Deploy. From then on, every push to `main` deploys.

**B. Netlify CLI**

```bash
npx netlify-cli login
npx netlify-cli deploy --dir=public          # draft deploy with a preview URL
npx netlify-cli deploy --dir=public --prod   # production deploy
```

If the folder is not linked to a site yet, the CLI asks you to create or link one.

**C. Drag and drop**

Drag the `public/` folder onto Netlify Drop. This site is not connected to the repo, so later pushes to `main` do not update it.

**Verify after each deploy** (replace `SITE` with your site name; needs Node 18+):

```bash
node knowledge/netlify-deploy-engineer/examples/03-post-deploy-check/check-deploy.mjs https://SITE.netlify.app
```

This script is for a real deploy only. Against a local server it fails 2 of its 11 checks, because the local server sends different cache headers.

Expect `DEPLOY OK`. Then, in the browser:

- Open the site. The engine status reaches **Ready**.
- Reload the page. In DevTools → Network, `opencv.js` shows `(disk cache)` or `(memory cache)`.
- Click the camera option, allow access, and check that the preview appears (HTTPS only).
- The Console shows **one expected message**: a CSP `connect-src` violation from the worker for `fetch(data:…)`. OpenCV tries that fetch first, then decodes its embedded WebAssembly itself, so `cv-ready` still arrives. Do not add `connect-src data:` to silence it.

**Upgrading OpenCV.js.** Never overwrite a file under an immutable path. Add a new versioned folder instead:

1. Add `public/vendor/opencv-X.Y.Z/opencv.js` (the official build) and a README with its source URL, version, byte size and sha256, like the 4.13.0 one.
2. In `public/cv.worker.js`, change the `importScripts` path `/vendor/opencv-4.13.0/opencv.js` to the new path.
3. In `public/_headers`, add a `/vendor/opencv-X.Y.Z/*` rule with `Cache-Control: public, max-age=31536000, immutable`. You can remove the 4.13.0 rule once nothing refers to it.
4. The post-deploy script hard-codes the 4.13.0 path. Update its `OPENCV` constant and run it with `OPENCV_BYTES=<new size>`.
5. Confirm `cv-ready` still arrives with the CSP on. Update `docs/04-netlify-deployment.md`.

## 5. Project layout, security and recovery

```
.
├── netlify.toml                 publish = "public", no build command
├── package.json                 dev tools only (tests, static server)
├── playwright.config.cjs
├── CLAUDE.md                    project rules for the agent team
├── public/                      the deployed site
│   ├── index.html               app shell
│   ├── how-it-works.html        plain-language guide and recovery steps
│   ├── resources.html           links (open only on click)
│   ├── _headers                 security headers and caching
│   ├── cv.worker.js             classic worker that loads OpenCV.js
│   ├── css/  js/               styles, UI, controller, image input, storage
│   ├── worker/                  k-means pipeline, color conversion, protocol
│   ├── samples/                 two generated sample images
│   └── vendor/opencv-4.13.0/    pinned opencv.js (immutable)
├── tests/                       unit/ (node --test), e2e/ (Playwright), fixtures/
├── docs/                        architecture and topic docs 00-05, handoff-log.md
├── knowledge/                   per-agent notes and verified examples (_verify/)
└── .claude/                     agents and skills for the team
```

**Security headers** (in `public/_headers`):

- **Pages** (`/`, `/index.html` and the other HTML pages): a strict CSP with no `eval`. It is same-origin only, with `frame-ancestors 'none'`.
- **`/cv.worker.js` only**: `default-src 'none'; script-src 'self' 'unsafe-eval'`. OpenCV.js 4.13.0 calls `new Function`, so the worker needs this. The page stays eval-free.
- **Everywhere** (`/*`, no CSP here): `Permissions-Policy: camera=(self), microphone=(), geolocation=()`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`.
- **Caching**: `/vendor/opencv-4.13.0/*` is immutable for a year. The app shell and the worker revalidate on every load.
- There is no SPA catch-all rewrite (a wrong OpenCV path is a real 404) and no COOP/COEP headers (single-threaded build).

**How to recover.** Open the app and click the **Repair** button (wrench icon at the top). It can restart the engine, export the library to a file, or reset the library. Export before you reset: a reset deletes every saved palette in this browser. The steps are also on `/how-it-works.html`. For developers, see `docs/05-troubleshooting-hangs-devtools.md`.

## 6. How the team was built: the orchestrator's summary

This project was built by a team of Claude Code agents, coordinated by the orchestrator **Atlas**. Each agent owns one layer, hands work back through the orchestrator, and goes through peer review before acceptance. The rules are in `CLAUDE.md`, the roles in `docs/expert-roster.md`, and every task, hand-off, review verdict and decision is logged in `docs/handoff-log.md` (rows 1–292 at the time of writing).

**How it ran.** The owner gave the build request to Atlas. Atlas ran in the main Claude Code session (as the owner asked) and launched each expert as its own subagent with the Agent tool, several in parallel whenever their inputs were ready. Experts never talked to each other directly: each one returned a hand-off report (Summary · Files · Tests · Interfaces · Risks · Next) to Atlas, and Atlas passed files and summaries to the next expert in a task card.

### Who did what

| Agent | Persona | Model | What they built | Reviewed by |
|---|---|---|---|---|
| `orchestrator` | Atlas | opus | Plan, worker-internal contract, task cards, decisions, acceptance, the hand-off log, local proof run, merge to `main` | – |
| `opencvjs-expert` | Iris | opus | OpenCV.js k-means pipeline: `public/worker/extract-palette.js`, `color-convert.js`, its unit test, `docs/01` §5.1 | Alex (color), Forge (memory) |
| `webassembly-expert` | Forge | opus | `public/cv.worker.js`, `js/compute/cv-client.js` (watchdog, restart), both `protocol.js` files | Iris |
| `indexeddb-expert` | Ledger | sonnet | `public/js/storage/*`: schema v1, repos, quota, export/import, reset | Vera |
| `color-science-expert` | Alex | sonnet | `js/color/format.js` (HEX, Lab, contrast, color names), the four-color test fixture, `docs/color-rules.md` | Loom |
| `ux-designer-apple-hig` | Wren | sonnet | `docs/ux-spec.md`: flows, every state, copy, accessibility, Repair and Reset app data | Sable |
| `ui-designer-apple-liquid-glass` | Sable | sonnet | `public/css/app.css` (Liquid Glass on chrome only), `docs/ui-spec.md` | Wren |
| `frontend-engineer` | Loom | sonnet | `index.html`, `how-it-works.html`, `resources.html`, `js/main.js`, `js/app/*`, `js/image/*`, `js/ui/*`; later the Reset app data button and the course-guide link | Wren, Sable |
| `qa-test-engineer` | Vera | sonnet | Playwright and unit tests (k-means fixture, persistence, two-tab upgrade, leak, protocol parity, a11y, Reset app data), test server, samples | Forge |
| `netlify-deploy-engineer` | Harbor | haiku | Vendored OpenCV.js 4.13.0, `netlify.toml`, `public/_headers`, this README | Forge, Vera |
| `meta-agent` | Quill | sonnet | Audited all 11 agents and 23 skills after release (clear descriptions, right tools, `claude plugin validate` passes) and fixed stale test paths (log rows 114–122) | Vera |

### Where work was handed over

1. **Design (parallel):** Wren ∥ Sable ∥ Alex. Wren and Sable reviewed each other's specs (two rounds each).
2. **Engine (parallel):** Iris ∥ Forge ∥ Ledger ∥ Harbor ∥ Vera, all working to the contract Atlas fixed first (log row 4). Cross-reviews: Alex and Forge → Iris, Iris → Forge, Vera → Ledger, Forge → Harbor.
3. **App:** Atlas passed the accepted specs, CSS, engine and storage to Loom (row 32). Wren and Sable reviewed Loom's app in two rounds.
4. **Tests:** Vera built the full end-to-end suite on the assembled app. Forge reviewed it, found blind tests, and Vera rebuilt them (rows 79–85).
5. **Release:** Atlas ran the local proof with `npx http-server public -p 8080` and pushed to `main` (rows 98–99).
6. **After release:** at the owner's request, Wren (copy) → Loom (button) → Vera (tests) added **Reset app data** (rows 100–109), and Loom added the course guide link to Resources (rows 110–112). Quill audited the team; Vera reviewed it, and Vera and Ledger fixed two knowledge examples (rows 114–122).
7. **Live fixes (rows 123–144):** Harbor fixed the live CSP for the Netlify badge and Vera added header tests; Wren, Loom and Vera made Extract clear after a save.
8. **Resources and How it works (rows 145–166, 182–206):** Loom (HTML), Sable (CSS) and Wren (copy) reorganized both pages like the course sample; Vera tested them.
9. **Safari (rows 167–181, 207–244, 279):** Ledger hardened the IndexedDB open path, Forge reviewed it, Loom added Repair diagnostics and Safari help, Vera tested it. The owner confirmed the library works in Safari with "Prevent cross-site tracking" on.
10. **Footer (rows 245–278):** Wren (spec) ∥ Sable (red style) ∥ Loom (Source code link and **Reset app data** button) ∥ Vera (tests). Reviews found two bugs (a 10 s dead click when the library was broken, focus lost on close), and Loom fixed both in two more rounds.
11. **Footer label (rows 279–292):** the owner asked to drop the "…" from the footer button. Atlas, run as a subagent without the Agent tool, made that one-label edit itself (row 281). To keep the rule that experts own their files, Atlas then sent it to each owner for review: Loom (HTML) and Vera (tests) adopted it, Wren requested changes to three stale spec sentences and fixed them in round 2, and Sable updated her CSS comment and ui-spec.

**Results:** at release, 28/28 unit tests and 84/84 browser tests passed. Today (log row 291) 29/29 unit tests and 220/220 browser tests pass. The final reviews were APPROVE or APPROVE WITH NITS, and every nit was fixed before Atlas accepted the work.

## 7. Known limitations

- **Private or Incognito windows** lose the library when the window closes. Browsers can also clear site data under storage pressure, and "Clear site data" deletes the library. Export regularly.
- **k-means is random.** The same photo can give slightly different colors from run to run. Raising the accuracy setting (more attempts) makes results more stable.
- **Single-threaded OpenCV.js build** (no threads, no SIMD). Extraction runs on one worker thread, which is why images are shrunk first.
- **Netlify badge (free tier).** Netlify injects a badge into every page. Its script is allowed by one hash in `script-src`. Its inline CSS needs `'unsafe-inline'` in `style-src`, because the CSS embeds the window size and no hash can cover every size. Scripts stay strict. Details: `docs/04-netlify-deployment.md` §3.1.
- **About 11 MB first load** (`opencv.js` is 10,964,323 bytes). The browser caches it for later visits. Netlify's compressed transfer size is *unverified* until the first live deploy.
- **Browsers other than Chromium** are *unverified*.
