# Vendored OpenCV.js 4.13.0

- **Source URL:** https://docs.opencv.org/4.13.0/opencv.js (official single-file build)
- **Version:** 4.13.0
- **File:** `opencv.js`
- **Byte size:** 10,964,323 bytes (wasm embedded as base64, so there is no separate `.wasm`)
- **sha256:** `63366510248adf3a7eddf3e793dd825404efb7df3749f4d6f8557c7fa4ca8aa0`
- **Date fetched:** 2026-12-04

## Rules
- This folder is immutable. `public/_headers` serves `/vendor/opencv-4.13.0/*` with `Cache-Control: public, max-age=31536000, immutable`.
  Never overwrite `opencv.js` in place. Upgrading means adding `vendor/opencv-X.Y.Z/` and changing the importScripts URL in the worker.
- Loaded only by `public/cv.worker.js`, through `importScripts`. The main thread never loads it.
- Do not hot-link `docs.opencv.org`. The app must work from Netlify alone.

## Verify the copy
```bash
sha256sum public/vendor/opencv-4.13.0/opencv.js   # must match the sha256 above
stat -c %s public/vendor/opencv-4.13.0/opencv.js  # must be 10964323
```

## CSP note
The build calls `new Function()` (embind). The page CSP has no `unsafe-eval`. Only `/cv.worker.js` gets `script-src 'self' 'unsafe-eval'`.
