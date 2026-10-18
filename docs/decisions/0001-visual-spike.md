# ADR 0001 — FloodTrace visual spike look development

**Status:** Proposed — awaiting the user's visual sign-off

## Context

Milestone 0 needs one reproducible Three.js scene that can be judged against the supplied visual reference before the full FloodTrace application is built. The spike must keep the shared EPSG:32651 grid and offline content layers while making the lighting, atmospheric depth, ambient occlusion, and camera framing explicit. This ADR records the final look-development pass and the 1920×1080 budget evidence; it does not make the visual match final without the user's sign-off.

## What was built

- `spike/tuning.ts` provides distance-scaled helpers: `aoRadiusForDistance(d) = clamp(0.01d, 3, 60)` and `shadowExtentForDistance(d) = clamp(1.2d, 400, 8000)`.
- `spike/post.ts` builds an `EffectComposer` using `HalfFloatType`, `RenderPass`, n8ao `N8AOPostPass` (Medium quality, distance-scaled AO radius, falloff 1, intensity 3), and one effect pass containing AGX tone mapping, contrast, desaturation, vignette, and SMAA.
- The sun uses a 4096×4096 shadow map with a shadow camera extent derived from the overview distance. The scene uses the reference haze and terrain palette, tuned sun/hemisphere fill, and a restrained height-fog term.
- Hero view changes update the AO radius. Vegetation is capped at 150,000 visible instances after distance LOD so the close and oblique captures stay within the instance budget.

## Evidence

### Captures

| view | reference | final capture | side-by-side compare |
|---|---|---|---|
| overview | [reference/overview.png](../visual-checks/reference/overview.png) | [m0/overview.png](../visual-checks/m0/overview.png) | [m0/overview-compare.png](../visual-checks/m0/overview-compare.png) |
| oblique | [reference/oblique.png](../visual-checks/reference/oblique.png) | [m0/oblique.png](../visual-checks/m0/oblique.png) | [m0/oblique-compare.png](../visual-checks/m0/oblique-compare.png) |
| close | [reference/close.png](../visual-checks/reference/close.png) | [m0/close.png](../visual-checks/m0/close.png) | [m0/close-compare.png](../visual-checks/m0/close-compare.png) |

The seven-round log is in [m0/iterations.md](../visual-checks/m0/iterations.md). The final metrics source is [metrics-1920x1080.json](../visual-checks/m0/metrics-1920x1080.json).

### 1920×1080 performance metrics

| view | fps average | fps P5 | frame P95 (ms) | draw calls | visible tree instances | budget result |
|---|---:|---:|---:|---:|---:|---|
| overview | 119.1 | 89.3 | 11.2 | 1,254 | 140,294 | fps and instances pass; draw-call budget fails |
| oblique | 144.0 | 90.1 | 11.1 | 829 | 149,610 | fps and instances pass; draw-call budget fails |
| close | 180.0 | 178.6 | 5.6 | 641 | 149,603 | fps and instances pass; draw-call budget fails |

The target is 60 fps, the floor is 30 fps P5, the draw-call budget is below 300, and the instance budget is approximately 150,000. The post stack and 4096 shadow map remain above the requested frame-rate floor on the capture machine, while the tiled building meshes keep draw calls above budget.

### OSM coverage

The [OSM coverage report](../../pipeline/reports/osm-coverage.json) contains 213 tiles. 210 tiles have non-zero building footprint coverage, totalling 7.389845 km² of footprints and 20.0124 km² of built-up area. Five tiles are explicit gaps: `(-3, 4)`, `(-3, 5)`, `(-2, 4)`, `(-1, 4)`, and `(1, 3)`. M0 keeps those gaps explicit and uses terrain/material coverage beneath them; Plans 3–4 own any OSM fill and must rerun the asset and visual checks if the tiles are populated.

### Basin set

The [basin manifest](../../public/data/hydro/basins.json) contains four selected, non-edge-touching basins. Named-waterway endpoints are anchored to distinct high-accumulation stream cells before rasterization; the stage now fails if an outlet duplicates another or produces an empty land region.

| index | id | name | outlet (lon, lat) | area (km²) | curve number | touches edge |
|---:|---|---|---|---:|---:|---|
| 0 | `kalaklan` | Kalaklan River | 120.272246, 14.827308 | 89.4321 | 72.31 | no |
| 1 | `santa-rita` | Santa Rita River | 120.307168, 14.864030 | 64.8486 | 71.45 | no |
| 2 | `mabayuan` | Mabayuan River | 120.305001, 14.903839 | 2.3796 | 71.41 | no |
| 3 | `outlet-2` | Matain River | 120.302760, 14.927116 | 3.0771 | 70.23 | no |

### Final hero `ViewSpec` values

| view | target (lon, lat) | distance (m) | pitch (°) | bearing (°) |
|---|---|---:|---:|---:|
| overview | 120.2865, 14.8386 | 9,000 | 62 | 45 |
| oblique | 120.2865, 14.8386 | 2,800 | 60 | 70 |
| close | 120.2865, 14.8386 | 320 | 58 | 30 |

### Final bounds

- lon/lat: west `120.22`, south `14.75`, east `120.38`, north `14.95`;
- scene CRS: `EPSG:32651`;
- grid: 30 m cells, 584 columns × 746 rows;
- scene origin: `120.2865, 14.8386` (UTM E `207965.31938080612`, N `1642246.5177397865`).

## What worked / what did not

The n8ao pass and AGX grade add contact separation and keep the close city view legible. The reference palette is represented directly in the terrain and canopy materials; the final captures retain warm olive and brown ground with dark canopy, but they do not reproduce the reference's thermal-purple oblique grade or its detailed editorial overlays. Road ribbons earned their cost: one merged draped mesh makes the road network readable without a new per-road draw-call class. Height fog earned a small depth cue at the restrained `0.0004` height coefficient; the stronger `0.0005` experiment did not improve the images and reduced overview throughput. A 2× terrain upsample was not present in this spike, so it has no measured benefit and should not be added before a focused quality/performance test. The dominant remaining cost is the tiled building draw-call count.

## Exit criteria

- [ ] Style match — requires the user's visual sign-off; the reference and final compare images are linked above.
- [ ] Full performance budget — fps target/floor and tree instances pass, but all three draw-call counts exceed 300.
- [ ] OSM coverage — five gap tiles remain and are recorded in the coverage report.
- [x] Basin set — four selected basins are present and none touches the final bounds.
- [x] Deterministic final bounds, origin, grid, and hero `ViewSpec` values are recorded.
- [x] Visual capture and compare artifacts are reproducible under the documented commands.

## Proposed decision

Adopt the postprocessing stack, palette, camera values, and capped vegetation policy as the Milestone 0 visual baseline, pending the user's visual sign-off. Treat the reference mismatch and draw-call overage as explicit follow-up work rather than silently changing the source data or the baseline views.

## Consequences for Plans 3–6

Plans 3–4 can consume the recorded bounds, grid, basin set, and OSM gap list as stable inputs while deciding whether to fill the five missing tiles. Plan 5 should batch or instance building geometry, then rerun the 1920×1080 check before adding heavier effects; the current building layout is the reason the draw-call gate remains open. Plan 6 can use the three hero `ViewSpec` values and the linked captures for interaction work, but should keep visual style approval open until the user accepts the palette, framing, and the absence of the reference overlays.
