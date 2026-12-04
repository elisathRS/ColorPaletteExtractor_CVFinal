# 00 · Architecture: Color Palette Extractor

> This document ties the research together. It defines the layers, the files, how one palette
> extraction flows end to end, the main-thread ↔ worker message protocol, and the definition of done.
> Details and sources are in the topic docs:
> [01 OpenCV.js](01-opencvjs-api-and-loading.md) · [02 Wasm & Workers](02-webassembly-memory-and-workers.md) ·
> [03 IndexedDB](03-indexeddb-storage.md) · [04 Netlify](04-netlify-deployment.md) ·
> [05 Troubleshooting](05-troubleshooting-hangs-devtools.md).

## 1. Goals and constraints

| Goal / constraint | Consequence for the design |
|---|---|
| 100% in the browser; no backend | Static files only. All computer vision runs in OpenCV.js (Wasm) on the user's device |
| Upload a photo **or** take one with the webcam | Two acquisition paths that both produce the same `ImageData` |
| Extract main colors with **k-means** | `cv.kmeans` on N×3 `CV_32F` samples, after downscaling (01 §4.5, §5) |
| Library survives a page refresh | IndexedDB database `palette-extractor` (03) |
| Page must never freeze | OpenCV runs in a Web Worker. Every wait has a timeout (02 §3, 05 §1) |
| Deployed on Netlify as a static site | Self-hosted, versioned `opencv.js` with immutable caching (04) |
| Hosted OpenCV 4.13.0 build: single file, single-threaded, no SIMD, no imgcodecs | The browser decodes images. Downscale to ≤ 200–400 px. No COOP/COEP (01 §1) |

## 2. Layers

```
┌───────────────────────────────────────────────────────────────────────────────┐
│ L1  UI / Presentation          upload · webcam · palette view · library ·     │
│                                settings · repair screen · toasts              │
├───────────────────────────────────────────────────────────────────────────────┤
│ L2  App controller & state     orchestrates jobs, owns timeouts, single       │
│                                source of truth for "what is on screen"        │
├──────────────────────────────┬────────────────────────────────────────────────┤
│ L3  Image acquisition        │ L5  Persistence (IndexedDB)                    │
│     File/webcam → ImageData  │     palettes · thumbnails · settings · history │
│     (decode + downscale)     │     versioned schema, repos, export/import     │
├──────────────────────────────┴────────────────────────────────────────────────┤
│ L4  Compute (Web Worker)       cv-client (main) ⇄ cv.worker.js ⇄ OpenCV.js    │
│                                (Wasm heap; every Mat deleted)                 │
├───────────────────────────────────────────────────────────────────────────────┤
│ L6  Delivery (Netlify CDN)     static files, _headers, immutable opencv.js    │
└───────────────────────────────────────────────────────────────────────────────┘
```

| Layer | Responsibility | Runs in | Key files | Must not | Ref |
|---|---|---|---|---|---|
| **L1 UI** | Render swatches (HEX, RGB, share bars), library grid, settings form, loading/error states, copy-HEX buttons | Main thread | `js/ui/*.js`, `index.html`, `css/app.css` | Call OpenCV or IndexedDB directly | – |
| **L2 Controller** | Turn user intents (upload, capture, save, delete) into calls on L3/L4/L5. Hold app state. Show errors. Enforce one extraction at a time | Main thread | `js/main.js`, `js/app/controller.js`, `js/app/state.js` | Block on a promise without a timeout | 05 §1 |
| **L3 Acquisition** | `File` → `createImageBitmap` → canvas → downscaled `ImageData` (≤ `maxSide`). Webcam: `getUserMedia` → one frame → stop tracks. Make the thumbnail `Blob` | Main thread | `js/image/load-file.js`, `js/image/webcam.js`, `js/image/prepare.js` | Send full-resolution pixels to the worker | 01 §4.1, 02 §3.3 |
| **L4 Compute** | Load OpenCV once. Run the pipeline resize → RGBA2RGB → (Lab) → N×3 `CV_32F` samples → `kmeans`. Return plain JSON | Classic Web Worker | `js/compute/cv-client.js` (main side), `cv.worker.js`, `worker/extract-palette.js`, `worker/color-convert.js` | Touch the DOM, use `cv.imread`, leak a Mat, `await cv` | 01, 02 |
| **L5 Persistence** | Open DB v1, run migrations, CRUD for palettes, settings and history, quota checks, `persist()`, JSON export/import | Main thread | `js/storage/db.js`, `palettes-repo.js`, `settings-repo.js`, `history-repo.js`, `export-import.js` | Await non-IDB work inside a transaction. Store `cv.Mat`s or heap views | 03 |
| **L6 Delivery** | Serve static files with correct headers and caching | Netlify | `public/_headers`, `netlify.toml`, `public/vendor/opencv-4.13.0/opencv.js` | Add a SPA catch-all rewrite. Hot-link docs.opencv.org | 04 |

Dependency rule: L1 → L2 → {L3, L4, L5}. L3, L4 and L5 never call each other. L2 passes data between them as
plain objects (`ImageData`, palette records, `Blob`s).

## 3. Suggested file layout

No bundler is required. The main thread uses native ES modules (`<script type="module">`). The worker is a
**classic** worker, because it must call `importScripts` on the UMD `opencv.js` (01 §3.3).

```
ColorPaletteExtractor_CVFinal/
├── netlify.toml                      # [build] publish = "public"; headers can live here or in _headers
├── package.json                      # dev-only: test runner (Playwright), static server, lint
├── docs/                             # this research (00–05 + README)
├── public/                           # ← Netlify publish directory (deployed as-is)
│   ├── index.html                    # app shell; <script type="module" src="/js/main.js">
│   ├── _headers                      # immutable cache for /vendor/opencv-4.13.0/*, nosniff, Permissions-Policy
│   ├── css/
│   │   └── app.css
│   ├── cv.worker.js                  # CLASSIC worker: sets self.Module, importScripts(opencv, worker/*.js)
│   ├── worker/                       # classic scripts loaded by cv.worker.js via importScripts
│   │   ├── extract-palette.js        # extractPalette(imageData, params) with track()/finally delete
│   │   ├── color-convert.js          # lab8ToRgb (1×1 Mat), rgbToHex
│   │   └── protocol.js               # message type constants + validation (shared copy, see §5)
│   ├── js/
│   │   ├── main.js                   # bootstrap: open DB, start CvClient, wire UI, request persist()
│   │   ├── app/
│   │   │   ├── controller.js         # extract → save → render; one job at a time; error mapping
│   │   │   ├── state.js              # tiny observable store: {engine, job, currentPalette, library, settings}
│   │   │   └── config.js             # OPENCV_URL, DB_NAME/VERSION, timeouts, defaults, limits
│   │   ├── compute/
│   │   │   ├── cv-client.js          # Worker wrapper: ready promise, request ids, watchdog, respawn
│   │   │   └── protocol.js           # same constants as worker/protocol.js, as an ES module
│   │   ├── image/
│   │   │   ├── load-file.js          # File → ImageBitmap (validates type/size)
│   │   │   ├── webcam.js             # getUserMedia, capture one frame, stop tracks, permission timeout
│   │   │   ├── prepare.js            # ImageBitmap/video → downscaled ImageData (≤ maxSide)
│   │   │   └── thumbnail.js          # canvas.toBlob('image/webp', 0.8) at ~160 px
│   │   ├── storage/
│   │   │   ├── db.js                 # openDB(), migrations switch, onblocked/onversionchange
│   │   │   ├── palettes-repo.js      # save (palette+thumb+history in ONE tx), list (cursor 'prev'), get, delete, rename, favorite
│   │   │   ├── settings-repo.js      # get/set with defaults
│   │   │   ├── history-repo.js       # add, list, trim to 500
│   │   │   ├── quota.js              # estimate(), persisted(), persist()
│   │   │   └── export-import.js      # library ⇄ JSON file (no thumbnails)
│   │   ├── color/
│   │   │   └── format.js             # hex/rgb formatting, contrast text color, copy-to-clipboard text
│   │   └── ui/
│   │       ├── upload-view.js        # file input + drag & drop
│   │       ├── webcam-view.js        # preview, capture button, permission hints
│   │       ├── palette-view.js       # swatches (HEX, RGB, share %), save/rename
│   │       ├── library-view.js       # grid of saved palettes, thumbnails, delete, favorite, filter by tag
│   │       ├── settings-view.js      # k, colorSpace, maxSide, attempts
│   │       ├── repair-view.js        # restart engine, export, reset library, storage info (05 §3)
│   │       └── toast.js
│   └── vendor/
│       └── opencv-4.13.0/
│           └── opencv.js             # pinned official build, 10,964,323 bytes (wasm embedded)
└── tests/
    ├── fixtures/four-colors.png      # 4 flat color blocks (known answer)
    ├── e2e/smoke-kmeans.spec.js      # load app → upload fixture → expect 4 colors ≈ known HEX
    ├── e2e/persistence.spec.js       # save → reload → palette still in library
    ├── e2e/blocked-upgrade.spec.js   # two tabs, bump version → blocked UI shown, no hang
    └── unit/color-format.spec.js     # hex/rgb/Lab conversions
```

Naming conventions: kebab-case files. One default responsibility per module. The worker-side files are
plain scripts that define functions on `self`, because they are classic scripts loaded with `importScripts`.

## 4. Flow of one palette extraction

### 4.1 Startup (once per page load)

1. `main.js` opens IndexedDB (`openDB()` → v1 migration if new). Registers `onversionchange` → close + "reload" banner.
2. Loads settings and the first 50 palettes (cursor on `createdAt`, `'prev'`) → library view renders.
3. Creates `CvClient` → `new Worker('/cv.worker.js')`. The worker sets `self.Module.onRuntimeInitialized`, then
   `importScripts('/vendor/opencv-4.13.0/opencv.js', '/worker/protocol.js', '/worker/color-convert.js', '/worker/extract-palette.js')`.
4. The worker posts `cv-ready` with `{ opencv: '4.13.0', loadMs }`, or `cv-error`. Main enables the "Extract" button.
   On **30 s timeout** it shows "Engine failed to load" with Retry (05 #1).
5. Calls `navigator.storage.persist()` (page only) and stores the result in settings.

The UI is usable (library browsing) **before** OpenCV is ready. Only extraction waits for `cv-ready`.

### 4.2 Extraction sequence

```
User        UI(L1)          Controller(L2)        Image(L3)            CvClient/Worker(L4)              DB(L5)
 │ pick file │                   │                     │                         │                          │
 │──────────▶│ intent:extract    │                     │                         │                          │
 │           │──────────────────▶│ state.job='preparing'                         │                          │
 │           │                   │ prepare(file,maxSide)─▶ createImageBitmap     │                          │
 │           │                   │                     │ draw→canvas ≤200px      │                          │
 │           │                   │◀── ImageData + thumbnail Blob                 │                          │
 │           │                   │ state.job='extracting'                        │                          │
 │           │                   │ extract(imageData, params) ──────────────────▶│ postMessage(transfer)    │
 │           │                   │   (watchdog 20 s)   │                         │ matFromImageData         │
 │           │                   │                     │                         │ RGBA2RGB → RGB2Lab       │
 │           │                   │                     │                         │ N×3 CV_32F (data32F.set) │
 │           │                   │                     │                         │ kmeans(K, PP, attempts)  │
 │           │                   │                     │                         │ copy centers/labels out  │
 │           │                   │                     │                         │ delete all Mats (finally)│
 │           │                   │◀───────────────────────── result {colors,compactness,ms}                 │
 │           │◀── render swatches│ state.currentPalette = record (unsaved)       │                          │
 │ "Save"    │──────────────────▶│ savePalette(record, thumb) ─────────────────────────────────────────────▶│ 1 readwrite tx:
 │           │                   │                     │                         │   palettes.put, thumbnails.put, history.add
 │           │◀── library updated│◀─────────────────────────────────────────────────────────── complete ────│
```

Step details and budgets (mid-range laptop, targets for testing, not measurements):

| Step | Where | Target | Failure → handling |
|---|---|---|---|
| Validate file (`image/*`, ≤ 30 MB) | L3 | instant | "Unsupported file" toast |
| Decode + downscale (`createImageBitmap`, canvas, `getImageData`) | L3 main | < 300 ms | decode error → toast |
| Make thumbnail Blob (`toBlob`) **before** any DB transaction | L3 main | < 100 ms | skip thumbnail, still save |
| Transfer `ImageData.data.buffer` (≈ 160 KB at 200×200) | postMessage | ~0 (zero-copy) | – |
| Pipeline + `kmeans` (k=6, attempts=3, ~40 k samples) | L4 worker | < 1 s | worker `error` msg → toast. **Watchdog 20 s → terminate + respawn** (05 #5) |
| Render | L1 | < 16 ms | – |
| Save (one transaction, three stores) | L5 | < 50 ms | `QuotaExceededError` → "Storage full" + estimate (05 #11). `TransactionInactiveError` is a bug (05 #10) |

Webcam variant: `webcam.js` → `getUserMedia({video:true})` with a **15 s permission timeout** (05 #12) → draw one frame
of `<video>` to canvas → stop all tracks → the same `prepare()` → identical flow with `source.kind = 'webcam'`.

Auto-save vs explicit save: **explicit "Save to library"** is recommended. It lets users re-run with a different k
without cluttering the library. The `history` store records `extract`, `save`, `delete`, `rename`, `export` and `import` events.

### 4.3 Palette record produced by the flow

As specified in 03 §2: `{ id, schema:1, name, createdAt, updatedAt, source:{kind,fileName,width,height},
params:{k,colorSpace,maxSide,attempts,opencv:'4.13.0'}, colors:[{rgb,hex,share}], compactness, favorite (0|1), tags }`.
The worker supplies `colors`, `compactness` and `sampled`. The controller adds everything else.

## 5. Message protocol (proposal)

This protocol is canonical. The `CvClient` snippet in 02 §3.3 is a simplified sketch of it.

### 5.1 Envelope

Every message is a plain, structured-cloneable object:

```js
{ v: 1, type: '<type>', id?: '<uuid>', ...payload }
```

- `v`: protocol version. The receiver rejects unknown versions with `error{code:'PROTOCOL'}`.
- `id`: present on request/response pairs (`crypto.randomUUID()` on the main side). Responses echo it.
  The client drops responses whose `id` is no longer pending (stale after a timeout or a newer job).
- The constants live in `js/compute/protocol.js` (ES module, `export const PROTOCOL`) and `worker/protocol.js` (classic copy,
  `self.PROTOCOL`). The files are **not** byte-identical overall (headers and wrappers differ); the text between the
  `// BEGIN PROTOCOL` and `// END PROTOCOL` markers is identical, and `tests/unit/protocol-parity.test.mjs` asserts that.

### 5.2 Main → Worker

| type | Payload | Transfer list | Notes |
|---|---|---|---|
| `extract` | `id, width, height, buffer: ArrayBuffer (RGBA), params: { k, colorSpace: 'lab'\|'rgb', attempts, alphaThreshold }` | `[buffer]` | `buffer` is detached on the main side after sending. Image is already ≤ `maxSide`. `width*height > 4096*4096` → `BAD_INPUT` |
| `ping` | `id` | – | Health check. Expect `pong` within 2 s, otherwise treat the worker as stuck |
| `info` | `id` | – | Build info, heap size (`cv.HEAP8.length`) for the repair screen |

There is **no `cancel` message**: `cv.kmeans` is synchronous and cannot be interrupted. Cancellation means
`worker.terminate()` + respawn, done by the client.

### 5.3 Worker → Main

| type | Payload | When |
|---|---|---|
| `cv-ready` | `opencv: '4.13.0', loadMs` | Once, from `Module.onRuntimeInitialized` |
| `cv-error` | `message` | `importScripts` threw (network/404) or init failed |
| `progress` | `id, stage: 'received'\|'preprocessed'\|'clustering'\|'done'` | Optional, for UI text. Sent between OpenCV calls, never during them |
| `result` | `id, colors: [{ rgb:[r,g,b], hex:'#RRGGBB', share }], compactness, sampled, ms` | Success. Colors sorted by `share`, descending. Plain arrays only, no typed-array views into the heap |
| `error` | `id, code, message` | Any failure in a job. The worker keeps running unless `code` is `OOM` |
| `pong` | `id, heapBytes` | Reply to `ping` |
| `info` | `id, build, heapBytes` | Reply to `info` |

Error codes: `NOT_READY` (job before `cv-ready`), `BAD_INPUT` (size mismatch, empty image, k out of range),
`KMEANS_FAILED` (OpenCV exception), `OOM` (abort or "Cannot enlarge memory": the client must respawn),
`PROTOCOL` (unknown `v`/`type`).

### 5.4 Example exchange

```js
// main → worker
{ v:1, type:'extract', id:'7c1e…', width:200, height:150, buffer:<ArrayBuffer 120000>,
  params:{ k:6, colorSpace:'lab', attempts:3, alphaThreshold:128 } }

// worker → main
{ v:1, type:'progress', id:'7c1e…', stage:'clustering' }
{ v:1, type:'result',   id:'7c1e…', sampled:30000, ms:412, compactness:184233.5,
  colors:[ { rgb:[231,111,81], hex:'#E76F51', share:0.31 }, { rgb:[38,70,83], hex:'#264653', share:0.22 }, … ] }
```

### 5.5 Client timeouts

| Wait | Timeout | On expiry |
|---|---|---|
| `cv-ready` after spawn | 30 s | Show error + Retry (respawn) |
| `extract` → `result`/`error` | 20 s (scale with `maxSide`) | `terminate()`, reject all pending, respawn, toast "Extraction took too long – try a smaller size or fewer colors" |
| `ping` → `pong` | 2 s | Same as above |

Client-side error codes (raised by `CvClient` only, **not** on the wire, so no version bump): `TIMEOUT` (watchdog),
`LOAD_TIMEOUT` (no `cv-ready` in 30 s), `LOAD_FAILED` (`cv-error`), `WORKER_CRASHED` (worker `error` event or script 404),
`RESTARTED` (pending when `restart()` was called), `DISPOSED`. They are listed in `PROTOCOL.CLIENT_ERR` in both `protocol.js` files.
The worker answers `ping` even before `cv-ready`, and `CvClient` sends a `ping` while `loading`/`restarting` (it bypasses the
ready gate; `extract`/`info` wait for `cv-ready`). A ping that times out before `cv-ready` rejects with `TIMEOUT` but does not
respawn (the 30 s ready timeout owns loading). Timers start when a request is sent (one request on the wire at a time).

## 6. Cross-cutting rules (summary of 01–05)

- **OpenCV readiness**: `self.Module = { onRuntimeInitialized }` before `importScripts`. Never `await`, `return` or `resolve` `cv` (01 §3.3).
- **Constants**: `cv.TermCriteria_EPS + cv.TermCriteria_MAX_ITER` (assert non-zero), `cv.KMEANS_PP_CENTERS` (01 §4.5).
- **Memory**: every Mat is tracked and deleted in `finally`. Copy `data32F`/`data32S` out immediately (02 §2).
- **Color correctness**: OpenCV.js is RGBA, not BGR. 8-bit Lab is scaled (`L*255/100`, `a+128`, `b+128`) (01 §4.3).
- **IndexedDB**: one connection. Migrations only in `onupgradeneeded` (fall-through `switch`). Handle `blocked`,
  `versionchange`, `VersionError` and `QuotaExceededError`. No awaits of non-IDB work inside a transaction (03).
- **Delivery**: `/vendor/opencv-4.13.0/*` is immutable for a year. The app shell and worker revalidate. No SPA rewrite, no COOP/COEP (04).
- **No infinite spinners**: every wait has a timeout and an error state. The Repair screen offers restart, export and reset (05).

## 7. Team checklist: definition of done

A feature or PR is done when every applicable box is checked.

**Compute (L4)**
- [ ] `opencv.js` loaded only in the worker, from `/vendor/opencv-4.13.0/opencv.js`. `cv-ready` arrives on a cold load over HTTPS.
- [ ] No `await cv` / `resolve(cv)` / late `cv.onRuntimeInitialized =` anywhere (grep in CI).
- [ ] `TermCriteria` type asserted non-zero at startup.
- [ ] Every `new cv.Mat`, `matFromImageData`, `clone` and `MatVector` is deleted in `finally`. Running 50 extractions in a row leaves `heapBytes` flat (± one growth step).
- [ ] Smoke test: `tests/fixtures/four-colors.png` with k=4 gives 4 colors within ΔE < 3 (or ±4 per RGB channel) of the known values, with shares ≈ 0.25.
- [ ] Inputs never exceed `maxSide`. `k` is clamped to 2–12 and `attempts` to 1–5.

**UI / controller (L1–L3)**
- [ ] Upload (file picker + drag & drop) and webcam capture both work. Webcam tracks stop after capture.
- [ ] The main thread stays responsive during extraction (no long task > 200 ms in a Performance recording).
- [ ] Each palette shows a swatch, HEX, RGB and share %. HEX can be copied with one click.
- [ ] Loading, empty, error and timeout states exist for engine load, extraction, camera permission and DB open.
- [ ] Accessible: keyboard operable, swatch text has sufficient contrast, ARIA live region for status.

**Persistence (L5)**
- [ ] Save, reload page, and the palette is still in the library with the same colors and thumbnail.
- [ ] Save writes palette, thumbnail and history in **one** readwrite transaction.
- [ ] Two tabs open and a DB version bump: the old tab closes its connection and the new tab upgrades (no hang). `blocked` UI is shown if it can't.
- [ ] `QuotaExceededError` (simulate in DevTools → Application → Storage → custom quota) shows the "Storage full" message.
- [ ] JSON export/import round-trips the library.
- [ ] DB inspectable in DevTools → Application → IndexedDB → `palette-extractor` v1 with the four stores.

**Delivery (L6)**
- [ ] Netlify deploy from `main`. Publish dir `public`.
- [ ] `curl -sI` checklist in 04 §5 passes: opencv.js returns 200 with `immutable` cache-control, and `index.html` has `max-age=0, must-revalidate`.
- [ ] The second visit loads opencv.js from the browser cache (DevTools → Network).
- [ ] No requests to third-party origins (works offline after first load, except for the initial download).

**Docs & handoff**
- [ ] Any new message type or error code is added to §5 here and to both `protocol.js` files.
- [ ] Any schema change bumps `DB_VERSION`, adds a migration `case`, and updates 03 §2.
- [ ] Known limitations noted: Incognito storage loss, randomness of k-means, single-threaded build.
- [ ] A "How to recover" section for users (from 05 §2) is in the app's help or README.
