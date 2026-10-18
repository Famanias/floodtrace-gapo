# Task 9 report — visual-check harness

## Delivered

- Added `docs/visual-checks/views.json` with the specified source video, crop, 1560 px output, and overview/oblique/close timestamps.
- Added `src/devtools/visualCheck.ts` with `FrameMetrics`, `VisualCheckApi`, nearest-rank P95 frame summarization, and `installVisualCheck` global registration.
- Added the Vitest coverage requested for average FPS, FPS P5, P95 frame time, and the small-sample P95 rule.
- Added headed Playwright capture using Vite on port 5179, device scale factor 1, GPU blocklist bypass, view settling, canvas screenshots, and 5-second metrics collection.
- Added ffmpeg reference extraction and side-by-side comparison scripts.
- Added a deterministic three-view 2D canvas stub and a selftest wrapper that captures to a temporary directory and validates all expected files.
- Added `visual:reference`, `visual:capture`, `visual:compare`, and `visual:selftest` npm scripts.
- Generated and included the three reference PNGs under `docs/visual-checks/reference/`.

## Verification

- `npm.cmd test -- src/devtools/visualCheck.test.ts` — 2 tests passed.
- `npm.cmd test` — 5 files / 10 tests passed.
- `npm.cmd run build` — TypeScript check and Vite build passed.
- `npm.cmd run visual:reference` — overview, oblique, and close PNGs generated at 1560×800.
- `npm.cmd run visual:selftest` — headed Chromium stub capture completed and validated 3 PNGs plus `metrics-1560x800.json`.
- Stub capture followed by `npm.cmd run visual:compare -- --out docs/visual-checks/tmp-run` — all 3 comparison PNGs generated; temporary output removed afterward.

## Notes

- Playwright Chromium was not installed in the local cache initially; `npx playwright install chromium` was run to satisfy the headed capture requirement.
- The current app and spike pages do not yet install `window.__visualCheck`; the capture harness reports that clearly when those pages are used. The stub page fully exercises the capture path for this milestone.
