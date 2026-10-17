# Handoff: FloodTrace implementation plans (writing in progress)

**Date:** 2026-10-18.
**From:** the Claude session that rewrote the spec and wrote Plan 1.
**For:** the agent that continues the plan writing.

This document is self-contained. You don't need the previous conversation.

---

## 1. Your job

Finish the `superpowers:writing-plans` workflow for the FloodTrace spec:

1. **Load the skill.** Load `superpowers:writing-plans` and follow its format exactly: header block, Global Constraints, Review Focus, then tasks with **Files / Interfaces / checkbox Steps**.
2. **Write Plan 2.** Save it to `docs/superpowers/plans/2026-10-18-floodtrace-m1-pipeline-hydrology.md`, built from the design in **§6**. Plan 1's header already references this exact filename.
3. **Self-review both plans.** Use the checklist in **§7** and fix problems inline.
4. **Hand back to the user** with the message in **§8**.

Do **not**:
- start implementation;
- write Plans 3–6 (they're written after the user accepts ADR 0001);
- commit anything unless the user asks (see §8);
- touch or reference `E:/orca/workspaces/gapo-baha`, because the user said to disregard that older prototype entirely.

---

## 2. Where things are

| Item | Path | State |
|---|---|---|
| Repo | `E:/repos/floodtrace-gapo` | branch `master`, 3 docs-only commits |
| Spec (binding authority) | `docs/superpowers/specs/2026-10-18-floodtrace-design.md` | rewritten this session, **uncommitted** |
| Plan 1 (Milestone 0) | `docs/superpowers/plans/2026-10-18-floodtrace-m0-visual-spike.md` | written, fixtures verified, **untracked** |
| Plan 2 (Milestone 1) | `docs/superpowers/plans/2026-10-18-floodtrace-m1-pipeline-hydrology.md` | **to write** |
| Research notes | `docs/research/floodtrace-reference-sites.md` | committed; informative only |
| Reference video | `D:/downloads/I9C5fnlHLSd31oxb.mp4` | FireTrace wildfire UI, 3456×1990, 120 fps, 115 s |
| This handoff | `docs/superpowers/handoffs/2026-10-18-plan-writing-handoff.md` | untracked |

Read the spec and Plan 1 in full before writing Plan 2. Plan 2 must reuse Plan 1's names exactly; see §6.0.

---

## 3. What the user wants, and decisions already made

### The goal

FloodTrace is a new, from-scratch prototype of a 3D flood replay for Olongapo City. It should replicate the overall look and visuals of the FireTrace reference video.

### Agreed with the user

- **3D renderer:** pure Three.js with its own renderer, camera and post-processing. The look needs shadows, AO, height fog and tone mapping. MapLibre is used only for the 2D topo view.
- **Flood extent:** derived from **HAND** (height above nearest drainage) with a per-basin river stage. No hand-drawn flood polygons.
- **Hydrology equations** are written out in the spec: SCS-CN runoff, linear reservoir, rating curve, and a tidal backwater term.
- **Default mode** is replaying a past event: Typhoon Carina + Habagat, late July 2024. Live forecast is secondary.
- **Milestone 0** is a throwaway visual spike that proves the look before anything else is built.
- **No time estimates anywhere.** The user explicitly said not to factor in build time.

### Execution preference

The user asked for subagent-driven implementation "so it's faster". Note that `superpowers:subagent-driven-development` runs tasks one at a time. Its rules forbid parallel implementer subagents, and each task gets its own review. So it's more thorough, not faster. Say this honestly, in one line, in the hand-back message.

### Plan split

There are six plans, one per milestone.
- **Why split after Milestone 0:** the spike verdict ("does it look like the video?") is a human judgment, and subagent-driven execution never pauses mid-plan for one. So the plan boundary after Milestone 0 is the gate.
- **Plan 2 (Milestone 1)** doesn't depend on the verdict, only on Plan 1's outputs.
- **Plans 3–6** are written after the user accepts ADR 0001. The spec requires the spike findings to be recorded before continuing.

---

## 4. Environment facts (verified 2026-10-18 on this machine)

- **Machine:** Windows 11 with an NVIDIA RTX 2060.
- **Git Bash shims are broken.** The bare `node` and `npm` commands fail, because an npm-installed `node` package in `C:\Users\PC\AppData\Roaming\npm` shadows the real ones. Use `npm.cmd`, `npx.cmd` and `node.exe` (v24.19.0); they work in both Git Bash and PowerShell. Plan 1 already writes commands this way, and Plan 2 must too.
- **Package manager:** Bun 1.3.11 is installed, but the spec says npm. Use npm (10.8.2).
- **Other tools:** uv 0.12.2; Python 3.12.5 via `py` (plain `python` is 3.11.5); ffmpeg 8.1.2 on PATH.
- **Temp paths:** Git Bash `/tmp` isn't the Windows temp directory, so use Windows paths for anything Windows Python reads.
- **Overpass:** it returns 406 without a User-Agent. Use `floodtrace-pipeline/0.1 (research prototype)`. Never send the user's email anywhere.
- **npm latest versions (2026-10-18):**

| Package | Version | Package | Version |
|---|---|---|---|
| react / react-dom | 19.3.1 | three | 0.186.1 |
| vite | 8.3.4 | @types/three | 0.186.0 |
| @vitejs/plugin-react | 6.1.2 | postprocessing | 6.39.5 |
| typescript | 7.0.2 | n8ao | 2.0.1 |
| tailwindcss, @tailwindcss/vite | 4.3.3 | proj4 | 2.22.0 |
| vitest | 5.0.5 | @types/proj4 | 2.19.0 |
| smol-toml | 1.9.1 | playwright | 1.64.1 |
| three-mesh-bvh | 0.9.16 | maplibre-gl | 6.14.0 |
| zustand | 5.0.15 | tsx | 4.23.15 |
| @types/react, @types/react-dom | 19.3.0 | @types/node | 26.6.5 |

---

## 5. Data research results (verified 2026-10-18)

### Sources

- **Copernicus DEM tile** (HTTP 200): `https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N14_00_E120_00_DEM/Copernicus_DSM_COG_10_N14_00_E120_00_DEM.tif`
- **ESA WorldCover tile** (HTTP 200): `https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N12E120_Map.tif`
- **OSM in bbox (14.78, 120.22, 14.92, 120.38):**
  - **Buildings:** 57,080 building ways.
  - **Barangay boundaries:** only one `admin_level=10` relation (Barretto), so barangays must come from HDX COD-AB.
  - **Named waterways:** the city's rivers are Kalaklan River, Santa Rita River and Mabayuan River. There are also Subic/SBFZ-side rivers (Boton, Colo, Calapacuan, Mangan-Vaca, Matain), creeks (Aningway, Malinta, Mapanao, Matain, Cabaongan), and the canal "SBFZ-Olongapo Drainage Channel".
  - **Place nodes:** they carry all Olongapo barangay names, tagged as quarter, neighbourhood or suburb.
- **Barangays (HDX COD-AB Philippines, licence CC BY-IGO):**
  - GDB zip, 360,586,879 bytes: `https://data.humdata.org/dataset/caf116df-f984-4deb-85ca-41b349d3f313/resource/3fa0dbcf-e07d-4506-9821-ba15baa6da07/download/phl_admin_boundaries.gdb.zip`. The SHP zip is 928 MB and the GeoJSON zip 1.06 GB, so use the GDB.
  - geoBoundaries has no PHL ADM4 (404).
  - Field names are unverified. They may be `ADM3_EN`, `ADM4_EN`, `ADM4_PCODE`, or lowercase `adm3_name`, `adm4_name`, `adm4_pcode`, so match them case-insensitively.
  - Olongapo has **17** barangays: Asinan, Banicain, Barretto, East Bajac-Bajac, East Tapinac, Gordon Heights, Kalaklan, Mabayuan, New Cabalan, New Ilalim, New Kababae, New Kalalake, Old Cabalan, Pag-asa, Santa Rita, West Bajac-Bajac, West Tapinac.

### Rainfall and tide

- **Open-Meteo archive** (best_match model; grid cell 14.868 / 120.280):
  - Daily precipitation, July 2024 (mm):

| Jul 15 | 16 | 17 | 18 | 19 | 20 | 21 | 22 | 23 | 24 | 25 | 26 | 27 | 28 | 29 | 30 | 31 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 22.5 | 6.1 | 11.7 | 10.9 | 12.4 | 8.2 | 18.9 | 54.4 | 84.0 | 39.3 | 46.6 | 28.9 | 8.4 | 15.0 | 3.6 | 2.7 | 3.8 |

  - Hourly totals for Jul 21–26: sum 271.6 mm, max **8.3 mm/h**, only 6 hours at or above 5 mm/h.
  - The wettest 120 hours are about Jul 22–26 (253.2 mm). With a 24-hour lead-in, the window starts around `2024-07-21T00:00+08:00` and runs **144 hours**.
- **Open-Meteo Marine `sea_level_height_msl`** (`cell_selection=sea` at 14.80 / 120.24 resolves to grid cell 14.7917 / 120.2084) has historical data with no nulls:

| Period | Mean | Min | Max |
|---|---|---|---|
| Mar 1–14, 2024 (calm) | 0.626 m | 0.04 m | 1.35 m |
| Jul 20–27, 2024 (event) | 0.871 m | 0.11 m | 1.69 m |

  The series sits about **0.6 m above MSL**, so its mean (`z0`) must be subtracted. That's why Plan 2 fits harmonic constants from a year of data.

### Reference palette

Dominant colours of the video's map region:
- haze `#b2b8b8`;
- sunlit `#bcab8d`, `#938570`, `#978b75`;
- olive `#6a6351`;
- forest floor `#524936`, `#413727`;
- deep shadow `#282417`, `#302f1f`;
- canopy close-up `#656437`, `#424327`;
- close ground `#af986f`, `#766944`;
- UI panel (sampled from frames) `#dedace` (the spec token is `#f5f2eb`);
- accent `#ba6143`;
- tooltip `#302d26`.

---

## 6. Plan 2 — full design to transcribe

Write this into the skill's format. Each task needs:
- **Files:** what it creates and modifies.
- **Interfaces:** what it consumes and produces, with exact signatures.
- **Steps:**
  1. write the failing test (the code, with the exact values given below);
  2. run it and see it fail (command plus expected failure);
  3. implement (signature plus one-line approach; include a body only for an algorithm the tests don't determine);
  4. run it and see it pass;
  5. run the stage, with its expected output, where applicable;
  6. commit.

Under subagent-driven execution, each implementer sees **only its own task's text**. So every Interfaces block must name everything the task consumes from Plan 1 or from earlier Plan 2 tasks.

### 6.0 Names Plan 2 consumes from Plan 1 (use them verbatim)

**Python** (package `floodtrace_pipeline`; run with `uv run --project pipeline python -m floodtrace_pipeline <stage>`):
- **`config.py`:** `load_config() -> dict`, `repo_path(rel) -> Path`.
- **`grid.py`:**
  - `Grid(crs, west, north, cell, width, height, origin_e, origin_n)` with methods `.transform()`, `.cell_center(r, c)`, `.to_scene(e, n)` and `.refined(factor)`;
  - `make_grid(area)`, `write_grid_json`, `lonlat_to_utm`, `utm_to_lonlat`.
- **`fetch.py`:** `fetch_cached(url, dest, headers=None) -> Path`.
- **`terrain.py`:** `reproject_to_grid(srcs, grid, resampling)`, `worldcover_paths(cfg)`, `sea_mask`, `apply_bathymetry`.
- **`drainage.py`:** `D8_OFFSETS`, `DrainageRasters`, `condition_and_route`, `flow_direction_angle`, `upstream_mask`, `Outlet`, `coastal_outlets`, `tidal_weight`.
- **`osm.py`:** `OSM_LAYERS`, `normalize_buildings`, `normalize_roads`, `normalize_waterways`, `normalize_places`, `write_geojson`.
- **`basins.py`:** `CN_BY_CLASS`, `snap_pour_point`, `basin_index_raster`, `contributing_area_km2`, `curve_number`.
- **`buildings.py`:** `LEVEL_HEIGHT_M`, `DEFAULT_HEIGHT_M`, `building_height(levels, height_m, kind, osm_id)`, `extrude`, `base_elevation`, `tile_key`.
- **`vegetation.py`:** `scatter`, `write_tiles`.
- **`__main__.py`:** the `STAGES` dict, in run order `terrain, drainage, osm, basins, buildings, vegetation`. Plan 2 appends `hydro-pack, barangays, overlays, basemap, event`.

**Files Plan 1 produces:**
- **Grid and terrain:**
  - `public/data/grid.json` (keys `crs, cellSize, width, height, west, north, originE, originN, originLonLat, boundsLonLat`);
  - `public/data/terrain/{height.f32, landcover.u8, sea.u8}`;
  - `pipeline/work/terrain/height.tif`.
- **Drainage:**
  - `pipeline/work/drainage/{conditioned,pointer,accum,streams,hand,flow_angle,tidal_weight}.tif`;
  - `public/data/hydro/streams.geojson`;
  - `pipeline/reports/outlets.json`.
- **OSM:**
  - `pipeline/work/osm/{buildings,roads,waterways,places}.gpkg` (EPSG:4326);
  - `public/data/osm/{roads,waterways,places}.geojson`.
- **Basins:**
  - `public/data/hydro/basins.json`: `[{index, id, name, outletLngLat, areaKm2, curveNumber, touchesEdge}]`. Ids are `kalaklan`, `santa-rita`, `mabayuan`, and possibly `outlet-<rank>`; at most 4.
  - `pipeline/work/hydro/basin.tif` (int8: 0..3 for a basin, −1 none, −2 sea).
- **Buildings and vegetation:**
  - `public/data/buildings/{b_<tx>_<tz>.glb, index.json}`;
  - `pipeline/reports/osm-coverage.json`;
  - `public/data/vegetation/{trees.f32, index.json}`.
- **Attribution:** `public/data/SOURCES.md`.

**TypeScript:**
- **`src/geo/bounds.ts`:** `ORIGIN_LNGLAT`, `BOUNDS_LNGLAT`, `CELL_SIZE_M`, `SCENE_CRS`.
- **`src/geo/projection.ts`:** `LngLat`, `ORIGIN_UTM`, `lngLatToUtm`, `utmToLngLat`, `lngLatToScene`, `sceneToLngLat`.
- **`src/geo/grid.ts`:** `GridInfo { crs; cellSize; width; height; west; north; originE; originN }`, `parseGrid`, `cellCenterScene`, `sceneToGrid`.
- **`src/data/errors.ts`:** `AssetFormatError`.
- **`src/geo/heightSampler.ts`, `src/geo/view.ts`, `src/devtools/visualCheck.ts`:** not needed by Plan 2 except the visual check.

**npm scripts:** `dev`, `build` (`tsc --noEmit && vite build`), `test` (`vitest run`), `visual:reference`, `visual:capture -- --page spike|app|stub --out <dir> [--viewport WxH] [--metrics-only]`, `visual:compare -- --out <dir>`, `visual:selftest`.

**Bounds caveat.** Plan 1 Task 6 may expand the study-area bounds. So in Plan 2, **never hard-code byte sizes or grid dimensions as literals**. Express them as `width × height × N` read from `grid.json`. The original grid is 582 × 524 (for example, `hydro.f32` = 4,879,488 bytes) and can be quoted only as "at the original bounds".

### 6.1 Header

- **Title:** `# FloodTrace M1 — Pipeline Completion and Hydrology Engine Implementation Plan`, plus the skill's mandatory agentic-workers blockquote.
- **Goal:** finish the offline pipeline (hydro texture, barangays, hazard zones, labels, 2D basemap assets, tide constants, replay event) and build the pure TypeScript hydrology engine. The engine turns the bundled replay into `HydroStep`s, flood statistics and key events, calibrated to provisional targets.
- **Architecture:**
  - Pipeline stages add the remaining runtime assets to `public/data/` on Plan 1's grid.
  - `src/types`, `src/data` and `src/hydrology` are pure TypeScript over typed arrays and parsed JSON.
  - Parsers validate the assets, the engine follows the spec's equations exactly, and `buildReplay` composes everything into one `Replay` that later milestones render.
- **Tech Stack:** Plan 1's stack, plus `tsx` (for the calibration script) and scikit-image.
- **Spec:** `docs/superpowers/specs/2026-10-18-floodtrace-design.md`. Covers the remaining "Data pipeline" rows, "Hydrology model", "Domain types" (types only; the store is Milestone 3) and "Milestone 1".
- **Plan sequence:** 2 of 6. It requires Plan 1 complete, but not the ADR 0001 verdict.

**Plan decisions** (rulings on spec gaps; state them in the plan):
1. **Fitted tide constants.** Harmonic constants (M2, S2, K1, O1) are *fitted* from a year of Marine data (2024) instead of being placeholders. The fit also gives `z0`, which converts Marine values (about 0.6 m above MSL) to MSL-relative as the spec requires. They are still documented constants, as the spec asks.
2. **Key events: derived plus authored.** Rain onset, threshold crossings, peaks, high tides and recession are *derived at runtime* from the model. *Authored* events such as evacuations live in the event file's `authoredEvents`. Merged, they form the spec's Key Events list, and model output isn't stored twice.
3. **Calibration.** Each basin's rating coefficient `a` is solved from the replay's peak discharge. The largest-area basin peaks at **3.8 m** (critical) and the others at **3.0 m** (alert). These targets are provisional, because the spec's open question about reported peaks is unanswered. They're flagged `provisional: true` and documented in `docs/data/hydrology.md`.
4. **Visual check.** Milestone 1 adds no rendered view. Its visual check re-captures the spike with Milestone 1's assets to catch asset regressions (`docs/visual-checks/m1/`).
5. **Barangay source.** Barangays come from HDX COD-AB, because OSM has only Barretto mapped as `admin_level=10`.

### 6.2 Global Constraints

Copy Plan 1's Global Constraints verbatim. They cover npm.cmd/npx.cmd/node.exe, the build/test gates, the commit trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, Python 3.12 via uv, CRS/grid/scene frame, origin, bounds (provisional), binary layout, no runtime network, the Overpass User-Agent, SOURCES.md, spike isolation and desktop only.

Then add these:
- **Units:**
  - rainfall in mm/h (hourly totals);
  - discharge in m³/s;
  - stage in m above the DEM drainage surface;
  - tide in m relative to MSL;
  - area in km²;
  - `t` in hours from event start, with Δt = 1 h.
- **Constants:** λ = 0.2. Placeholder thresholds are monitor 1.8 / alert 2.6 / critical 3.5 m. A cell is flooded when `d > 0.1 m`. `ETA_REF_M = 0.6`.
- **Reservoir stability:** the explicit scheme requires `kHours ≥ 1`.
- **Time format:** `HydroStep.time` is ISO 8601 local time with an explicit offset, `YYYY-MM-DDTHH:mm+08:00`. The tide epoch is `2000-01-01T00:00:00Z`.
- **Basin limit:** at most 4 basins (the GPU uses a `vec4` of stages).
- **Raster encodings:**
  - `public/data/hydro/hydro.f32` is RGBA float32, row 0 = north, with channels `[HAND m, basin index (0..3; −1 none; −2 sea), tidal weight 0..1, flow angle rad = atan2(north, east)]`;
  - `public/data/hydro/barangay.u8` holds the barangay index (sorted case-insensitively by name), with 255 = none.
- **Domain types:** the spec's "Domain types" block is copied **verbatim** into `src/types/flood.ts`. Additions go below it.

### 6.3 Review Focus

Each line needs its test added to the named task.

1. **Null or short data series.** An event or forecast series with nulls, or fewer hours than declared, is rejected (`AssetFormatError` / `OpenMeteoParseError`) rather than producing NaN stages. Tests in Task 5 and Task 11.
2. **Basin/calibration mismatch.** A basin in `basins.json` without calibration, or calibration for an unknown basin, makes `buildBasinModels` throw with the id in the message. Test in Task 6.
3. **Out-of-range sampling.** `sampleHydro` with `t < 0`, `t > n−1` or NaN clamps (NaN → 0). Test in Task 8.
4. **Stale binary asset.** If an asset's byte length doesn't match `grid.json` (for example, after a bounds change), the loader throws `AssetFormatError` with the message "expected N bytes, got M". Test in Task 5.
5. **Partially missing marine data.** It falls back to the harmonic model for the **whole window**, with `source: 'harmonic'`; never a mixed series. Tests in Task 4 (Python) and Task 7 (TS).

### 6.4 Tasks

#### Task 1 — Hydro texture pack (`hydro-pack` stage)

- **Files:**
  - create `pipeline/floodtrace_pipeline/pack.py` and `pipeline/tests/test_pack.py`;
  - modify `__main__.py`.
- **Consumes:** `pipeline/work/drainage/{hand,tidal_weight,flow_angle}.tif`, `pipeline/work/hydro/basin.tif`, `public/data/terrain/sea.u8`, `grid.json`.
- **Produces:**
  - `pack_hydro(hand, basin, tidal_weight, flow_angle, sea) -> np.ndarray`, float32 with shape `(H, W, 4)`. Sea cells get `[0, −2, 1, 0]`. NaN or nodata HAND (cells that don't drain to a stream) becomes **999.0**, so the cell never floods.
  - The stage writes `public/data/hydro/hydro.f32`.
- **Tests:**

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

- **Run:** `python -m floodtrace_pipeline hydro-pack`. Expected file size: `width × height × 16` bytes (4,879,488 at the original bounds).
- **Commit:** `feat(pipeline): pack HAND, basin, tidal weight and flow angle into hydro.f32`.

#### Task 2 — Barangays, hazard zones, labels (`barangays` and `overlays` stages)

- **Files:**
  - create `pipeline/floodtrace_pipeline/{barangays.py, hazard.py, labels.py}` and `pipeline/tests/test_overlays.py`;
  - modify `__main__.py` and `public/data/SOURCES.md`.
- **Consumes:** `fetch_cached`, `Grid`, `basin.tif`, `hand.tif`, `basins.json`, and `pipeline/work/osm/{waterways,places}.gpkg`.
- **Produces:**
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
- **Tests:**
  - **`test_find_field_matches_both_naming_styles`:** columns `["ADM3_EN","ADM4_EN","ADM4_PCODE"]` and `["adm3_name","adm4_name","adm4_pcode"]` both resolve.
  - **`test_select_olongapo_filters_by_city`:** a two-city fixture keeps only the Olongapo rows.
  - **`test_rasterize_barangays_indexes_by_sorted_name`:** two squares named "B" (left) and "A" (right) on a small grid. Cells under A are 0, cells under B are 1, outside cells are 255.
  - **`test_hazard_masks_are_nested`:** on random HAND, 5-year ⊂ 25-year ⊂ 100-year, and cells with basin −1/−2 are excluded.
  - **`test_labels_priorities_and_anchors`:**
    - the river anchor lies on its line;
    - the barangay point lies inside its polygon;
    - a place named like a barangay (different case) is dropped.
- **Run:** `python -m floodtrace_pipeline barangays overlays`. The stage raises unless exactly **17** barangays are found. It prints the hazard area per zone (km²) and label counts.
- **SOURCES.md:** "Philippines administrative boundaries (PSA/NAMRIA via OCHA HDX COD-AB), CC BY-IGO".
- **Commit:** `feat(pipeline): barangays, HAND-derived hazard zones and map labels`.

#### Task 3 — 2D basemap assets (`basemap` stage)

- **Files:**
  - create `pipeline/floodtrace_pipeline/basemap2d.py` and `pipeline/tests/test_basemap2d.py`;
  - modify `__main__.py`.
- **Consumes:** `height.f32`, `sea.u8`, `Grid` (including `.refined(3)`), `buildings.gpkg`, `building_height`.
- **Produces:**
  - **`upsample(height, factor=3)`:** `scipy.ndimage.zoom` with `order=3`.
  - **`hillshade(height, cell, azimuth_deg=315.0, altitude_deg=45.0) -> uint8`:** Horn's method, using the same formula as GDAL's `gdaldem hillshade`. A flat surface gives `255·cos(zenith)` = **180.31** at altitude 45°.
  - **`contour_lines(height, grid, interval_m=20.0, index_every=5) -> list[dict]`:** uses `skimage.measure.find_contours` on land only. Coordinates convert from fractional (row, col) to cell-centre UTM to lon/lat. Props are `elev` and `index` (true when elev is a multiple of `interval_m × index_every`).
  - **`grid_corners_lnglat(grid) -> list[[lon, lat]]`:** the outer-edge corners in MapLibre image-source order TL, TR, BR, BL.
  - **Outputs:**
    - `public/data/basemap/hillshade.png`: RGBA, grey in RGB, alpha 0 on sea, built from the 3× upsampled DEM, so `3W × 3H` (1746 × 1572 at the original bounds);
    - `public/data/basemap/contours.geojson`;
    - `public/data/basemap/corners.json` (`{"corners": [...]}`);
    - `public/data/basemap/buildings.geojson`: 2D footprints simplified at 1 m, coordinates rounded to 6 decimals, prop `heightM` from `building_height`.
- **Tests:**
  - **`test_hillshade_flat_surface`:** every cell is 180 ± 1.
  - **`test_hillshade_brighter_facing_sun`:** a plane facing the 315° sun is brighter than flat, and a plane facing 135° is darker.
  - **`test_contours_on_cone`:** for `h = 100 − r` (r = distance in metres from the centre), the 20 m contour is closed (first point = last point), `index` is true only for 100, and the levels are 20, 40, 60, 80, 100 where present.
  - **`test_corners_order`:** TL lon < TR lon, TL lat > BL lat, 4 points.
- **Commit:** `feat(pipeline): 2D basemap — hillshade, contours, corners, footprints`.

#### Task 4 — Tide constants and replay event file (`event` stage)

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

- **Produces:**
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

- **Tests:**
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
- **Run:** `python -m floodtrace_pipeline event`. It prints:
  - the window start and end (expected to start on or near `2024-07-21T00:00+08:00` and run 144 h);
  - total rainfall (expected ≥ 240 mm);
  - tide source `marine-api`;
  - `z0` (expected 0.4–0.8 m);
  - the fit RMS.
- **SOURCES.md:** "Weather and sea-level data by Open-Meteo.com (Historical Weather and Marine APIs), CC BY 4.0".
- **Commit:** `feat(pipeline): replay event file and fitted tide constants from Open-Meteo`.

#### Task 5 — Domain types and asset parsers/loaders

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
- **Produces:**
  - **`src/data/parse.ts`:** `parseBasins(json): BasinGeometry[]`, `parseEventFile(json): EventFile`, `parseTideConstants(json): TideConstants`, `unpackHydroRaster(buf: ArrayBuffer, grid: GridInfo): HydroRaster`, `unpackBarangayRaster(buf, grid): Uint8Array`, `parseBarangayNames(geojson): string[]` (index-ordered).
    - All of them throw `AssetFormatError`.
    - `parseEventFile` requires every weather array and `tide.valuesMsl` to have length `hours`. Every number must be finite (no nulls).
    - Times must match `/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}[+-]\d{2}:\d{2}$/`.
    - `tide.source` must be a valid `TideSource`.
  - **`src/data/assets.ts`:** `loadReplayAssets(eventId: string, base = '/data'): Promise<ReplayAssets>`, using fetch.
  - **`src/data/assetsNode.ts`:** `loadReplayAssetsFromDisk(publicDataDir: string, eventId: string): Promise<ReplayAssets>`, using fs and the same parsers.
- **Tests (unit):**
  - **Size check** (Review Focus 4): a 2×3 grid (96 bytes expected) with `new ArrayBuffer(80)` throws `/expected 96 bytes, got 80/`.
  - **Channel split:** `unpackHydroRaster` splits the channels correctly, with `basin` as an Int8Array, and keeps `packed`.
  - **Bad events** (Review Focus 1): an event whose `rainfallMm` contains `null` throws; an event with arrays shorter than `hours` throws.
  - **Valid fixture:** a valid 3-hour event parses.
  - **Barangay names:** `parseBarangayNames` orders names by the `index` prop.
- **Tests (integration):** `assets.integration.test.ts` loads the real `public/data` through `loadReplayAssetsFromDisk('public/data', 'carina-2024')`.
  - 3 or 4 basins;
  - `event.hours === 144`;
  - raster lengths equal `width × height`;
  - 17 barangay names.
- **Commit:** `feat(data): domain types and validated asset parsers/loaders`.

#### Task 6 — Runoff, routing, discharge, stage, alarm, and the basin calibration table

- **Files:** create `src/hydrology/runoff.ts`, `src/hydrology/basins.ts`, and their tests.
- **Produces:**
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
- **Test values:**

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

- **Commit:** `feat(hydrology): SCS-CN runoff, linear reservoir, rating curve, alarms`.

#### Task 7 — Tide and depth

- **Files:** create `src/hydrology/tide.ts`, `src/hydrology/depth.ts`, and their tests.
- **Produces:**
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
- **Test values:**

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

- **Commit:** `feat(hydrology): harmonic tide, tide series selection, HAND depth`.

#### Task 8 — Hydro steps and sampling

- **Files:** create `src/hydrology/steps.ts` and `steps.test.ts`.
- **Produces:**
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

- **Commit:** `feat(hydrology): hydro step builder and continuous-time sampling`.

#### Task 9 — CPU flood statistics

- **Files:** create `src/hydrology/floodStats.ts` and `floodStats.test.ts`.
- **Produces:** `computeFloodStats(raster, barangays: Uint8Array, barangayCount, steps, basins, etaRef = ETA_REF_M): FloodStats`.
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
- **Commit:** `feat(hydrology): CPU flood statistics and first-flooded times`.

#### Task 10 — Key events

- **Files:** create `src/hydrology/events.ts` and `events.test.ts`.
- **Produces:**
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
- **Commit:** `feat(hydrology): derived key events and merge with authored events`.

#### Task 11 — Open-Meteo forecast parsing

- **Files:** create `src/hydrology/openMeteo.ts` and `openMeteo.test.ts`. Only parsing goes here; the live adapter and UI belong to Milestone 5.
- **Produces:**
  - **Endpoints:** `FORECAST_ENDPOINT = 'https://api.open-meteo.com/v1/forecast'` and `MARINE_ENDPOINT = 'https://marine-api.open-meteo.com/v1/marine'`.
  - **`buildForecastUrl(lat = 14.8386, lon = 120.2865)`:** query `hourly=precipitation,temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m&forecast_days=2&timezone=Asia%2FManila`.
  - **`buildMarineUrl(lat = 14.80, lon = 120.24)`:** query `hourly=sea_level_height_msl&forecast_days=2&cell_selection=sea&timezone=Asia%2FManila`.
  - **`class OpenMeteoParseError extends Error`.**
  - **`parseWeatherResponse(json, maxHours = 48): WeatherSeries`:**
    - requires a numeric `utc_offset_seconds`, a string array `hourly.time`, and the five variable arrays: finite numbers, equal length, at least 1;
    - formats times with the offset (`2024-07-21T00:00+08:00`);
    - truncates to `maxHours`.
  - **`parseMarineResponse(json, times, z0): number[] | null`:** returns null when `hourly` is missing, the times are misaligned after offset formatting, any value is null, or any `|v − z0| > 3`. Otherwise it returns `v − z0`.
- **Tests:**
  - a valid 3-hour fixture parses with `+08:00` times;
  - a length mismatch throws;
  - a null throws (Review Focus 1);
  - a non-object throws;
  - a 60-hour input is clamped to 48;
  - for marine: a valid fixture gives values minus `z0`; misaligned times give null; an outlier gives null.
- **Commit:** `feat(hydrology): Open-Meteo forecast and marine response parsing`.

#### Task 12 — Replay assembly, calibration, docs, Milestone 1 visual check

- **Files:**
  - create `src/hydrology/replay.ts`, `src/hydrology/replay.test.ts`, `src/hydrology/replay.integration.test.ts`, `scripts/calibrate.ts`, `docs/data/hydrology.md`;
  - modify `src/hydrology/basins.ts` (calibrated `a` values) and `package.json` (devDependency `tsx@^4.23.15`, script `"calibrate": "tsx scripts/calibrate.ts"`).
- **Produces:**
  - **`buildReplay(assets: ReplayAssets): Replay`:** uses `event.tide` as resolved by the pipeline. It builds steps, computes flood stats, attaches them, then derives and merges the key events.
  - **`CALIBRATION_TARGETS = { largestBasinStageM: 3.8, otherBasinStageM: 3.0 }`.**
  - **`calibrateRating(peakDischargeM3s, targetStageM, rating): RatingCurve`:** returns `a = Qpeak / (target − h0)^b`.
  - **`scripts/calibrate.ts`:** loads assets with `loadReplayAssetsFromDisk`, prints each basin's `Qpeak` and its calibrated `a` (6 significant digits) as a snippet to paste into `BASIN_CALIBRATION`.
- **Tests (unit):** `calibrateRating(57.942243128418966, 3.0, {a: 10, b: 1.6, h0: 0}).a` = **9.990823726840514**, and `stageFromDischarge` with the result gives 3.0.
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
- **Commit:** `feat(hydrology): replay assembly with provisional calibration; M1 docs and visual check`.

---

## 7. Self-review checklist (run on both plans)

From the writing-plans skill. Fix problems inline; you don't need a second review.

1. **Spec coverage.**
   - **Milestone 0:** spike content list, exit criteria, ADR → Plan 1, Tasks 9–12.
   - **Milestone 1:** pipeline scripts and assets, geo module, hydrology engine, basin table, harmonic tide, depth, CPU stats, replay event, test suites → Plan 1, Tasks 2–8 and Plan 2, Tasks 1–12.
   - **"Data pipeline" table rows:** Elevation (P1T3), Drainage (P1T4/T6), Coast (P1T3/T4), Buildings (P1T7), Vegetation (P1T8), Roads/waterways/places (P1T5, P2T2), Barangays (P2T2), Hazard zones (P2T2), 2D basemap (P2T3), Replay weather/tide (P2T4), packed RGBA texture (P2T1).
   - **"Hydrology model › Tests" list:** every item must map to a test.
2. **Step scan.** No "TBD", no "handle edge cases", no function bodies that the tests already determine.
3. **Type and name consistency.** Plan 2 must use Plan 1's names exactly (§6.0), and Plan 2's tasks must match each other. Check especially `stagesAt`, `cellStage`, `ETA_REF_M`, `BasinModel` and `loadReplayAssetsFromDisk`.
4. **Review Focus.** Each of the 5 lines has its test in the owning task.
5. **Proportion.** The spec is about 500 lines. Plan 1 is about 1,100 lines (about 2.2× the spec, mostly test code and bullet lists). Plan 2 covers a smaller slice of the spec, so keep it leaner, roughly 600–800 lines: test code plus signatures, no implementation bodies. If you trim anything in Plan 1, trim prose, never test values.

**Plan 1 status.**
- Done: fixture values were checked against the formulas, and 4 fixes were applied (V-valley threshold 100, square snap window, explicit tidal-weight formula, explicit heightSampler grid).
- Not done: the cross-plan type check (needs Plan 2) and a final spec-coverage pass.

**Plan 1 details written from memory; flag them if you can verify cheaply:**
- **TypeScript 7.0.2** compatibility with Vite 8, Vitest 5 and plugin-react 6. If it breaks, the executor can pin TS 5.9 or 6 as a ruling.
- **n8ao 2.x** pass name `N8AOPostPass`. The plan already tells the implementer to check the README.
- **WhiteboxTools Python method names and parameters:** `breach_depressions_least_cost(dem, output, dist, fill=True)`, `d8_pointer`, `d8_flow_accumulation(i, output, out_type, pntr=True)`, `extract_streams(flow_accum, output, threshold)`, `elevation_above_stream(dem, streams, output)`, `raster_streams_to_vector(streams, d8_pntr, output)`. The pointer-encoding test validates the D8 mapping.
- **osmnx 2** `features_from_bbox(bbox=(left, bottom, right, top), tags=...)`.
- **trimesh** GLB export without normals.

---

## 8. Hand-back message to the user

The execution method was already supplied (subagent-driven), so use the skill's wording for that case:

> "Plans complete and saved to `docs/superpowers/plans/2026-10-18-floodtrace-m0-visual-spike.md` and `docs/superpowers/plans/2026-10-18-floodtrace-m1-pipeline-hydrology.md`. Please review the plans. Do they capture what you want?"

Add these short notes:
- **Commit first.** The spec rewrite, both plans and this handoff are uncommitted. Subagent-driven development works in a fresh worktree from `HEAD`, so these files must be committed first. Offer to do it; don't do it unasked.
- **Not parallel.** Subagent-driven execution runs one task at a time, with a review after each. It's more thorough, not faster.
- **The spike gate.** Run Plan 1, then review `docs/visual-checks/m0/*-compare.png` and ADR 0001. Plan 2 can run before or after that verdict.
- **Later plans.** Plans 3–6 (Milestones 2–5) get written after ADR 0001 is accepted.
- **No time estimates,** per the user's instruction.
