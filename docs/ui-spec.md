# UI spec: class and data-attribute contract (Sable)

Stylesheet: `public/css/app.css`. Apple-style Liquid Glass on **chrome only** (toolbar, sheet, toast, webcam capture button). Photo, swatches, strips and
thumbnails are solid and true color: never add `.glass`, `filter`, `opacity` or overlays to them. Plain CSS, system font stack, no Apple assets.
Modifiers use `--`; state uses `data-*` or ARIA. Loom must use these names exactly; a rename goes through Atlas. Round 2: every class below from round 1
still works; all changes are additive (see section 6).

## 1. Component contract
| Component | Root class | Child classes | Modifiers / state | Data-attributes (set by JS) | Required ARIA / markup |
|---|---|---|---|---|---|
| Skip link | `.skip-link` | – | – | – | First focusable `<a href="#main">` |
| Visually hidden | `.visually-hidden` | – | – | – | Use for live region text, input labels |
| Toolbar | `header.toolbar.glass` | `__title`, `__tabs`, `__tab`, `__actions` | selected tab | – | `<nav aria-label="Main">`; tabs are links/buttons with `aria-current="page"` (no `role=tab`, no `aria-selected`). Settings/Repair: `.btn.btn--plain.btn--icon` > `svg.btn__icon` + `span.btn__label` ("Settings"); keep `aria-label` equal to the label text. Below 601 px only the icon shows (label stays accessible); from 601 px icon + text. Toolbar wraps to 2 rows at 320 px / 200 % zoom |
| Button | `.btn` | `__icon`, `__label` | `--primary`, `--secondary`, `--destructive`, `--plain`, `--icon`, `--sm`, `--filled` (with destructive), `--saved` | `aria-pressed="true"` (toggle look: accent border + fill + check), `aria-busy="true"` (inline spinner), `data-saved="true"` (same as `--saved`) | Real `<button>`; icon-only needs `aria-label`; `disabled` styles automatically. `.btn-row` groups. Busy and Saved use `aria-disabled="true"` (stay focusable); Saved renders at full opacity with a check, not faded |
| Drop zone | `.drop-zone` | `__title`, `__hint` | – | `data-dragging="true"` while dragging (solid accent border) | Contains a real `<input type=file>` (or a label + button); keyboard reachable |
| Photo preview | `figure.photo-preview` | `__img`, `__caption` | `--placeholder` (no preview: solid block with a short sentence) | – | `<img alt="…">` |
| Webcam | `.webcam` | `__video`, `__controls`, `__capture`, `__message`, `__message-title` | – | `__message[data-state="asking\|denied\|none\|busy\|no-answer"]` | Full-view layout (see section 4). `<video autoplay playsinline muted>`; capture is `.btn.glass.webcam__capture` with the visible text "Take photo" (white on dark glass; add `aria-label` only if identical to the text) |
| Swatch | `li.swatch` | `__chip` (`<button>`), `__hex`, `__status`, `__meta`, `__rgb`, `__share`, `__bar`, `__copy-rgb` | – | `data-text="dark"\|"light"` (HEX label colour, chosen by JS via contrast); `data-copied="true"` ~1.5 s after copy. Inline `style="--c:#E76F51; --share:0.31"` | Chip `aria-label="#E76F51, coral, 31 percent. Copy"`; `__status` text "Copied" (also announce in `#status`). `__copy-rgb` is a direct child of the `li`, after `__meta`, 44 px high, `aria-label="Copy RGB for color 1"` |
| Palette | `ul.palette` | `li.swatch` | – | – | `role="list"` (see note below), `aria-label="Palette, 6 colors"`. 2 columns below 600 px |
| Palette strip | `.palette-strip` | `__seg` | `--lg` | Per seg: `style="flex-grow:0.31; --c:#E76F51"` (or `--share`) | Decorative: `aria-hidden="true"` (or `role=img` + label) |
| Library grid | `ul.library-grid` | `li.library-tile` | – | – | `role="list"`, `aria-label="Library"`. 1 column below 400 px, 2 columns to 600 px, then `auto-fill, minmax(min(100%, 220px), 1fr)` |
| Library tile | `li.library-tile` | `__open` (button/link around thumb), `__thumb` (`<img>`), `__thumb--empty` (`<div>` placeholder, imported palette with no preview), `__strip` (a `.palette-strip`), `__body`, `__name`, `__date`, `__actions`, `__fav`, `__rename`, `__delete` | – | `data-removing="true"` while the undo window runs (fades, then `visibility:hidden` so it leaves tab order) | `__fav` is `.btn.btn--icon.btn--plain` with `aria-pressed`; `__rename` is `.btn.btn--icon.btn--plain`; `__delete` is `.btn--icon.btn--destructive`; all `aria-label` with the palette name |
| Sheet | `dialog.sheet.glass` | `__inner`, `__header`, `__title`, `__section`, `__section--danger`, `__footer`, `__note` | – | – | Native `<dialog>` + `showModal()` (traps focus, Esc closes); `aria-labelledby` = `__title` id; close button `aria-label="Close"`. Settings and Repair are two dialogs. `__section--danger` (reset library) has a danger border; its `h3` is danger-colored |
| Alert dialog | `dialog.dialog` | `__inner`, `__title`, `__text`, `__footer` | – | `data-step="1\|2"` on the root; children with `data-step-for="1"` or `"2"` show only in that step | Solid, centered, NOT glass. Native `<dialog>` + `showModal()`; `aria-labelledby`. Footer buttons stack full width. Danger action is `.btn.btn--destructive.btn--filled`. Used by `#dialog-rename` and `#dialog-reset` |
| Toast | `#toast-region.toast-region` > `.toast.glass` | `__text`, `__body` (+ `__title`/`__detail` for two lines), `__action` (`.btn.btn--plain`) | `--error`, `--multiline` | – | **No `role`, no `aria-live`** on the region or the toast. Announcements go through `#status` only. Region is `popover="manual"` (top layer); see section 5. Timings: ux-spec §3.8 |
| Banner region | `.banner-region` (`#banner-region`) | `.banner` | – | – | `role="region" aria-label="App status"` (from ux-spec). Empty region takes no space |
| Banner | `.banner` | `__icon` (optional), `__body` (wraps `__title` + `__text`), `__title`, `__text`, `__actions` | `--info` (default), `--warn`, `--error` | – | **No `role`** (ux-spec §6.3: only `#status` and `#status-urgent` announce; put the same text there). Keeps its 6 px bar under forced colors |
| Inline message | `.banner--inline` or `.inline-message` | – | `--warn`, `--error` (`.inline-message--error`, or `.banner--inline.banner--error`) | – | Lighter, no card. For `#start-message`, in-sheet feedback, `#camera-message` text. No `role`; text must also go to `#status` |
| Progress | `.progress` | `__label`, `__bar`, `.spinner` | `--inline` (no card), `--indeterminate` (sliding bar; static dashed bar under reduced motion) | `style="--progress:0.4"` (0 to 1) on root for the bar | **No `role`.** Label says what is happening; always paired with a timeout and an error state |
| Empty state | `.empty-state` | `__title`, `__text` | – | – | Includes a next-step `.btn` |
| Field | `.field` | `__label`, `__value`, `__hint`, `__error` | – | `[aria-invalid="true"]` on `.input` / `.select` (2 px danger border) | `<label for>` on every control; `__error` linked with `aria-describedby`, text starts with what is wrong (the "!" badge is decorative) |
| Input / Select | `.input`, `select.select` | – | – | – | Labelled. Border is `--field-border` (3:1 or more) |
| Range (k) | `input.range` | – | – | – | `type=range min=2 max=12`; `aria-valuetext` optional |
| Stepper | `div.stepper` (`#stepper-k`) | `__btn` (`.btn.btn--icon`), `__value` (`<output>`) | – | – | `role="group" aria-label="Colors"`; buttons "Fewer colors" / "More colors" with `aria-label`; disable at min/max with `aria-disabled` |
| Segmented | `fieldset.segmented` | `__input` (radio), `__label` | – | – | `<legend class="visually-hidden">`; input then label siblings. Checked = accent fill + white/black label, so it passes 1.4.11 |
| Status row | `.status-row` | `__label`, `__value` | – | `data-state="ok\|error"` (error value in danger color; state is also in the text) | Repair rows (`#repair-engine`, `#repair-library`, `#repair-storage`). Row may hold a `.btn` as a third child |
| Key/value | `dl.kv` | `dt`, `dd` | – | – | Storage details, build info. One column below 400 px |
| Disclosure | `details.disclosure` | `summary`, `__body` | – | – | `#repair-details`; summary is 44 px with a chevron |
| Layout | `.app-main`, `.view`, `.view__header`, `.view__subtitle` | – | – | – | `<main id="main">`; hide inactive views with `hidden` |
| Footer | `footer.footer` (`#footer`) | `__links`, `__actions`, `__reset` | – | – | Privacy line + three links in `__links` (How it works, Resources, Source code; Source code is the GitHub repo, `rel="noopener"`, same tab) + a separate red link-styled reset button in `__actions`. All targets ≥ 44 px, no glass. `__actions` wraps `button.footer__reset#btn-footer-reset` ("Reset app data…"): no chrome, inherits the footer font size (13 px), `--danger` text, always underlined (2 px on hover, on press and under increased contrast), press = `--danger` mixed 25% toward `--text-primary`, `:focus-visible` = `--focus-ring` 3 px outline. Separation from the links: footer gap at least 24 px in a row, at least 16 px when `__actions` wraps (no indent; links are 16 px apart). Contrast `--danger` on `--bg`: light 5.15:1, dark 7.45:1. Forced colors: `LinkText`, `Highlight` focus outline. It only opens the existing reset dialog, never deletes directly |
| Content page | `main.page` (`main.page.page--links` on `resources.html`) | `__lede`, `__back`, `__toc` | – | – | `how-it-works.html`, `resources.html`; plain `h1`, `h2`, `p`, `ul`, `ol`, `code`, `a`. `nav.page__toc` (in-page contents list) is no longer used on `how-it-works.html` (journey diagram replaces it; CSS kept). New components below: lead paragraph, journey, step list, callout, sub-heading |
| Link cards | `nav.link-cards > ul[role=list] > li > a.link-card` | `__title`, `__desc` | hover (2 px `--accent` ring) | – | `resources.html` "Start here" and the closing "Where to next" on `how-it-works.html` (list rules are unscoped, no `.page--links` needed). Solid `--surface-solid`, `--radius-md`, `--hairline` ring, min 44 px, grid `minmax(240px,1fr)` (1 column when narrower). Title `--accent` semibold, desc `--text-secondary`. Focus: 3 px `--focus-ring`. `aria-label` on the `nav`. No `.glass` |
| Lead paragraph | `p.page__intro` | – | – | – | `how-it-works.html`. `--text-lg`, `--text-primary`, line-height 1.5 (the `__lede` stays the muted subtitle). Selector is `.page .page__lede` (0,2,0) so it beats `.page p` and shows at `--text-xl` on both content pages (Resources too, intentionally). Inline links in sentences are exempt from 44 px (WCAG 2.5.8), no CSS. |
| Journey | `ol.journey[role=list][aria-label] > li.journey__step > span.journey__title + span.journey__text` | `__step`, `__title`, `__text` | – | – | `how-it-works.html`, 4 tiles, not links. Solid `--surface-solid`, `--radius-md`, `--hairline` ring (2 px `currentColor` under contrast-more; 1 px `CanvasText` forced-colors). Number from a CSS counter in `.journey__title::before` ("1. ", `--text-secondary`), so the markup has no number. Grid (mobile-first, em media queries so it follows text size; no breakout margin, always inside the 68ch column): `repeat(4, minmax(0,1fr))` from `min-width: 56em`, `repeat(2, minmax(0,1fr))` from `min-width: 25em`, 1 column below 25em. No `auto-fit` (would leave a 3+1 orphan row). Steps keep `min-width: 0` and `overflow-wrap: anywhere`, so no horizontal scroll at 320 px or 200 % text (log row 195). Title `--text-md` semibold, text `--text-md` `--text-secondary`, both `overflow-wrap: anywhere`. No `.glass`, no animation |
| Step list | `ol.step-list > li > strong + text` | – | – | – | Native numbers (no `role=list`), gap `--space-3`. Bold lead phrase in `--text-primary` semibold. Used for the OpenCV steps and the recovery steps on the page, and for both lists in the Repair sheet (recovery help, Safari note). In `.sheet` and `.disclosure__body`: margin 0, indent `--space-5`, gap `--space-2` (the page keeps `--space-6` indent and `--space-3` gap) |
| Callout | `aside.callout[aria-labelledby] > h3[id] + ul` | – | – | – | "What this means for you". Solid like Link group (`--surface-solid`, `--hairline`, `--radius-md`); `h3` is `--text-lg` semibold (so it reads below the `h2` at `--text-xl`). The `ul` keeps its bullets, with `padding-inline-start: var(--space-5)`. Not glass. Also used in the Repair sheet as `#repair-safari.callout` (title `p` first, then `ol.step-list`): there padding is `--space-3` / `--space-4`, the title `p:first-child` is `--text-md` semibold `--text-primary` (one step below the section `h3` at `--text-lg`), other `p` are `--text-sm` with `overflow-wrap: anywhere`. Still solid, no glass |
| Sub-heading | `.page h3` | – | – | – | `--text-lg` semibold `--text-primary`, `--space-2` top margin (h2 is `--text-xl`) |
| Link group | `section.link-group[aria-labelledby] > h2[id] + ul.link-list[role=list]` | `.link-list__item`, `.link-list__desc` | – | – | Solid card like `.page__toc`. Each item: link + muted block description (`--text-secondary`, `--text-md`), the link itself is `inline-flex`, min 44 px tall; link and description text wrap with `overflow-wrap: anywhere` (320 px / 200 % zoom). Lists need explicit `role="list"` |
| Links page | `main.page.page--links` | – | – | – | Modifier widens `.page` to 56rem; `.page` itself unchanged (`how-it-works.html`). Reduced motion: transitions off globally. Increase contrast: 2 px `currentColor` ring. Forced colors: 1 px `CanvasText` border, hover `Highlight` |
| Utilities | `.glass` | – | – | – | Only on chrome. Glass text uses `--text-primary` only |

Note on lists: `list-style: none` makes Safari/VoiceOver drop the list role. Every `ul.palette` and `ul.library-grid` (and `.page__toc ul`) needs an explicit `role="list"`.

## 2. Rules for Loom
- Palette colors: set `--c` (hex) and `--share` (0 to 1) inline; never set `background` filters. `data-text` comes from Alex's contrast helper (>= 4.5:1).
- Never put `.glass` on `.swatch`, `.photo-preview`, `.library-tile`, `.palette-strip` or inside them.
- At most 3 blurred layers at once (toolbar + sheet or toast, or toolbar + capture button). The sheet backdrop is a plain scrim.
- Every wait shows `.progress` plus a timeout; every failure shows `.banner--error` (or `.banner--inline.banner--error` in a dialog) with an action.
- Glass text uses `--text-primary` only. Secondary text belongs on solid surfaces.
- Dark mode and reduced transparency or motion are CSS-only. No JS theme switch.
- Live regions: only `#status` (polite) and `#status-urgent` (assertive) announce. No `role="status"`, `role="alert"` or `aria-live` on toasts, banners, progress.
- `.btn.glass` combinations (only `webcam__capture`) set their own background; do not add `.btn.glass` anywhere else.

## 3. Tokens (names frozen; values in `:root` / dark / `prefers-contrast: more`)
| Group | Tokens | Light | Dark |
|---|---|---|---|
| Color | `--bg` `--surface-solid` | #f2f2f7 / #ffffff | #000000 / #1c1c1e |
| | `--text-primary` `--text-secondary` | #111114 / #55555c | #f5f5f7 / #a1a1a8 |
| | `--accent` `--danger` `--focus-ring` | #0a66d6 / #c4271d / #0a66d6 | #4c9dff / #ff6961 / #4c9dff |
| Glass | `--glass-tint` | #ffffff | #1c1c1e |
| | `--glass-tint-strength` | 72% | 78% (sheet and toast 92%) |
| | `--glass-blur` `--glass-saturate` | 24px / 180% | same |
| | `--glass-edge` `--glass-highlight` | white 55% / 70% | white 16% / 12% (edge = `currentColor` under contrast more) |
| Shape | `--radius-sm/md/lg/pill` | 8 / 14 / 22 / 999 px | same |
| Space | `--space-1` to `--space-8` | 4, 8, 12, 16, 20, 24, 28, 32 px | same |
| Type | `--font-ui` | system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif | same |
| | `--text-xs` to `--text-3xl` | .75, .8125, .9375, 1.0625, 1.25, 1.75, 2.125 rem (= 12, 13, 15, 17, 20, 28, 34 px at 16 px root) | same |
| | `--weight-regular/semibold/bold` | 400 / 600 / 700 | same |
| Motion | `--shadow-float` | 0 8px 30px black 18% | black 50% |
| | `--ease-standard` `--dur-fast` `--dur-normal` | cubic-bezier(.2,.8,.2,1) / 150ms / 250ms | same |

Token names are unchanged; the `--text-*` values moved from px to rem (same size at the default root size, now follows the user's font size).

Internal helper tokens (not frozen, may change): `--hairline` (decorative edges only), `--field-border` (control boundary, #85858b light / #8e8e93 dark / text color under contrast more),
`--fill-quiet`, `--on-accent`, `--scrim`, `--capture-bg`, `--capture-bg-hover`, `--capture-fg`, `--capture-edge`, `--toolbar-h`, `--content-max`.

## 4. Layout notes
- **Toolbar**: gap 8 px, `flex-wrap`; below 601 px radius `--radius-lg` (a wrapped pill looks wrong), from 601 px pill with Settings/Repair as icon + text.
- **Scroll padding**: `html { scroll-padding-top: toolbar + 32 px (2 toolbars below 601 px); scroll-padding-bottom: 96px }` so a focused control is never hidden by the sticky toolbar or the fixed toast (WCAG 2.4.11).
- **Webcam (`#view-camera`)**: `.webcam` is a 2-row grid, height `clamp(320px, 100dvh - toolbar - 9rem, 720px)`. Row 1 holds the mirrored `__video`; `__capture` (bottom center) and `__message` (centered card) sit in the same cell. Row 2 is `__controls` (Cancel). `__message[data-state]`: `asking`, `denied`, `none`, `busy`, `no-answer`; title in `__message-title`, text and action buttons below. Video must be hidden (`hidden`) when a message is shown that replaces it.
- **Capture button**: `--capture-bg` 72 % black (hover 86 %), white label (`--capture-fg`, >= 9:1 even over a white frame), 2 px white edge so the shape also reads on a black frame. Under reduced transparency or increased contrast it becomes solid black. Forced colors: Canvas / CanvasText.
- **Banner**: flex, wraps; `__icon` optional; `__body` takes the free width (min 14rem) so actions drop below instead of squeezing.

## 5. Toasts, modals and inline feedback
- `#toast-region` is `popover="manual"`: it lives in the **top layer**, so it shows above an open modal `<dialog>`. Loom calls `region.showPopover()` when a toast is added and `region.hidePopover()` when none is left. Feature-detect `typeof region.showPopover === "function"`; without it the CSS falls back to a fixed region (z-index 60) that a modal would cover.
- If a modal `<dialog>` opens while a toast is already showing, Loom calls `region.hidePopover()` then `region.showPopover()` so the region re-enters the top layer after the dialog (top-layer order is by insertion).
- A modal `<dialog>` makes everything outside it inert, popover included. So a toast shown while a dialog is open cannot be clicked: **never put Undo on a toast over a dialog**.
- **Primary channel inside sheets and dialogs is inline feedback** (`.banner--inline` or `.inline-message` in the sheet, plus `#status`): engine restarted, export done, reset step 1 and every error. Toasts are secondary there.
- Toast durations come from `docs/ux-spec.md` §3.8 (copy toast 2 s, undo window 6 s). This file does not define timings.

## 6. Crosswalk and compatibility
### 6.1 id (docs/ux-spec.md §2.2) to class
| Id | Element and classes |
|---|---|
| `#app` | Root wrapper, no class needed |
| `#skip-link` | `a.skip-link` |
| `#toolbar` | `header.toolbar.glass` |
| `#nav-extract`, `#nav-library` | `.toolbar__tab` in `.toolbar__tabs`, `aria-current="page"` on the active one |
| `#btn-settings`, `#btn-repair` | `.btn.btn--plain.btn--icon` in `.toolbar__actions`; `svg.btn__icon` + `span.btn__label` |
| `#banner-region` | `.banner-region` (`role="region"`, `aria-label="App status"`) |
| `#banner-engine`, `#banner-db` | `.banner` + `--warn` / `--error`; `__icon` optional, `__body`, `__actions` |
| `#main` | `main.app-main` |
| `#view-start`, `#view-result`, `#view-library`, `#view-camera` | `.view` (`#view-camera` also holds `.webcam`) |
| `#start-title`, `#result-title`, `#library-title` | `h1` (inside `.view__header` where there are actions) |
| `#drop-zone` | `.drop-zone` (+ `__title`, `__hint`) |
| `#btn-choose-photo` | `.btn.btn--primary` |
| `#file-input`, `#input-import` | `input.visually-hidden` (not `display:none`) |
| `#btn-use-camera` | `.btn.btn--secondary` |
| `#camera-purpose` | `p.drop-zone__hint` |
| `#start-message` | `.banner--inline` (+ `--warn` or `--error`) |
| `#camera-preview` | `video.webcam__video` |
| `#btn-capture` | `button.btn.glass.webcam__capture`, text "Take photo" |
| `#btn-camera-cancel` | `.btn.btn--secondary` inside `.webcam__controls` |
| `#camera-message` | `.webcam__message[data-state]` (+ `__message-title`, `.btn-row` actions) |
| `#result-photo` | `figure.photo-preview` (`--placeholder` when there is no preview) |
| `#result-status` | `.progress.progress--inline` while working, `.banner--inline` (+ `--error`) after |
| `#palette-list` | `ul.palette[role=list]` |
| `.swatch` | `li.swatch` + `data-text`, `--c`, `--share`; chip `button.swatch__chip`; data hooks `data-index`, `data-hex` (no CSS attached) |
| `#btn-copy-all` | `.btn.btn--secondary` |
| `#field-name`, `#input-name` | `.field` (+ `__label`, `__error`), `input.input` |
| `#stepper-k`, `#btn-update` | `.stepper` (+ `__btn`, `__value`); `.btn.btn--secondary` |
| `#btn-save` | `.btn.btn--primary`; while saving `aria-busy="true"` + `aria-disabled="true"`; after success add `.btn--saved` |
| `#btn-new-photo` | `.btn.btn--secondary`, becomes `.btn--primary` after save |
| `#btn-result-favorite`, `#btn-result-rename`, `#btn-result-delete` | `.btn` (favorite uses `aria-pressed`; delete is `.btn--destructive`), in a `.btn-row` |
| `#library-note`, `#library-count` | `p.view__subtitle` |
| `#filter-favorites` | `.btn.btn--secondary` + `aria-pressed` |
| `#library-grid` | `ul.library-grid[role=list]` |
| `.tile` | `li.library-tile`; data hook `data-id` (no CSS attached) |
| `[data-role="feedback"]` (inside each dialog/sheet, ux-spec §3.10) | Styled like `.inline-message`; modifiers `.feedback--warn` / `.feedback--error` (or `data-state="warn\|error"`). No `role`, no `aria-live`; text also goes to `#status`. Honors `hidden` |
| `#library-empty` | `.empty-state` |
| `#library-loading` | `.progress.progress--indeterminate` |
| `#btn-export`, `#btn-import` | `.btn.btn--secondary` |
| `#toast-region` | `.toast-region[popover="manual"]` |
| `#toast`, `#toast-undo` | `.toast.glass` (+ `__text` or `__body`); `.btn.btn--plain.toast__action` |
| `#status`, `#status-urgent` | `.visually-hidden` (the only live regions) |
| `#sheet-settings` | `dialog.sheet.glass` |
| `#set-k` | `.field` > `input.range` (or `.stepper`) |
| `#set-space`, `#set-size` | `fieldset.segmented` (2 to 3 options) or `select.select` |
| `#set-accuracy` | `select.select` or `fieldset.segmented` |
| `#btn-settings-reset` | `.btn.btn--plain` in `.sheet__footer` |
| `#btn-settings-done` | `.btn.btn--primary` in `.sheet__footer` |
| `#sheet-repair` | `dialog.sheet.glass` |
| `#repair-engine`, `#repair-library`, `#repair-storage` | Inner `div.status-row` (label + value) inside `section.sheet__section` (+ `.kv` for storage details). `.status-row` is not a class on the section. Settings and Repair may use `__header`/`__footer` differently; the CSS supports both |
| `#btn-restart-engine`, `#btn-repair-export` | `.btn.btn--secondary` |
| `#btn-open-reset` | `.btn.btn--destructive` inside `.sheet__section--danger` |
| `#repair-details` | `details.disclosure` |
| `#btn-repair-close` | `.btn.btn--icon.btn--plain` (`aria-label="Close"`) |
| `#dialog-rename` | `dialog.dialog` > `__inner` (+ `__title`, `.field`, `__footer`) |
| `#input-rename` | `input.input` (`aria-invalid` on error + `.field__error`) |
| `#btn-rename-save` | `.btn.btn--primary` |
| `#btn-rename-cancel` | `.btn.btn--plain` |
| `#dialog-reset` | `dialog.dialog[data-step]`; the step buttons carry `data-step-for="1"` / `"2"` directly (no wrapper); one shared `#btn-reset-cancel` sits in the footer |
| `#btn-reset-export`, `#btn-reset-continue` | `.btn.btn--secondary`, `.btn.btn--primary` (step 1) |
| `#btn-reset-confirm` | `.btn.btn--destructive.btn--filled` (step 2) |
| `#btn-reset-cancel` | `.btn.btn--plain` |
| `#footer` | `footer.footer` (+ `p.footer__links` with 3 links: How it works, Resources, Source code (GitHub repo, `rel="noopener"`, same tab); then `div.footer__actions` with the red "Reset app data…" button) |
| `#btn-footer-reset` | `button.footer__reset` (type="button") inside `.footer__actions`; not a `.btn` |
| `#page-how` | `main.page` (+ `nav.page__toc`) |
| `#page-resources` | `main.page.page--links` (+ `nav.link-cards`, `section.link-group`) |

### 6.2 Changes since round 1 (all additive, no renames)
New: `.btn--saved`, `.btn[aria-pressed]`, `.btn[aria-busy]`, `.btn__label`, `.webcam__message`, `.webcam__message-title`, `.swatch__copy-rgb`,
`.library-tile__rename`, `.library-tile__thumb--empty`, `.photo-preview--placeholder`, `.sheet__section--danger`, `.status-row`, `.kv`, `.disclosure`, `.dialog`,
`.banner-region`, `.banner__body`, `.banner--inline`, `.inline-message`, `.progress--inline`, `.progress--indeterminate`, `.field__error`, `.stepper`, `.toast__body`,
`.toast--multiline`, `.page__toc`, `.footer`, `--field-border` and the `--capture-*` helpers. Changed behavior: `.toast-region` can be a popover; `.toolbar` wraps;
`.banner` is flex (was a 3-column grid, so an absent icon no longer leaves a hole); `.toolbar__tab[aria-selected]` still styled as a legacy alias but not part of the contract.

## 7. Fallbacks (CSS, no JS)
- No `backdrop-filter`: `.glass` becomes `--surface-solid`. `prefers-reduced-transparency` or `prefers-contrast: more`: solid surface, blur off, `currentColor` edges.
- `prefers-reduced-motion`: all transitions and animations off (sheet and toast appear without motion; spinner and busy button become static rings; indeterminate bar becomes a static dashed bar; label remains).
- `forced-colors`: system colors; swatch chips and strip segments keep their true color (`forced-color-adjust: none`); the banner keeps its 6 px bar (Highlight for info, CanvasText for warn/error; the title text carries the meaning).
- No `popover` support: toast region falls back to a fixed layer at z-index 60 (hidden behind modal dialogs; in-sheet inline feedback covers that case).
- Contrast (computed, not yet screenshot-measured; Vera to measure): glass text over pure white/black photo >= 6.2:1 in both schemes; toast at 92 % tint with `--text-primary` underlined Undo >= 6:1; white on `--accent` 5.4:1; black on dark `--accent` 7.5:1;
  capture label white on 72 % black over a white frame >= 9:1; `--field-border` 3.7:1 (light, on white), 5.2:1 (dark, on `#1c1c1e`); danger text 5.9:1 light on white.
