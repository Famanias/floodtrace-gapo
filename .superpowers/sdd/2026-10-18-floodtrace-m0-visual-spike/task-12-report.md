# Task 12 report — look development, budget check, and ADR 0001

Implemented Task 12 in the isolated worktree at `C:\Users\PC\.codex\worktrees\floodtrace-m0\floodtrace-gapo`.

## Implementation

- Added `spike/tuning.ts` with the required distance formulas:
  - `aoRadiusForDistance(d) = clamp(0.01 * d, 3, 60)`;
  - `shadowExtentForDistance(d) = clamp(1.2 * d, 400, 8000)`.
- Added `spike/post.ts` using postprocessing's `EffectComposer` with `HalfFloatType`, a `RenderPass`, n8ao v2 `N8AOPostPass`, and one `EffectPass` containing AGX tone mapping, contrast `0.05`, saturation `-0.12`, vignette (`darkness: 0.35`, `offset: 0.3`), and `SMAAEffect`.
- Wired AO radius updates to the active camera distance and set n8ao to distance falloff `1`, intensity `3`, and quality `Medium`.
- Updated `spike/main.ts` to render through the composer, resize the composer, report real postprocessed draw/triangle metrics, and cap visible vegetation at 150,000 instances after the existing distance LOD.
- Updated `spike/atmosphere.ts` with a 4096×4096 shadow map and shadow camera bounds derived from `shadowExtentForDistance`, plus tuned sun, hemisphere fill, and exponential haze.
- Updated `spike/terrain.ts` to use the reference palette and tuned hillshade direction and restrained height-fog falloff.
- Kept the final hero values in `spike/heroes.ts`: overview 9,000 m / 62° / 45°, oblique 2,800 m / 60° / 70°, close 320 m / 58° / 30°.
- Added `spike/tuning.test.ts` for the six required clamp cases.
- Added visual evidence under `docs/visual-checks/m0/`, including seven iteration rows (rounds 0–6), 1560×800 captures/compares, and the 1920×1080 metrics-only capture.
- Added `docs/decisions/0001-visual-spike.md` with proposed status, evidence tables, coverage/basin summaries, exit criteria, decision, and Plans 3–6 consequences.

## TDD evidence

The new test was run before implementing `tuning.ts` and failed because `./tuning` did not exist. After the helpers were added, the focused test passed with 2 test files/2 tests in the focused command (the file contains two assertions grouped by behavior). The complete suite later passed with 11 files and 21 tests.

## Visual iteration evidence

Each iteration used:

```text
npm.cmd run visual:capture -- --page spike --out docs/visual-checks/m0
npm.cmd run visual:compare -- --out docs/visual-checks/m0
```

The seven rounds changed postprocessing/palette, fog and sun intensity, height fog, hemisphere fill plus the tree cap, sun direction, a tested-and-reverted close bearing, and a tested-and-reverted stronger height fog. The compare PNGs were read after every capture. The final retained settings improved terrain relief and contact separation while leaving the reference's thermal-purple oblique treatment and editorial overlays for user sign-off.

Final 1920×1080 metrics from `docs/visual-checks/m0/metrics-1920x1080.json`:

| view | fps average | fps P5 | frame P95 (ms) | draw calls | visible tree instances |
|---|---:|---:|---:|---:|---:|
| overview | 119.1 | 89.3 | 11.2 | 1,254 | 140,294 |
| oblique | 144.0 | 90.1 | 11.1 | 829 | 149,610 |
| close | 180.0 | 178.6 | 5.6 | 641 | 149,603 |

The 60 fps target, 30 fps P5 floor, and approximately 150,000 tree-instance budget pass. The `<300` draw-call budget does not pass because tiled building geometry remains expensive.

## Data evidence

- OSM coverage report: 213 tiles, 210 with non-zero footprint coverage, 7.389845 km² total footprints, 20.0124 km² built-up area, and five explicit gaps: `(-3,4)`, `(-3,5)`, `(-2,4)`, `(-1,4)`, `(1,3)`.
- Basin manifest: four selected non-edge-touching basins (`kalaklan`, `santa-rita`, `mabayuan`, `outlet-2`).
- Final bounds: lon/lat west `120.22`, south `14.75`, east `120.38`, north `14.95`; EPSG:32651; 30 m grid; 584 × 746 cells; origin `120.2865, 14.8386`.

Road ribbons earned their single merged mesh cost by making the network readable. Height fog earned a modest depth cue at the retained `0.0004` coefficient; a stronger `0.0005` test did not improve the images. A 2× terrain upsample was not present in this spike and has no measured benefit.

## Verification

- `npm.cmd test` — 11 test files, 21 tests passed.
- `npm.cmd run build` — TypeScript and Vite production build passed.
- `uv run --project pipeline pytest pipeline/tests -q` — 41 tests passed.
- Visual capture/compare completed for overview, oblique, and close; final PNGs and metrics are committed under `docs/visual-checks/m0/`.

## Files changed in the Task 12 commit

- `spike/post.ts`
- `spike/tuning.ts`
- `spike/tuning.test.ts`
- `spike/main.ts`
- `spike/atmosphere.ts`
- `spike/terrain.ts`
- `docs/visual-checks/m0/iterations.md`
- `docs/visual-checks/m0/overview.png`
- `docs/visual-checks/m0/oblique.png`
- `docs/visual-checks/m0/close.png`
- `docs/visual-checks/m0/overview-compare.png`
- `docs/visual-checks/m0/oblique-compare.png`
- `docs/visual-checks/m0/close-compare.png`
- `docs/visual-checks/m0/metrics-1560x800.json`
- `docs/visual-checks/m0/metrics-1920x1080.json`
- `docs/decisions/0001-visual-spike.md`

## Concerns

- Draw calls remain above the requested budget in all three views; Plans 3–6 should batch or instance building geometry before adding heavier effects.
- Three.js emits the existing `PCFSoftShadowMap` deprecation warning and falls back to `PCFShadowMap`.
- The terrain shader emits a browser gradient-in-loop warning during capture.
- OSM coverage has five explicit gap tiles.
- The style-match checkbox remains open for the user's visual sign-off.

The implementation commit is `49308f5` (`49308f534384ad2613e1237708eefe85e5e22163`).