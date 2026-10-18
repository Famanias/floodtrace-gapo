# Task 11 report

Implemented the content layer spike in the isolated FloodTrace worktree.

## Changes

- Added `spike/vegetation.ts` with distance based instance LOD, procedural low poly species geometry, per tile and per species InstancedMeshes, bounding data, and vegetation asset loading.
- Added `spike/vegetation.test.ts` covering LOD thresholds and triangle budgets.
- Added `spike/buildings.ts` with tiled GLTF loading, flat rough vertex color materials, roof color shader selection, and shadow flags.
- Added `spike/roads.ts` with merged terrain draped ribbons using major, minor, and local widths.
- Added `spike/water.ts` with a sea shader backed by a heights DataTexture and an adjustable flood plane.
- Added `spike/overlays.ts` with stream line overlays and labelled basin outlet markers.
- Updated `spike/main.ts` to load and render all layers, update vegetation LOD, animate sea noise, and expose instance metrics.
- Updated `spike/hud.ts` with visibility toggles for content groups and a 0–15 m flood depth slider.
- Captured visual checks in `docs/visual-checks/m0/content`.

## Verification

- Focused vegetation tests: 2 passed.
- Full test suite: 10 files, 19 tests passed.
- `npm.cmd run build`: passed.
- Visual capture: overview, oblique, and close PNGs generated and read. All content layers are visible; close view reports 178,749 visible instances (>0).

## Concerns

- Three.js reports the existing PCFSoftShadowMap deprecation warning; it falls back to PCFShadowMap.
- The sea shader uses the sea raster bytes as its height texture and derives animated normal noise procedurally.

