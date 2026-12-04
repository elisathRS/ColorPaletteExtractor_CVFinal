# 05 · Why the app can hang, and how a user fixes it in Chrome DevTools

> Scope: failure modes specific to a 100%-in-browser OpenCV.js + IndexedDB app (stuck worker, blocked
> DB upgrade, memory), how the app should detect them, and the exact Chrome DevTools steps for a user
> (or grader) to recover: Application panel → IndexedDB / Storage → Clear site data.

## 1. Failure modes → symptom → prevention in code

| # | Cause | What the user sees | Prevention in code |
|---|---|---|---|
| 1 | **opencv.js never finishes loading**: 11 MB download on a slow network, 404 path, or a catch-all rewrite returns HTML | "Loading OpenCV…" forever | `importScripts` in try/catch → `cv-error`. 30 s load timeout. Show progress text. Verify the path (04 §5). |
| 2 | **Thenable trap**: `await cv`, `resolve(cv)` or `return cv` from an async fn with the hosted 4.13.0 build (old Emscripten `Module.then` returns the Module itself) | Tab freezes right after load; CPU at 100% | Never resolve or await the Module. Resolve with `undefined`. Use `Module.onRuntimeInitialized` (01 §3.3). |
| 3 | **Ready hook overwritten**: assigning `cv.onRuntimeInitialized` after the script ran, or registering it too late | Ready event never arrives | Define `self.Module = { onRuntimeInitialized }` *before* `importScripts`, or use `cv.then(fn)` |
| 4 | **Heavy work on the main thread**: k-means on a full-res 12 MP photo | Page unresponsive, "Page Unresponsive" dialog | Run in a Web Worker. Downscale to ≤ 200–400 px first (01 §6, 02 §3.3) |
| 5 | **Stuck/slow worker**: huge input, K too large, many attempts, an infinite loop in our JS | Spinner never ends, the rest of the UI still works | Per-job **watchdog** → `worker.terminate()` + respawn + error toast (02 §3.3). Cap `k ≤ 12`, `attempts ≤ 5`, `maxSide ≤ 400` |
| 6 | **Wasm heap exhaustion** from leaked `cv.Mat`s (JS GC never frees them). Heap starts at 128 MB and caps at 1 GB | Works a few times, then slows, then throws "Cannot enlarge memory" / abort, or the worker dies | `try/finally` delete every Mat. Downscale. On an abort, terminate and respawn the worker (frees its whole heap) |
| 7 | **Stale heap views** after memory growth (`grow()` detaches the old buffer) | Empty or garbage colors, `TypeError` on a detached buffer | Copy `mat.data*` out immediately after each call (02 §2.3) |
| 8 | **Blocked IndexedDB upgrade**: a new deploy bumps `DB_VERSION` while an old tab still holds a connection without an `onversionchange → db.close()` handler | New tab stuck on "Loading library…"; `blocked` fires repeatedly | Handle `onblocked` (show "close other tabs") and `onversionchange` (close + ask to reload) (03 §3) |
| 9 | **`VersionError`**: an old cached copy of the app opens a DB that a newer deploy already upgraded | Library fails to load with an error | Catch `VersionError` → "Please reload to get the latest version" |
| 10 | **`TransactionInactiveError`**: awaiting non-IDB work (worker result, fetch, canvas `toBlob`) inside a transaction | Save fails, or nothing saved | Produce all data first, then open the transaction and issue requests synchronously (03 §1, §4) |
| 11 | **Quota exceeded / eviction / Incognito** | Save fails with `QuotaExceededError`, or the library is empty after a restart | Small thumbnails only, `navigator.storage.estimate()`, `persist()`, JSON export (03 §5) |
| 12 | **Webcam permission prompt ignored**: MDN: the `getUserMedia` promise may "neither resolve nor reject" | "Starting camera…" forever | Timeout + "Allow camera access in the address bar" hint. Handle `NotAllowedError`, `NotFoundError`, `NotReadableError` |
| 13 | **Stale service worker** (only if one is ever added) | Old version keeps loading after a deploy | Versioned caches. DevTools → Application → Service workers → Unregister / Update on reload / Bypass for network |

Design rule: **every async wait in the UI gets a timeout and a visible error state.** Nothing should spin forever.

## 2. Chrome DevTools: how a user inspects and fixes it

### 2.1 Open the Application panel (*Application panel overview*)

1. Open DevTools (F12, or Ctrl+Shift+I on Windows/Linux, Cmd+Option+I on macOS).
2. Open the Command menu with **Ctrl+Shift+P** (Windows/Linux/ChromeOS) or **Cmd+Shift+P** (macOS),
   start typing `application`, select **Show Application**, and press **Enter**.
   Alternatives: the **More panels** (») menu → **Application**, or ⋮ **More options → More tools → Application**.

The Application panel has these sections:
- **Application**: Manifest, Service workers, and **Storage**. Per Chrome docs, "The Storage tab contains a pie chart
  showing the distribution of memory used by cache storage, IndexedDB, and service workers. You can also
  **clear site data** and **simulate a custom storage quota**."
- **Storage**: Local/Session storage, **IndexedDB** ("contains databases and lets you inspect object stores"),
  Cookies, Cache storage, and more.

### 2.2 View the palette library (*View and change IndexedDB data*)

1. **Application** panel → expand **IndexedDB**. Each entry is `database-name - origin`, e.g.
   `palette-extractor - https://<site>.netlify.app`.
2. Click the database to see its **origin and version number**. A version that doesn't match what the app
   expects explains `blocked` and `VersionError` problems.
3. Click an object store (`palettes`, `settings`, `history`, `thumbnails`) to see key-value pairs.
   **Total entries** is the count. **Key generator value** (shown only for `autoIncrement` stores, e.g.
   `history`) is the next key.
4. Click a cell in the **Value** column to expand it.
5. Click an index (e.g. `createdAt`) to view the store sorted by that index.
6. **Data does not update in real time.** Click **Refresh** in the store view, or **Refresh database** in the DB view.

Limitation: values **can't be edited** in the panel. To change data, run JS in the Console or a **Snippet**
(Sources → Snippets), e.g. open the DB and `put` a corrected record.

### 2.3 Delete data, from smallest to largest reset

| Goal | Steps |
|---|---|
| Delete one palette | View the `palettes` store → click the row (highlighted blue) → press **Delete** or click **Delete Selected** |
| Empty a store (e.g. clear history) | View the store → click **Clear object store** |
| Delete the whole library DB (fixes a corrupt or blocked schema) | View the `palette-extractor` database → click **Delete database** |
| **Reset everything for the site** (IndexedDB, cache storage, service workers…) | Application → **Storage** → make sure **IndexedDB** (and Cache storage) are checked → click **Clear site data** |

After deleting, **close other tabs of the app and reload**. An open tab can hold a connection that blocks
deletion or re-creation, which is the same mechanism as failure #8.

User-facing note: **Clear site data permanently deletes the saved palettes.** Export first if possible.

### 2.4 Fixing a blocked database upgrade (failure #8) without losing data

1. Close every other tab or window of the app (the open connections are what block the upgrade).
2. Reload the remaining tab.
3. If it is still stuck: DevTools → Application → IndexedDB → check the DB **version** → if needed,
   **Delete database** (data loss) or **Clear site data**.

### 2.5 Hung worker or memory problems (failures #4–#7)

- **Chrome Task Manager**: press **Shift+Esc** (or Chrome menu → More tools → Task manager). Per Chrome docs it
  is "a real-time monitor that tells you how much memory a page is using". Enable the JavaScript memory
  column. A dedicated worker may appear as its own row. Memory that climbs after every extraction means
  a leak. **End process** kills a frozen tab.
- **DevTools → Performance**: enable the **Memory** checkbox and record a few extractions. A rising
  baseline means a leak.
- **DevTools → Memory → Heap snapshot**: take a snapshot, run a few extractions, take another, and use
  the **Comparison** view. Wasm memory appears as one large `ArrayBuffer` / `WebAssembly.Memory`
  that only grows. Our leak is in **un-deleted `cv.Mat`s**, so fix it in code (finally/delete).
- **Console**: worker errors surface through `worker.onerror`. Choose the worker's context in the Console's
  context drop-down to inspect `cv` inside it (e.g. `cv.getBuildInformation()`).
- A **reload** always recovers a hung worker, because it destroys the worker and its whole Wasm heap.
  IndexedDB data is unaffected.

### 2.6 Testing quota handling

Application → **Storage** → **Simulate custom storage quota** (e.g. 1 MB) → save palettes until
`QuotaExceededError` → confirm the app shows the "storage full" message. Uncheck the box afterwards.

## 3. Built-in "Repair" screen (recommended feature)

Give users an in-app escape hatch, so they don't need DevTools:
- **Restart engine**: `worker.terminate()` + respawn.
- **Export library (JSON)**.
- **Reset library**: `db.close(); indexedDB.deleteDatabase('palette-extractor')`. Handle its own `onblocked`
  by asking the user to close other tabs.
- **Storage info**: `navigator.storage.estimate()`, `navigator.storage.persisted()`, DB version, opencv version.

## 4. Failures reproduced by the end-to-end suite (wave 3, real Chromium, real CSP)

Every row below is driven by a spec in `tests/e2e/` against `tests/server.mjs` (serves `public/` and applies `public/_headers`). Evidence is what the
test asserts (UI state attribute, copy, console, IndexedDB), so a regression shows up as a red test.

| Failure | How the test provokes it | What the app does (asserted) | Spec |
|---|---|---|---|
| Worker hangs during k-means | Route-intercept `/worker/extract-palette.js` and append `self.extractPalette = () => { while (true) {} }` | After 20 s (`extractMs` at 200 px) `#view-result[data-state=extract-timeout]`, copy "This took too long...", Try again + Settings; client terminates and respawns the worker (measured 19.5 s) | `states.spec.cjs` |
| Engine throws | Same route, `extractPalette` throws `KMEANS_FAILED` | `data-state=extract-error`, Try again + Choose another photo | `states.spec.cjs` |
| opencv.js 404 (the "catch-all returns HTML" case) | `context.route('**/opencv.js', 404)` | `#banner-engine[data-state=engine-failed]` within the 30 s limit (fast: `cv-error` arrives at once), no spinner; Try again recovers once the file is back | `states.spec.cjs` |
| Another tab upgrades the DB (failure #8) | Tab B opens `palette-extractor` at v2 | Tab A closes its connection on `versionchange`: `#banner-db[data-state=db-outdated]`, Save `aria-disabled`, Reload leads to `db-version-error` (v1 app vs v2 DB). No hang | `multitab.spec.cjs` |
| Upgrade blocked by an old tab | Tab B holds v1 without a `versionchange` handler; tab A's `indexedDB.open` is rewritten to v2 (test only) | `db-blocked` banner, extraction still works, banner clears and Save enables when B closes | `multitab.spec.cjs` |
| Reset library blocked | Tab B holds a connection, then Repair > Reset > Delete | "Close other tabs of this app, then try again." after 10 s, button becomes Try again, Cancel stays enabled; works after B closes | `multitab.spec.cjs` |
| Storage full | CDP `Storage.overrideQuotaForOrigin` 1 MiB, fill the origin from a second DB with shrinking chunks until `QuotaExceededError`, then Save | `#save-message` "Storage is full..." with Export and Open library; `#status-urgent` announces it; saving works again after the override is removed | `quota.spec.cjs` |
| Camera denied / absent / busy / never answered | Stub `getUserMedia` to reject `NotAllowedError` / `NotFoundError` / `NotReadableError` or never settle | `camera-denied` / `camera-none` / `camera-busy` text states; `camera-no-answer` after 15 s; tracks stopped after capture, Cancel and leaving the route | `webcam.spec.cjs` |
| Heap growth | 50 "Update palette" clicks, read Repair > Technical details "Engine memory" | `heapBytes` stays 134217728 (128 MiB) before and after; about 110 ms per UI round trip | `leak.spec.cjs` |

Lessons from writing these (not app bugs, but they cost time):
- **`estimate()` ignores the CDP quota override**, but writes obey it. The filler must shrink its chunk size: after a 64 KiB write is refused, a 5 KiB thumbnail transaction can still fit, so a first-refusal-only fill gives a false "save works".
- **The page CSP blocks `page.addStyleTag`** (`style-src 'self'`). That is the CSP working. Specs that must inject CSS use `bypassCSP: true` (contrast specs only).
- **Axe samples colors mid-animation.** A sheet that is still fading in reads as 4.2:1 even though the settled value passes. Wait for `document.getAnimations()` to finish before scanning.
- **Press-Enter-after-Escape races focus return.** `dialog.close` restores focus to the opener asynchronously. Wait for `toBeFocused()` on the opener before moving on, or the next keypress hits the wrong control.
- **`page.waitForEvent('filechooser')` must be registered before the key press that opens it**, or Playwright may not have interception on and the chooser is never reported (2 of 8 runs).
- **A fixed port shared by parallel agents** is the most likely cause of the intermittent `page.goto` failure seen in `engine.spec.cjs`. 150 `goto('/samples/README.md')` calls against `http-server` (:8080) and against `tests/server.mjs` (:8090), six in parallel, gave 0 errors; 88 engine/storage tests x4 against :8080 also passed. A second run's `webServer` shutdown, or a manual `http-server` stopped by another agent, makes the next navigation fail with `net::ERR_CONNECTION_REFUSED`. *Unverified* (the original error text was not captured): the mitigation is one port per run (`TEST_PORT=...`) and `reuseExistingServer`. If it recurs, keep the first line of the error: `ERR_CONNECTION_REFUSED` means the server went away, `Download is starting` would mean the markdown blank page was treated as a download.
- **A 12 MP photo costs the main thread about 130-200 ms in one task** (measured with `long-animation-frame`: a single `Promise.resolve` continuation after decode, i.e. downscale + thumbnail on the main thread). It is under the 200 ms budget serially and over it about 1 run in 8 with four parallel workers (262 ms seen). Photos that are already small (the sample photos, 200 px fixture) are far below it (no task > 50 ms).

## 5. How to recover (user steps, same order as the in-app Repair sheet)

Work down the list and stop when it works. Nothing here needs DevTools until step 7.

1. **Wait a moment.** The first start downloads about 11 MB. After 30 seconds the app says if the color engine did not start.
2. **Try again.** Use the Try again button, or Repair > Restart engine. Saved palettes are not touched.
3. **Reload the page.** This always clears a stuck engine (a reload destroys the worker and its Wasm heap). The library stays.
4. **Close other tabs of this app, then reload.** An old tab can block an update ("Close other tabs of this app to finish updating") or a reset.
5. **Export your library** (Repair > Export library). The file is `palette-library-YYYY-MM-DD.json`. Preview pictures are not included.
6. **Reset the library** (Repair > Reset library). This deletes every saved palette in this browser.
7. **Still stuck, Chrome only:** F12 > Application > Storage > tick IndexedDB > Clear site data. Same effect as step 6, so export first.

| What you see | Do this |
|---|---|
| "The color engine didn't start" | Try again; check you are online; reload |
| "This took too long" | Try again with fewer colors or a smaller photo size (Settings > Photo size) |
| "This app was updated in another tab. Reload to keep working." | Reload |
| "A newer version of this app is available. Reload to get it." | Reload (a cached old copy is opening a newer library) |
| "Storage is full..." | Export, delete old palettes, save again |
| "Camera access is off..." | Allow the camera in the address bar or site settings, or choose a photo instead |

## 6. Running the suite

```bash
npm test                              # unit (node --test) + e2e (Playwright, tests/server.mjs on :8090 with public/_headers applied)
npx playwright test --trace off       # e2e only; two projects: chromium and webcam (fake camera flags)
TEST_PORT=8081 npx playwright test    # another port, when :8090 is taken
node tests/server.mjs 8090            # the test server alone (manual checks under the real CSP)
npx http-server public -p 8080        # manual runs without headers still work
```
A failing test: rerun that one spec with `--trace on`, and attach the console log, the DB version (Application > IndexedDB) and the failing assertion.

## Sources

- Chrome DevTools: *View and change IndexedDB data* (`/docs/devtools/storage/indexeddb`),
  *Application panel overview* (`/docs/devtools/application`), *View cache data* (`/docs/devtools/storage/cache`:
  Application > Storage > Clear site data), *Debug Progressive Web Apps* (Service workers: Update on reload,
  Bypass for network, Unregister, Clear storage), *Fix memory problems* (Task Manager, Performance memory,
  heap snapshots), *Record heap snapshots* (Comparison view).
- MDN: *Using IndexedDB* (version changes with other tabs open), `blocked` and `versionchange` events,
  `WebAssembly.Memory.grow()`, `getUserMedia()`, *Using Web Workers* (`terminate`, `onerror`).
- OpenCV 4.13.0: *Using OpenCV.js* (delete), `modules/js/CMakeLists.txt` (memory flags), hosted `opencv.js` (`Module.then`).
