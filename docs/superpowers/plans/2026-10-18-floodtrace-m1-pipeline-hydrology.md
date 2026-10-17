# FloodTrace M1 — Pipeline Completion and Hydrology Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish the offline pipeline (hydro texture, barangays, hazard zones, labels, 2D basemap assets, tide constants, replay event) and build the pure TypeScript hydrology engine. The engine turns the bundled Typhoon Carina + Habagat replay into HydroStep records, flood statistics, and key events calibrated to provisional targets.

**Architecture:** Pipeline stages add the remaining runtime assets to `public/data/` on Plan 1's grid. `src/types`, `src/data`, and `src/hydrology` are pure TypeScript over typed arrays and validated JSON. Parsers validate all assets, the engine follows the spec's equations exactly, and `buildReplay` composes everything into one deterministic `Replay` that later milestones render.

**Tech Stack:** Plan 1's Vite/React/TypeScript/Tailwind/Three.js stack, plus Python 3.12 via uv, scikit-image, and `tsx` for calibration.

**Spec:** `docs/superpowers/specs/2026-10-18-floodtrace-design.md`

**Plan sequence:** 2 of 6. Plan 2 requires Plan 1 complete, but not the ADR 0001 verdict. Plans 3–6 are written after the user accepts ADR 0001.

**Plan decisions:** Harmonic tide constants are fitted from 2024 Marine data; derived and authored events are merged at runtime; basin rating coefficient `a` is calibrated to provisional peaks of 3.8 m for the largest basin and 3.0 m for the others; the Milestone 1 visual check recaptures the throwaway spike with the new assets; barangays come from HDX COD-AB because OSM has only Barretto at admin_level=10.

## Global Constraints

- **npm, not Bun.** Use `npm.cmd`, `npx.cmd`, and `node.exe` on this machine.
- **Gates per task:** every task ends with `npm.cmd test`, `npm.cmd run build`, and, for pipeline tasks, `uv run --project pipeline pytest pipeline/tests -q` passing.
- **Commits:** every commit message ends with a blank line, then `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Python:** 3.12 via uv; run stages as `uv run --project pipeline python -m floodtrace_pipeline <stage>`.
- **CRS/grid:** EPSG:32651; 30 m cells; row 0 north; cell centres use the shared grid convention from Plan 1.
- **Scene frame:** +X east, +Y up, −Z north; metres above MSL; no elevation exaggeration.
- **Origin and bounds:** use `src/geo/bounds.ts`, `pipeline/config.toml`, and `grid.json`; never hard-code binary dimensions because Task 6 in Plan 1 may expand the bounds.
- **Runtime:** no network access; runtime reads only `public/data/`; all source downloads are cached by the pipeline.
- **Attribution:** update `public/data/SOURCES.md` for each new source.
- **Desktop only:** no mobile implementation.
- **Spike isolation:** spike/ remains excluded from the production build and is never imported by src/.
- **Units:** rainfall mm/h, discharge m³/s, stage metres, tide metres relative to MSL, area km², hourly Δt=1.
- **Constants:** λ=.2; thresholds 1.8/2.6/3.5 m; flooded depth `d > .1 m`; `ETA_REF_M=.6`; `kHours >= 1`; tide epoch `2000-01-01T00:00:00Z`.
- **Basin/raster limits:** at most four basins; `hydro.f32` channels are HAND, basin index, tidal weight, and flow angle; `barangay.u8` uses sorted-name indexes and 255 for none.
- **Types:** copy the spec's Domain types verbatim before adding supporting interfaces.

## Review Focus

1. Null or short event/forecast series must throw `AssetFormatError` or `OpenMeteoParseError`; tests belong to Tasks 5 and 11.
2. Missing or unknown basin calibration must throw with the basin id; Task 6 tests both directions.
3. `sampleHydro` must clamp `t < 0`, `t > n−1`, and NaN; Task 8 tests all three.
4. Stale binary lengths must throw `AssetFormatError` with `expected N bytes, got M`; Task 5 tests the exact message.
5. Any partial Marine tide series must fall back for the whole window with `source: harmonic`; Tasks 4 and 7 test this.

---
### Task 1 — Hydro texture pack (`hydro-pack` stage)

- **Files:**
  - create `pipeline/floodtrace_pipeline/pack.py` and `pipeline/tests/test_pack.py`;
  - modify `__main__.py`.
**Interfaces:**
- Consumes: `pipeline/work/drainage/{hand,tidal_weight,flow_angle}.tif`, `pipeline/work/hydro/basin.tif`, `public/data/terrain/sea.u8`, `grid.json`.
- Produces:
  - `pack_hydro(hand, basin, tidal_weight, flow_angle, sea) -> np.ndarray`, float32 with shape `(H, W, 4)`. Sea cells get `[0, −2, 1, 0]`. NaN or nodata HAND (cells that don't drain to a stream) becomes **999.0**, so the cell never floods.
  - The stage writes `public/data/hydro/hydro.f32`.
- [ ] **Step 1: Write the failing tests.**
- [ ] **Step 2: Run the focused tests and confirm the expected failure.**
- [ ] **Step 3: Implement the interfaces and algorithm described in this task.**
- [ ] **Step 4: Rerun the focused tests and confirm they pass.**

```python
def test_pack_channel_order_and_sea_encoding():
    hand = np.array([[0.0, 2.5]]); basin = np.array([[1, -1]], np.int8)
    w = np.array([[0.3, 0.0]]); ang = np.array([[1.0, 0.5]]); sea = np.array([[False, True]])
    out = pack_hydro(hand, basin, w, ang, sea)
    assert out.dtype == np.float32 and out.shape == (1, 2, 4)
    assert out[0, 0].tolist() == pytest.approx([0.0, 1.0, 0.3, 1.0])
    assert out[0, 1].tolist() == [0.0, -2.0, 1.0, 0.0]

def test_pack_marks_undrained_cells_unfloodable():
    out = pack_hydro(np.array([[np.nan]]), np.array([[0]], np.int8), np.zeros((1, 1)),
                     np.zeros((1, 1)), np.zeros((1, 1), bool))
    assert out[0, 0, 0] == 999.0
```

- [ ] **Step 5: Run the stage and verification gates.** `uv run --project pipeline python -m floodtrace_pipeline hydro-pack`. Expected file size: `width × height × 16` bytes (4,879,488 at the original bounds).
- [ ] **Step 6: Commit.** `feat(pipeline): pack HAND, basin, tidal weight and flow angle into hydro.f32`.

### Task 2 — Barangays, hazard zones, labels (`barangays` and `overlays` stages)

- **Files:**
  - create `pipeline/floodtrace_pipeline/{barangays.py, hazard.py, labels.py}` and `pipeline/tests/test_overlays.py`;
  - modify `__main__.py` and `public/data/SOURCES.md`.
**Interfaces:**
- Consumes: `fetch_cached`, `Grid`, `basin.tif`, `hand.tif`, `basins.json`, and `pipeline/work/osm/{waterways,places}.gpkg`.
- Produces:
  - **Constants:** `COD_AB_GDB_URL` (the HDX URL in §5). It's a one-time ~360 MB download into `pipeline/cache/hdx/`; extract it with `zipfile` and find the `*.gdb` directory.
  - **`find_field(columns, *patterns) -> str`:** case-insensitive regex match; raises `KeyError` listing the columns if nothing matches.
  - **Barangay functions:**
    - `select_olongapo(gdf) -> GeoDataFrame` keeps rows whose ADM3 name contains "olongapo" (case-insensitive) and returns columns `name` and `pcode`;
    - `rasterize_barangays(gdf_utm, grid) -> np.ndarray[uint8]` assigns indexes by name sorted with `str.casefold` (0..16), 255 = none, using `rasterio.features.rasterize`.
  - **Hazard functions:**
    - `HAZARD_THRESHOLDS_M = {"5-year": 1.5, "25-year": 2.5, "100-year": 3.5}`;
    - `hazard_masks(hand, basin) -> dict[str, np.ndarray[bool]]`, where each mask is `basin >= 0 & hand < threshold` (nested);
    - `polygonize(mask, grid, simplify_m=15.0) -> list[Polygon]`, using `rasterio.features.shapes` and converting EPSG:32651 to EPSG:4326.
  - **`build_labels(basins, waterways, barangays, places) -> list[dict]`:** each label has `{kind, name, lngLat, elevation, priority}`.
    - `river` (priority 3): anchored at `line.interpolate(0.5, normalized=True)` on the longest merged line with that basin's waterway name.
    - `barangay` (priority 2): anchored at `representative_point()`.
    - `peak` (priority 2): elevation taken from `ele`.
    - `place` (priority 1): OSM places of kind suburb, quarter, neighbourhood or village whose name isn't a barangay name (case-insensitive).
  - **Outputs:**
    - `public/data/overlays/barangays.geojson` (props `index`, `name`, `pcode`);
    - `public/data/hydro/barangay.u8`;
    - `public/data/overlays/hazard-zones.geojson` (props `zone`, `source: "HAND-derived (indicative)"`);
    - `public/data/overlays/labels.json`.
- [ ] **Step 1: Write the failing tests.**
- [ ] **Step 2: Run the focused tests and confirm the expected failure.**
- [ ] **Step 3: Implement the interfaces and algorithm described in this task.**
- [ ] **Step 4: Rerun the focused tests and confirm they pass.**
  - **`test_find_field_matches_both_naming_styles`:** columns `["ADM3_EN","ADM4_EN","ADM4_PCODE"]` and `["adm3_name","adm4_name","adm4_pcode"]` both resolve.
  - **`test_select_olongapo_filters_by_city`:** a two-city fixture keeps only the Olongapo rows.
  - **`test_rasterize_barangays_indexes_by_sorted_name`:** two squares named "B" (left) and "A" (right) on a small grid. Cells under A are 0, cells under B are 1, outside cells are 255.
  - **`test_hazard_masks_are_nested`:** on random HAND, 5-year ⊂ 25-year ⊂ 100-year, and cells with basin −1/−2 are excluded.
  - **`test_labels_priorities_and_anchors`:**
    - the river anchor lies on its line;
    - the barangay point lies inside its polygon;
    - a place named like a barangay (different case) is dropped.
- [ ] **Step 5: Run the stage and verification gates.** `uv run --project pipeline python -m floodtrace_pipeline barangays overlays`. The stage raises unless exactly **17** barangays are found. It prints the hazard area per zone (km²) and label counts.
- **SOURCES.md:** "Philippines administrative boundaries (PSA/NAMRIA via OCHA HDX COD-AB), CC BY-IGO".
- [ ] **Step 6: Commit.** `feat(pipeline): barangays, HAND-derived hazard zones and map labels`.

### Task 3 — 2D basemap assets (`basemap` stage)

- **Files:**
  - create `pipeline/floodtrace_pipeline/basemap2d.py` and `pipeline/tests/test_basemap2d.py`;
  - modify `__main__.py`.
**Interfaces:**
- Consumes: `height.f32`, `sea.u8`, `Grid` (including `.refined(3)`), `buildings.gpkg`, `building_height`.
- Produces:
  - **`upsample(height, factor=3)`:** `scipy.ndimage.zoom` with `order=3`.
  - **`hillshade(height, cell, azimuth_deg=315.0, altitude_deg=45.0) -> uint8`:** Horn's method, using the same formula as GDAL's `gdaldem hillshade`. A flat surface gives `255·cos(zenith)` = **180.31** at altitude 45°.
  - **`contour_lines(height, grid, interval_m=20.0, index_every=5) -> list[dict]`:** uses `skimage.measure.find_contours` on land only. Coordinates convert from fractional (row, col) to cell-centre UTM to lon/lat. Props are `elev` and `index` (true when elev is a multiple of `interval_m × index_every`).
  - **`grid_corners_lnglat(grid) -> list[[lon, lat]]`:** the outer-edge corners in MapLibre image-source order TL, TR, BR, BL.
  - **Outputs:**
    - `public/data/basemap/hillshade.png`: RGBA, grey in RGB, alpha 0 on sea, built from the 3× upsampled DEM, so `3W × 3H` (1746 × 1572 at the original bounds);
    - `public/data/basemap/contours.geojson`;
    - `public/data/basemap/corners.json` (`{"corners": [...]}`);
    - `public/data/basemap/buildings.geojson`: 2D footprints simplified at 1 m, coordinates rounded to 6 decimals, prop `heightM` from `building_height`.
- [ ] **Step 1: Write the failing tests.**
- [ ] **Step 2: Run the focused tests and confirm the expected failure.**
- [ ] **Step 3: Implement the interfaces and algorithm described in this task.**
- [ ] **Step 4: Rerun the focused tests and confirm they pass.**
  - **`test_hillshade_flat_surface`:** every cell is 180 ± 1.
  - **`test_hillshade_brighter_facing_sun`:** a plane facing the 315° sun is brighter than flat, and a plane facing 135° is darker.
  - **`test_contours_on_cone`:** for `h = 100 − r` (r = distance in metres from the centre), the 20 m contour is closed (first point = last point), `index` is true only for 100, and the levels are 20, 40, 60, 80, 100 where present.
  - **`test_corners_order`:** TL lon < TR lon, TL lat > BL lat, 4 points.
- [ ] **Step 5: Run the required verification gates.** Run npm.cmd test, npm.cmd run build, and pipeline pytest where applicable.
- [ ] **Step 6: Commit.** `feat(pipeline): 2D basemap — hillshade, contours, corners, footprints`.

### Task 4 — Tide constants and replay event file (`event` stage)

- **Files:**
  - create `pipeline/floodtrace_pipeline/weather.py` and `pipeline/tests/test_weather.py`;
  - modify `pipeline/config.toml`, `__main__.py` and `SOURCES.md`.
- **Config:**

```toml
[event]
id = "carina-2024"
name = "Typhoon Carina + Habagat"
location = "Olongapo City, Zambales"
search_start = "2024-07-15"
search_end = "2024-07-31"
window_hours = 120
lead_in_hours = 24
weather_lat = 14.8386
weather_lon = 120.2865
marine_lat = 14.80
marine_lon = 120.24
tide_fit_start = "2024-01-01"
tide_fit_end = "2024-12-31"
```

- Produces:
  - **Constants:**
    - `ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive"`;
    - `MARINE_URL = "https://marine-api.open-meteo.com/v1/marine"`;
    - `HOURLY_VARS = ["precipitation", "temperature_2m", "relative_humidity_2m", "wind_speed_10m", "wind_direction_10m"]`;
    - `CONSTITUENTS = [("M2", 28.9841042), ("S2", 30.0), ("K1", 15.0410686), ("O1", 13.9430356)]` (deg/h).
    - Use `timezone=Asia/Manila` for both APIs and `cell_selection=sea` for marine. Cache JSON responses under `pipeline/cache/openmeteo/`.
  - **`hours_since_epoch(local_iso: str, utc_offset_s: int) -> float`:** the epoch is 2000-01-01T00:00Z.
  - **`select_event_window(rain, window_hours, lead_in_hours) -> tuple[int, int]`:** returns `(start, end)` with end exclusive. Find the start index of the maximum rolling sum, then `start = max(0, best − lead_in)` and `end = min(len, best + window)`.
  - **`fit_harmonics(t_hours, values, constituents) -> HarmonicFit(z0, amplitudes, phases_deg, rms)`:** linear least squares on `[1, cos ωt, sin ωt, …]`, with `H = hypot(A, B)` and `g = degrees(atan2(B, A)) mod 360`. The model is `Σ H·cos(ωt − g)`.
  - **`harmonic_series(fit, t_hours) -> np.ndarray`:** MSL-relative, so `z0` is excluded.
  - **`marine_to_msl(values, z0, expected_len) -> list[float] | None`:** returns None on a length mismatch, any None, or any `|v − z0| > 3`.
  - **`event_tide(marine_values, z0, fit, t_hours) -> {"source": "marine-api"|"harmonic", "valuesMsl": [...]}`:** falls back to the harmonic model for the whole window.
  - **Outputs:**
    - `public/data/hydro/tide-constants.json`:
      `{z0, epoch: "2000-01-01T00:00:00Z", fitPeriod: [start, end], rmsResidualM, constituents: [{name, speedDegPerHour, amplitudeM, phaseDeg}]}`;
    - `public/data/events/carina-2024.json`:

```json
{ "id": "carina-2024", "name": "Typhoon Carina + Habagat", "location": "Olongapo City, Zambales",
  "utcOffsetSeconds": 28800, "start": "2024-07-21T00:00+08:00", "hours": 144,
  "weather": { "time": ["2024-07-21T00:00+08:00", "…"], "rainfallMm": [], "temperatureC": [],
               "humidityPct": [], "windKph": [], "windDirDeg": [] },
  "tide": { "source": "marine-api", "valuesMsl": [] },
  "authoredEvents": [],
  "sources": [{ "name": "Open-Meteo Historical Weather API", "url": "https://archive-api.open-meteo.com/v1/archive", "retrieved": "YYYY-MM-DD" }] }
```

- [ ] **Step 1: Write the failing tests.**
- [ ] **Step 2: Run the focused tests and confirm the expected failure.**
- [ ] **Step 3: Implement the interfaces and algorithm described in this task.**
- [ ] **Step 4: Rerun the focused tests and confirm they pass.**
  - **`test_hours_since_epoch`:** `("2000-01-01T08:00", 28800) == 0.0` and `("2000-01-02T08:00", 28800) == 24.0`.
  - **`test_select_event_window_picks_wettest_block`:** `rain = [0]*10 + [5]*6 + [0]*10`, window 6, lead 2 gives `(8, 16)`.
  - **`test_fit_harmonics_recovers_synthetic_constants`:**
    - `t = 210000 + np.arange(8760.0)`;
    - values = `0.6 + 0.3 cos(ω_M2 t − 40°) + 0.1 cos(ω_S2 t − 200°) + 0.25 cos(ω_K1 t − 120°) + 0.2 cos(ω_O1 t − 10°)`;
    - recovered `z0`, amplitudes and phases are within 1e-6.
  - **`test_marine_to_msl_rejects_gaps_and_outliers`:**
    - `[0.7, None]` gives None;
    - a length mismatch gives None;
    - `[5.0]` with `z0` 0.6 gives None;
    - `[0.7, 0.5]` with `z0` 0.6 gives approximately `[0.1, −0.1]`.
  - **`test_event_tide_falls_back_to_harmonic_when_marine_missing`:** source is `"harmonic"` and the length equals the hour count. This is Review Focus 5.
- [ ] **Step 5: Run the stage and verification gates.** `uv run --project pipeline python -m floodtrace_pipeline event`. It prints:
  - the window start and end (expected to start on or near `2024-07-21T00:00+08:00` and run 144 h);
  - total rainfall (expected ≥ 240 mm);
  - tide source `marine-api`;
  - `z0` (expected 0.4–0.8 m);
  - the fit RMS.
- **SOURCES.md:** "Weather and sea-level data by Open-Meteo.com (Historical Weather and Marine APIs), CC BY 4.0".
- [ ] **Step 6: Commit.** `feat(pipeline): replay event file and fitted tide constants from Open-Meteo`.

### Task 5 — Domain types and asset parsers/loaders

- **Files:**
  - create `src/types/flood.ts`, `src/data/parse.ts`, `src/data/assets.ts`, `src/data/assetsNode.ts` (Node-only; used by tests and scripts);
  - create `src/data/parse.test.ts` and `src/data/assets.integration.test.ts`.
- **`src/types/flood.ts`:** the spec's Domain types verbatim (`AlarmLevel`, `HazardZone`, `HydroMode`, `TideSource`, `BasinId`, `BasinState`, `HydroStep`, `KeyEvent`, `Gauge`, `TrackPoint`, `Resource`), plus:

```ts
export interface WeatherSeries { time: string[]; rainfallMm: number[]; temperatureC: number[];
  humidityPct: number[]; windKph: number[]; windDirDeg: number[] }
export interface TideSeries { source: TideSource; valuesMsl: number[] }
export interface TideConstituent { name: string; speedDegPerHour: number; amplitudeM: number; phaseDeg: number }
export interface TideConstants { z0: number; epoch: string; constituents: TideConstituent[] }
export interface BasinGeometry { index: number; id: BasinId; name: string; outletLngLat: [number, number];
  areaKm2: number; curveNumber: number; touchesEdge: boolean }
export interface RatingCurve { a: number; b: number; h0: number }
export interface Thresholds { monitor: number; alert: number; critical: number }
export interface BasinCalibration { lambda: number; kHours: number; baseflowM3s: number;
  rating: RatingCurve; thresholds: Thresholds; provisional: boolean }
export type BasinModel = BasinGeometry & BasinCalibration;
export interface HydroRaster { width: number; height: number; cellSize: number; hand: Float32Array;
  basin: Int8Array; tidalWeight: Float32Array; flowAngle: Float32Array; packed: Float32Array }
export interface FloodStats { floodedAreaKm2: number[]; maxDepthM: number[];
  barangayFloodedKm2: number[][]; firstFloodedT: Float32Array }   // Infinity = never flooded
export interface EventFile { id: string; name: string; location: string; utcOffsetSeconds: number;
  start: string; hours: number; weather: WeatherSeries; tide: TideSeries; authoredEvents: KeyEvent[];
  sources: { name: string; url: string; retrieved: string }[] }
export interface ReplayAssets { grid: GridInfo; raster: HydroRaster; barangayRaster: Uint8Array;
  barangayNames: string[]; basins: BasinGeometry[]; tideConstants: TideConstants; event: EventFile }
export interface Replay { event: EventFile; basins: BasinModel[]; steps: HydroStep[];
  stats: FloodStats; events: KeyEvent[] }
```

  `BasinState.runoffMm` is that hour's incremental runoff in mm.
- Produces:
  - **`src/data/parse.ts`:** `parseBasins(json): BasinGeometry[]`, `parseEventFile(json): EventFile`, `parseTideConstants(json): TideConstants`, `unpackHydroRaster(buf: ArrayBuffer, grid: GridInfo): HydroRaster`, `unpackBarangayRaster(buf, grid): Uint8Array`, `parseBarangayNames(geojson): string[]` (index-ordered).
    - All of them throw `AssetFormatError`.
    - `parseEventFile` requires every weather array and `tide.valuesMsl` to have length `hours`. Every number must be finite (no nulls).
    - Times must match `/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}[+-]\d{2}:\d{2}$/`.
    - `tide.source` must be a valid `TideSource`.
  - **`src/data/assets.ts`:** `loadReplayAssets(eventId: string, base = '/data'): Promise<ReplayAssets>`, using fetch.
  - **`src/data/assetsNode.ts`:** `loadReplayAssetsFromDisk(publicDataDir: string, eventId: string): Promise<ReplayAssets>`, using fs and the same parsers.
- [ ] **Step 1: Write the failing tests.**
- [ ] **Step 2: Run the focused tests and confirm the expected failure.**
- [ ] **Step 3: Implement the interfaces and algorithm described in this task.**
- [ ] **Step 4: Rerun the focused tests and confirm they pass.**
  - **Size check** (Review Focus 4): a 2×3 grid (96 bytes expected) with `new ArrayBuffer(80)` throws `/expected 96 bytes, got 80/`.
  - **Channel split:** `unpackHydroRaster` splits the channels correctly, with `basin` as an Int8Array, and keeps `packed`.
  - **Bad events** (Review Focus 1): an event whose `rainfallMm` contains `null` throws; an event with arrays shorter than `hours` throws.
  - **Valid fixture:** a valid 3-hour event parses.
  - **Barangay names:** `parseBarangayNames` orders names by the `index` prop.
- [ ] **Step 5: Run the integration test.** Load the real public/data through loadReplayAssetsFromDisk for carina-2024 and assert 3–4 basins, 144 hours, raster lengths width × height, and 17 barangay names.
  - 3 or 4 basins;
  - `event.hours === 144`;
  - raster lengths equal `width × height`;
  - 17 barangay names.
- [ ] **Step 6: Commit.** `feat(data): domain types and validated asset parsers/loaders`.

### Task 6 — Runoff, routing, discharge, stage, alarm, and the basin calibration table

- **Files:** create `src/hydrology/runoff.ts`, `src/hydrology/basins.ts`, and their tests.
- Produces:
  - **`runoff.ts`:**
    - `scsCumulativeRunoff(pcMm, cn, lambda = 0.2)`;
    - `incrementalRunoff(rainMm, cn, lambda = 0.2): number[]`;
    - `linearReservoir(runoffMm, kHours): number[]`. Throws `RangeError` if `kHours < 1`. Uses the spec scheme `S(t) = S(t−1) + r(t) − O(t−1)`, `O(t) = S(t)/k`, starting from `S = O = 0`.
    - `dischargeM3s(outflowMmPerH, areaKm2, baseflowM3s) = O·A/3.6 + Qb`;
    - `stageFromDischarge(q, rating) = h0 + (q/a)^(1/b)`, returning `h0` when `q ≤ 0`;
    - `dischargeFromStage(h, rating)`;
    - `classifyAlarm(stageM, thresholds): AlarmLevel`, with lower bounds inclusive: `h ≥ monitor` → `'monitor'`, and so on.
  - **`basins.ts`:**
    - `BASIN_CALIBRATION: Record<BasinId, BasinCalibration>`, with one entry per id in `public/data/hydro/basins.json`. Each starts as `{ lambda: 0.2, kHours: 3, baseflowM3s: 2, rating: { a: 10, b: 1.6, h0: 0 }, thresholds: { monitor: 1.8, alert: 2.6, critical: 3.5 }, provisional: true }`. Task 12 replaces each `a`.
    - `buildBasinModels(geometry, calibration = BASIN_CALIBRATION): BasinModel[]`, sorted by index. It throws `No calibration for basin "<id>"` or `Calibration for unknown basin "<id>"` (Review Focus 2).
- [ ] **Step 1: Write the failing tests with the exact values below.**
- [ ] **Step 2: Run the focused tests and confirm the expected failure.**
- [ ] **Step 3: Implement the interfaces and algorithm described in this task.**
- [ ] **Step 4: Rerun the focused tests and confirm they pass.**

| Call | Expected |
|---|---|
| `scsCumulativeRunoff(50, 80)` | 13.802480158730157 (6 dp) |
| `scsCumulativeRunoff(20, 80)` | 0.7526836158192088 |
| `scsCumulativeRunoff(10, 80)` | 0 |
| `scsCumulativeRunoff(100, 100)` | 100 |
| `incrementalRunoff([10, 10, 30], 80)` | [0, 0.7526836158192088, 13.049796542910949] |
| `linearReservoir([10, 0, 0], 2)` | [5, 2.5, 1.25] |
| sum of `linearReservoir([10, …199 zeros], 2)` | 10 (1e-9), mass balance |
| `linearReservoir([1], 0.5)` | throws `RangeError` |
| `dischargeM3s(5, 30, 2)` | 43.666666666666664 |
| `stageFromDischarge(43.666666666666664, {a: 10, b: 1.6, h0: 0})` | 2.512428872324469 |
| `dischargeFromStage(stageFromDischarge(57.9, r), r)` | 57.9 (round trip) |
| `classifyAlarm` at 1.79 / 1.8 / 2.6 / 3.5 | normal / monitor / alert / critical |

- [ ] **Step 5: Run the required verification gates.** Run npm.cmd test, npm.cmd run build, and pipeline pytest where applicable.
- [ ] **Step 6: Commit.** `feat(hydrology): SCS-CN runoff, linear reservoir, rating curve, alarms`.

### Task 7 — Tide and depth

- **Files:** create `src/hydrology/tide.ts`, `src/hydrology/depth.ts`, and their tests.
- Produces:
  - **`tide.ts`:**
    - `TIDE_EPOCH_MS = Date.UTC(2000, 0, 1)`;
    - `hoursSinceEpoch(isoWithOffset: string): number`;
    - `harmonicTide(tc, tHours): number`, which is `Σ H·cos(ωt − g)` with ω in rad/h and `z0` **excluded** (MSL-relative);
    - `buildTideSeries(times, marineMsl: readonly number[] | null, tc): TideSeries`. It uses marine values when they're non-null and the same length as `times`; otherwise the whole series is harmonic.
  - **`depth.ts`:**
    - `ETA_REF_M = 0.6`, `FLOODED_DEPTH_M = 0.1`;
    - `effectiveLevel(stageM, tidalWeight, tideM, etaRef = ETA_REF_M) = stage + w·max(0, tide − etaRef)`;
    - `floodDepth(hEff, hand) = max(0, hEff − hand)`;
    - `cellStage(basinIndex, stagesByIndex): number | null`, which returns null for −2 (sea), 0 for −1, otherwise `stages[index]`.
- [ ] **Step 1: Write the failing tests with the exact values below.**
- [ ] **Step 2: Run the focused tests and confirm the expected failure.**
- [ ] **Step 3: Implement the interfaces and algorithm described in this task.**
- [ ] **Step 4: Rerun the focused tests and confirm they pass.**

| Call | Expected |
|---|---|
| single constituent `H 0.5`, speed 30°/h, phase 0, at t = 0 / 3 / 6 | 0.5 / ≈0 / −0.5 |
| M2 only | periodic with period 12.420601220444135 h (1e-9) |
| `hoursSinceEpoch('2000-01-01T08:00+08:00')` | 0 |
| `hoursSinceEpoch('2024-07-21T00:00+08:00')` | 215224 |
| `buildTideSeries` with marine of the right length | `source 'marine-api'` |
| `buildTideSeries` with null or a wrong length | `source 'harmonic'`, length = `times.length` (Review Focus 5) |
| `effectiveLevel(2, 0.5, 1.0, 0.6)` | 2.2 |
| `effectiveLevel(2, 0.5, 0.4, 0.6)` | 2 |
| `floodDepth(2.2, 1.5)` | 0.7 |
| `floodDepth(2.2, 3)` | 0 |
| `cellStage(-2, [1])` | null |
| `cellStage(-1, [1])` | 0 |
| `cellStage(0, [1.5])` | 1.5 |

- [ ] **Step 5: Run the required verification gates.** Run npm.cmd test, npm.cmd run build, and pipeline pytest where applicable.
- [ ] **Step 6: Commit.** `feat(hydrology): harmonic tide, tide series selection, HAND depth`.

### Task 8 — Hydro steps and sampling

- [ ] **Step 1: Write the failing tests.** Use the exact fixtures and expected values in this task.
- [ ] **Step 2: Run the focused tests and confirm the expected failure.**
- [ ] **Step 3: Implement the interfaces and algorithm described in this task.**
- [ ] **Step 4: Rerun the focused tests and confirm they pass.**
- **Files:** create `src/hydrology/steps.ts` and `steps.test.ts`.
- Produces:
  - `buildHydroSteps(weather, tide, basins): HydroStep[]`, with `floodedAreaKm2` and `maxDepthM` set to 0;
  - `attachFloodStats(steps, stats): HydroStep[]`;
  - `sampleHydro(steps, t, basins): HydroStep`. It interpolates numeric fields linearly, interpolates `windDirDeg` circularly along the shortest arc, recomputes alarm from the interpolated stage, takes `tideSource` from `floor(t)`, and clamps `t` to `[0, n−1]` with NaN → 0;
  - `formatLocalTime(epochMs, offsetSeconds): string` producing `YYYY-MM-DDTHH:mm+08:00`;
  - `stagesAt(step, basins): Float32Array`, length 4, indexed by `basin.index`, with unused slots 0.
- **Fixture:**
  - weather times `2024-07-21T00:00+08:00` … `02:00+08:00`, rain `[10, 10, 30]`;
  - one basin `{index 0, id 'test', name 'Test River', areaKm2 30, curveNumber 80, kHours 2, baseflowM3s 2, rating {a 10, b 1.6, h0 0}, thresholds 1.8/2.6/3.5}`.
- **Expected values:**

| Value | Expected |
|---|---|
| outflows O | [0, 0.3763418079096044, 6.7130691754102765] |
| discharge Q | [2.0, 5.136181732580036, 57.942243128418966] |
| stage h | [0.3657158199959149, 0.6594019675652246, 2.9982791526283754] |
| alarms | normal, normal, alert |
| `steps[2].basins.test.runoffMm` | 13.049796542910949 |
| `sampleHydro(t=1.5)` stage | 1.8288405600968 → alarm **monitor** |
| `sampleHydro(t=1.5)` time | `'2024-07-21T01:30+08:00'` |
| `sampleHydro(−3)` / `(99)` / `(NaN)` | steps[0] / steps[2] / steps[0] (Review Focus 3) |
| winds 350° then 10°, at t = 0.5 | 0 (mod 360) |
| `stagesAt(steps[2])` | [2.9982791…, 0, 0, 0] |

- [ ] **Step 5: Run the gates.** Run npm.cmd test, npm.cmd run build, and pipeline pytest.
- [ ] **Step 6: Commit.** `feat(hydrology): hydro step builder and continuous-time sampling`.

### Task 9 — CPU flood statistics

- [ ] **Step 1: Write the failing tests.** Use the exact fixtures and expected values in this task.
- [ ] **Step 2: Run the focused tests and confirm the expected failure.**
- [ ] **Step 3: Implement the interfaces and algorithm described in this task.**
- [ ] **Step 4: Rerun the focused tests and confirm they pass.**
- **Files:** create `src/hydrology/floodStats.ts` and `floodStats.test.ts`.
- Produces: `computeFloodStats(raster, barangays: Uint8Array, barangayCount, steps, basins, etaRef = ETA_REF_M): FloodStats`.
- **Algorithm**, per step and per cell:
  1. Skip sea cells (basin −2).
  2. Compute `hEff = effectiveLevel(cellStage, w, tide)` and `d = hEff − hand`.
  3. If `d > 0.1`, add the cell area `cellSize²/1e6` to the step's flooded area and to its barangay's total. `maxDepth` is the maximum of `max(0, d)`.
  4. `firstFloodedT` is the first crossing, interpolated on `hEff` between steps: `t = (i−1) + (hand + 0.1 − hEffPrev) / (hEff − hEffPrev)`. A cell flooded at step 0 gets 0; a cell never flooded gets Infinity.
- **Fixture:**
  - 3×3 raster, `cellSize` 30;
  - HAND `[0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0]`;
  - basin all 0, `w` all 0;
  - stages per step `[0, 1, 2]`, tide 0.
- **Expected values:**

| Value | Expected |
|---|---|
| `floodedAreaKm2` | [0, 0.0018, 0.0036] |
| `maxDepthM` | [0, 1, 2] |
| `firstFloodedT` for HAND 0 / 0.5 / 1.5 / 3.0 | 0.1 / 0.6 / 1.6 / Infinity |
| with cell 0 set to basin −2 | step 2 area = 0.0027 |
| barangays `[0,0,0,1,1,1,255,255,255]`, count 2, step 2 | [0.0027, 0.0009] |
| `w` = 1 everywhere, tide 1.0, `etaRef` 0.6 | `hEff = stage + 0.4` |

  Build the steps with a small test-only helper `stepWith(stage, tide)`.
- [ ] **Step 5: Run the gates.** Run npm.cmd test, npm.cmd run build, and pipeline pytest.
- [ ] **Step 6: Commit.** `feat(hydrology): CPU flood statistics and first-flooded times`.

### Task 10 — Key events

- [ ] **Step 1: Write the failing tests.** Use the exact fixtures and expected values in this task.
- [ ] **Step 2: Run the focused tests and confirm the expected failure.**
- [ ] **Step 3: Implement the interfaces and algorithm described in this task.**
- [ ] **Step 4: Rerun the focused tests and confirm they pass.**
- **Files:** create `src/hydrology/events.ts` and `events.test.ts`.
- Produces:
  - `RAIN_ONSET_MM_3H = 10`;
  - `deriveKeyEvents(steps, basins, etaRef = ETA_REF_M): KeyEvent[]`;
  - `mergeKeyEvents(derived, authored): KeyEvent[]`, sorted by `t` and then by `id`.
- **Event rules** (ids and labels exact; `Level` ∈ Monitor / Alert / Critical):

| Kind | When | id | label |
|---|---|---|---|
| rain onset | first `i` where the sum of `rain[i−2..i]` (available terms) ≥ 10; `t = i` | `rain-onset` | `Heavy rain begins` |
| threshold | each upward crossing (`h[i−1] < thr ≤ h[i]`); `t = i−1 + (thr − h[i−1]) / (h[i] − h[i−1])` | `threshold-<basinId>-<level>-<n>`, where `n` is the 1-based count for that basin and level | `<name> reaches <Level> stage (<thr.toFixed(1)> m)` |
| peak | first argmax of stage | `peak-<basinId>` | `<name> peaks at <h.toFixed(2)> m` |
| recession | first downward crossing of monitor after the peak | `recession-<basinId>` | `<name> falls below Monitor stage` |
| tide | a local maximum with `tide[i] ≥ etaRef` while any basin's alarm ≠ normal | `tide-<i>` | `High tide +<tide.toFixed(2)> m` |

- **Fixture:** basin "Test River", stages `[0, 1, 2, 3, 4, 3, 1, 0]`, rain `[0, 2, 4, 6, 0, 0, 0, 0]`, tides `[0, 0, 0.7, 0, 0, 0, 0, 0]`.
- **Expected events:**
  - rain onset at t = 3;
  - monitor at 1.8, alert at 2.6, critical at 3.5;
  - peak at 4 (`Test River peaks at 4.00 m`);
  - recession at 5.6;
  - tide at 2 (`High tide +0.70 m`).
  - Merge order: an authored `evac-1` at t = 2 sorts before `tide-2`.
- [ ] **Step 5: Run the gates.** Run npm.cmd test, npm.cmd run build, and pipeline pytest.
- [ ] **Step 6: Commit.** `feat(hydrology): derived key events and merge with authored events`.

### Task 11 — Open-Meteo forecast parsing

- **Files:** create `src/hydrology/openMeteo.ts` and `openMeteo.test.ts`. Only parsing goes here; the live adapter and UI belong to Milestone 5.
- Produces:
  - **Endpoints:** `FORECAST_ENDPOINT = 'https://api.open-meteo.com/v1/forecast'` and `MARINE_ENDPOINT = 'https://marine-api.open-meteo.com/v1/marine'`.
  - **`buildForecastUrl(lat = 14.8386, lon = 120.2865)`:** query `hourly=precipitation,temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m&forecast_days=2&timezone=Asia%2FManila`.
  - **`buildMarineUrl(lat = 14.80, lon = 120.24)`:** query `hourly=sea_level_height_msl&forecast_days=2&cell_selection=sea&timezone=Asia%2FManila`.
  - **`class OpenMeteoParseError extends Error`.**
  - **`parseWeatherResponse(json, maxHours = 48): WeatherSeries`:**
    - requires a numeric `utc_offset_seconds`, a string array `hourly.time`, and the five variable arrays: finite numbers, equal length, at least 1;
    - formats times with the offset (`2024-07-21T00:00+08:00`);
    - truncates to `maxHours`.
  - **`parseMarineResponse(json, times, z0): number[] | null`:** returns null when `hourly` is missing, the times are misaligned after offset formatting, any value is null, or any `|v − z0| > 3`. Otherwise it returns `v − z0`.
- [ ] **Step 1: Write the failing tests.**
- [ ] **Step 2: Run the focused tests and confirm the expected failure.**
- [ ] **Step 3: Implement the interfaces and algorithm described in this task.**
- [ ] **Step 4: Rerun the focused tests and confirm they pass.**
  - a valid 3-hour fixture parses with `+08:00` times;
  - a length mismatch throws;
  - a null throws (Review Focus 1);
  - a non-object throws;
  - a 60-hour input is clamped to 48;
  - for marine: a valid fixture gives values minus `z0`; misaligned times give null; an outlier gives null.
- [ ] **Step 5: Run the required verification gates.** Run npm.cmd test, npm.cmd run build, and pipeline pytest where applicable.
- [ ] **Step 6: Commit.** `feat(hydrology): Open-Meteo forecast and marine response parsing`.

### Task 12 — Replay assembly, calibration, docs, Milestone 1 visual check

- **Files:**
  - create `src/hydrology/replay.ts`, `src/hydrology/replay.test.ts`, `src/hydrology/replay.integration.test.ts`, `scripts/calibrate.ts`, `docs/data/hydrology.md`;
  - modify `src/hydrology/basins.ts` (calibrated `a` values) and `package.json` (devDependency `tsx@^4.23.15`, script `"calibrate": "tsx scripts/calibrate.ts"`).
- Produces:
  - **`buildReplay(assets: ReplayAssets): Replay`:** uses `event.tide` as resolved by the pipeline. It builds steps, computes flood stats, attaches them, then derives and merges the key events.
  - **`CALIBRATION_TARGETS = { largestBasinStageM: 3.8, otherBasinStageM: 3.0 }`.**
  - **`calibrateRating(peakDischargeM3s, targetStageM, rating): RatingCurve`:** returns `a = Qpeak / (target − h0)^b`.
  - **`scripts/calibrate.ts`:** loads assets with `loadReplayAssetsFromDisk`, prints each basin's `Qpeak` and its calibrated `a` (6 significant digits) as a snippet to paste into `BASIN_CALIBRATION`.
- [ ] **Step 1: Write the failing tests.** `calibrateRating(57.942243128418966, 3.0, {a: 10, b: 1.6, h0: 0}).a` = **9.990823726840514**, and `stageFromDischarge` with the result gives 3.0.
- [ ] **Step 2: Run the focused unit and integration tests and confirm the expected failure.**
- [ ] **Step 3: Implement replay assembly and the calibration script.**
- [ ] **Step 4: Run calibration, paste the generated coefficients, and rerun the integration tests.**
- **Tests (integration, real assets).** Write these first; they fail until calibration is applied.
  - `steps.length === 144`;
  - the largest-area basin's maximum stage is 3.8 ± 0.05 and some step is critical;
  - other basins peak at 3.0 ± 0.05;
  - `0.5 < max(floodedAreaKm2) < 25`;
  - every basin has a `peak-<id>` event;
  - `buildReplay` finishes in under 3000 ms (`performance.now`).
- **Order:**
  1. unit test fails;
  2. implement;
  3. integration test fails;
  4. `npm.cmd run calibrate`;
  5. paste the values;
  6. integration passes.
- **`docs/data/hydrology.md`:**
  - equations;
  - a parameter table with values and provisional flags;
  - calibration targets and why they're provisional;
  - data sources;
  - limitations: coarse reanalysis rain, HAND from a DSM, synthetic bathymetry, Euclidean tidal reach.
  - This is the source for the Milestone 5 About panel.
- **Visual check:** run `npm.cmd run visual:capture -- --page spike --out docs/visual-checks/m1`, then `npm.cmd run visual:compare -- --out docs/visual-checks/m1`. Read the images and confirm there's no regression against `docs/visual-checks/m0/`.
- **Gates:** `npm.cmd test`, `npm.cmd run build`, `uv run --project pipeline pytest pipeline/tests -q`.
- [ ] **Step 5: Run the required verification gates.** Run npm.cmd test, npm.cmd run build, and pipeline pytest where applicable.
- [ ] **Step 6: Run the M1 visual regression capture and compare it with docs/visual-checks/m0/.**
- [ ] **Step 7: Run all gates.** npm.cmd test, npm.cmd run build, and uv run --project pipeline pytest pipeline/tests -q must pass.
- [ ] **Step 8: Commit.** feat(hydrology): replay assembly with provisional calibration; M1 docs and visual check.

---





## Self-review

- [x] **Spec coverage:** Tasks 1–4 cover the remaining pipeline assets; Task 5 covers the domain types and asset validation; Tasks 6–11 cover the hydrology equations, tide/depth, stats, events, and forecast parsing; Task 12 covers replay assembly, calibration, documentation, and the M1 visual regression check.
- [x] **Step scan:** Every task has a failing-test step, an expected failure run, an implementation step, a passing focused-test step, a gate step, and a commit step. Task 12 additionally separates calibration, documentation, visual regression, and final gates.
- [x] **Type consistency:** ReplayAssets, BasinModel, HydroRaster, HydroStep, FloodStats, EventFile, and supporting interfaces are introduced before their downstream consumers.
- [x] **Review focus:** Null/short series, calibration mismatches, out-of-range sampling, stale binary lengths, and partial Marine data each have owning tests.
- [x] **Proportion:** Exact signatures, constants, encodings, fixtures, and commands are recorded; implementation bodies remain with the worker except where the spec fixes the equation or output encoding.

