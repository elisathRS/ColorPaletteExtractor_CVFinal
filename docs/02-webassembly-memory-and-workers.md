# 02 · WebAssembly, `cv.Mat` memory, and Web Workers

> Scope: why OpenCV.js is fast, why every `cv.Mat` must be `delete()`d, and how to run the heavy
> work in a Web Worker so the page never freezes.

## 1. Why WebAssembly makes OpenCV.js fast

From webassembly.org and MDN:

- "WebAssembly (abbreviated Wasm) is a **binary instruction format for a stack-based virtual
  machine**", designed as "a portable compilation target for programming languages".
- "The Wasm stack machine is designed to be encoded in a **size- and load-time-efficient binary
  format**. WebAssembly aims to execute at **native speed** by taking advantage of common hardware
  capabilities."
- "WebAssembly describes a memory-safe, **sandboxed** execution environment … When embedded in
  the web, WebAssembly will enforce the **same-origin and permissions security policies** of the browser."
- MDN: Wasm "brings near-native performance to the web. It serves as a compilation target for
  languages like C/C++ … WebAssembly is designed to complement and run alongside JavaScript."
- Key concepts (MDN *Concepts*), reflected 1:1 in the JS API:
  - **Module**: "a WebAssembly binary that has been compiled by the browser into executable
    machine code". It is stateless and can be shared with workers via `postMessage()`.
  - **Memory**: "a growable buffer that contains the linear array of bytes read and written by
    WebAssembly's low-level memory access instructions."
  - **Table**: references such as function pointers. **Instance**: a Module plus its state.

What this means for us: OpenCV's C++ (k-means, color conversion, resize) was compiled ahead of
time by Emscripten into Wasm. The browser compiles that binary to machine code, and the inner loops
over pixels run as typed, compiled code. A JS loop would be dynamically typed and JIT-dependent.
The JS layer (embind) is a thin wrapper that marshals arguments.

Loading notes:
- `WebAssembly.instantiateStreaming(fetch(url))` compiles while downloading. MDN: "If the response
  has an incorrect MIME type (instead of `application/wasm`), the promise rejects with a TypeError."
  → relevant only if we serve a **separate** `.wasm` file (non-single-file build).
- The hosted 4.13.0 `opencv.js` embeds the wasm as base64 (`SINGLE_FILE=1`). It decodes about
  8 MB of wasm from a ~10.7 MB base64 string at startup, which costs some extra parse time and
  memory compared with streaming. The browser compiles it **once per realm**, so the main thread
  and the worker would each pay that cost. **Load OpenCV in the worker only.**

## 2. Wasm linear memory and why `cv.Mat` must be deleted

### 2.1 The memory model

- MDN: "The `WebAssembly.Memory` object is a resizable `ArrayBuffer` or `SharedArrayBuffer` that
  holds raw bytes of memory accessed by a WebAssembly.Instance."
- `Memory.prototype.grow()` "increases the size of the memory instance by a specified number of
  WebAssembly pages (each one is **64KiB** in size). **Detaches the previous buffer.**"
- OpenCV.js link flags at tag 4.13.0 (`modules/js/CMakeLists.txt`):
  `-s TOTAL_MEMORY=128MB -s WASM_MEM_MAX=1GB -s ALLOW_MEMORY_GROWTH=1`, `MODULARIZE=1`,
  `EXPORT_NAME='cv'`. The heap starts at 128 MB and can grow to a **1 GB ceiling**.

### 2.2 Why `delete()` is mandatory

- *Using OpenCV.js*: "You have to call delete method of cv.Mat to free memory allocated in
  **Emscripten's heap**." The *Basic Operations* tutorial repeats it for `cv.Mat`, `cv.MatVector`
  and any Mat obtained from a MatVector (`matVec.get(0)`).
- A `cv.Mat` in JS is a small handle object. The pixels live in the Wasm linear memory and are
  allocated by C++ `malloc`. **The JS garbage collector does not know about that memory**, so
  dropping the JS reference frees nothing. Every leaked Mat permanently shrinks the 1 GB budget.
  A 12 MP RGBA photo is ≈ 48 MB; its RGB and float32 copies are ≈ 36 MB and ≈ 144 MB. A few leaked
  runs exhaust the heap and you get an abort ("Cannot enlarge memory", "Out of memory")
  or a worker that stops responding.
- Things that need `delete()`: `cv.Mat` (including results of `clone` and `roi`),
  `cv.MatVector`, and Mats from `MatVector.get()`. `cv.Size`, `cv.Scalar`, `cv.Point` and the JS
  `cv.TermCriteria` are plain value objects.
- 4.13.0 adds `cv.Mat.prototype[Symbol.dispose] = cv.Mat.prototype.delete` when the JS engine
  supports `Symbol.dispose`. So `using m = new cv.Mat()` works where the `using` declaration
  syntax is supported. **Don't rely on it**; use `try { … } finally { m.delete() }` (pattern in
  [01](01-opencvjs-api-and-loading.md) §5).

### 2.3 Stale views after heap growth

`mat.data`, `mat.data32F` and similar are typed-array **views into the Wasm heap**. When the heap
grows, the old `ArrayBuffer` is detached (MDN above). A view you saved earlier then reads as
empty or throws. Rules:
- Read `mat.data*` **right after** the call that produced it, and copy what you need
  (`Array.from(...)` or `.slice()`) before calling OpenCV again.
- Never send a heap view across `postMessage` with its buffer in the transfer list. That would try
  to transfer (detach) the whole Wasm heap. Copy first: `new Float32Array(centers.data32F)`.

### 2.4 Detecting leaks

- Wrap every allocation in a tracker (`track(m)`) and delete in `finally`.
- In dev builds, after each job, compare `cv.HEAP8?.length` (or `performance.memory` in Chrome)
  across 20 runs. It should plateau, not climb.
- Chrome: Task Manager (Shift+Esc) shows the page's memory. DevTools → Memory → heap snapshots
  show the JS side. **Wasm heap growth appears as a growing ArrayBuffer**, not as many small JS
  objects (see [05](05-troubleshooting-hangs-devtools.md)).

## 3. Web Workers: keep the UI thread free

### 3.1 Facts from MDN *Using Web Workers*

- Workers run script on a background thread. "You can't directly manipulate the DOM from inside a
  worker", but many APIs are available, "including WebSockets, and data storage mechanisms like
  **IndexedDB**".
- Messages: `worker.postMessage(data)` and `onmessage`. "The data is **copied** rather than shared"
  (structured clone), unless you **transfer** it.
- `importScripts()` in classic workers: "The browser loads each listed script and executes it
  … If the script can't be loaded, `NETWORK_ERROR` is thrown". Loading is synchronous and scripts
  execute in the order given.
- `myWorker.terminate()`: "The worker thread is **killed immediately**." This is the escape hatch
  for a hung k-means. It also frees the worker's entire Wasm heap.
- Errors: "When a runtime error occurs in the worker, its `onerror` event handler is called. It
  receives an event named `error` which implements the `ErrorEvent` interface."
- Sub-workers and worker scripts must be **same-origin**.

### 3.2 Transferable objects (MDN)

- "Transferable objects are transferred from one context to another with a **zero-copy**
  operation … Following a transfer, the original object is no longer usable."
- Transferable types include `ArrayBuffer`, `ImageBitmap`, `OffscreenCanvas`, `MessagePort`,
  `VideoFrame`, `ReadableStream`, and others.

### 3.3 Architecture for this app

```
main thread (UI)                                  cv.worker.js (classic worker)
────────────────                                  ───────────────────────────────────────────────────────────
file input / webcam frame                         self.Module = { onRuntimeInitialized, onAbort }      // BEFORE importScripts
  → createImageBitmap(file)                       importScripts(opencv.js, worker/protocol.js,
  → downscale to ≤ maxSide (canvas)                             worker/color-convert.js, worker/extract-palette.js)
  → ImageData                                     runtime + scripts + checks OK → {v:1, type:'cv-ready', opencv, loadMs}
CvClient.extract(imageData, params)               otherwise                     → {v:1, type:'cv-error', message}
  postMessage({v:1, type:'extract', id, width, height, buffer,
              params:{k, colorSpace, attempts, alphaThreshold}},
              [imageData.data.buffer])  ─────────▶  onmessage: validate envelope, w*h ≤ 4096², byteLength = w*h*4
                                                    onStage = (s) => post {v:1, type:'progress', id, stage:s}
                                                    out = extractPalette(new Uint8ClampedArray(buffer), w, h,
                                                                         params, onStage)    // try/finally delete
  ◀──────────────────────────────────────────────  {v:1, type:'result', id, colors, compactness, sampled, ms}
render swatches, save to IndexedDB                  on throw: {v:1, type:'error', id, code, message}
                                                    code: BAD_INPUT | KMEANS_FAILED | NOT_READY | OOM (| PROTOCOL)
```

Implementation (Forge, wave 1): `public/cv.worker.js`, `public/js/compute/cv-client.js`, and the constants in
`public/js/compute/protocol.js` / `public/worker/protocol.js` (the text between the `// BEGIN PROTOCOL` and `// END PROTOCOL` markers is identical in both files; the wrappers differ:
`export const PROTOCOL` vs `self.PROTOCOL`).

**Worker (`cv.worker.js`)**
- Sets `self.Module = { onRuntimeInitialized, onAbort }` **before** `importScripts(opencv.js, worker/protocol.js,
  worker/color-convert.js, worker/extract-palette.js)`. `cv-ready` is posted only when the runtime is initialized **and** all
  scripts have loaded **and** `cv.Mat`/`cv.kmeans` exist, `TermCriteria_EPS`/`_MAX_ITER` are non-zero and `self.extractPalette` exists.
  Otherwise it posts `cv-error`. An `importScripts` failure, an init-time `abort()` and an unhandled rejection before ready all become `cv-error`.
  Right after `importScripts`, if `self.cv` is a function (MODULARIZE factory) or a `Promise`, it posts `cv-error`
  "unsupported opencv.js build shape" at once and never awaits it. (In 4.13.0 `self.cv` is the Module object, a non-Promise thenable.)
- Validates the envelope (`v`, `type`, `id`) → `PROTOCOL`. Answers `ping` even before ready (liveness). Before ready, `extract`/`info` → `NOT_READY`.
- `extract` with `width*height > 4096*4096` → `BAD_INPUT` before any Mat is allocated (same cap as `LIMITS.maxPixels` in the pipeline).
- Handlers are synchronous, so jobs are strictly one at a time. Progress: `received` (worker), `preprocessed`/`clustering` (pipeline), `done`.
- Copies `colors` into plain arrays before posting (no heap views). OOM (`.code === 'OOM'`, `abort(`, "Cannot enlarge memory", `bad_alloc`…)
  marks the runtime dead; every later job gets `OOM` until the client respawns it.
- `heapBytes` = `cv.HEAP8.length` (fallback `cv.HEAPU8.length`; both exposed on the Module in 4.13.0, `wasmMemory` is not exported).

**Client (`CvClient`)**
- One request on the wire at a time (FIFO). A request's timer starts when it is **sent**, so a `ping` queued behind a long
  extraction can't kill a healthy worker. Queued requests are bounded by the ready timeout or the in-flight watchdog.
- `ping` bypasses the ready gate: while `loading`/`restarting` it is sent ahead of queued `extract`/`info`. A pre-ready ping
  that times out rejects with `TIMEOUT` only (no respawn: `importScripts` can block the worker's event loop for seconds and the
  30 s ready timeout owns loading). After `cv-ready`, a ping timeout means terminate + respawn.
- Watchdog/crash/OOM after ready → `terminate()`, reject in-flight **and queued** requests with the cause code, respawn
  (status `restarting`). At most 3 automatic respawns per 60 s, then status `error` until `restart()`.
- Load failure (`LOAD_TIMEOUT`, `LOAD_FAILED`, `WORKER_CRASHED` before ready) → status `error`, **no automatic respawn**
  (no loop on a 404 or CSP block). The UI offers Retry = `restart()`.
- Replies from a terminated worker or with a non-pending `id` are dropped.

**Measured** (Chromium via Playwright, local server applying `public/_headers`, so the worker ran under its CSP; dev container, not a
laptop): `cv-ready` loadMs 450–570; 200×150 k=6 attempts=3 median 74 ms, max 211 ms; real photo 200×133 k=6: 38–52 ms;
`heapBytes` 134,217,728 at runs 1, 11, 21, 31, 41, 50 (flat); zero main-thread long tasks during 50 extractions; hung job → `TIMEOUT` at
1,501 ms with a 1,500 ms timeout → respawn → next job OK.

Guidelines:
- **One long-lived worker.** OpenCV init costs a lot (8 MB wasm), so keep it warm. Only
  `terminate()` and respawn on timeout or crash.
- **Decode and downscale on the main thread** with `createImageBitmap(file, { resizeWidth, resizeQuality:'high' })`
  or a canvas, or in the worker via `OffscreenCanvas`. Then transfer only a ~200–400 px
  `ImageData`. This keeps the transfer and the Wasm heap small. A 12 MP image never enters OpenCV.
- **In the worker use `cv.matFromImageData`**, not `cv.imread` (it references DOM classes; see 01 §4.1).
- **Serialize jobs** (one at a time). If the user picks a new photo, drop stale results by `id`.
- **The worker can write to IndexedDB itself**, but keeping all DB writes on the main thread
  (one connection, one `onversionchange` handler) is simpler. See [03](03-indexeddb-storage.md).
- `navigator.storage.persist()` is **not available in workers** (MDN). Call it from the page.
- **Threads/SIMD builds** (`--threads`, `--simd`) need `SharedArrayBuffer`. MDN: "To use shared
  memory your document must be in a secure context and **cross-origin isolated**" (check
  `crossOriginIsolated`). That requires `Cross-Origin-Opener-Policy: same-origin` +
  `Cross-Origin-Embedder-Policy: require-corp` headers. The hosted 4.13.0 build is
  `USE_PTHREADS=0`, so **we don't need COOP/COEP**. Leave them off unless we switch to a
  threaded build (they can break cross-origin images and embeds).

## Sources

- https://webassembly.org/
- MDN: WebAssembly (overview), *WebAssembly concepts*, *Loading and running WebAssembly code*,
  `WebAssembly.instantiateStreaming()`, `WebAssembly.Memory`, *Using Web Workers*,
  *Transferable objects*, `SharedArrayBuffer` (security requirements), `StorageManager.persist()`.
- OpenCV 4.13.0 *Using OpenCV.js*, *Basic Operations on Images*, `modules/js/CMakeLists.txt`, hosted `opencv.js`.
