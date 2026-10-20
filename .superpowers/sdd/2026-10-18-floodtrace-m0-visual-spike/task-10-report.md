# Task 10 report — spike foundation

Implemented the terrain visual spike in the isolated Task 10 worktree.

## Delivered

- Added bilinear, edge-clamped height sampling in `src/geo/heightSampler.ts` with focused tests.
- Added camera view conversion helpers in `src/geo/view.ts` and round-trip tests.
- Added optional asset loading with status-preserving error handling in `spike/data.ts`.
- Added the standalone `/spike/index.html` page and Three.js renderer setup:
  - no antialiasing, high-performance power preference, sRGB output, no tone mapping;
  - PCF soft shadow setting, one-pixel-ratio rendering;
  - 40° perspective camera, dynamic near-plane clamp, MapControls terrain clearance;
  - DEM terrain mesh with WorldCover palette, slope/elevation tint, baked sun hillshade, and world-space detail noise;
  - 2,500 deterministic low-poly tree instances to keep close views readable;
  - bay plane, sun and hemisphere lighting, atmospheric fog and height fog shader injection;
  - HUD metrics, current view readout, layer/post/AO/fog toggles, and optional-layer error display.
- Added `window.__visualCheck` implementation exposing `overview`, `oblique`, and `close` views.
- Final hero values: overview (origin, 9000 m, 62°, 45°), oblique (origin, 2800 m, 60°, 70°), close (origin, 320 m, 58°, 30°).

## Verification

- `npm.cmd test`: 9 files, 17 tests passed.
- `npm.cmd run build`: passed (TypeScript and Vite production build).
- `npm.cmd run visual:capture -- --page spike --out docs/visual-checks/m0/foundation`: wrote overview, oblique, and close PNGs plus metrics.
- Read all three PNGs; each contains rendered terrain, and the close view includes visible tree silhouettes for scale.

## Concerns

- Three.js 0.186 emits a browser warning that `PCFSoftShadowMap` has been removed and falls back to `PCFShadowMap`; the required setting is still applied.
- The visual spike intentionally uses procedural low-poly trees and a simple sea plane; production building, water, and post-processing layers remain later milestone work.

## Review fixes

- Corrected the hillshade illumination dot product and aligned sun azimuth with the scene frame (+X east, +Z south).
- HUD now reports rolling FPS/P5, real triangle/draw counts, and the actual 2,500 tree instances.
- Terrain and sea toggles now control visibility; landcover is explicitly marked baked; post-processing and AO are explicitly marked unavailable.
- Fog is toggled by changing density while retaining the compiled FogExp2 shader, avoiding recompilation failures.
- Re-ran focused tests, full test suite, build, and foundation capture; all passed and all three updated PNGs were read.

