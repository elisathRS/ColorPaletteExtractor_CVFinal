# 04 · Deploying on Netlify (static site): serving opencv.js and its WebAssembly

> Requirement: the app **must** be deployed on Netlify as a static site, with no server code. Everything,
> OpenCV included, runs in the browser. This file covers file size, MIME types, caching headers and
> the configuration files.

## 1. What gets deployed

```
publish dir (e.g. dist/ or public/)
├── index.html
├── app.js / app.css            (hashed names if a bundler is used: app.3f9c1.js)
├── cv.worker.js                (classic worker, loads OpenCV)
├── vendor/opencv-4.13.0/
│   └── opencv.js               (10,964,323 bytes, wasm embedded as base64; pinned copy)
├── _headers                    (or use netlify.toml [[headers]])
└── netlify.toml                (optional; build + headers)
```

- **The opencv.js file.** The hosted 4.13.0 build is single-file. The 8,053,876-byte wasm is
  base64-encoded inside a 10.96 MB `.js`, so **there is no separate `.wasm` to serve** and no
  `application/wasm` requirement. If the team builds its own with `--disable_single_file` (smaller total),
  it gets `opencv.js` + `opencv_js.wasm`, and the `.wasm` **must** be served as `application/wasm`,
  because `WebAssembly.instantiateStreaming` "rejects with a TypeError" on the wrong MIME type
  (MDN). Emscripten generally falls back to a slower array-buffer path, but don't rely on that.
- **Compression.** `Content-Encoding` and `Content-Length` are on Netlify's list of headers that
  "Netlify's web servers need to set", and custom values are ignored. Compression is up to Netlify's
  CDN. With gzip -9 the file shrinks from 10.96 MB to ≈ 3.54 MB. Verify after deploy:
  `curl -sI -H 'Accept-Encoding: br, gzip' https://<site>/vendor/opencv-4.13.0/opencv.js`.
- **File size.** The Netlify pages reviewed (headers, caching, create-deploys, API) state **no per-file
  size limit** that an 11 MB static asset would hit. The documented deploy limits are API-specific: 25,000
  files per ZIP deploy, API deploys 3/min and 100/day. *Unverified:* confirm on the first real deploy that
  the file is served with `200` and the full length (see §5 checklist).
- **Deploy methods** (*Create deploys*): Git-connected continuous deployment (recommended: push to
  `main` → deploy), Netlify CLI (`netlify deploy --prod`, or `--allow-anonymous` for a claimable test
  deploy), or drag-and-drop to Netlify Drop. Deploys are **atomic**: "your site is never in an
  inconsistent state where some files are being uploaded". Files are uploaded by SHA1 digest, so an
  unchanged `opencv.js` is **not re-uploaded** on later deploys.

## 2. Netlify caching defaults (*Caching overview*)

- "Static asset responses on Netlify are cached on Netlify's global edge nodes and **automatically
  invalidated whenever a deploy changes the content** … we treat static asset responses as fresh
  for up to one year and ignore any attempts to set cache control headers with a shorter max-age."
  (That is the **edge/CDN** cache.)
- Defaults when you set nothing, for static assets:
  - `Netlify-CDN-Cache-Control: public, s-maxage=31536000, must-revalidate`
  - `Cache-Control: public, max-age=0, must-revalidate` (**browser** cache)
- With `max-age=0, must-revalidate` the browser **revalidates on every visit** (ETag → usually a
  `304`, cheap), so a new deploy is picked up immediately. That's ideal for `index.html`, `app.js` and
  `cv.worker.js`. For an 11 MB file that never changes, add a long immutable cache instead
  (§3), under a **versioned path**.

## 3. Recommended `_headers` (place in the publish directory)

The live file is `public/_headers`. It is the verified `knowledge/netlify-deploy-engineer/examples/01-headers-file-checked/_headers`, plus the
`/worker/*` cache rule (the `public/worker/` modules). Checked by the header checks (26 + 3 for `/worker/*`, all pass) and by
`examples/02-opencv-under-csp` in Chromium. Copy it when the file changes, so this section stays a true mirror.

```
# public/_headers — Color Palette Extractor on Netlify. Path lines start at column 0; header lines are indented.
# Based on knowledge/netlify-deploy-engineer/examples/01-headers-file-checked (verified: opencv.js 4.13.0 reaches cv-ready under these rules).

# Versioned OpenCV build: never changes → cache for a year, never revalidate.
/vendor/opencv-4.13.0/*
  Cache-Control: public, max-age=31536000, immutable

# App shell, modules (js/, worker/), styles and the OpenCV worker: revalidate on every load (new deploys show up at once).
/cv.worker.js
  Cache-Control: public, max-age=0, must-revalidate
/js/*
  Cache-Control: public, max-age=0, must-revalidate
/worker/*
  Cache-Control: public, max-age=0, must-revalidate
/css/*
  Cache-Control: public, max-age=0, must-revalidate

# Page CSP (HTML documents only, listed per page so it never stacks): no eval, no 'unsafe-inline', same-origin only.
# Every HTML page is listed twice: the .html path and the Netlify "Pretty URLs" path (Netlify serves /how-it-works.html at /how-it-works).
# Headers match the requested path, so a rule for .html does NOT cover the pretty URL.
# img-src: Blob URL thumbnails and data: placeholders. media-src: webcam preview (mediastream:, blob:).
# style-src 'self': no inline <style> or style="" attributes in our HTML; CSSOM (el.style.x = ...) is not blocked.
# Netlify badge (injected by Netlify on free-tier sites, just before </body>): its srcdoc iframe carries one inline <style> and one inline <script>.
#   sha256 of the <script> text (stable across viewports; verified against Chrome's report):
#     'sha256-BkKP2XO6WOEc3kXOiLr2ZoY83hamalKjPY9xBcbXVuw='
#   sha256 of the <style> text (Netlify builds it with window.innerWidth/innerHeight in the :root rule, so it changes with the window size;
#   this hash matches the 1280x800 viewport only). Reproduce with docs/04-netlify-deployment.md §3.1.
#   No hash is needed for style="" attributes (the badge has none). Update both hashes if Netlify changes its badge script.
/
  Cache-Control: public, max-age=0, must-revalidate
  Content-Security-Policy: default-src 'self'; script-src 'self' 'sha256-BkKP2XO6WOEc3kXOiLr2ZoY83hamalKjPY9xBcbXVuw='; worker-src 'self'; img-src 'self' blob: data:; media-src 'self' blob: mediastream:; style-src 'self' 'sha256-klHda066LIlIo80KBPffD41FmhyW0AyzATtgqLvl6lc='; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'
/index.html
  Cache-Control: public, max-age=0, must-revalidate
  Content-Security-Policy: default-src 'self'; script-src 'self' 'sha256-BkKP2XO6WOEc3kXOiLr2ZoY83hamalKjPY9xBcbXVuw='; worker-src 'self'; img-src 'self' blob: data:; media-src 'self' blob: mediastream:; style-src 'self' 'sha256-klHda066LIlIo80KBPffD41FmhyW0AyzATtgqLvl6lc='; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'
/how-it-works
  Cache-Control: public, max-age=0, must-revalidate
  Content-Security-Policy: default-src 'self'; script-src 'self' 'sha256-BkKP2XO6WOEc3kXOiLr2ZoY83hamalKjPY9xBcbXVuw='; worker-src 'self'; img-src 'self' blob: data:; media-src 'self' blob: mediastream:; style-src 'self' 'sha256-klHda066LIlIo80KBPffD41FmhyW0AyzATtgqLvl6lc='; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'
/how-it-works.html
  Cache-Control: public, max-age=0, must-revalidate
  Content-Security-Policy: default-src 'self'; script-src 'self' 'sha256-BkKP2XO6WOEc3kXOiLr2ZoY83hamalKjPY9xBcbXVuw='; worker-src 'self'; img-src 'self' blob: data:; media-src 'self' blob: mediastream:; style-src 'self' 'sha256-klHda066LIlIo80KBPffD41FmhyW0AyzATtgqLvl6lc='; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'
/resources
  Cache-Control: public, max-age=0, must-revalidate
  Content-Security-Policy: default-src 'self'; script-src 'self' 'sha256-BkKP2XO6WOEc3kXOiLr2ZoY83hamalKjPY9xBcbXVuw='; worker-src 'self'; img-src 'self' blob: data:; media-src 'self' blob: mediastream:; style-src 'self' 'sha256-klHda066LIlIo80KBPffD41FmhyW0AyzATtgqLvl6lc='; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'
/resources.html
  Cache-Control: public, max-age=0, must-revalidate
  Content-Security-Policy: default-src 'self'; script-src 'self' 'sha256-BkKP2XO6WOEc3kXOiLr2ZoY83hamalKjPY9xBcbXVuw='; worker-src 'self'; img-src 'self' blob: data:; media-src 'self' blob: mediastream:; style-src 'self' 'sha256-klHda066LIlIo80KBPffD41FmhyW0AyzATtgqLvl6lc='; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'

# Worker CSP: a dedicated worker enforces the policy delivered with its own script. The official opencv.js 4.13.0
# calls new Function() (embind), so ONLY the worker gets 'unsafe-eval'. It also permits Wasm compilation. The page stays eval-free.
/cv.worker.js
  Content-Security-Policy: default-src 'none'; script-src 'self' 'unsafe-eval'

# Everything: other security headers only (no CSP here, so it never stacks with the rules above).
/*
  Permissions-Policy: camera=(self), microphone=(), geolocation=()
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
```

**Notes for the team**

- **Expected console noise (do not "fix" it).** The worker logs one CSP `connect-src` violation for `fetch(data:…)`. The SINGLE_FILE
  `opencv.js` tries that fetch first for its embedded wasm, the page's `connect-src 'self'` blocks it, and OpenCV falls back to decoding the embedded
  base64. `cv-ready` still arrives. Do not add `connect-src data:`: it would widen the policy for no benefit.
- **Every new HTML page needs its own CSP rule.** The page CSP is deliberately not on `/*`, because two policies would stack. A page with no rule
  has no CSP at all. Add a `/<page>.html` block with the same page policy (and a `/` block if it is the new home), then rerun the header checks.

`netlify.toml` is only `[build] publish = "public"` (no build command, no `[[headers]]`, no redirects). Do not add `[[headers]]` there as well,
because that would create a second source of headers.

Syntax rules (Netlify *Custom headers*): in `_headers`, a path line, then indented `Name: value` lines.
`#` starts a comment, header names are case-insensitive, and `*` wildcards and `:placeholders` are allowed
(not both in one path segment). In `netlify.toml`, use `[[headers]]` with `for` and `[headers.values]`.
Headers are global for all deploy contexts. Custom headers don't apply to proxied or function responses
(we have none). If a build tool strips files starting with `_`, make sure `_headers` ends up in the publish dir.

**Upgrading OpenCV:** add `vendor/opencv-4.14.0/opencv.js` and change the one `importScripts` URL.
Never overwrite the file in place under an `immutable` path, because browsers would keep the old copy for a year.

### 3.1 Netlify badge and its CSP hashes

Netlify's free tier injects a badge into every HTML page, just before `</body>`:
`<script async src="/.netlify/scripts/hud?variant=public" data-nf-variant="public" data-netlify-site-id="…" data-app-host="app.netlify.com" data-account-tier="free">`.
The script is same-origin, so `script-src 'self'` allows it. It then builds a `srcdoc` iframe whose inline `<style>` and inline `<script>`
inherit our page CSP and are blocked unless hashed. The owner decided to allow the badge with these hashes. `'unsafe-inline'` and
`'unsafe-eval'` are **not** allowed on pages.

- `script-src 'sha256-BkKP2XO6WOEc3kXOiLr2ZoY83hamalKjPY9xBcbXVuw='`: the badge's inline `<script>`. Stable: the same text on every viewport
  (checked at 390×844, 1280×800 and 1920×1080). Chrome reported the same hash.
- `style-src 'sha256-klHda066LIlIo80KBPffD41FmhyW0AyzATtgqLvl6lc='`: the badge's inline `<style>`. **Viewport-dependent.** The first line of the
  style is `:root{--nl-vw:${window.innerWidth}px;--nl-vh:${window.innerHeight}px}`, so the text, and its hash, changes with the window size.
  This hash matches **1280×800 only** (verified in Chromium). At 1280×720, 1440×900, 1920×1080, 390×844 and others, the hash differs and the browser
  blocks the badge's style. Chrome and Safari both report it (Safari: "Refused to apply a stylesheet ... (about:srcdoc, line 1)"). The badge script
  still runs, so the badge is unstyled at most window sizes.
- No hash is needed for `style=""` attributes or `setAttribute('style')`: the badge's markup has no `style` attributes, and its `.style.*` writes
  go through CSSOM (`cssText`, `setProperty`), which CSP does not block in any engine. So `'unsafe-hashes'` is not needed.
- `form-action 'none'` also applies to the badge's "Build this site" form (`action="https://app.netlify.com/start"`). In headless Chromium a
  `requestSubmit()` produced no form-action violation and opened no popup, so whether the form is blocked is *unverified*.
- **Reproduce the hashes:** load the live page in Chromium at the viewport you care about, read `iframe.getAttribute('srcdoc')`, take the text between
  `<style>…</style>` and `<script>…</script>` exactly as it is, and compute `sha256` in base64. Or read the CSP console error, which prints the hash.
- **Maintenance:** Netlify can change the badge script at any time. When that happens, the badge's CSP errors come back. Recompute both hashes
  (above), update `public/_headers` on every page CSP line (`/`, `/index.html`, `/how-it-works`, `/how-it-works.html`, `/resources`,
  `/resources.html`), and rerun §5. Do not replace the hashes with `'unsafe-inline'`.
- **Open decision (owner):** a style that works at every window size needs either one hash per viewport (not practical), `'unsafe-inline'` in
  `style-src` only (breaks the no-unsafe-inline rule), or dropping the badge (not possible on the free tier from our side). Until then, the badge
  is functional but mostly unstyled.

## 4. Things to avoid

- **No SPA catch-all rewrite** (`/* /index.html 200`). This app has a single page and needs none. With a
  catch-all, a typo in the opencv.js path returns `index.html` with status 200. `importScripts` then
  fails with a confusing `SyntaxError: Unexpected token '<'`, or the loader waits forever.
- **No COOP/COEP headers** unless we move to a threaded OpenCV build. The hosted 4.13.0 build is
  `USE_PTHREADS=0` (see [02](02-webassembly-memory-and-workers.md) §3.3).
- **Don't hot-link `docs.opencv.org/…/opencv.js`.** You can't control its caching or availability,
  its HTML is behind a bot challenge, and the app must work from Netlify alone.
- **Service worker (optional, later).** A SW could pre-cache opencv.js for offline use, but a stale or
  broken SW is a classic "app hangs or shows an old version" cause. If added, version its cache and
  document the "Unregister / Bypass for network" fix (see 05).
- **Origins.** Deploy previews (`deploy-preview-N--site.netlify.app`) and production are different origins,
  so each has its own IndexedDB library. Test data doesn't leak, but it also doesn't carry over.

## 5. Post-deploy verification checklist

```bash
curl -sI https://SITE.netlify.app/vendor/opencv-4.13.0/opencv.js
```

Expect: `HTTP/2 200`, `content-type: application/javascript…`,
`cache-control: public, max-age=31536000, immutable`, and `content-length: 10964323` (or a compressed transfer).

```bash
curl -sI https://SITE.netlify.app/index.html
```

Expect: `cache-control: public, max-age=0, must-revalidate`.

Pretty URLs: Netlify serves `/how-it-works.html` at `/how-it-works` and `/resources.html` at `/resources`, and headers match the requested path. Expect the
page CSP on each (identical to `/index.html`):

```bash
for p in /how-it-works /resources /how-it-works.html /resources.html; do
  curl -sI https://SITE.netlify.app$p | grep -i '^content-security-policy'
done
```

Badge check: `curl -s https://SITE.netlify.app/ | grep -c 'hud?variant=public'` returns 1 (the Netlify badge is present).

Also check:
- In Chrome DevTools → Network, the second load shows opencv.js `(disk cache)` or `(memory cache)`.
- The page is on HTTPS (needed for `getUserMedia` and `navigator.storage.persist()`).

## Sources

- Netlify docs: *Custom headers* (`/routing/headers/`), *Caching overview* (`/platform/caching/`),
  *Create deploys* (`/deploy/create-deploys`), *Get started with the Netlify API* (atomic deploys, digests,
  limits), *Redirects and rewrites* (`/routing/redirects/`), *File-based configuration*.
- MDN `WebAssembly.instantiateStreaming()` (MIME requirement), `SharedArrayBuffer` (cross-origin isolation).
- OpenCV 4.13.0 *Build OpenCV.js* (single-file vs `--disable_single_file`), hosted `opencv.js` (size measured 2026-12-04).
