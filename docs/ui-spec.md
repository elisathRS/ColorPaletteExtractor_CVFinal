# UI spec: class and data-attribute contract (Sable)

Stylesheet: `public/css/app.css`. Apple-style Liquid Glass on **chrome only** (toolbar, sheet, toast, webcam capture button). Photo, swatches, strips and
thumbnails are solid and true color: never add `.glass`, `filter`, `opacity` or overlays to them. Plain CSS, system font stack, no Apple assets.
Modifiers use `--`; state uses `data-*` or ARIA. Loom must use these names exactly; a rename goes through Atlas.

## 1. Component contract
| Component | Root class | Child classes | Modifiers / state | Data-attributes (set by JS) | Required ARIA / markup |
|---|---|---|---|---|---|
| Skip link | `.skip-link` | – | – | – | First focusable `<a href="#main">` |
| Visually hidden | `.visually-hidden` | – | – | – | Use for live region text, input labels |
| Toolbar | `header.toolbar.glass` | `__title`, `__tabs`, `__tab`, `__actions` | selected tab | – | `<nav aria-label="Main">`; tabs are links/buttons with `aria-current="page"` (or `role=tab` + `aria-selected="true"`). Settings/Repair are `.btn.btn--icon` with `aria-label` |
| Button | `.btn` | `__icon` | `--primary`, `--secondary`, `--destructive`, `--plain`, `--icon`, `--sm`, `--filled` (with destructive) | – | Real `<button>`; icon-only needs `aria-label`; `disabled` styles automatically. `.btn-row` groups |
| Drop zone | `.drop-zone` | `__title`, `__hint` | – | `data-dragging="true"` while dragging | Contains a real `<input type=file>` (or a label + button); keyboard reachable |
| Photo preview | `figure.photo-preview` | `__img`, `__caption` | – | – | `<img alt="…">` |
| Webcam | `.webcam` | `__video`, `__controls`, `__capture` | – | – | `<video autoplay playsinline muted>`; capture is `.btn.glass.webcam__capture` with `aria-label` |
| Swatch | `li.swatch` | `__chip` (`<button>`), `__hex`, `__status`, `__meta`, `__rgb`, `__share`, `__bar` | – | `data-text="dark"\|"light"` (HEX label colour, chosen by JS via contrast); `data-copied="true"` ~1.5 s after copy. Inline `style="--c:#E76F51; --share:0.31"` | Chip `aria-label="#E76F51, coral, 31 percent. Copy"`; `__status` text "Copied" (also announce in live region) |
| Palette | `ul.palette` | `li.swatch` | – | – | `aria-label="Palette, 6 colors"` |
| Palette strip | `.palette-strip` | `__seg` | `--lg` | Per seg: `style="flex-grow:0.31; --c:#E76F51"` (or `--share`) | Decorative: `aria-hidden="true"` (or `role=img` + label) |
| Library grid | `ul.library-grid` | `li.library-tile` | – | – | `aria-label="Library"` |
| Library tile | `li.library-tile` | `__open` (button/link around thumb), `__thumb` (`<img>`), `__strip` (a `.palette-strip`), `__body`, `__name`, `__date`, `__actions`, `__fav`, `__delete` | – | `data-removing="true"` while the undo window runs (fades) | `__fav` is `.btn.btn--icon.btn--plain` with `aria-pressed`; `__delete` is `.btn--icon.btn--destructive`; both `aria-label` with the palette name |
| Sheet | `dialog.sheet.glass` | `__inner`, `__header`, `__title`, `__section`, `__footer`, `__note` | – | – | Native `<dialog>` + `showModal()` (traps focus, Esc closes); `aria-labelledby` = `__title` id; close button `aria-label="Close"`. Settings and Repair are two dialogs |
| Toast | `.toast-region` > `.toast.glass` | `__text`, `__action` (`.btn.btn--plain`) | `--error` | – | `.toast-region` has `role="status" aria-live="polite"`; auto-dismiss 4 s (5 s with Undo) |
| Banner | `.banner` | `__icon`, `__title`, `__text`, `__actions` | `--info` (default), `--warn`, `--error` | – | `role="status"` (info/warn) or `role="alert"` (error). For DB blocked, versionchange, engine error |
| Progress | `.progress` | `__label`, `__bar`, `.spinner` | – | `style="--progress:0.4"` (0 to 1) on root for the bar | `role="status"`; label says what is happening; always paired with a timeout/error state |
| Empty state | `.empty-state` | `__title`, `__text` | – | – | Includes a next-step `.btn` |
| Field | `.field` | `__label`, `__value`, `__hint` | – | – | `<label for>` on every control |
| Range (k) | `input.range` | – | – | – | `type=range min=2 max=12`; `aria-valuetext` optional |
| Select | `select.select` | – | – | – | Labelled |
| Segmented | `fieldset.segmented` | `__input` (radio), `__label` | – | – | `<legend class="visually-hidden">`; input then label siblings |
| Layout | `.app-main`, `.view`, `.view__header`, `.view__subtitle` | – | – | – | `<main id="main">`; hide inactive views with `hidden` |
| Content page | `main.page` | `__lede`, `__back` | – | – | Used by `how-it-works.html`, `resources.html`; plain `h1`, `h2`, `p`, `ul`, `ol`, `code`, `a` |
| Utilities | `.glass` | – | – | – | Only on chrome. Optional `.glass` text must use `--text-primary` only |

## 2. Rules for Loom
- Palette colors: set `--c` (hex) and `--share` (0 to 1) inline; never set `background` filters. `data-text` comes from Alex's contrast helper (>= 4.5:1).
- Never put `.glass` on `.swatch`, `.photo-preview`, `.library-tile`, `.palette-strip` or inside them.
- At most 3 blurred layers at once (toolbar + sheet or toast). The sheet backdrop is a plain scrim.
- Every wait shows `.progress` plus a timeout; every failure shows `.banner--error` with an action.
- Glass text uses `--text-primary` only. Secondary text belongs on solid surfaces.
- Dark mode and reduced transparency or motion are CSS-only. No JS theme switch.

## 3. Tokens (names frozen; values in `:root` / dark / `prefers-contrast: more`)
| Group | Tokens | Light | Dark |
|---|---|---|---|
| Color | `--bg` `--surface-solid` | #f2f2f7 / #ffffff | #000000 / #1c1c1e |
| | `--text-primary` `--text-secondary` | #111114 / #55555c | #f5f5f7 / #a1a1a8 |
| | `--accent` `--danger` `--focus-ring` | #0a66d6 / #c4271d / #0a66d6 | #4c9dff / #ff6961 / #4c9dff |
| Glass | `--glass-tint` | #ffffff | #1c1c1e |
| | `--glass-tint-strength` | 72% | 78% (sheet 92%, capture 40% + 35% dim) |
| | `--glass-blur` `--glass-saturate` | 24px / 180% | same |
| | `--glass-edge` `--glass-highlight` | white 55% / 70% | white 16% / 12% (edge = `currentColor` under contrast more) |
| Shape | `--radius-sm/md/lg/pill` | 8 / 14 / 22 / 999 px | same |
| Space | `--space-1` to `--space-8` | 4, 8, 12, 16, 20, 24, 28, 32 px | same |
| Type | `--font-ui` | system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif | same |
| | `--text-xs` to `--text-3xl` | 12, 13, 15, 17, 20, 28, 34 px | same |
| | `--weight-regular/semibold/bold` | 400 / 600 / 700 | same |
| Motion | `--shadow-float` | 0 8px 30px black 18% | black 50% |
| | `--ease-standard` `--dur-fast` `--dur-normal` | cubic-bezier(.2,.8,.2,1) / 150ms / 250ms | same |

Internal helper tokens (not frozen, may change): `--hairline`, `--fill-quiet`, `--on-accent`, `--scrim`, `--toolbar-h`, `--content-max`.

## 4. Fallbacks (CSS, no JS)
- No `backdrop-filter`: `.glass` becomes `--surface-solid`. `prefers-reduced-transparency` or `prefers-contrast: more`: solid surface, blur off, `currentColor` edges.
- `prefers-reduced-motion`: all transitions and animations off (sheet and toast appear without motion; spinner becomes a static ring, label remains).
- `forced-colors`: system colors; swatch chips and strip segments keep their true color (`forced-color-adjust: none`).
- Contrast (computed, not yet screenshot-measured): glass text over pure white/black photo >= 6.2:1 in both schemes; white on `--accent` 5.6:1; black on dark `--accent` 7.5:1.
