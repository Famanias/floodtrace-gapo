# M0 final fix report

Date: 2026-10-18  
Worktree: `C:\Users\PC\.codex\worktrees\floodtrace-m0\floodtrace-gapo`

## Resolved review findings

The spike now brings up the terrain, flood plane, sea mesh, HUD, renderer, and `window.__visualCheck` as soon as the required grid and height assets are available. Buildings, vegetation, roads, and stream/basin overlays each load through an independent caught promise into a stable scene group. A failed or malformed optional asset updates a visible HUD layer status (`missing (...)`) and leaves the rest of the scene running. Vegetation has an empty build fallback and the renderer falls back to direct `renderer.render` if postprocessing cannot initialize.

The visual-check API waits for every pending optional load and then 30 rendered animation frames. `ready` uses the same settle path, and every `setView` calls it before capture/measurement, so screenshots do not race asynchronous layer arrivals.

The HUD now receives the actual postprocessing/AO state. In the final spike both controls are checked and no longer display the stale “(unavailable)” label; if a constrained renderer rejects the composer, the controls become unchecked and report unavailable. The optional layer statuses remain visible during loading and after a failure.

The resilience follow-up validates every optional asset before it is marked loaded. Terrain byte rasters must match the grid exactly; heights must be finite; sea masks must contain only 0/1. Building indexes reject empty, unsafe, or inverted tiles, and any failed/empty GLB set reports an error. Vegetation indexes enforce contiguous tile ranges and exact six-float records. Roads, streams, and basin manifests reject empty or malformed GeoJSON/JSON and require finite drawable coordinates. Failed statuses are escaped for the HUD and styled red so malformed assets cannot silently appear as loaded.

The building validator permits signed `tx`/`tz` tile coordinates (the production index includes `b_-8_-11.glb` and other negative tiles) while keeping `count` and `triangles` nonnegative. A regression test covers the signed-coordinate case.

The sea shader now uses two aligned textures. `sea.u8` is only a coverage mask, while `height.f32` is uploaded as a float bathymetry texture for the shallow/deep gradient. The shader inverts the V coordinate to map north-to-south raster rows onto the rotated `PlaneGeometry`, discards non-sea cells, and sizes/centres the plane from the shared grid bounds. The focused `spike/water.test.ts` test verifies texture types, mask discard, V inversion, and grid-sized geometry.

## Basin regeneration

The first three named waterways previously snapped to the same downstream cell, producing identical outlets/areas/CN values and a raster containing only basin IDs 0 and 3. The configuration now records distinct stream anchors for Kalaklan, Santa Rita, Mabayuan, and Matain. Explicit anchors are snapped to nearby high-accumulation stream cells, duplicate pour points are rejected, and the basin stage fails when a selected outlet has no non-sea upstream cells or its index has no raster cells. The four-basin cap and JSON/raster interfaces are unchanged.

`uv run --project pipeline python -m floodtrace_pipeline basins` regenerated `pipeline/work/hydro/basin.tif` and `public/data/hydro/basins.json`:

| index | id | resolved outlet | area km² | CN | raster cells |
|---:|---|---|---:|---:|---:|
| 0 | `kalaklan` | 120.272246, 14.827308 | 89.4321 | 72.31 | 24,671 |
| 1 | `santa-rita` | 120.307168, 14.864030 | 64.8486 | 71.45 | 72,054 |
| 2 | `mabayuan` | 120.305001, 14.903839 | 2.3796 | 71.41 | 2,644 |
| 3 | `outlet-2` | 120.302760, 14.927116 | 3.0771 | 70.23 | 3,419 |

All four regions are nonempty and non-edge-touching. The ADR table and OSM-gap decision were updated to match these generated outputs. The five documented OSM building gaps remain an explicit M0 limitation; terrain/material coverage remains underneath them, and Plans 3–4 own any OSM fill plus the required downstream asset and visual rerun.

## Verification

- `npm.cmd test -- --run spike/water.test.ts` — 2 tests passed.
- `npm.cmd test` — 15 files, 32 tests passed, including optional raster, GLB-index, vegetation-binary, road, and overlay validation.
- `npm.cmd run build` — TypeScript check and Vite production build passed.
- `uv run --project pipeline pytest pipeline/tests -q` — 43 tests passed, including distinct-outlet and duplicate-outlet validation.
- Basin stage rerun completed and the generated manifest/raster were inspected for four distinct IDs and nonzero cell counts.
- Visual captures and `visual:compare` were intentionally not rerun in this fix pass. The parent task explicitly prohibited headed Chromium/GPU workloads because the user was away and heavy GPU activity could crash the host. Existing M0 capture/compare evidence remains under `docs/visual-checks/m0/`; no new visual claim is made here.
- A fresh clone without the cached WhiteboxTools binary cannot execute the original WBT drainage stage. The pipeline deliberately does not reintroduce implicit downloads: `_whitebox_tools()` requires a local executable, and the drainage tests skip the executable-specific check when it is absent. This is recorded as an environment verification gap, while the committed drainage outputs and CPU fallback tests remain available.

## History normalization

The source/data fix was first committed as `c8c5d4b47b36fa0fa9e81f44dee8fc53fe7b89a5`. The isolated history rewrite rebuilt every one of the 22 commits in `755f4e4a7ad5007af81d652e1016f43500455cf2..c8c5d4b` with the required trailer:

`Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`

The rewritten fix commit is `661a36a2ac5e31aac4d7d1fba467a8e8e053f1b7`, with `755f4e4` retained as the unchanged base. The report and harness follow-ups were `84874f4`, `070ab03`, and `8c4ffaa`; the optional-asset resilience fix is `5eb8aa77625c4d700d42af8a6f9550b0c66e4987`. The final report update follows those commits and carries the same trailer. No remote refs were changed; the old commits remain only in local reflog/object storage.
