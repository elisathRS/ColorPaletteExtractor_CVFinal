# 01 · OpenCV.js: functions, loading, and the k-means palette pipeline

> Scope: which OpenCV.js calls the Color Palette Extractor needs, how to load `opencv.js`
> and know when it is ready, and the exact data shapes `cv.kmeans` expects.
> Target version: **OpenCV 4.13.0** (`https://docs.opencv.org/4.13.0/opencv.js`).

## 1. What OpenCV.js is

- OpenCV.js is "a JavaScript binding for selected subset of OpenCV functions for the web
  platform". It is compiled from C++ with **Emscripten** to **WebAssembly** (or asm.js).
  *(js_intro tutorial)*
- Only modules on the build's whitelist (`platforms/js/opencv_js.config.py`) are exposed.
  `kmeans` is in the `core` whitelist. `cvtColor` and `resize` are in the `imgproc` whitelist.
- **Verified in the real 4.13.0 binary.** I read the `getBuildInformation()` text embedded in the
  hosted file (strings in the decoded wasm):
  - `Version control: 4.13.0`. `To be built: calib3d core dnn features2d flann imgproc js objdetect photo video`.
  - `Disabled: highgui imgcodecs ml stitching videoio world`. **imgcodecs is disabled.** You can't
    decode JPEG/PNG bytes with OpenCV. Let the browser decode them (an `<img>`, `createImageBitmap`
    or a canvas), then hand OpenCV the RGBA pixels.
  - `-s SINGLE_FILE=1 -s USE_PTHREADS=0`, `Parallel framework: none`, empty `Baseline` (no WASM
    SIMD). The hosted build is **single-threaded and has no SIMD**. Speed comes from reducing the
    pixel count (see section 6), not from threads.
  - Exported names found in the binary: `kmeans`, `cvtColor`, `resize`, `KMEANS_PP_CENTERS`,
    `KMEANS_RANDOM_CENTERS`, `KMEANS_USE_INITIAL_LABELS`, `TermCriteria`, `TermCriteria_EPS`,
    `TermCriteria_MAX_ITER`, `TermCriteria_COUNT`, `COLOR_RGBA2RGB`, `COLOR_RGB2Lab`,
    `COLOR_Lab2RGB`, `COLOR_RGB2HSV`, `COLOR_RGBA2GRAY`, `CV_8UC3`, `CV_8UC4`, `CV_32F`,
    `CV_32S`, `INTER_AREA`, `INTER_LINEAR`.

> ⚠️ **`cv.TERM_CRITERIA_EPS` / `cv.TERM_CRITERIA_COUNT` do not appear in the 4.13.0 binary.**
> The meanShift tutorial uses them, but a string search of the hosted `opencv.js` and its
> decoded wasm found no `TERM_CRITERIA` names. `undefined | undefined` is `0`, so k-means would
> silently get an invalid criteria type. **Use `cv.TermCriteria_EPS + cv.TermCriteria_MAX_ITER`**
> and assert the value is non-zero at startup.

## 2. Getting opencv.js

From *Using OpenCV.js* (4.13.0): download the prebuilt script from
`https://docs.opencv.org/{VERSION}/opencv.js`, get it from `opencv-{VERSION}-docs.zip` in a GitHub
release, or build it yourself (`emcmake python ./opencv/platforms/js/build_js.py build_js`).

Facts about the hosted 4.13.0 file (measured 2026-12-04):

| Property | Value |
|---|---|
| Raw size | **10,964,323 bytes (~10.5 MiB)** |
| Of which base64-encoded wasm | 10,738,504 chars → **8,053,876 bytes** of real wasm (`\0asm` magic) |
| JS glue outside the base64 | ~226 KB |
| gzip -9 size | ~3.54 MB (base64 compresses well) |
| Upstream `Content-Type` | `application/javascript` (served brotli-compressed by docs.opencv.org) |

Because of `SINGLE_FILE=1` there is **no separate `.wasm` file to serve**. The wasm is inside the
`.js` as a `data:application/octet-stream;base64,…` URI. Building with `--disable_single_file`
emits a separate `opencv_js.wasm` ("will reduce total size") and then MIME types matter
(see [04-netlify-deployment.md](04-netlify-deployment.md)).

**Self-host it.** Commit a pinned copy to the repository (e.g. `public/vendor/opencv-4.13.0/opencv.js`)
rather than hot-linking docs.opencv.org. Its HTML pages sit behind a Cloudflare bot challenge,
and you want a fixed version plus your own caching headers.

## 3. Loading and "is it ready?"

### 3.1 Official patterns (4.13.0 *Using OpenCV.js*)

```html
<!-- synchronous -->
<script src="opencv.js" type="text/javascript"></script>

<!-- asynchronous, with a callback -->
<script async src="opencv.js" onload="onOpenCvReady();" type="text/javascript"></script>
```

The tutorial's complete page defines a global `Module` **before** the script loads:

```js
var Module = {
  // https://emscripten.org/docs/api_reference/module.html#Module.onRuntimeInitialized
  onRuntimeInitialized() {
    document.getElementById('status').innerHTML = 'OpenCV.js is ready.';
  }
};
// then: <script async src="opencv.js"></script>
```

and unwraps `cv` defensively before use:

```js
imgElement.onload = async function() {
  cv = (cv instanceof Promise) ? await cv : cv;
  let mat = cv.imread(imgElement);
  cv.imshow('canvasOutput', mat);
  mat.delete();
};
```

The tutorials' own `utils.js` loader handles all three shapes a build can take:

```js
script.addEventListener('load', async () => {
  if (cv.getBuildInformation) { onloadCallback(); }          // already initialized
  else if (cv instanceof Promise) { cv = await cv; onloadCallback(); }   // newer builds
  else { cv['onRuntimeInitialized'] = () => { onloadCallback(); }; }      // older builds
});
```

### 3.2 What the hosted 4.13.0 file actually does (read from its source)

- A UMD wrapper sets `root.cv = factory()`. Its branches cover AMD, CommonJS, `window`, and
  **Web Worker (`typeof importScripts === 'function'`)**. So `importScripts('opencv.js')` in a
  *classic* worker defines `self.cv`.
- `factory()` ends with `if (typeof Module === 'undefined') Module = {}; return cv(Module);`.
  A pre-defined global `Module` is the one that gets initialized, which is why the
  `var Module = { onRuntimeInitialized }` pattern works.
- `cv(Module)` comes from an **old-style Emscripten MODULARIZE build**. It returns the Module object
  itself, **not a Promise**. The Module has a hand-written `then`:

  ```js
  Module["then"] = function(func){ if(calledRun){ func(Module) } else { /* chain onRuntimeInitialized */ } return Module };
  ```

  The OpenCV post-js then wraps `Module.onRuntimeInitialized`. It calls any earlier handler, then
  patches `cv.Mat.prototype.clone`. It also sets `cv.Mat.prototype[Symbol.dispose] = delete`
  when `Symbol.dispose` exists.

### 3.3 Rules that follow (important: these prevent a hard hang)

1. **Never `await cv`, `return cv` from an async function, or `resolve(cv)` with this build.**
   The Module is a *thenable* whose `then` hands back the same thenable. Promise resolution keeps
   adopting it, which risks an endless microtask loop that freezes the tab, a known Emscripten
   MODULARIZE pitfall. Resolve with `undefined` or a wrapper (`{ cv }`), never the Module itself.
   (`cv instanceof Promise` is `false` for this build, so the official guard is safe.)
2. **Don't overwrite `cv.onRuntimeInitialized` after the script has loaded.** That replaces
   OpenCV's own hook. Define `Module.onRuntimeInitialized` *before* loading, or call
   `cv.then(fn)`, which chains onto the existing hook. Don't return `cv` from `fn`.
3. Treat "ready" as `typeof cv.Mat === 'function'` (or `cv.getBuildInformation` exists).
4. Add a **load timeout** (e.g. 30 s) and an `error` listener on the script / `importScripts`
   so a failed or blocked download shows an error instead of a spinner forever.

Recommended worker bootstrap (classic worker):

```js
// cv.worker.js  (classic worker: new Worker('/cv.worker.js'))
self.Module = {
  onRuntimeInitialized() { self.postMessage({ type: 'cv-ready', build: cv.getBuildInformation().split('\n')[1] }); }
};
try {
  importScripts('/vendor/opencv-4.13.0/opencv.js');   // synchronous download + eval
} catch (e) {
  self.postMessage({ type: 'cv-error', message: String(e) }); // NETWORK_ERROR etc.
}
```

Module workers (`new Worker(url, { type: 'module' })`) cannot use `importScripts`, and this
UMD file is not an ES module, so **use a classic worker**.

## 4. The functions the app needs

### 4.1 Getting pixels into a `cv.Mat`

| Call | Notes |
|---|---|
| `cv.imread(imageSource)` | `imageSource` = canvas/img element or its id → **RGBA** `CV_8UC4` Mat. Main thread only: the 4.13.0 helper does `img instanceof HTMLImageElement`, which throws `ReferenceError` in a worker. It also sizes the canvas from `img.width/height` (the *rendered* size), not `naturalWidth`. |
| `cv.matFromImageData(imageData)` | Works anywhere: `new cv.Mat(h, w, cv.CV_8UC4)` + `mat.data.set(imageData.data)`. **Use this in the worker.** |
| `cv.matFromArray(rows, cols, type, array)` | From a JS array. |
| `new cv.VideoCapture(videoEl)` + `cap.read(mat)` | Webcam frames; `mat` must be `CV_8UC4` and the same size as the video. Main thread only (uses a hidden canvas). |
| `cv.imshow(canvasOrId, mat)` | Display. 8U shown as-is; 16U/32S ÷256; 32F ×255. |

> "Because canvas only support 8-bit RGBA image with continuous storage, the cv.Mat type is
> cv.CV_8UC4. It is different from native OpenCV because images returned and shown by the native
> imread and imshow have the channels stored in BGR order." → **In OpenCV.js the channel order is RGBA, not BGR.**

Webcam capture uses WebRTC (from the video tutorial):

```js
navigator.mediaDevices.getUserMedia({ video: true, audio: false })
  .then((stream) => { video.srcObject = stream; video.play(); })
  .catch((err) => console.log('An error occurred! ' + err));
```

`getUserMedia` needs a **secure context (HTTPS)**, which Netlify provides. It rejects with
`NotAllowedError`, `NotFoundError`, `NotReadableError` or `OverconstrainedError`, and per MDN
"it's possible for the returned promise to neither resolve nor reject" if the user ignores the
prompt. Show a timeout/hint. For a palette you need **one frame**: draw the `<video>` to a canvas,
`getImageData`, then stop the tracks (`stream.getTracks().forEach(t => t.stop())`).

### 4.2 Mat construction, types and pixel access (*Basic Operations*)

```js
new cv.Mat();                         new cv.Mat(rows, cols, type);
new cv.Mat(rows, cols, type, new cv.Scalar());
cv.Mat.zeros(rows, cols, type);       src.clone();      src.convertTo(dst, rtype, alpha = 1, beta = 0);
src.rows, src.cols, src.channels(), src.type(), src.isContinuous()
```

| Data property | Typed array | Mat type |
|---|---|---|
| `data` | `Uint8Array` | `CV_8U` |
| `data32S` | `Int32Array` | `CV_32S` (k-means **labels**) |
| `data32F` | `Float32Array` | `CV_32F` (k-means **samples** and **centers**) |
| `data64F` | `Float64Array` | `CV_64F` |

"Data manipulation is only valid for continuous Mat." `src.type()` "is very important while
debugging because a large number of errors in OpenCV.js code are caused by invalid data type."

### 4.3 `cv.cvtColor(src, dst, code, dstCn = 0)`

Codes the app needs: `cv.COLOR_RGBA2RGB` (drop alpha), `cv.COLOR_RGB2Lab` / `cv.COLOR_Lab2RGB`
(perceptual clustering), optionally `cv.COLOR_RGB2HSV` (sorting/naming), `cv.COLOR_RGBA2GRAY`.

**8-bit Lab scaling** (OpenCV `colors.markdown`): for 8-bit images OpenCV stores
`L ← L*255/100`, `a ← a + 128`, `b ← b + 128`. For 32-bit float images L, a, b are left as is
(0..100, ≈ −127..127). Pick one representation and convert back with the matching inverse.

### 4.4 `cv.resize(src, dst, dsize, fx = 0, fy = 0, interpolation)`

Use `cv.INTER_AREA` to shrink. Downscaling before k-means is the single biggest performance lever.

### 4.5 `cv.kmeans` (core, from `core.hpp` 4.13.0)

```cpp
double kmeans(InputArray data, int K, InputOutputArray bestLabels,
              TermCriteria criteria, int attempts, int flags, OutputArray centers = noArray());
```

- `data`: "An array of N-Dimensional points with **float** coordinates is needed", e.g.
  `Mat points(count, 3, CV_32F)`. → build **N rows × 3 cols, `CV_32F`**. Note: **`Mat.reshape` is not exposed in OpenCV.js 4.13.0** (verified by running), so use `new cv.Mat(N, 3, cv.CV_32F)` + `data32F.set(rgb.data)`.
- `K`: number of clusters (palette size, e.g. 5–8).
- `bestLabels`: output `CV_32S`, N×1, 0-based cluster index per sample.
- `criteria`: stop after `maxCount` iterations and/or when every center moves < `epsilon`.
- `attempts`: runs k-means this many times with different initial labellings and keeps the most compact.
- `flags`: `KMEANS_RANDOM_CENTERS = 0`, `KMEANS_USE_INITIAL_LABELS = 1`, `KMEANS_PP_CENTERS = 2` (k-means++).
- `centers`: output K×3 `CV_32F`, one row per cluster.
- returns **compactness** `Σ‖samplesᵢ − centers_labelsᵢ‖²` (lower = tighter).

JS `TermCriteria` (defined in the 4.13.0 helpers): `new cv.TermCriteria(type, maxCount, epsilon)`.

## 5. Reference pipeline (runs inside the worker)

```js
// input: ImageData (RGBA) transferred from the main thread; k; options
function extractPalette(imageData, k = 6, { maxSide = 200, useLab = true, attempts = 3 } = {}) {
  const mats = [];                                   // everything we allocate → deleted in finally
  const track = (m) => (mats.push(m), m);
  try {
    const rgba = track(cv.matFromImageData(imageData));                // CV_8UC4
    // 1) downscale (keeps k-means fast and memory small)
    const s = Math.min(1, maxSide / Math.max(rgba.cols, rgba.rows));
    const small = track(new cv.Mat());
    cv.resize(rgba, small, new cv.Size(Math.max(1, Math.round(rgba.cols * s)),
                                       Math.max(1, Math.round(rgba.rows * s))), 0, 0, cv.INTER_AREA);
    // 2) drop alpha  (optionally: first skip pixels with alpha < 128, i.e. transparent PNG areas)
    const rgb = track(new cv.Mat());
    cv.cvtColor(small, rgb, cv.COLOR_RGBA2RGB);
    // 3) optional perceptual space
    let space = rgb;
    if (useLab) { space = track(new cv.Mat()); cv.cvtColor(rgb, space, cv.COLOR_RGB2Lab); } // 8-bit Lab
    // 4) N x 3 float samples
    // (no Mat.reshape in OpenCV.js 4.13.0) build N x 3 CV_32F directly from the continuous 8-bit data
    const samples = track(new cv.Mat(space.rows * space.cols, 3, cv.CV_32F));
    samples.data32F.set(space.data);
    // 5) k-means
    const labels = track(new cv.Mat()), centers = track(new cv.Mat());
    const type = cv.TermCriteria_EPS + cv.TermCriteria_MAX_ITER;
    if (!type) throw new Error('TermCriteria constants missing in this opencv.js build');
    const criteria = new cv.TermCriteria(type, 20, 1.0);
    const compactness = cv.kmeans(samples, k, labels, criteria, attempts, cv.KMEANS_PP_CENTERS, centers);
    // 6) read results BEFORE deleting; copy out of the wasm heap
    const counts = new Array(k).fill(0);
    for (const l of labels.data32S) counts[l]++;
    const c = Array.from(centers.data32F);           // k*3 floats (copy)
    const colors = [];
    for (let i = 0; i < k; i++) {
      let [x, y, z] = c.slice(i * 3, i * 3 + 3);
      let rgbTriplet = useLab ? lab8ToRgb(x, y, z) : [x, y, z]; // convert center back (see note)
      colors.push({ rgb: rgbTriplet.map(v => Math.max(0, Math.min(255, Math.round(v)))),
                    share: counts[i] / labels.rows });
    }
    colors.sort((a, b) => b.share - a.share);       // dominant first
    return { colors, compactness, sampled: labels.rows };
  } finally {
    for (const m of mats) if (!m.isDeleted()) m.delete();
  }
}
```

Notes:
- Verified end to end in `knowledge/opencvjs-expert/examples/02-dominant-colors-worker` (real opencv.js 4.13.0 in Chromium).
- `lab8ToRgb`: build a 1×1 `CV_8UC3` Mat with the rounded center, `cvtColor(..., COLOR_Lab2RGB)`,
  read `data`, delete. Or keep samples in float Lab (`CV_32F` + `COLOR_RGB2Lab` on a float RGB image
  scaled to 0..1) and invert that. Both are valid; **be consistent**.
- HEX: `'#' + [r,g,b].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase()`.
- Clustering in **Lab** groups colors the way people perceive them. RGB is simpler and also
  acceptable. Offer it as a setting (`colorSpace: 'lab' | 'rgb'`) and store it with the palette.
- k-means has a random start. For reproducible results, use more `attempts`, or pass
  `KMEANS_USE_INITIAL_LABELS` with deterministic labels.

### 5.1 Shipped pipeline: `public/worker/extract-palette.js` + `color-convert.js` (2026-12-04)

The app's implementation of §5. Contract: `docs/handoff-log.md` row 4. Both files are classic scripts that `cv.worker.js`
loads with `importScripts` after opencv.js. They define `self.extractPalette`, `self.lab8ToRgb`, `self.rgbToHex` (and the helper `self.clamp255`).

```
extractPalette(rgba: Uint8ClampedArray, width, height, { k=6, colorSpace='lab', attempts=3, alphaThreshold=128 }, onStage?)
  -> { colors: [{ rgb:[r,g,b], hex:'#RRGGBB', share }], compactness, sampled }   // share desc, ties by hex; plain arrays
  throws Error{ code: 'BAD_INPUT' | 'KMEANS_FAILED' | 'OOM' | 'NOT_READY', message }
```

| Step | What the code does | Why |
|---|---|---|
| Validate | Integer `width`/`height` > 0, `width*height ≤ 4096*4096` (checked **before any Mat allocation**; a 4096² RGBA Mat is already 64 MB of the 128 MB initial heap), `rgba.length === w*h*4`, byte-sized view (an `ArrayBuffer` is also accepted). `k`, `attempts`, `alphaThreshold` must be finite numbers if given, and are rounded then clamped to 2–12 / 1–5 / 0–255. `colorSpace` ∈ `lab`, `rgb`. Otherwise `BAD_INPUT`. | 00 §5.3 error codes, §7 clamps |
| Load | `cv.matFromImageData({ data, width, height })`. It only reads those three fields, so no `ImageData` is needed. | RGBA, never `imread` |
| Guard | If the long side is > 400: `cv.resize(..., INTER_AREA)` to a 400 px long side. This is a safety net only: the main thread already downscales on a canvas (`js/image/prepare.js`, default `maxSide` 200), so this resize rarely runs. See the alpha-edge note below. | 05-resizing |
| Alpha | Builds a JS mask of the pixels with alpha ≥ `alphaThreshold`. If none are left, `BAD_INPUT`. | color-science skill |
| Color space | `COLOR_RGBA2RGB`. For `lab`: `convertTo(CV_32FC3, 1/255)` → `COLOR_RGB2Lab` gives **float** Lab (L 0..100, a/b ≈ ±127). | see below |
| Samples | `new cv.Mat(n, 3, CV_32F)` + `data32F.set(...)` (packed in JS when some pixels were dropped). | no `Mat.reshape` |
| k-means | `kEff = min(k, n)`. `cv.kmeans(samples, kEff, labels, TermCriteria(EPS+MAX_ITER = 3, 20, 1.0), attempts, KMEANS_PP_CENTERS, centers)`. | 06-kmeans |
| Read out | `labels.data32S.slice()` and `Array.from(centers.data32F)` right after kmeans. Empty clusters are dropped. Lab centers → `lab8ToRgb(L*255/100, a+128, b+128)`. RGB centers are rounded and clamped. Centers whose **HEX is identical after rounding** are merged (shares summed), then sorted by share desc, ties by hex. | stale views; Alex/Atlas decision |
| Cleanup | Every Mat is tracked and deleted in `finally`. Each `delete` is in its own try, so a failing delete never hides the original error. | wasm-memory skill |

**Why float Lab, not 8-bit Lab, for clustering.** 8-bit Lab stores `L*255/100` but `a+128`, `b+128`. Euclidean distance in
8-bit Lab therefore weighs lightness **2.55×** more than a/b, which isn't perceptual. It also quantizes: OpenCV's own 8U
RGB→Lab→RGB round trip is off by up to **6** per channel on saturated colors (measured with the test below). Float Lab is true CIE Lab,
so compactness is in ΔE76² units, the same metric as the color-science near-duplicate rule. `lab8ToRgb` keeps the contract's 8-bit-scaled
signature but converts through `CV_32FC3` → `COLOR_Lab2RGB`. On integer input it matches OpenCV's 8U `Lab2RGB` within ±1, and fractional input is not rounded twice.
Both of its Mats are allocated inside `try` and deleted null-guarded in `finally`, so a throw on the second allocation can't leak the first.

**INTER_AREA on straight RGBA darkens alpha edges.** `cv.resize` averages R, G, B and A independently. `ImageData` is straight
(non-premultiplied) alpha, and transparent pixels usually carry RGB = 0. A boundary pixel that averages an opaque color with a
transparent black neighbor gets a darker RGB, and if its averaged alpha is still ≥ `alphaThreshold` it is clustered with that dark tint.
*Inferred from the INTER_AREA definition, not measured on a fixture.* Impact is small because only the 1-px ring at alpha edges is affected,
and the worker resize rarely runs: the main thread downscales on a canvas first, and canvas `drawImage` filters in premultiplied space,
so it does not darken. To verify: resize a half-transparent fixture in the worker vs on a canvas and compare the edge pixels.

**Verified by running (Node 22, official 4.13.0 build, `tests/unit/extract-palette.node.test.cjs`, 47 checks):**
- OpenCV C++ exceptions arrive as a **number** (a pointer). `cv.exceptionFromPtr(n).msg` gives `"OpenCV(4.13.0) …: error: (-15:Bad number of channels) …"`.
  These are mapped to `KMEANS_FAILED`. `WebAssembly.RuntimeError` and messages matching `Cannot enlarge memory|Aborted(|bad_alloc|Insufficient memory`
  are mapped to `OOM` (the worker must be respawned).
- **`cv.kmeans` with K > N throws** `(-2) kmeans.cpp:251`, which is why `kEff = min(k, n)`.
- **A 1-row samples Mat is read as `cols` one-dimensional samples** (kmeans.cpp: `N = rows > 1 ? rows : cols`). With one usable pixel,
  the 1×3 Mat became 3 samples. The code skips k-means when `n === 1` and returns that pixel with `share: 1`.
- Each `mat.data32F` access returns a new view (`m.data32F !== m.data32F`). Views are read after the last allocation and before the next one.
- Known answer: 4 flat blocks, k=4 → exact colors (error 0) and shares 0.250 in both `lab` and `rgb`. A 40/30/20/10 split comes back in that order.
  An 800×600 input is downscaled to 400×300 (`sampled = 120000`).
- Input cap: 4097×4096 and 16,777,217×1 → `BAD_INPUT` ("image too large") with **zero** `matFromImageData` calls (spy). 4096×4096 passes the cap.
- Leak test: 50 runs on 400×300, alternating lab/rgb, plus failure paths. `HEAPU8.length` stays at 134,217,728. A probe `Mat` allocated before and
  after the runs lands at the **same address**. One leaked 200×150 Mat moves that address, so this check catches leaks far smaller than a heap growth step.
- Timing (Node, this container, varies run to run): 200×150, lab, k=6, attempts=3, median **22–37 ms**. 400×300, median **96–158 ms**. Browser numbers are Vera's to measure.

**Same-HEX merge (decided by Atlas on Alex's review, 2026-12-04).** When an image has fewer distinct colors than `k`, k-means++ returns
several centers for one flat color. Before the merge, 2 flat colors with k=6 gave up to 6 swatches with only 2 distinct HEX values (verified:
the new test fails on the old code). Now centers whose rounded HEX is identical are one swatch: 2 colors, k=6 → exactly 2 colors, shares 0.5/0.5,
in 10/10 runs for both `lab` and `rgb`. **Near-duplicates with different HEX are not merged** (4 colors 2 apart in R, k=4 → 4 HEX): the
color-science rule (ΔE76 < 3 → show a "try fewer colors" hint) still applies to them. So `colors.length` can be < `k`.

Run: `OPENCV_JS=/path/to/opencv.js node tests/unit/extract-palette.node.test.cjs` (prints `SKIP` and exits 0 if `OPENCV_JS` is unset).

## 6. Performance guidance for this build

- Single-threaded, no SIMD → cost ≈ O(N · K · iterations · attempts). A 12 MP phone photo is
  12 million samples. A 200 px long side is ≈ 30–40 k samples, which is plenty for a palette.
  Default `maxSide = 200`, allow up to ~400 in settings.
- Run in a **Web Worker** (see [02-webassembly-memory-and-workers.md](02-webassembly-memory-and-workers.md))
  so the UI stays responsive even when a call takes seconds.
- Optional pre-filter: skip near-transparent pixels. Optionally down-weight near-white/black
  backgrounds (a product decision; document it).

## Sources

- OpenCV.js 4.13.0 tutorials (doc sources at tag 4.13.0 in `opencv/opencv`, rendered at
  `docs.opencv.org/4.13.0`): *OpenCV.js Tutorials* root (`d5/d10/tutorial_js_root.html`), *Using OpenCV.js*
  (`d0/d84/tutorial_js_usage.html`), *Build OpenCV.js* (`d4/da1/tutorial_js_setup.html`), *Introduction*,
  *Getting Started with Images*, *Getting Started with Videos*, *Basic Operations on Images*,
  *Changing Colorspaces*, *Image Processing* table of contents.
- `modules/core/include/opencv2/core.hpp` (kmeans, KmeansFlags), `modules/imgproc/doc/colors.markdown`
  (Lab formulas), `modules/js/src/helpers.js` (imread), `modules/js/CMakeLists.txt` (link flags),
  `platforms/js/opencv_js.config.py` (whitelist), `doc/js_tutorials/js_assets/utils.js` (loader) — all at tag 4.13.0.
- The hosted binary `https://docs.opencv.org/4.13.0/opencv.js` (size, UMD wrapper, `Module.then`,
  embedded build information; inspected statically, not executed).
- MDN `MediaDevices.getUserMedia()`.

*Verified by execution (later):* `knowledge/opencvjs-expert/examples/02-dominant-colors-worker` runs the official binary in a Chromium
worker. On a 4-color synthetic image it recovers the 4 colors (RGB exact, Lab within ±2, shares ±0.01), and the heap stays flat over 40 runs. Running
it also showed that `Mat.reshape` doesn't exist in 4.13.0 (fixed in §5 above).
