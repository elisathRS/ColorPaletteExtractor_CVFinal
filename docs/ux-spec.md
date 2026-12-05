# UX spec: Color Palette Extractor

Owner: Wren (UX). Readers: Loom builds from this file, Sable styles it, Vera tests it (ids, copy and a11y rules below are the test targets).
Sources: `docs/00-architecture.md` §4, §5.5, §7 · `docs/05-troubleshooting-hangs-devtools.md` §2, §3 · `knowledge/ux-designer-apple-hig/` (HIG notes and
`examples/01-state-inventory/states.json`, `examples/02-delete-with-undo`). Frozen interfaces (protocol, DB schema, token names, color object) are not
changed here.
**Classes:** this spec names elements by id and `data-` attribute only. CSS class names (`.library-tile`, `.swatch__chip`, `.swatch__copy-rgb` and so on) belong to
Sable: use the id→class crosswalk in `docs/ui-spec.md`.

Design stance: picture the worst moment first (camera denied, disk full, a slow phone, a second tab open), then design the happy path on top of it.
One primary action per screen. Defaults that work (k = 6, Lab, 200 px, 3 attempts). Advanced options live in the Settings sheet.

## 1. The primary flow

Three taps for the common case: **Choose photo** → pick a file → **Save to library**. There is no separate "Extract" step. Choosing a photo starts
extraction with the saved defaults, and the name field is pre-filled so Save works with one tap.

```
 #view-start ──Choose photo / drop a photo──▶ (reading photo) ─▶ (finding colors) ─▶ #view-result [unsaved]
     │                                                                                   │  │
     └──Use camera──▶ #view-camera ──Take photo──▶ (reading photo) ─▶ …                  │  ├─ Update palette (other k, same photo, optional)
                                                                                         │  ├─ Copy HEX / RGB / all
                                                                                         │  └─ Save to library (primary, explicit)
                                                                                         ▼
                                                                    #view-library ◀── toast "Saved to library"  [View]
                                                                       │  grid of tiles: open · favorite · rename · delete (Undo)
                                                                       └─ Export · Import   (and #sheet-repair → Export / Reset app data; #sheet-settings → Reset app data)
 Leaving a SAVED result (rule 3a) clears it: the Extract tab afterwards shows #view-start, never the old result.
```

Rules:
1. **Explicit save, not auto-save** (00 §4.2). Extraction never writes to the library. The `history` store logs `extract` events as the schema defines; that is
   not user-visible.
2. If the engine is still loading when a photo is chosen, the photo appears at once, the status reads "Preparing color engine…", and extraction starts by
   itself when the engine is ready (same 30 s limit). Browsing the library never waits for the engine.
3. Leaving an unsaved result (Library tab, "Choose another photo", closing the tab) never shows a confirmation alert. The unsaved palette is cheap to
   recreate. Instead, the result view keeps Save visible, and the tab bar shows nothing special. (HIG: no alerts for common, recoverable actions.)
3a. **A saved result does not linger (Extract starts fresh).** Right after Save succeeds, the result stays on screen so the person sees the confirmation
   (button "Saved", toast "Saved to library" with View). Once a result has been saved, leaving the Extract view clears it: the Library tab, the toast's
   View, and opening any palette all release the photo and the palette. When the person comes back, the Extract tab shows `#view-start` (Choose photo / Use
   camera), not the old result. Pressing the Extract tab while already on the saved result is not leaving, so nothing is cleared. The saved palette is still in
   the library. This rule applies only to a result that has been saved; an unsaved result keeps rule 3 (kept when leaving, no confirmation). Showing
   `#view-start` this way follows the normal `#view-start` focus rules (6.2); no extra announcement.
4. **Update palette** (re-run with a different number of colors) reuses the prepared photo that is still in memory. It is a secondary button next to a
   "Colors" stepper (2 to 12). It changes the number for this photo only and does not change the Settings default.
5. Default palette name: the file name without its extension (max 60 characters), or "Camera photo, 4 Dec 2026" for the camera. The user can edit it before
   saving or rename it later.
6. The original photo is never stored. Only the palette record and a small preview (thumbnail) are saved.

## 2. Views, regions and stable ids

Loom must use these ids exactly. Vera targets them. One page (`index.html`) with views toggled by the `hidden` attribute; the hash gives deep links and
the Back button (`#/extract`, `#/library`, `#/palette/<id>`, `#/camera`). No server rewrite is involved.

### 2.1 Navigation model
- **Top toolbar** (`#toolbar`, glass, sticky, `<header>` containing `<nav aria-label="Main">`):
  - Tabs: `#nav-extract` ("Extract") and `#nav-library` ("Library"). They are links/buttons with `aria-current="page"` on the active one. Not an
    ARIA `tablist` (the content is separate views, not panels in one widget). Current item: `#view-start`, `#view-camera` and unsaved `#view-result` →
    Extract. `#view-library` and `#/palette/<id>` (saved mode) → Library.
  - `#btn-settings` ("Settings", opens `#sheet-settings`), `#btn-repair` ("Repair", opens `#sheet-repair`). Both are always reachable, including while
    the engine or the library is broken.
  - Labels: icon + text at 601 px and wider; icon-only below 601 px, with the same accessible name (`aria-label`) and a 44 × 44 px target.
  - The toolbar stays visible in the camera view too (Cancel and Esc are not the only way out).
- **Footer** (`#footer`): privacy line, then the link row `.footer__links` in this order: **How it works** (`how-it-works.html`) · **Resources** (`resources.html`) ·
  **Source code** (the GitHub repository). Then, after the link row and in its own wrapper `.footer__actions`, the button **Reset app data** (`#btn-footer-reset`).
  It shares the row with the links when it fits and drops to its own row when the footer wraps. It is never inside `.footer__links` and has no "·". Spacing from the nearest link:
  at least 24 px in a row, at least 16 px when wrapped. By owner request the footer label has no ellipsis; it still opens the two-step confirmation (3.7).
  The Settings and Repair buttons keep "Reset app data…".
  - Labels are the visible text and the accessible name. No `aria-label` (so the visible label is the name, WCAG 2.5.3). The link is "Source code", not "GitHub" or "Code".
  - **Source code opens in the same tab**: no `target`, `rel="noopener"`. (Decision: it is a normal link, the back button returns to the app, and the library is in
    IndexedDB so nothing is lost. No "opens in a new tab" text needed.)
  - **`#btn-footer-reset` has no `aria-haspopup="dialog"`: decision is NO**, same as `#btn-settings-reset-data` and `#btn-open-reset`. The footer label has no "…" (owner request), so the dialog
    title "Reset app data?" and the Export first / Continue / Cancel step carry the warning. It is a `<button type="button">`, link-styled, text in `--danger`. It never deletes by itself, it only opens `#dialog-reset` step 1.
  - Footer a11y numbers: see 6.1a.
- **Camera** is a full-screen view, not a sheet (HIG: sheets are for simple tasks).
- **Sheets** are `<dialog>`: Settings and Repair. Small confirmations (rename, reset) are `<dialog>` alerts.
- Skip link first in the DOM: `#skip-link` → `#main` ("Skip to content").

### 2.2 Id list

| Id | What | Notes |
|---|---|---|
| `#app` | Root | |
| `#skip-link` | "Skip to content" | First tab stop |
| `#toolbar`, `#nav-extract`, `#nav-library`, `#btn-settings`, `#btn-repair` | Top toolbar | See 2.1 |
| `#banner-region` | Region for persistent banners (`role="region"` with `aria-label="App status"`) | Holds `#banner-engine` and `#banner-db`; each banner has a message, buttons, and is removed when resolved |
| `#banner-engine` | Engine loading / failed / offline / restarting | Inline under the toolbar |
| `#banner-db` | Library blocked / outdated / can't open | |
| `#main` | `<main>` | Contains exactly one visible view |
| `#view-start` | Home: choose photo, camera, drop zone | `h1` `#start-title` |
| `#drop-zone` | The drop target (the whole start card) | Not a tab stop. The buttons inside are |
| `#btn-choose-photo` | Primary button. Opens the file picker | |
| `#file-input` | `<input type="file" accept="image/*">` | Visually hidden, not `display:none`, triggered by the button. Also the target for the "Choose another photo" buttons |
| `#btn-use-camera` | Secondary button | |
| `#camera-purpose` | The line under the camera button | `aria-describedby` of `#btn-use-camera` |
| `#start-message` | Inline message area on the start view (unsupported file, camera problems) | |
| `#view-camera` | Full-screen camera | `h1` "Camera" |
| `#camera-preview` | `<video>` (muted, `playsinline`) | |
| `#btn-capture` | "Take photo" (primary) | Always has the visible text label "Take photo", not an icon-only shutter (Sable keeps contrast of the label on the live video) |
| `#btn-camera-cancel` | "Cancel" | Esc does the same |
| `#camera-message` | Permission and device problems, with actions | |
| `#view-result` | Result of an extraction (mode `unsaved`) and a saved palette (mode `saved`, `#/palette/<id>`) | `h1` `#result-title` is the palette name in saved mode and "Your palette" in unsaved mode. `data-mode="unsaved\|saved"` |
| `#result-photo` | The photo (solid, true color, never tinted) | `alt` = "Your photo". In saved mode with no preview: placeholder (see 2.4). Nothing is ever drawn over it |
| `#result-status` | Inline status beside or under the photo and next to the palette ("Reading photo…", "Finding colors…", "6 colors found", errors) | Never over the photo. Plain text, not a live region (the same text goes to `#status`) |
| `#palette-list` | `<ul>` of swatches | `aria-label="Palette, 6 colors"` |
| Swatch (one `<li>` of `#palette-list` each) | Swatch component. See 2.3 | `data-index`, `data-hex`. Classes: see ui-spec crosswalk |
| `#btn-copy-all` | "Copy all" (copies HEX list) | |
| `#field-name`, `#input-name` | Palette name (label "Name") | Unsaved mode only; saved mode uses Rename |
| `#stepper-k`, `#btn-update` | "Colors" stepper (minus, value, plus; 2 to 12) on the result view, and "Update palette" | Not the same control as Settings `#set-k`, which is a range slider with a value label |
| `#btn-save` | "Save to library" (primary, unsaved mode) | Becomes "Saved" (`aria-disabled="true"`, stays focusable) after success. Look: full opacity, a check mark before the label, not dimmed (it must not look disabled or broken). It is a confirmation, not an action |
| `#btn-new-photo` | "Choose another photo" | Becomes the primary button after saving |
| `#btn-result-favorite`, `#btn-result-rename`, `#btn-result-delete` | Saved-mode actions | Same behavior as library tile actions |
| `#view-library` | The library | `h1` `#library-title` |
| `#library-note` | "Your library lives only in this browser on this device…" | Always visible, not dismissible |
| `#library-count` | "12 palettes" | |
| `#filter-favorites` | Toggle "Favorites only" | `aria-pressed` |
| `#library-grid` | `<ul>` of tiles | |
| Library tile (one `<li>` of `#library-grid` each) | Library tile | `data-id`. Buttons: open, favorite (`aria-pressed`), rename, delete. Classes: see ui-spec crosswalk |
| `#library-empty` | Empty library card | Buttons "Choose photo", "Use camera" |
| `#library-loading` | "Loading library…" | |
| `#btn-export`, `#btn-import`, `#input-import` | Export and Import (the file input is hidden like `#file-input`, accepts `.json`) | |
| `#toast-region` | Container for one toast | `#toast` inside it; Undo button `#toast-undo`. Not a live region. It is a top-layer popover (`popover="manual"`, shown with `showPopover()`), so it can sit above an open `<dialog>`; but see 3.10: feedback for actions inside a dialog is inline |
| Dialog feedback line (no id) | One inline line inside each of `#sheet-settings`, `#sheet-repair`, `#dialog-reset`, `#dialog-rename` | `data-role="feedback"`, plain text, not a live region (the text also goes to `#status`). See 3.10 |
| `#status` | The one polite live region (`role="status"`, `aria-live="polite"`, `aria-atomic="true"`), visually hidden | Always in the DOM from first paint |
| `#status-urgent` | The one assertive region (`role="alert"`), visually hidden | Rarely used. See 6.3 |
| `#sheet-settings` | `<dialog>` Settings | Controls: `#set-k`, `#set-space`, `#set-size`, `#set-accuracy`, `#btn-settings-done`, `#btn-settings-reset` ("Reset to defaults", plain, no confirmation), and `#btn-settings-reset-data` ("Reset app data…", danger section, opens `#dialog-reset`). See 5 |
| `#btn-settings-reset-data` | "Reset app data…" in `#sheet-settings` | Destructive style, never the default focus. Same dialog and flow as `#btn-open-reset` (3.7) |
| `#sheet-repair` | `<dialog>` Repair | See section 4. Ids: `#repair-engine`, `#btn-restart-engine`, `#repair-library`, `#btn-repair-export`, `#repair-storage`, `#btn-open-reset`, `#repair-details`, `#btn-repair-close` |
| `#dialog-rename` | `<dialog>` Rename | `#input-rename`, `#btn-rename-save`, `#btn-rename-cancel` |
| `#btn-footer-reset` | "Reset app data" (no ellipsis, owner request) in `#footer`, after the link row (third opener of `#dialog-reset`) | `<button type="button">`, link-styled, `--danger` text, no `aria-haspopup`, no `aria-label`. Same dialog and flow as `#btn-open-reset` (3.7) but there is no sheet behind it |
| `#dialog-reset` | `<dialog>` Reset app data (two steps; opened from `#btn-settings-reset-data`, `#btn-open-reset` or `#btn-footer-reset`) | `data-step="1\|2"`, `#btn-reset-export`, `#btn-reset-continue`, `#btn-reset-confirm`, `#btn-reset-cancel` |
| `#page-how` | `how-it-works.html` root (`<main id="page-how">`) | Section 7 (its own ids are in 7.1 and 7.4) |
| `#page-resources` | `resources.html` root (`<main id="page-resources">`) | Section 8 |

### 2.3 Swatch (one component on the result, the library tile and the saved view)
Anatomy: a solid color chip (true color, no blur, no tint, no opacity), the HEX text, RGB text, share bar and share %. Text color on the chip is chosen
automatically (black or white) by Alex's contrast helper, never lower than 4.5:1.
- The chip is a `<button>` (the swatch chip). A click or Enter or Space copies HEX. Accessible name: see 6.4. `aria-describedby` points to the hidden hint
  "Copies the HEX code".
- A second button "Copy RGB" per swatch (`aria-label="Copy RGB for color 1"`) is the keyboard and touch equivalent of Apple's long-press. No
  long-press-only feature exists. Class names for both: ui-spec crosswalk.
- Visible text always shows: `#E76F51`, `rgb(231, 111, 81)`, `31%` (rounded to whole numbers; under 1% shows "<1%"). The share bar is decoration (`aria-hidden`).
- States: default, hover, focus-visible, copied. When copied, a "Copied" tag appears **beside** the HEX text for 1.5 s (the HEX text stays visible and
  selectable, never replaced); the toast and live region also say it.
- The palette list is ordered by share, largest first (color object contract).
- Library tiles use a **palette strip** with proportional widths and the same names, not full swatches.

### 2.4 Library tile
Preview thumbnail (or a placeholder with the palette strip only, for imported palettes that have no preview), palette strip, name, date ("4 Dec 2026"),
then three buttons: Favorite (toggle, `aria-pressed`, name `Favorite “Sunset”`), Rename (`Rename “Sunset”`), Delete (`Delete “Sunset”`). The tile's main
button (name, e.g. `Sunset, 6 colors, saved 4 Dec 2026`) opens `#/palette/<id>`. Newest first; the first 50 load, then "Show more" at the end of
the list.

## 3. State inventory

Conventions: **T** = title or message (exact), **B** = body, **Btn** = button labels (first is the primary). Copy uses curly quotes and apostrophes
(’ “ ”) and the ellipsis character (…) exactly as written. "Announce" is the text sent to `#status` (polite) unless the row says assertive. A dash means
none. Every waiting state has a timeout and a next state, every error and blocked state has at least one action, and no waiting state blocks the
rest of the UI. This mirrors `states.json`; differences are listed in 3.9.

### 3.1 Engine (color engine = OpenCV in a worker, never named in copy)

| id | kind | Trigger | User sees (where) | Copy | Recovery | Timeout → next | Announce |
|---|---|---|---|---|---|---|---|
| `engine-loading` | waiting | App start, or Try again | Small inline status in `#banner-engine`, under the toolbar. The rest of the app works | T: Preparing color engine… | None needed. Library browsing and choosing a photo still work | 30 s → `engine-failed` (or `engine-offline` if the browser says it is offline) | Preparing color engine |
| `engine-ready` | idle | `cv-ready` | Banner disappears. No message (quiet success). If a photo was waiting, `extracting` starts | – | – | – | – |
| `engine-failed` | error | `cv-error` or the 30 s limit | Banner with buttons | T: The color engine didn’t start. Try again, or open Repair. · Btn: Try again, Open Repair | Try again re-creates the engine and goes back to `engine-loading`. Open Repair opens `#sheet-repair` | – | The color engine didn’t start |
| `engine-offline` | error | Engine load fails and `navigator.onLine` is false | Banner | T: You’re offline, so the color engine can’t load. Connect to the internet and try again. · Btn: Try again | Try again | – | You’re offline. The color engine can’t load |
| `engine-restarting` | waiting | Restart engine (Repair), or auto-restart after an extraction timeout or a memory error | Inline status in the Repair sheet, or the banner if the sheet is closed | T: Restarting color engine… | – | 30 s → `engine-failed` | Restarting color engine |
| `engine-restarted` | success | `cv-ready` after a restart that the user asked for | Inline in the Repair sheet if it is open (3.10), else toast (3 s) | T: Color engine restarted | – | – | Color engine restarted |

### 3.2 Photo and extraction

| id | kind | Trigger | User sees (where) | Copy | Recovery | Timeout → next | Announce |
|---|---|---|---|---|---|---|---|
| `empty-library` | idle | Library has no palettes | `#library-empty` card. The same text is the tip on the start view's empty state (no onboarding flow) | T: Choose a photo to extract its colors · B: Palettes you save appear here. Your library lives only in this browser on this device. · Btn: Choose photo, Use camera | The two buttons | – | – |
| `unsupported-file` | error | The file is not `image/*`, or it is over 30 MB | `#start-message` under the drop zone (inline, close to the problem; not a toast, because the user needs time to read it) | Not an image: T: This file isn’t a photo. Choose a JPEG, PNG or WebP image. · Too large: T: This photo is larger than 30 MB. Choose a smaller one. · Btn: Choose another photo | Opens the picker again | – | This file isn’t a photo (or: This photo is too large) |
| `decoding` | waiting | A valid file or a camera frame is being read and shrunk | The photo area shows the photo as soon as it can, with the inline status beside or under it (never over the photo) | T: Reading photo… | – | 10 s → `decode-failed` | Reading photo |
| `decode-failed` | error | `createImageBitmap` rejects, or 10 s | Photo area | T: Can’t read this photo. Try a JPEG, PNG or WebP image. · Btn: Choose another photo | New photo | – | Can’t read this photo |
| `extracting` | waiting | Job sent to the engine (auto after a photo, or Update palette) | `#result-status` beside the palette area, indeterminate indicator. The photo stays visible. Choose another photo and Settings stay enabled; Save is disabled | T: Finding colors… | A new photo or Update cancels the wait (the engine is restarted behind the scenes if needed) | 20 s (scales with the image size) → `extract-timeout` | Finding colors |
| `extract-timeout` | error | 20 s without a result. The engine is restarted automatically | `#result-status` in the palette area. The photo stays | T: This took too long. Try fewer colors or a smaller size. · Btn: Try again, Settings | Try again repeats the job. Settings opens `#sheet-settings` focused on Image size | – | Extraction took too long |
| `extract-error` | error | Engine returns `error` (`BAD_INPUT`, `KMEANS_FAILED`, `OOM`, `PROTOCOL`) | `#result-status` | T: Couldn’t find colors in this photo. Try another photo or fewer colors. · Btn: Try again, Choose another photo | As the buttons say | – | Couldn’t find colors in this photo |
| `palette-ready` | success | `result` received | `#palette-list` filled. Focus moves to `#result-title` (see 6.2). Save becomes enabled | T: 6 colors found (use "1 color found" if singular) · Btn: Save to library, Copy all, Update palette | Optional re-run | – | Palette ready, 6 colors |

If the photo has fewer distinct colors than the number requested, show the colors that exist and add under the list: "This photo has only 4 main colors."
(no error).

### 3.3 Saving and the library

| id | kind | Trigger | User sees (where) | Copy | Recovery | Timeout → next | Announce |
|---|---|---|---|---|---|---|---|
| `saving` | waiting | Save tapped | The Save button shows "Saving…" and is `aria-disabled`. Nothing else blocks | T: Saving… | – | 10 s → `save-error` | Saving |
| `saved` | success | Transaction complete | Toast with View. Save button becomes "Saved"; "Choose another photo" becomes primary | T: Saved to library · Btn: View | View opens `#view-library` with the new tile focused. Exit: leaving the Extract view (Library tab, View, opening any palette) clears the saved result (photo and palette released), and the Extract tab then shows `#view-start`; the palette stays in the library (rule 3a). Pressing the Extract tab while on the result does not clear it. "Choose another photo" starts a new photo as before | – | Saved to library |
| `save-error` | error | Any save problem other than quota (rare) | Inline under the Save button. The palette stays on screen | T: Couldn’t save this palette. Try again. · Btn: Try again, Open Repair | Try again | – | Couldn’t save this palette (assertive) |
| `storage-full` | error | `QuotaExceededError` on save or import | Inline under the Save button (palette stays on screen), plus an estimate line when known: "Using 4.8 MB of 5 MB." | T: Storage is full. Export your library or delete old palettes, then save again. · Btn: Export, Open library | Export downloads the backup. Open library lets the user delete old palettes, then come back and save (the unsaved palette is kept in memory while the app stays open) | – | Storage is full (assertive) |
| `library-loading` | waiting | App start, opening the DB | `#library-loading` in the library view. Extraction is not blocked | T: Loading library… | – | 10 s → `db-open-failed` | – (not announced; fast in practice) |
| `library-list` | idle | Palettes exist | Tile grid, count, the "lives only in this browser" note | T (note): Your library lives only in this browser on this device. Clearing site data or using a private window removes it. Export a backup now and then. · count: 12 palettes (1 palette) | – | – | – |
| `db-open-failed` | error | Open throws (private mode, storage blocked, unknown error) or 10 s | `#banner-db`. Extraction still works. Save is `aria-disabled` with the hint "Saving isn’t available right now." | T: The library can’t open. This can happen in a private window or when the browser blocks storage. You can still find colors. · Btn: Try again, Open Repair | Try again re-opens. Repair can export what exists and reset | – | The library can’t open (assertive) |
| `db-blocked` | blocked | `onblocked` during an upgrade | `#banner-db` | T: Close other tabs of this app to finish updating. · Btn: Try again | Close the other tabs, then Try again. The upgrade continues by itself once they close | 10 s → `repair` | Close other tabs to finish updating |
| `db-outdated` | blocked | `onversionchange` (another tab upgraded; this tab closed its connection) | `#banner-db` | T: This app was updated in another tab. Reload to keep working. · Btn: Reload | Reload | – | Reload to keep working |
| `db-version-error` | blocked | `VersionError` (this tab runs an older copy) | `#banner-db` | T: A newer version of this app is available. Reload to get it. · Btn: Reload | Reload | – | A newer version is available. Reload to get it |
| `repair` | error | `db-blocked` timed out, or the DB stays broken | `#banner-db` text changes. The sheet does **not** open by itself (no alert on launch) | Banner T: The library can’t open. Open Repair to export what you can or reset app data. · Btn: Open Repair. Sheet intro (when opened): The library can’t open. Export what you can, then reset app data. | Repair sheet, section 4 | – | The library can’t open |

### 3.4 Delete, undo, rename, favorite, copy

| id | kind | Trigger | User sees (where) | Copy | Recovery | Timeout → next | Announce |
|---|---|---|---|---|---|---|---|
| `deleted` | success | Delete on a tile or the saved view. **No confirmation alert** (common and undoable). The palette is deleted from storage at once (no pending-delete state); Undo calls `restorePalette` to put it back | The tile disappears at once. Toast. Focus moves to the next tile's open button (else the previous, else `#toast-undo`) | T: Deleted “Sunset” · Btn: Undo | Undo button, or Ctrl/⌘+Z while the toast is visible | 6 s → the toast closes and Undo is no longer offered (nothing more to commit). The timer pauses while the toast has hover or focus. A second delete replaces the toast: Undo restores only the latest one | Deleted Sunset. Undo available |
| `restored` | success | Undo | The tile returns to its original position, scrolls into view and gets focus | T: Restored “Sunset” | – | – | Restored Sunset |
| `renaming` | idle | Rename tapped | `#dialog-rename` with one field, prefilled and selected. Cancel / Save | T: Rename palette · field label: Name · Btn: Save, Cancel | Cancel or Esc closes with no change | – | – |
| `rename-empty` | error | Save with an empty name | Inline under the field, `aria-describedby` and `aria-invalid="true"`, focus stays in the field | T: Enter a name for this palette. | Type a name | – | Enter a name for this palette |
| `renamed` | success | Rename saved | Dialog closes, focus returns to that tile's Rename button | T: Renamed to “Forest” (toast, 3 s) | – | – | Renamed to Forest |
| `favorite-on` / `favorite-off` | success | Favorite toggled | Button state flips (`aria-pressed`) | – (visual only) | Toggle again | – | Added “Sunset” to favorites / Removed “Sunset” from favorites |
| `copied` | success | Swatch or Copy HEX | "Copied" tag beside the HEX text for 1.5 s, toast | T: Copied #E76F51 (toast, 2 s) | – | – | Copied #E76F51 |
| `copied-rgb` | success | Copy RGB | Toast, 2 s | T: Copied rgb(231, 111, 81) | – | – | Copied rgb(231, 111, 81) |
| `copied-all` | success | Copy all | Toast, 2 s | T: Copied 6 colors | – | – | Copied 6 colors |
| `copy-error` | error | Clipboard write rejected | Toast, 5 s. The HEX text stays selectable | T: Couldn’t copy. Select the code and copy it yourself. | Select the text | – | Couldn’t copy |

### 3.5 Export and import

| id | kind | Trigger | User sees (where) | Copy | Recovery | Timeout → next | Announce |
|---|---|---|---|---|---|---|---|
| `export-empty` | idle | Library has no palettes | Export is `aria-disabled` with a hint | T: Nothing to export yet. | Save a palette first | – | – |
| `exporting` | waiting | Export tapped | Button shows "Exporting…" | T: Exporting… | – | 15 s → `export-error` | Exporting |
| `export-done` | success | File handed to the browser's download | Toast, 6 s; inline in the Repair sheet or Reset dialog when started from there (3.10) | T: Library exported · B: Saved as palette-library-2026-12-04.json. Small preview pictures aren’t included. | – | – | Library exported, 12 palettes |
| `export-error` | error | Export throws or 15 s | Inline under the buttons | T: Couldn’t export the library. Try again. · Btn: Try again, Open Repair | Try again | – | Couldn’t export the library |
| `importing` | waiting | A file was chosen | Button shows "Importing…" | T: Importing… | – | 15 s → `import-failed` | Importing |
| `import-done` | success | Import written | Toast 6 s. New tiles appear. Focus stays on Import | T: Imported 12 palettes (add "· 3 were already in your library" when some matched by id) | – | – | Imported 12 palettes |
| `import-failed` | error | File isn't valid JSON, `schema` is missing or unknown, or 15 s | Inline | T: This file isn’t a palette backup. Choose a file you exported from this app. · newer schema: T: This backup is from a newer version of the app. Reload this page and try again. · Btn: Choose another file | New file | – | Can’t import this file |

### 3.6 Camera

The "Use camera" button is the only trigger for the permission prompt (HIG privacy: ask when the feature is used). The line under it is the purpose
string: "The camera takes one photo to find its colors. It never leaves this device." (`#camera-purpose`).

| id | kind | Trigger | User sees (where) | Copy | Recovery | Timeout → next | Announce |
|---|---|---|---|---|---|---|---|
| `camera-insecure` | blocked | Page loads where `navigator.mediaDevices` is missing (not HTTPS, or an embedded frame) | `#camera-purpose` is replaced by the message and `#btn-use-camera` is `aria-disabled` (explained, never silently dead) | T: The camera needs a secure page (https). Choose a photo instead. · Btn: Choose photo | Choose photo | – | – (static text on the page; if the disabled button is activated, announce the same text) |
| `camera-asking` | waiting | Tap Use camera. Tracks are not started until the browser answers | `#view-camera` with `#camera-message` | T: Waiting for camera permission… · B: Allow camera access in the address bar. · Btn: Cancel | Cancel returns to the start view | 15 s → `camera-no-answer` | Waiting for camera permission |
| `camera-ready` | success | Permission granted, video playing | Live preview, Take photo is the primary button | T: Point the camera at what you want to capture. · Btn: Take photo, Cancel | – | – | Camera is on. Press Take photo |
| `camera-no-answer` | error | 15 s with no answer | `#camera-message` | T: The camera didn’t respond. Allow camera access in your browser’s address bar, or choose a photo instead. · Btn: Try again, Choose photo | Try again re-asks | – | The camera didn’t respond |
| `camera-denied` | error | `NotAllowedError` | `#camera-message` (text, never only an icon) | T: Camera access is off. Turn it on in your browser’s site settings, or choose a photo instead. · Btn: Choose photo, Try again | Choose photo (file picker). Try again after changing the setting | – | Camera access is off |
| `camera-none` | error | `NotFoundError` | `#camera-message` | T: No camera found. Connect a camera or choose a photo instead. · Btn: Choose photo, Try again | As the buttons say | – | No camera found |
| `camera-busy` | error | `NotReadableError` | `#camera-message` | T: The camera is in use by another app. Close it, then try again, or choose a photo instead. · Btn: Try again, Choose photo | As the buttons say | – | The camera is in use by another app |
| `camera-unavailable` | error | `OverconstrainedError`, `AbortError` or any other error | `#camera-message` | T: The camera can’t start. Choose a photo instead. · Btn: Choose photo, Try again | As the buttons say | – | The camera can’t start |

Camera rules: after Take photo, stop every track at once (the camera light goes off), then run the normal `decoding` → `extracting` flow. Leaving the
view by any route (Cancel, Esc, tab change, Back) also stops the tracks. Every camera error screen has "Choose photo", so a person without a camera
still finishes the task.

### 3.7 Repair, reset and storage

| id | kind | Trigger | User sees (where) | Copy | Recovery | Timeout → next | Announce |
|---|---|---|---|---|---|---|---|
| `repair-open` | idle | `#btn-repair`, or Open Repair in a banner | `#sheet-repair` | See section 4 | – | – | – (dialog title is announced by the browser) |
| `reset-step-1` | blocked | "Reset app data…" in Settings (`#btn-settings-reset-data`) or Repair (`#btn-open-reset`), or "Reset app data" in the footer (`#btn-footer-reset`) | `#dialog-reset` step 1 (alert style). Default focus: Export first. Closing returns focus to the button that opened it. **From the footer there is no sheet:** Cancel or Esc closes only the dialog and focus returns to `#btn-footer-reset` | T: Reset app data? · B: This deletes all saved palettes and settings from this browser. This can’t be undone. Export first to keep a backup. · Btn: Export first, Continue, Cancel | Export first runs the export, then stays on this step and shows "Library exported. You can continue now." inline in the dialog (3.10; no toast behind the modal). Cancel or Esc closes | – | Export your library first? |
| `reset-step-2` | blocked | Continue | Same dialog, step 2. Default focus: Cancel (the safe choice). The destructive button is last and uses the danger style | T: Delete all app data? · B: This deletes every saved palette, preview and setting from this browser. This can’t be undone. · Btn: Cancel, Delete all app data | Cancel | – | Delete all app data? |
| `resetting` | waiting | Delete all app data | Dialog shows "Deleting…" and the buttons are disabled | T: Deleting… | – | 10 s → `reset-blocked` | Deleting |
| `reset-blocked` | error | `onblocked` on delete, or 10 s | Dialog, inline | T: Close other tabs of this app, then try again. · B: If you close them, the app data will be deleted then. · Btn: Try again, Cancel | A blocked delete may still complete when the other tab closes, so the app data can be deleted on its own. Try again re-checks; on completion `reset-done` shows | – | Close other tabs, then try again |
| `reset-pending` | warning | Delete still waiting after Continue, other tabs open | Dialog, inline. Button becomes Close | T: Other tabs of this app are still open. Close the other tabs and the reset finishes by itself. | Close other tabs; `reset-done` shows when it completes | – | Other tabs of this app are still open |
| `reset-done` | success | Database deleted and re-created | Only the dialog closes; the sheet it came from (Settings or Repair) stays open, refreshed, and focus returns to the button that opened the dialog. If the delete finished late (after other tabs closed), the dialog and both sheets close instead. **Opened from the footer** (`#btn-footer-reset`): no sheet exists, so only the dialog closes, in the normal and the late path alike, and focus returns to `#btn-footer-reset` (it lives in the footer, which is never re-rendered). Fallback if that button is somehow missing or not focusable: focus the current view's `h1` (`tabindex="-1"`, 6.2). If the opener of a Settings or Repair reset is gone, focus goes to the current view's h1, never to the footer button. Focus is never left on `<body>`. Start view or library shows `empty-library`. Settings return to defaults. Toast | T: All app data deleted. The app is empty now. | – | – | All app data deleted. The app is empty now |
| `reset-error` | error | Any other failure | Dialog inline | T: Couldn’t delete the app data. Close other tabs and reload the page. · Btn: Reload, Cancel | Reload | – | Couldn’t delete the app data |
| `storage-unknown` | idle | `navigator.storage.estimate` missing | In Repair, storage row | T: Storage details aren’t available in this browser. | – | – | – |

### 3.8 Timeout and toast timings (single source for Loom's `config.js`)

If a row elsewhere in this spec gives a different number, this table wins.

| Wait | Limit | Leads to |
|---|---|---|
| Engine start (`cv-ready`) | 30 s | `engine-failed` / `engine-offline` |
| Engine restart | 30 s | `engine-failed` |
| Reading photo | 10 s | `decode-failed` |
| Finding colors | 20 s (scale with image size) | `extract-timeout` |
| Camera permission | 15 s | `camera-no-answer` |
| Library opens | 10 s | `db-open-failed` |
| Library blocked by another tab | 10 s | `repair` |
| Save | 10 s | `save-error` |
| Export, import | 15 s | `export-error`, `import-failed` |
| Reset app data | 10 s | `reset-blocked` |
| Undo window (`deleted` toast) | 6 s | Toast closes, Undo gone (delete already stored) |
| Copy toasts (`copied`, `copied-rgb`, `copied-all`) | 2 s | Toast closes |
| `copy-error` toast | 5 s | Toast closes |
| `restored`, `renamed`, `engine-restarted`, `reset-done` toasts | 3 s | Toast closes |
| `saved`, `export-done`, `import-done` toasts | 6 s | Toast closes |
| "Copied" tag beside HEX | 1.5 s | Tag disappears |

Toasts and banners are not live regions; the text goes to `#status`. Toasts pause while hovered or focused.

### 3.10 Feedback while a dialog is open
A modal `<dialog>` makes the page behind inert, so a toast there would be missed or unreachable. Rule: an action that starts **inside** `#sheet-settings`,
`#sheet-repair`, `#dialog-reset` or `#dialog-rename` reports its result in that dialog's inline feedback line (`data-role="feedback"`), next to the button
that was pressed, and keeps it until the dialog closes or the next action. This covers `engine-restarted` ("Color engine restarted"), `export-done`
("Library exported") including "Export first" in `reset-step-1`, `reset-blocked`, `reset-error` and `rename-empty`. The same text still goes to `#status`.
Results that happen after a dialog closes (`renamed`, `reset-done`) use the toast. As a backup, the toast region is a top-layer popover, so a toast
raised while a dialog is open is still visible above it.

### 3.9 Differences from `states.json` (the checked example)
Decided by Atlas:
1. Camera permission limit: **15 s** here (00 §4.2 and skill `browser-image-acquisition`); `states.json` says 20 s.
2. `engine-failed` offers **Try again** (restart the worker, 00 §4.1 step 4) and **Open Repair**; `states.json` offers only Reload. Reload stays in How to recover.
3. Delete is immediate in storage; Undo restores through `restorePalette`. There is no pending-delete state.
4. After a `reset-blocked` timeout the copy says "Close other tabs of this app, then try again." and that the library will be reset once they close.
5. `camera-denied` adds Try again. `unsupported-file` is inline, not a toast (an error needs to stay long enough to read).
6. New states: `engine-offline`, `engine-restarting`, `engine-restarted`, `unsupported-file`, `extract-error`, `saving`, `save-error`, `library-loading`,
   `db-open-failed`, `db-version-error`, `rename-*`, `favorite-*`, `copy-*`, export and import states, camera-insecure/ready/none/busy/unavailable, and the
   reset states.
7. Undo toast is 6 s (HIG example), longer than the 4 s default toast. All other toasts: see 3.8.

## 4. Repair screen (`#sheet-repair`)

A glass sheet (`<dialog>`, title `h2` "Repair", Close button top end `#btn-repair-close`). It is reachable from the toolbar at all times and also when the
engine or the database is broken. It never needs the engine or the database to open (it reads each status separately and shows "Not available" when one
is down). The intro adapts: normal → "Something not working? Try these steps in order."; `repair` state → "The library can’t open. Export what you can, then
reset app data."

Sections, in this order (least to most destructive):

1. **Color engine** (`#repair-engine`)
   - Status row: Ready / Starting… / Didn’t start. Memory: "Engine memory: 128 MB" (from the `info` message `heapBytes`; "Not available" if the engine is down).
   - Button **Restart engine** → `engine-restarting` → `engine-restarted`. Explanation: "Fixes a stuck or slow color engine. Your saved palettes are not touched."
2. **Library** (`#repair-library`)
   - "12 palettes saved in this browser." Button **Export library** (same as `#btn-export`, JSON without previews). Explanation: "Makes a backup file you can import later."
   - **Safari note** (`#repair-safari`, section 4.2). Hidden unless the library error is visible.
3. **Storage** (`#repair-storage`)
   - Used: "Using 4.8 MB of 2.0 GB" (`navigator.storage.estimate()`, approximate; say "about").
   - Persistence (`navigator.storage.persisted()`):
     - Yes → "Protected. The browser keeps your saved palettes unless you clear site data."
     - No → "Not protected. The browser may remove saved palettes if the device runs low on space. Export a backup now and then."
     - Unknown → "Storage details aren’t available in this browser."
   - Note: "Your library lives only in this browser on this device. Clearing site data or using a private window removes it."
4. **Reset app data** (danger zone, last, visually separated). Button **Reset app data…** (`#btn-open-reset`, destructive style, never the default focus)
   → the two-step confirmation in 3.7 (Export first → Continue → Delete all app data). Explanation: "Deletes all saved palettes and settings in this browser."
5. **Technical details** (`#repair-details`, a `<details>`, closed by default; the only place besides the How it works page where technical words appear):
   OpenCV version "OpenCV 4.13.0", engine memory in bytes, database name and version ("palette-extractor, version 1"), site address (origin), and whether
   the page is secure. Include a "Copy details" button so a person can paste them to someone who helps.

Initial focus: the Restart engine button, or in the `repair` state the Export library button. Close returns focus to the control that opened it. Esc closes.

### 4.1 How to recover (user text, shown in Repair under "Need more help?" in a `<details>`, and on `how-it-works.html` under the last heading)

> **If something is stuck or looks wrong, try these steps in order.**
> 1. **Wait a moment.** The first start downloads about 11 MB, which can take a while on a slow connection. After 30 seconds the app tells you if it didn’t start.
> 2. **Try again.** Use the Try again button, or open Repair and choose Restart engine. Your saved palettes are not touched.
> 3. **Reload the page.** This always clears a stuck color engine. Your library stays.
> 4. **Close other tabs of this app.** An older tab can block an update. Then reload.
> 5. **Export your library** from Repair. This makes a backup file.
> 6. **Reset app data** in Repair or Settings. This deletes all saved palettes and settings in this browser, so export first.
> 7. **Still stuck?** Advanced: in Chrome press F12, open the Application tab, choose Storage, tick IndexedDB and select Clear site data. This deletes all
>    saved palettes for this site. Export first if you can.
>
> Your library lives only in this browser on this device. No copy exists on a server.

### 4.2 Safari note: "The library can't open" in Safari on a Mac (added 2026-12-05, fallback if the code fix does not hold)

**Where it lives (decision).** A separate note, **not** a step in 4.1. Reasons: (1) it only applies to one browser and one error, so it should not
lengthen the 7 steps everyone reads; (2) 4.1 is mirrored word for word on How it works and checked by a test, and a separate block leaves that
test and the 7-step list untouched; (3) a person with the error sees the fix next to Export library, not hidden in a closed "Need more help?" disclosure.
Step 7 "Still stuck?" is unchanged (it is Chrome-only and destructive; this note is neither).

**Repair sheet.** Markup: `div.callout#repair-safari[role=group][aria-labelledby=repair-safari-title]` (it reuses the callout look), inside section 2
(Library), after the Export library explanation and **outside** `#repair-help-body` (the parity test reads the first and last `p` of that element).
The title is `p#repair-safari-title` with a `strong` inside (the id is on the `p`), followed by the intro `p` and an `ol.step-list` with 3 `li`.
The `hidden` attribute sits on `#repair-safari` itself and is derived from the banner state: it is not hidden only when `#banner-db` has
`data-state` `db-open-failed` or `repair` (the library can't open). It stays hidden for `db-blocked`, `db-outdated` or `db-version-error`.
No browser sniffing: the title names the browser, so other browsers can skip it. Not announced separately (the banner already announces the error).
Inside the dialog the title is a `p` with `strong`, not a heading, so the sheet's heading order stays unchanged. In the Repair sheet both lists
(the recovery help list and the Safari list) have `class="step-list"`.

**How it works.** Always visible (static HTML). The Safari block goes **last in section 6**, after the "Open the app" link `p`, so the general link
paragraph does not fall under the Safari subsection: `h3#safari`, one intro `p`, one `ol.step-list` with 3 `li`. Same words as the Repair note.

**Copy (final).** Menu path is Apple's wording: Safari → Settings… → Privacy → “Prevent cross-site tracking”.

> **If the library can’t open in Safari** (title)
> This can happen in Safari on a Mac. Try these in order. (intro)
> 1. **Reload the page.** Then check the library again.
> 2. **Export what you can.** Choose Export library in Repair. This makes a backup file.
> 3. **Test one setting, only if you want to.** Choose Safari → Settings… → Privacy, untick “Prevent cross-site tracking” and reload the page. If the
>    library opens, that setting was the cause. Tick it again afterward, because it protects your privacy on every website.

Rules: presented as an optional, temporary test and never as a recommendation (the setting protects every site, so the note says to turn it back on).
Reload and Export come first. No "we". Title and step leads follow section 5 (sentence case, full sentences end with a period). On How it works the steps
say "Choose Export library in Repair", the same words, because the page is outside the app. The privacy line stays true: nothing leaves the device
either way. Unverified: no WebKit here, so the cause and the menu names are from the owner's report and Apple's Safari Settings wording; Vera or the
owner should confirm on a real Mac.

**Constants for `copy.js`:** `SAFARI_TITLE`, `SAFARI_INTRO`, `SAFARI_STEPS` (array of `[bold lead, text]`, as `RECOVER_STEPS`).

## 5. Copy guidelines

- **Voice:** calm, kind, specific. Say what happened and what to do next. Never blame the person ("invalid", "illegal", "you must", "failed to",
  "error occurred" are banned). Never "we" (HIG Writing: unclear who "we" is). Use the thing as the subject: "The camera didn’t respond."
- **Sentence case** everywhere, including buttons and titles ("Save to library", "Choose another photo"). Buttons are verbs. No exclamation marks.
- **Punctuation:** status lines and button labels have no final period ("Finding colors…"). Full-sentence messages end with a period. Errors are full sentences
  that give a next step. Use "…" (one character) for waits. Use curly quotes around names: Deleted “Sunset”.
- **Glossary (use only these words):** palette · color · library · photo · camera · extract (verb, button) · save · delete · undo · export · import · storage ·
  color engine (for the OpenCV worker). American spelling ("color").
- **Never in normal copy:** OpenCV, Wasm, WebAssembly, worker, IndexedDB, quota, k-means, cluster, centroid, Lab, heap, transaction, cache. Exceptions:
  `#repair-details` (OpenCV version, memory, database name) and the How it works page, which explains these words on purpose.
- **Settings labels in plain words:**
  - "Number of colors" (2–12, default 6; the app clamps to this range).
  - "Color matching": **Natural (recommended)** = Lab, **Simple** = RGB. Help: "Natural matches how people see color. Simple is a little faster."
  - "Photo size": 150 / **200 (recommended)** / 300 / 400 px. Help: "Larger sizes can find finer colors but take longer."
  - "Accuracy": Fast (1 try) / **Balanced (3 tries, recommended)** / Careful (5 tries). Help: "Careful takes longer and may give steadier results."
  - Footer of the sheet: "Changes apply to the next photo." Buttons: Done (primary), Reset to defaults.
  - **Danger section** (last in the sheet, below the footer buttons, visually separated): button **Reset app data…** (`#btn-settings-reset-data`, destructive style,
    never the default focus) with the line "Deletes all saved palettes and settings in this browser." It opens the same two-step dialog as Repair (3.7).
  - Settings are saved as soon as they change (the Done button only closes). Cancel is not needed. Reset to defaults is a plain button with no confirmation (it only
    restores four settings).
- **Where messages live:** next to the thing they describe (inline), banners for app-wide problems, toasts only for confirmations. No alert on launch. Alerts
  (`<dialog>`) only for the uncommon, destructive, non-undoable Reset.
- **Numbers and units:** "6 colors", "1 color"; "12 palettes", "1 palette"; dates "4 Dec 2026"; sizes "4.8 MB"; shares as whole percent.
- **Privacy line (footer):** "Photos and palettes stay on this device." Library statement (library header, empty state, Repair, How it works): "Your library
  lives only in this browser on this device."

## 6. Accessibility spec (WCAG 2.2 AA; HIG Accessibility)

### 6.1 Keyboard order
Everything works without a pointer. Tab order follows reading order; no positive `tabindex`. Real elements only (`<button>`, `<a>`, `<input>`, `<dialog>`).

| View | Order |
|---|---|
| Any | `#skip-link` → `#nav-extract` → `#nav-library` → `#btn-settings` → `#btn-repair` → banner buttons (if any) → view content → footer links (How it works → Resources → **Source code** → **`#btn-footer-reset`**, last tab stop of the page) |
| `#view-start` | `#btn-choose-photo` → `#btn-use-camera` → any message button. Enter or Space on the primary opens the picker. The drop zone has no tab stop; dropping is a pointer extra |
| `#view-camera` | `#btn-capture` → `#btn-camera-cancel` (Esc cancels). When an error shows, its buttons come first |
| `#view-result` (unsaved) | Photo (not focusable) → swatches (each: copy HEX button, then Copy RGB) → `#btn-copy-all` → `#stepper-k` → `#btn-update` → `#input-name` → `#btn-save` → `#btn-new-photo` |
| `#view-library` | `#filter-favorites` → `#btn-export` → `#btn-import` → each tile (open, favorite, rename, delete) → "Show more" |
| Sheets and dialogs | See 6.2 |

### 6.1a Footer (testable numbers)
| Check | Requirement |
|---|---|
| Names | Links: "How it works", "Resources", "Source code". Button: "Reset app data", no ellipsis by owner request, though it still opens the two-step confirmation (visible text = accessible name, no `aria-label`) |
| Source code link | `href` is the repository URL, `rel` contains `noopener`, no `target` attribute |
| Reset button | `type="button"`, no `aria-haspopup`. Enter and Space both open `#dialog-reset` at step 1. Nothing is deleted until step 2 "Delete all app data" |
| Target size | Each of the four footer controls is at least 44 × 44 CSS px (bounding box), at 320 px viewport width too |
| Spacing | Gap between `#btn-footer-reset` and the nearest footer link is at least 24 px when in the same row and at least 16 px (`--space-4`) when wrapped to its own row, measured box to box. They never overlap |
| Contrast | Text at least 4.5:1 against the page background in light (`--danger` #c4271d on #f2f2f7 = 5.15:1) and dark (#ff6961 on #000 = 7.45:1), also with `prefers-contrast: more`. Link text at least 4.5:1 too. No glass behind the footer text |
| Focus | Visible ring, at least 2 px, `--focus-ring`, 3:1 against the footer background, not clipped (offset) |
| Not color only | The button says "Reset app data" and is underlined like the links, so red is not the only cue. The underline is 2 px thick under `prefers-contrast: more` (testable via computed `text-decoration-thickness`). In forced colors it uses system colors and keeps its text and underline |
| Tab order | `#skip-link` … → "How it works" → "Resources" → "Source code" → `#btn-footer-reset` |

Shortcuts: Ctrl/⌘+Z undoes the last delete while the toast is visible. No other single-key shortcuts (avoids 2.1.4 conflicts). Esc closes sheets and the camera.

### 6.2 Focus
- **Focus is always visible:** a ring at least 2 px thick (Sable uses 3 px) using `--focus-ring`, 3:1 or better against both the glass chrome and the page, in light, dark and high contrast, offset
  so it is never clipped by a rounded corner (WCAG 2.4.7, 2.4.11).
- **Focus is never lost.** After a view change, focus moves to that view's `h1` (`tabindex="-1"`): the result after `palette-ready`, the library tab, and
  the start view on "Choose another photo". After delete, to the next tile (see `deleted` in 3.4). After Undo, to the restored tile. After a dialog closes, back to the
  control that opened it. After Save, focus stays on `#btn-save` (now "Saved", `aria-disabled`, still focusable). After rename, to that tile's Rename button.
- **Sheets and dialogs** use `<dialog>.showModal()`: the page behind is inert, Tab stays inside (focus trap), Esc closes, and focus returns to the opener.
  Loom must still test the trap (older browsers) and add a manual trap if `inert` is not honored. Initial focus: Settings → first control; Repair → Restart
  engine; Rename → the field with text selected; Reset step 1 → Export first; **Reset step 2 → Cancel** (never the destructive button). Each has an
  accessible title (`aria-labelledby` the heading).
- **Focus after the reset dialog closes:** when it was opened from the footer, focus returns to `#btn-footer-reset`. If the opener of a Settings or Repair reset is gone,
  focus goes to the current view's h1, never to the footer button. Focus is never left on `<body>`.
- Dropping a file moves focus to the result heading once the result is ready.

### 6.3 Status and live regions
- **One** polite region, `#status` (`role="status"`, `aria-live="polite"`, `aria-atomic="true"`), present from first paint. Everything in the "Announce" column
  goes there. To re-announce the same text, clear it and set it in the next frame (as in `examples/02-delete-with-undo/library.js`). Toasts and banners are **not**
  live regions (no double announcing). Visible status text (`#result-status`, banners, dialog feedback lines) is plain text, not live.
- **Assertive**, `#status-urgent` (`role="alert"`): only when a person might wrongly believe their data is safe or they cannot continue: `save-error`, `storage-full`,
  `db-open-failed`. Everything else, including `extract-timeout` and camera errors, is polite because the user is already looking at that area.
- Progress announcements are short and not repeated: say "Finding colors" once, not every stage.

### 6.4 Names and text alternatives
- **Swatch button name:** `Color {i} of {n}, {HEX}, {description}, {share} percent`. Example: `Color 1 of 5, #E76F51, terracotta-ish orange, 31 percent`.
  `{description}` comes from Alex's function (assumed `describeColor(rgb) → string`, e.g. "terracotta-ish orange"; the exact name and signature are Alex's to
  define). If it returns nothing, drop that part (`Color 1 of 5, #E76F51, 31 percent`). Share is a whole number; under 1 shows "less than 1 percent".
- Palette list: `aria-label="Palette, 6 colors"`. Tile open button: `{name}, {n} colors, saved {date}`. Delete / Rename / Favorite include the palette
  name. `#btn-use-camera` describes its purpose line. Dialog titles name the task.
- Photo `alt`: "Your photo". Library thumbnails: `alt=""` (the tile button already has the name). The share bar is `aria-hidden`.
- **Never color alone:** every swatch shows its HEX and percent as text. Error and success states have words and an icon, not color only. Camera
  problems are explained in text (not only a camera icon).
- Language: `<html lang="en">`. Page `<title>` changes per view ("Library · Color Palette Extractor").

### 6.5 Visual and motion
- **Targets:** 44 × 44 CSS px for every button, tile action, swatch chip and toolbar item (WCAG minimum is 24; 44 is the HIG). Keep 8 px between targets.
- **Contrast:** body text 4.5:1, large text and UI borders 3:1. Over glass, measure against the worst backdrop (a bright and a dark photo). If not
  guaranteed, raise the surface opacity. The HEX text on each swatch chip is black or white, chosen to reach 4.5:1 (Alex).
- **Reduced motion** (`prefers-reduced-motion: reduce`): no sheet slide or spring, no pulsing swatches, no parallax. Use an instant change or a 100 ms fade. The
  "Finding colors…" indicator becomes static text plus a non-animated bar.
- **Reduced transparency / more contrast** (`prefers-reduced-transparency: reduce`, `prefers-contrast: more`): toolbar, sheets, toasts and banners become solid
  (`--surface-solid`) with a visible border. Provide the same solid fallback where `backdrop-filter` is not supported.
- **Reflow and zoom:** works at 320 CSS px width and 200% text zoom with no horizontal scroll (at 320 px the library grid is 1 column and the palette list is 2 columns).
- **Photos and swatches stay solid and true-color.** Glass only on chrome and controls.
- **Timing:** the Undo toast pauses while it has hover or focus (WCAG 2.2.1). Nothing times out silently; every limit leads to a state in section 3.

### 6.6 Test hooks for Vera
Keyboard-only run of: choose photo → save → library → delete → Undo (Ctrl+Z) → rename → export; camera denied; storage full (simulated quota); two tabs (blocked).
axe or Lighthouse in Chromium on all views and sheets; check names of swatches, tiles and dialogs; check that `#status` text changes for every row in 3.x
with an "Announce" value; check focus after each step above; check 320 px reflow and `prefers-reduced-motion`.

## 7. Page outline: "How it works" (`how-it-works.html`, `#page-how`)

The page tells the story of one photo: first as a four-tile overview, then one section per technology (OpenCV.js, WebAssembly, IndexedDB), then recovery,
hosting, accessibility and credits. Plain words first; each technical name is explained the first time it appears (section 5 allows these words on this
page). Same toolbar as the app. Loom pastes the copy below exactly as written (curly quotes and apostrophes included). If this section and the plan draft
differ, this section wins.

### 7.1 Page order (top to bottom)

| # | Element | Markup | Id |
|---|---|---|---|
| 0 | Skip link, toolbar (`aria-current="page"` on How it works), back link, title, subtitle | unchanged shell, then `a.page__back`, `h1`, `p.page__lede` | `#page-how` on `main` |
| 1 | Lead paragraph | `p.page__intro` | – |
| 2 | Journey diagram, 4 tiles | `ol.journey[role=list][aria-label]` | – |
| 3 | OpenCV.js section, with its Lab sub-section | `h2`, 2 `p`, `ol.step-list` (4 `li`), 1 `p` note, `h3`, 1 `p` | `#opencv`, `#kmeans` (on step 2 `li`), `#lab` |
| 4 | WebAssembly section, with 2 sub-sections | `h2`, 2 `p`, `h3` + `p`, `h3` + `p` | `#wasm`, `#worker`, `#memory` |
| 5 | IndexedDB section: what is saved, "What this means for you" callout, updates | `h2`, 2 `p`, `aside.callout`, `h3` + 2 `p` | `#indexeddb`, `#privacy` (on the `aside`), `#privacy-title` (its `h3`), `#updates` |
| 6 | When something goes wrong | `h2`, bold intro `p`, `ol.step-list` (7 `li`), outro `p`, link `p`, then the Safari block (`h3`, `p`, `ol.step-list` with 3 `li`) | `#recover` |
| 7 | Where it runs | `h2`, 1 `p` | `#where` |
| 8 | Accessibility | `h2`, 1 `p` | `#a11y` |
| 9 | Credits | `h2`, 1 `p` | `#credits` |
| 10 | Closing cards | `nav.link-cards[aria-label="Where to next"] > ul[role=list] > li > a.link-card` (2 cards), the same markup as `resources.html` | – |

No table of contents. The journey diagram is the overview, and the seven `h2` headings give screen reader users a heading list to jump by. The old `#what`
section is merged into the lead paragraph, so `#what` no longer exists. `#privacy-title` is new (the callout needs a heading id for `aria-labelledby`).

### 7.2 Exact copy

**0. Header**
- `h1`: How it works
- Back link: Back to the app
- `p.page__lede`: Follow one photo from the first tap to a saved palette.

**1. Lead paragraph** (`p.page__intro`)
> Choose a photo or take one with your camera, and the app shows its main colors. Each color comes with a HEX code, its RGB numbers and the share of the photo it covers. Save the palette and it waits in a library on this device. Your photo is never sent anywhere: there is no upload and no account. The four parts below do the work.

**2. Journey diagram** (`ol.journey`, `aria-label="The journey of one photo"`). Each `li.journey__step` holds `span.journey__title` then `span.journey__text`. CSS
adds the number ("1. ") before the title, so the copy has no digits.

| Title (≤ 3 words) | Text (≤ 12 words) |
|---|---|
| Your photo | From a file or the camera, shrunk to 200 pixels. |
| OpenCV.js | Sorts the pixels into piles of similar color. |
| WebAssembly | Runs the sorting at high speed without freezing the page. |
| IndexedDB | Stores each saved palette in this browser, on this device. |

**3. OpenCV.js** (`h2#opencv`): OpenCV.js: the color finder

- `p`: OpenCV is a well-known open-source library for computer vision, the field of getting computers to understand images. OpenCV.js 4.13.0 is that same library prepared to run inside a web page.
- `p`: Picture a patient helper with a big table and a box of paint chips. Every photo goes through the same four steps:
- `ol.step-list`, each `li` is `strong` (lead phrase) + the sentence(s):
  1. **Shrink the photo.** The picture is scaled down to 200 pixels on its long side. A smaller picture has far fewer pixels to look at, so this is quick. Settings has a “Photo size” choice of 150, 200, 300 or 400.
  2. **Sort the pixels into piles.** (`li#kmeans`) Every tiny dot of the picture, called a pixel, joins a pile of dots with a similar color. The method is called k-means, and “k” is the number of piles. “Number of colors” sets it: from 2 to 12, and 6 to start.
  3. **Pick one color per pile and measure it.** Each pile gives one color, the average of its pixels. The app writes it as a HEX code and RGB numbers, works out what percent of the photo the pile covers, and lists the biggest piles first.
  4. **Try more than once.** The first guess for the piles is random, so one run can end a little differently from the next. “Accuracy” repeats the sorting 1, 3 or 5 times and keeps the best result. The default is Balanced, with 3 tries.
- `p` (note): If a photo has fewer distinct colors than you asked for, the app shows the colors that exist and tells you.
- `h3#lab`: Why “Natural” color matching
- `p`: To decide whether two pixels are alike, the app measures the distance between their colors. Plain RGB distance, which mixes red, green and blue, often disagrees with what the eye sees. “Natural” matching, the default, first converts colors to Lab, a color system built so that equal distances look about equally different to people. Palettes come out closer to what you would pick by eye. “Simple” skips the conversion and uses RGB, which is a little faster.

**4. WebAssembly** (`h2#wasm`): WebAssembly: the speed boost

- `p`: Browsers run JavaScript, which is flexible but slow at heavy number work. WebAssembly is a compact program format that a browser can run at close to desktop speed. OpenCV.js is OpenCV converted into that format, so the page needs no server to do the work.
- `p`: The converted engine is large, about 11 MB. The first visit downloads it and shows “Preparing color engine…” while you wait. After that, the browser holds on to the file, so later visits start sooner. If the engine hasn’t started after 30 seconds, the app says so and offers Try again.
- `h3#worker`: Why the page stays smooth
- `p`: Sorting pixels is heavy work. If the page did it by itself, buttons would stop responding until it finished. Instead the work runs in a Web Worker, a separate background thread, so you can keep scrolling and tapping. If it takes longer than about 20 seconds, the app stops it, tells you, and offers Try again.
- `h3#memory`: Cleaning up as it goes
- `p`: WebAssembly gets its own block of memory, and the browser can’t tidy that block on its own. So the app deletes every temporary image it makes as soon as it is done with it. The automated tests extract palettes many times in a row and check that memory use stays flat.

**5. IndexedDB** (`h2#indexeddb`): IndexedDB: your palette library

- `p`: IndexedDB is a database built into every modern browser. A website can use it to keep data on your device, in a space other websites can’t open. Saved palettes stay there after you refresh the page, close the tab or restart the computer.
- `p`: For each palette the app saves its colors (HEX, RGB and share), a small preview picture, its name, its date and whether it is a favorite. Your settings are saved too. The original photo is not kept.
- `aside.callout#privacy` (`aria-labelledby="privacy-title"`)
  - `h3#privacy-title`: What this means for you
  - `ul` (`role="list"`), 4 `li`, each starts with a `strong` lead phrase:
    1. **Private.** There is no server, no account and no tracking. The camera takes one photo when you tap Use camera, then turns off.
    2. **Tied to this browser.** A library saved in one browser doesn’t appear in another browser or on another device.
    3. **Yours to clear.** Clearing site data, using a private window or choosing Reset app data removes the library.
    4. **Easy to back up.** Export saves a backup file, without the preview pictures. Import adds the palettes from a backup file.
- `h3#updates`: Updates and a fresh start
- `p`: The library has a version number. When an update changes how data is stored, the browser upgrades the library the next time the page opens. A tab of the app that is still open on the old version can block that upgrade. The app then asks you to close other tabs, and the upgrade finishes by itself once they are closed.
- `p`: Reset app data deletes every saved palette, preview and setting from this browser. Find it in Repair or in Settings. It asks twice and offers Export first, because it can’t be undone.

**6. When something goes wrong** (`h2#recover`): When something goes wrong

Copy section 4.1 word for word (it is also `RECOVER_INTRO`, `RECOVER_STEPS` and `RECOVER_OUTRO` in `public/js/ui/copy.js`). Do not edit it here.
- Intro: `p` with the bold sentence from 4.1.
- Steps: `ol.step-list` with the 7 steps from 4.1; the bold part of each step is its `strong`.
- Outro: `p` with the last line of 4.1.
- Link `p`: **Open the app** (link to `/`) and choose Repair (the wrench button at the top) to restart the engine, export your library or reset app data.
- Safari block (4.2), **last in the section, after the link `p`**: `h3#safari` (title), `p` (intro), `ol.step-list` with 3 `li` (bold lead in `strong`).
  Same words as 4.2; this block is not part of the 4.1 parity check.

**7. Where it runs** (`h2#where`): Where it runs
- `p`: The app is a small set of ordinary files published on Netlify. Netlify only hands those files to your browser. It never sees your photos, because all the color work happens on your device. The site sets strict security rules and loads nothing from other companies’ servers while you use it.

**8. Accessibility** (`h2#a11y`): Accessibility
- `p`: The app works with a keyboard and with screen readers. It respects your reduced motion, reduced transparency and contrast settings. Every color is shown as text (HEX, RGB and percent), never by color alone.

**9. Credits** (`h2#credits`): Credits
- `p`: Links to the tools and guides behind this app are on the Resources page. (“Resources page” is the link to `/resources.html`.)

**10. Closing cards** (`nav.link-cards[aria-label="Where to next"]`, same markup as `resources.html`)

| Title | Description (≤ 12 words) | Link |
|---|---|---|
| Open the app | Choose a photo and find its colors. | `/` |
| Resources | Tools, guides and documentation behind this app. | `/resources.html` |

**Facts behind the copy (checked against the code):** 200 px default and 150/200/300/400 choices (`LIMITS.sizeOptions`) · 2 to 12 colors, default 6
(`LIMITS`, `DEFAULT_SETTINGS`) · attempts 1/3/5 with default 3 (`LIMITS.attemptOptions`) · 30 s engine start and 20 s base extraction limit
(`TIMEOUTS`; the extraction limit grows with a larger photo size, which the page does not mention) · about 11 MB download · stored: palette, thumbnail
(preview), settings, history; no original photo (`docs/03-indexeddb-storage.md` §2) · Reset app data lives in Repair and Settings (3.7) · Export has no
previews (3.5).

### 7.3 Accessibility and states for this page

- **Headings:** one `h1`, then 7 `h2` in the order above, then `h3` under the section they belong to: `#lab` under `#opencv`; `#worker` and `#memory` under
  `#wasm`; `#privacy-title` and `#updates` under `#indexeddb`; `#safari` under `#recover` (6 `h3`). No level is skipped.
- **Names:** `ol.journey` has `aria-label="The journey of one photo"` and `role="list"` (list styles are removed). `aside.callout#privacy` is named by its `h3`
  through `aria-labelledby="privacy-title"`. The callout `ul` has `role="list"`. The closing `nav` has `aria-label="Where to next"`. `ol.step-list` keeps native
  numbers and needs no role. The back link and toolbar are as on the other content pages.
- **Recovery text = 4.1 word for word.** The page and the Repair sheet show the same intro, 7 steps and outro. Any edit goes in 4.1 and `copy.js` first,
  then here. Vera compares the page with the Repair sheet.
- **Not color alone, no motion:** the tile numbers are text ("1.", "2."), not just a visual. The page has no animation and no script.
- **Keyboard:** tab order is the reading order: skip link, toolbar, Back to the app, the links inside the text ("Open the app" in section 6 and
  "Resources page" in section 9), then the two closing cards. The tiles and the callout are not links and are not tab stops.
- **Targets:** the two closing cards, the back button and the toolbar buttons are at least 44 px tall. Links inside a sentence ("Open the app" in
  section 6 and "Resources page" in section 9) are exempt from the 44 px rule (WCAG 2.5.8, inline exception; decision in log row 192). They still need a
  visible focus ring, and inline links keep the default text line height.
- **Reflow:** the journey tiles sit in 4 columns at viewport 56em and wider, 2 columns at viewport 25em and wider, and 1 column below viewport 25em. The
  tiles stay inside the page column (decision in log row 195). At 1280 px they are one row and at 320 CSS px one column, with nothing scrolling sideways
  (1.4.10). At 200% text zoom at 1280 px nothing is cut off or scrolls sideways (1.4.4). Long words such as "WebAssembly" and "IndexedDB" may wrap inside a
  tile.
- **Surfaces:** tiles, the callout and cards are solid with a hairline edge, no glass on content (section 6.5).
- **Offline or a failed load:** the page is static and needs nothing from the engine or the library. No waiting state exists on it, so no timeout copy is
  needed.
- **Reading level:** short sentences, each technical word explained where it first appears, no "we".

### 7.4 Test hooks for Vera

| Check | Expected |
|---|---|
| Both `/how-it-works` and `/how-it-works.html` | 200, page CSP |
| Order inside `main#page-how` | `.page__back`, `h1`, `.page__lede`, `.page__intro`, `ol.journey`, then the `h2` sections |
| `ol.journey li.journey__step` | 4, with `role=list` and the `aria-label` above |
| `h2` ids in order | `opencv`, `wasm`, `indexeddb`, `recover`, `where`, `a11y`, `credits` (7) |
| `h3` ids | `lab`, `worker`, `memory`, `privacy-title`, `updates`, `safari` (6) |
| Safari block | Last in section 6, after the link paragraph: `h3#safari`, `p`, `ol.step-list` with 3 `li`. Text equals `SAFARI_*` in `copy.js` and 4.2. In the app, `#repair-safari` (`div.callout[role=group]`, title `p#repair-safari-title`) has `hidden` on itself unless `#banner-db` is `db-open-failed` or `repair`, and is outside `#repair-help-body`. Both Repair lists have `class="step-list"` |
| Other ids that must exist | `kmeans` (a `li` in the OpenCV `ol.step-list`), `privacy` (on `aside.callout`). `what` must not exist |
| The first `ol.step-list` (between `#opencv` and `#wasm`) | 4 `li` (OpenCV steps), the second `li` has `id="kmeans"` |
| `#recover` list | 7 `ol.step-list > li`. Intro, steps and outro equal `#repair-help` (whitespace normalized) and 4.1 |
| `nav.link-cards[aria-label="Where to next"] a.link-card` | 2, to `/` and `/resources.html` |
| Words | No "we" or "our" as a word in the page text. No inline `style`, no `<script>` in `main`, no `.glass` in `main` |
| Facts | The page text contains "200 pixels", "about 11 MB", "30 seconds", "about 20 seconds", and "Reset app data" (step 6 of the recovery list reads "in Repair or Settings") |
| Layout | Tiles: 4 columns at viewport ≥ 56em, 2 columns at viewport ≥ 25em, 1 column below; the tiles stay inside the page column. 320 px: no horizontal scroll, tiles in one column. 1280 px: tiles in one row. 1280 px at 200% text: no horizontal scroll |
| Target height | The 2 closing cards, `a.page__back` and the toolbar buttons are ≥ 44 px tall. Links inside a sentence ("Open the app", "Resources page") are exempt (WCAG 2.5.8 inline exception) |
| Console | 0 errors |

## 8. Page outline: "Resources" (`resources.html`, `#page-resources`)

A page of plain links, organized so a first-time visitor can pick a starting point and a returning visitor can scan by topic. The app itself makes no
third-party requests; these are links only the user clicks. Vera: run a link check (HTTP 200) before release, because documentation sites move pages.

### 8.1 Page order (top to bottom)

0. **Header (unchanged).** Toolbar, "Back to the app" (`.page__back`, in the page body right after the toolbar), `h1` "Resources", then the lede, word for
   word: "These links open other websites. This app doesn’t send them anything."
1. **Start here.** Three link cards in `nav.link-cards` with `aria-label="Start here"` (no visible heading; the `aria-label` names the landmark).
2. **The eight sections**, each a `section.link-group` with an `h2`, in this order: This project · OpenCV.js and k-means · WebAssembly and Web Workers ·
   Photos and the camera · IndexedDB, storage and DevTools · Netlify and security · Claude Code and testing · Design and accessibility.

No table of contents: with three cards and eight short sections the page reads in one scroll, and the `h2` headings already give screen reader users a heading
list to jump by.

### 8.2 Rules for every link

- **Label** names the page (not "click here", not a bare URL). Page names such as "Using IndexedDB (MDN)" are allowed in labels because they are the real page
  titles; descriptions follow the copy rules (section 5).
- **Description** is short enough for one line on desktop (wrapping at narrow widths is expected): what you will use the page for. Own words, plain, no "we", no jargon, ends with a period, about 12 words at most. Start with a
  verb or a noun phrase about the user's goal ("Learn how...", "Read how...", "Check how..."). Do not copy the page's own summary.
- **Same tab, `rel="noopener"`, no `target`.** The internal link (How it works) needs no `rel` but has no `target` either.
- Link text is inside the link; the description sits next to it in a `span` and is not part of the link, so a screen reader hears the link name first and the
  description after it. Each link must stay distinguishable by its label alone (WCAG 2.4.4).
- Each URL appears once on the page. All 28 URLs from the previous version stay.

### 8.3 Start here: three cards

Card = `a.link-card` containing `span.link-card__title` and `span.link-card__desc`. The whole card is the link (target at least 44 px tall).

| Title | Description | URL |
|---|---|---|
| Course project guide | The step-by-step guide this project followed. | https://cvfinal-doc-scanner.netlify.app/guide/ |
| Source code on GitHub | Browse every file this app is made of. | https://github.com/elisathRS/ColorPaletteExtractor_CVFinal |
| How it works | Read what happens to your photo, in plain words. | /how-it-works.html (internal) |

### 8.4 Link-to-section table (every URL, in page order)

`B` = `https://github.com/elisathRS/ColorPaletteExtractor_CVFinal`. "New" = not on the previous page. Descriptions below are the proposed copy; Loom may
shorten but not lengthen them.

| Section (`h2`) | Label | URL | New | Description (what you'll use it for) |
|---|---|---|---|---|
| This project | Docs folder | `B/tree/main/docs` | yes | See every project guide in one place. |
| This project | Architecture guide (00-architecture.md) | `B/blob/main/docs/00-architecture.md` | | Learn how the parts of the app fit together. |
| This project | OpenCV.js API and loading (01-opencvjs-api-and-loading.md) | `B/blob/main/docs/01-opencvjs-api-and-loading.md` | | Check how the color engine starts and what it can do. |
| This project | WebAssembly memory and workers (02-webassembly-memory-and-workers.md) | `B/blob/main/docs/02-webassembly-memory-and-workers.md` | | Read how the engine stays fast and frees its memory. |
| This project | IndexedDB storage (03-indexeddb-storage.md) | `B/blob/main/docs/03-indexeddb-storage.md` | | Read how your library is saved in this browser. |
| This project | Netlify deployment (04-netlify-deployment.md) | `B/blob/main/docs/04-netlify-deployment.md` | | See how the site is published and kept safe. |
| This project | Troubleshooting hangs with DevTools (05-troubleshooting-hangs-devtools.md) | `B/blob/main/docs/05-troubleshooting-hangs-devtools.md` | | Follow the steps when something freezes or won’t save. |
| This project | UX spec (ux-spec.md) | `B/blob/main/docs/ux-spec.md` | | Read how every screen, message and wait was designed. |
| This project | UI spec (ui-spec.md) | `B/blob/main/docs/ui-spec.md` | yes | Look up the colors, spacing and glass look of each part. |
| This project | Color rules (color-rules.md) | `B/blob/main/docs/color-rules.md` | yes | See how palette colors are chosen, named and checked. |
| This project | Expert roster (expert-roster.md) | `B/blob/main/docs/expert-roster.md` | yes | Meet the team roles that built this app. |
| This project | Agent brains (agent-brains.md) | `B/blob/main/docs/agent-brains.md` | yes | See how each team member was set up to work. |
| This project | Hand-off log (handoff-log.md) | `B/blob/main/docs/handoff-log.md` | yes | Follow who handed what to whom, and what was reviewed. |
| OpenCV.js and k-means | OpenCV.js tutorials | https://docs.opencv.org/4.13.0/d5/d10/tutorial_js_root.html | | Start here to learn OpenCV in the browser. |
| OpenCV.js and k-means | Using OpenCV.js | https://docs.opencv.org/4.13.0/d0/d84/tutorial_js_usage.html | | Learn how to load it and call it from a page. |
| OpenCV.js and k-means | Hosted opencv.js 4.13.0 build | https://docs.opencv.org/4.13.0/opencv.js | | Get the exact file this app ships with. |
| OpenCV.js and k-means | Changing colour spaces | https://docs.opencv.org/4.13.0/db/d64/tutorial_js_colorspaces.html | yes | See how a photo is converted to another color system. |
| OpenCV.js and k-means | K-Means clustering in OpenCV | https://docs.opencv.org/4.13.0/d1/d5c/tutorial_py_kmeans_opencv.html | | Follow a worked example of the method this app uses. |
| OpenCV.js and k-means | Understanding K-Means clustering | https://docs.opencv.org/4.13.0/de/d4d/tutorial_py_kmeans_understanding.html | | Understand the idea behind it, step by step. |
| WebAssembly and Web Workers | WebAssembly (MDN) | https://developer.mozilla.org/en-US/docs/WebAssembly | | Learn what lets a web page run fast programs like this one. |
| WebAssembly and Web Workers | webassembly.org | https://webassembly.org/ | | Visit the home of the WebAssembly project. |
| WebAssembly and Web Workers | Using Web Workers (MDN) | https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers | | Learn how work runs in the background so the page stays smooth. |
| Photos and the camera | MediaDevices.getUserMedia() (MDN) | https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia | | Read how a page asks to use your camera. |
| Photos and the camera | createImageBitmap() (MDN) | https://developer.mozilla.org/en-US/docs/Web/API/Window/createImageBitmap | | Read how a photo file is opened and read. |
| IndexedDB, storage and DevTools | Using IndexedDB (MDN) | https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API/Using_IndexedDB | | Learn how a page keeps data in your browser. |
| IndexedDB, storage and DevTools | Storage API (MDN) | https://developer.mozilla.org/en-US/docs/Web/API/Storage_API | | Check how much space a site can use. |
| IndexedDB, storage and DevTools | Storage quotas and eviction criteria (MDN) | https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria | | Find out when a browser may remove saved data. |
| IndexedDB, storage and DevTools | Chrome DevTools: view and change IndexedDB data | https://developer.chrome.com/docs/devtools/storage/indexeddb | | Look inside your saved library when you need to. |
| Netlify and security | Netlify custom headers and the _headers file | https://docs.netlify.com/manage/routing/headers/ | | See how the site’s safety rules are set. |
| Netlify and security | Content Security Policy (MDN) | https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP | | Read how a page limits what it is allowed to load. |
| Claude Code and testing | Subagents (Claude Code) | https://code.claude.com/docs/en/sub-agents | yes | Learn how the team members were defined. |
| Claude Code and testing | Skills (Claude Code) | https://code.claude.com/docs/en/skills | yes | Learn how shared know-how was packaged for the team. |
| Claude Code and testing | Playwright | https://playwright.dev/ | | See the tool that tests the app in a real browser. |
| Design and accessibility | Apple Human Interface Guidelines | https://developer.apple.com/design/human-interface-guidelines/ | | Read the design guidance behind the look and feel. |
| Design and accessibility | HIG: Accessibility | https://developer.apple.com/design/human-interface-guidelines/accessibility | yes | Learn how to design so everyone can use an app. |
| Design and accessibility | Web Content Accessibility Guidelines (WCAG) 2.2 | https://www.w3.org/TR/WCAG22/ | | Check the accessibility standard this app follows. |

Count: 3 cards + 36 table rows = 39 links, 28 existing and 11 new (10 marked "yes" plus the How it works card). Netlify note: the older path https://docs.netlify.com/routing/headers/ redirects to the
one above; Vera checks the new path before release.

### 8.5 States and accessibility for this page

- **Offline or a site is down:** the page itself still works (it is a static page); a link that cannot load shows the browser’s own message. No in-app
  handling and no extra copy.
- **Keyboard:** Tab order follows reading order: skip link, toolbar, Back to the app, cards, then each section’s links. Links show the standard focus ring
  (3:1 or more). No keyboard traps, no custom key handling.
- **Screen reader:** one `main`, `nav` landmark named "Start here", each `section` named by its `h2` through `aria-labelledby`, lists with `role="list"` so
  the item count is announced even with list styles removed.
- **Reflow:** at 320 px wide, cards stack in one column and nothing scrolls sideways; long URLs never show as text, only labels. Targets: cards and list
  links: row 44 px minimum, link text at least 24 px.
- **Surfaces:** cards and groups are solid surfaces with a hairline ring, no glass on content, so text contrast holds over any background (section 6.5).
- **Test hooks for Vera:** count of `nav.link-cards a, section.link-group a` is 39 (`main` holds 40 with `a.page__back`); every external link has `rel` containing `noopener` and no `target`; every `section` has an
  `aria-labelledby` pointing at an existing `h2` id; all 28 old URLs are still present (`git show HEAD:public/resources.html`).

## 9. Definition of done for this spec (what Loom and Vera check)
- Every id in 2.2 exists. Every row in section 3 has a reachable UI, exact copy, an announcement, and (for waits) a working timeout; Vera can drive them from a
  copy file (`js/ui/copy.js`, which Loom builds from section 3 and which mirrors `states.json`).
- One primary button per screen: start = Choose photo · camera = Take photo · result (unsaved) = Save to library, (saved) = none (Copy all is secondary), after
  save = Choose another photo · library = none (Choose photo only in the empty state) · Settings = Done · Repair = none (Restart engine is first but not primary) ·
  Reset step 2 = Cancel is the default and Delete all app data is destructive.
- No technical words in normal copy, no "we", no banned blame words (lint with the same regexes as `states.json` verify).
