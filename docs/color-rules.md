# Color rules (owner: Alex)

Sources: `knowledge/color-science-expert/docs/01..04`, OpenCV `colors.markdown` (4.13.0), WCAG 2.2 (relative luminance, SC 1.4.3), CSS Color 4 §20.
Code: `public/js/color/format.js`. Tests: `tests/unit/color-format.test.mjs`. Fixture: `tests/fixtures/four-colors.*`.

## Defaults (proposed through Atlas for `js/app/config.js`)
| Setting | Default | Allowed | Why |
|---|---|---|---|
| `k` | **6** | 2-12 (clamp) | Six covers a typical photo's dominant colors; 12 starts to make near-duplicates. |
| `colorSpace` | **`lab`** | `lab` \| `rgb` | Euclidean distance in Lab tracks perceived difference better than in RGB; cost is one extra `cvtColor`. `rgb` is the fallback/simple mode. Stored in `params`. |
| `maxSide` | **200** | 100-400 | Downscale with `INTER_AREA` before k-means (speed; shares stay stable). |
| `attempts` | **3** | 1-5 (clamp) | k-means is random; 3 restarts give stable results at small cost. |
| `alphaThreshold` | **128** | 0-255 | Pixels with alpha < 128 are skipped before clustering. If none remain, `BAD_INPUT`. |

## Color object (frozen)
`{ rgb:[int 0-255 x3], hex:'#RRGGBB' uppercase, share:0-1 }`. `rgb` is rounded and clamped from float centers; `hex` is always derived from `rgb`.
Sorted by `share` descending, ties by `hex`. Shares sum to 1 (+-0.0005 from rounding to 4 decimals). Display via `formatShare` (whole percent;
use `formatShares` when the labels must add up to exactly 100%).

## Lab handling (for Iris, with `color-convert.js`)
- OpenCV Lab is D65 and linearizes sRGB first. 8-bit scaling: `L*255/100`, `a+128`, `b+128`. 8-bit round trips lose up to 7 levels
  ((0,255,0) -> (7,255,3)), so convert k-means centers back **in float** (`unlab8` then a 1x1 `CV_32FC3` Mat + `COLOR_Lab2RGB`, x255, round, clamp).
- CSS `lab()` is D50: never put OpenCV Lab numbers in CSS. Send `hex`.

- **Decision (review of Iris's pipeline, round 1): float CIE Lab clustering is accepted.** The worker converts `RGB/255` to `CV_32FC3` Lab, clusters there, and
  `lab8ToRgb(L*255/100, a+128, b+128)` keeps the 8-bit signature but inverts in float. This is better than 8-bit Lab (which weights L 2.55x). The 8-bit
  scaling is only the interface convention, applied consistently both ways. Shares are exact `count/n` (the 4-decimal rounding is for display/storage only).

## Near-duplicate centers (advisory for Iris)
Knowledge note 04 says "merge at ΔE2000 < 3"; the color-science skill says "hint, don't merge". **Decision: the worker does not merge.**
Reasons: the contract and the smoke test promise k colors for k; silent merging changes the meaning of the user's k and hides the cause.
Instead the main thread calls `nearDuplicates(colors, 3)` (ΔE76 < 3) and shows "Two colors look almost the same. Try fewer colors."
The worker should still drop empty clusters (count 0) and renormalize shares. A later, opt-in merge is possible but is a new decision.

## Tests
Smoke (k=4 on `four-colors.png`): sort both lists, each color within **ΔE76 < 3 or +-4 per channel** of the expected one, share **0.25 +- 0.02**.
Never compare unsorted (k-means order is random).

## Labels on swatches
Text is black or white, whichever has the higher WCAG contrast (`labelTextFor` returns `'dark'|'light'`, for CSS `data-text`). Worst case over
sRGB is about 4.58:1, so >= 4.5:1 always holds (unit test samples the whole cube). Swatches get a 1px hairline (SC 1.4.11); HEX is always visible
(SC 1.4.1). Accessible name: `swatchAccessibleName` (ux-spec 6.4: "Color 1 of 5, #264653, dark teal, 31 percent"; shares under 0.5% say "less than 1 percent"). `describeColor` treats hue 10-40 deg as orange (so #E76F51 reads "orange", not "red").

## Identical swatches (decision, round 1 review)
Rule: after rounding centers to RGB and dropping empty clusters, the worker **merges centers with the exact same HEX** (sum their shares, keep one entry), then sorts.
"k in <= k out" stays honest, no duplicate swatches or duplicate HEX in stored palettes. This is lossless (the colors are identical), so it does not conflict with the
no-merge rule, which still applies to *near* duplicates (different HEX, ΔE76 < 3): those stay separate and the main thread shows the hint.
