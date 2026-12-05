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

# Page CSP (HTML documents only, listed per page so it never stacks): no eval, no inline scripts, same-origin only.
# Every HTML page is listed twice: the .html path and the Netlify "Pretty URLs" path (Netlify serves /how-it-works.html at /how-it-works).
# Headers match the requested path, so a rule for .html does NOT cover the pretty URL.
# img-src: Blob URL thumbnails and data: placeholders. media-src: webcam preview (mediastream:, blob:).
# script-src: 'self' plus ONE hash, for the Netlify badge's inline <script> (its text is the same on every viewport). No 'unsafe-inline' or 'unsafe-eval'.
#   'sha256-BkKP2XO6WOEc3kXOiLr2ZoY83hamalKjPY9xBcbXVuw='  (recompute if Netlify changes its badge script)
# style-src: 'unsafe-inline' is a deliberate, owner-approved exception for the Netlify badge. Its inline <style> embeds window.innerWidth/innerHeight,
#   so no hash can match every window size. Risk is limited to CSS injection; scripts stay strict. Do not add a style hash here: with a hash or nonce
#   present, browsers ignore 'unsafe-inline'.
/
  Cache-Control: public, max-age=0, must-revalidate
  Content-Security-Policy: default-src 'self'; script-src 'self' 'sha256-BkKP2XO6WOEc3kXOiLr2ZoY83hamalKjPY9xBcbXVuw='; worker-src 'self'; img-src 'self' blob: data:; media-src 'self' blob: mediastream:; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'
/index.html
  Cache-Control: public, max-age=0, must-revalidate
  Content-Security-Policy: default-src 'self'; script-src 'self' 'sha256-BkKP2XO6WOEc3kXOiLr2ZoY83hamalKjPY9xBcbXVuw='; worker-src 'self'; img-src 'self' blob: data:; media-src 'self' blob: mediastream:; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'
/how-it-works
  Cache-Control: public, max-age=0, must-revalidate
  Content-Security-Policy: default-src 'self'; script-src 'self' 'sha256-BkKP2XO6WOEc3kXOiLr2ZoY83hamalKjPY9xBcbXVuw='; worker-src 'self'; img-src 'self' blob: data:; media-src 'self' blob: mediastream:; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'
/how-it-works.html
  Cache-Control: public, max-age=0, must-revalidate
  Content-Security-Policy: default-src 'self'; script-src 'self' 'sha256-BkKP2XO6WOEc3kXOiLr2ZoY83hamalKjPY9xBcbXVuw='; worker-src 'self'; img-src 'self' blob: data:; media-src 'self' blob: mediastream:; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'
/resources
  Cache-Control: public, max-age=0, must-revalidate
  Content-Security-Policy: default-src 'self'; script-src 'self' 'sha256-BkKP2XO6WOEc3kXOiLr2ZoY83hamalKjPY9xBcbXVuw='; worker-src 'self'; img-src 'self' blob: data:; media-src 'self' blob: mediastream:; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'
/resources.html
  Cache-Control: public, max-age=0, must-revalidate
  Content-Security-Policy: default-src 'self'; script-src 'self' 'sha256-BkKP2XO6WOEc3kXOiLr2ZoY83hamalKjPY9xBcbXVuw='; worker-src 'self'; img-src 'self' blob: data:; media-src 'self' blob: mediastream:; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'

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

### 3.1 Netlify badge and its CSP

Netlify's free tier injects a badge into every HTML page, just before `</body>`:
`<script async src="/.netlify/scripts/hud?variant=public" data-nf-variant="public" data-netlify-site-id="…" data-app-host="app.netlify.com" data-account-tier="free">`.
The script is same-origin, so `script-src 'self'` allows it. It builds a `srcdoc` iframe with an inline `<style>` and an inline `<script>`. Those
inherit our page CSP, so each one needs an allowance.

- **Script: one hash, `'sha256-BkKP2XO6WOEc3kXOiLr2ZoY83hamalKjPY9xBcbXVuw='`.** The badge's inline `<script>` text is the same on every viewport
  (checked at 390×844, 1280×800 and 1920×1080), so the hash works everywhere. Chrome reports the same value. No `'unsafe-inline'` and no
  `'unsafe-eval'` in `script-src`, so arbitrary inline script stays blocked.
- **Style: `'unsafe-inline'` in `style-src` (owner decision, option c).** The badge's `<style>` starts with
  `:root{--nl-vw:${window.innerWidth}px;--nl-vh:${window.innerHeight}px}`, so its text, and any hash of it, changes with the window size.
  A style hash matched 1280×800 only (verified), and the badge was unstyled everywhere else, in Chrome and in Safari. A hash cannot cover every
  window size, so `'unsafe-inline'` is the only way to style the badge. Do **not** add a style hash alongside it: with a hash or nonce present,
  browsers ignore `'unsafe-inline'`, and the badge goes unstyled again.
- **Risk accepted:** `'unsafe-inline'` lets injected inline CSS run. It cannot run script, and scripts stay strict (one hash). The app's own HTML
  has no `<style>` or `style=""`, and the JS uses CSSOM (`el.style.x = …`), which CSP never blocks.
- **No `'unsafe-hashes'` needed.** The badge's markup has no `style=""` attributes and no `setAttribute('style')`. Its `.style.*` writes are CSSOM
  (`cssText`, `setProperty`).
- **Unverified:** whether `form-action 'none'` blocks the badge's "Build this site" form (`action="https://app.netlify.com/start"`). In headless
  Chromium a `requestSubmit()` gave no form-action violation and opened no popup. Not checked in Safari (WebKit is not installed in this container).
- **Maintenance:** if Netlify changes its badge script, the script hash changes. Recompute it from the live page: read
  `iframe.getAttribute('srcdoc')`, take the text between `<script>…</script>` exactly, and compute `sha256` in base64. (Or read the Chrome CSP error,
  which prints the hash.) Then update `script-src` on all six page rules (`/`, `/index.html`, `/how-it-works`, `/how-it-works.html`, `/resources`,
  `/resources.html`) and rerun §5. Never swap the script hash for `'unsafe-inline'`.

### 3.2 Badge and Safari ITP (investigation, 2026-12-05)

Question: does the Netlify badge cause "The library can't open" in Safari with "Prevent cross-site tracking" on?

**What the live site injects (verified, fetched 2026-12-05).** The page has one tag before `</body>`:
`<script async src="/.netlify/scripts/hud?variant=public" data-nf-variant="public" data-account-tier="free" …>`.
The HUD script (`/.netlify/scripts/hud?variant=public`, 36,372 bytes, `application/javascript`, `cache-control: public,max-age=60`) mounts one
`<iframe id="nl-badge-frame" title="Powered by Netlify">` on `<body>`, 216×92 px, with `srcdoc` and **no `sandbox` attribute**. The srcdoc holds an
inline `<style>` and `<script>`, plus links to `app.netlify.com` and a "Build this site" form (`action=https://app.netlify.com/start`).

**Side-effect check (verified in headless Chromium against https://colorpaleextractor.netlify.app, and by reading hud.js):**
- **Storage:** the script writes `localStorage` only in `writeState()`, i.e. when a visitor hides the badge. On the free tier the hide is off
  (`HIDEABLE = variant !== "public" || data-account-tier !== "free"`), so nothing is written. After load: localStorage empty, `document.cookie` empty.
  It also reads `nl-hud:public:v1` on start (no write).
- **Origin and document.domain:** the srcdoc frame is same-origin with the page (`frame.contentWindow.origin` = our origin, `document.domain`
  unchanged). It is first-party, not a third-party frame.
- **Network:** no `fetch`, XHR or beacon in hud.js. The frame has no `src`, `img`, `link` or `iframe` subresources. The only requests from the page
  were to our own origin. The public variant's two external URLs (`app.netlify.com/drop` link and `app.netlify.com/start` form) are navigations, made only on click.
- **Messaging:** `postMessage` between the page and the frame only (`nlHud` messages, `'*'` target for frame→parent). No data leaves the device.
- **Console:** 0 errors and 0 warnings in the probe, with the current page CSP.
- **IndexedDB** opened successfully in the same Chromium probe.

**Verdict: the badge is an unlikely cause of the Safari IndexedDB failure.** It writes no storage, sets no cookies, changes no `document.domain`, and loads
no third-party resources. Its frame is first-party under ITP. *Verified:* the Chromium facts above. *Unverified:* WebKit behaviour, because WebKit is not
installed here. The owner or Vera should confirm in Safari by checking the failure with the badge hidden or removed (see the follow-up below). The cause
is more likely in the storage code (Ledger's investigation).

**Can the badge be disabled? (checked; no switch found)**
- **Hide button:** not available on the free tier (`data-account-tier="free"` → `HIDEABLE = false`).
- **`_headers` or `netlify.toml`:** no badge option in the docs checked (*Custom headers* `/routing/headers.md`, *File-based configuration*
  `/build/configure-builds/file-based-configuration.md`). *Unverified* in general, because I didn't search every Netlify page.
- **Plan:** the script's own comment says the badge "is part of the plan" on free. A paid plan probably removes it. *Unverified:* the billing docs
  checked (`/manage/accounts-and-billing/billing/overview.md`) don't say so. **Owner steps (exact menu names not verified):** sign in at app.netlify.com,
  open the team's billing or plan settings for the site, and look for a plan or badge setting. Do **not** change the plan without the owner's decision.
- **CSP:** cannot block it without breaking the app. The script is same-origin, so blocking it needs `script-src` to drop `'self'`.
- **Own file at `/.netlify/scripts/hud`:** not recommended. It is a reserved path and the proxy behaviour is untested.

**Follow-up changes (do NOT do now: the badge is still injected, and removing the allowances would break its styling):**
1. `public/_headers`: on all six page rules (`/`, `/index.html`, `/how-it-works`, `/how-it-works.html`, `/resources`, `/resources.html`):
   `script-src 'self' 'sha256-BkKP2XO6WOEc3kXOiLr2ZoY83hamalKjPY9xBcbXVuw='` → `script-src 'self'`, and
   `style-src 'self' 'unsafe-inline'` → `style-src 'self'`. Also remove the badge comments (lines 22–26).
2. `tests/e2e/headers.spec.cjs` (lines ~35–43) asserts `'unsafe-inline'` in `style-src`. Change it to assert strict policy. Owner: Vera.
3. `README.md:169` and this §3.1 describe the badge allowances. Update them. §5's badge check (`grep -c 'hud?variant=public'`) should then return 0.
4. Verify live after the change: no `#nl-badge-frame` in the DOM, 0 console errors, `cv-ready` still arrives, and the Safari check.
5. Keep the §5 badge check. If Netlify re-injects the badge (for example after a plan change), the allowances come back, and a missing one breaks the page silently.

*Sources:* Netlify docs `https://docs.netlify.com/routing/headers.md`,
`https://docs.netlify.com/build/configure-builds/file-based-configuration.md`,
`https://docs.netlify.com/manage/accounts-and-billing/billing/overview.md` (fetched 2026-12-05, no badge option found).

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
