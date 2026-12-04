# Test fixtures

## four-colors.png / four-colors.json
200x200 PNG, four flat 100x100 blocks (2x2). `four-colors.json` is the known answer for k=4: each color is expected within
+-4 per RGB channel (or deltaE76 < 3), shares 0.25 +- 0.02. Match each expected color to its nearest result (or sort both by hex)
before comparing, because k-means order is random. Minimum pair distance is checked in `tests/unit/color-format.test.mjs`.

Regenerate: the PNG is written with plain Node (`zlib`), colors from the JSON. Rules: `docs/color-rules.md`.
