# FloodTrace M0 — Data Foundation and Visual Spike Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the offline Olongapo data foundation (terrain, drainage, basins, buildings, vegetation) and a throwaway Three.js spike that shows, with screenshots and frame metrics, whether the FireTrace reference look is reachable.

**Architecture:** A Python pipeline (`pipeline/`) turns Copernicus DEM, ESA WorldCover and OSM into assets in `public/data/`, all on one 30 m UTM 51N grid with one shared scene origin. The Vite/React/TypeScript app is scaffolded now so the spike and later milestones share tooling, and the shared coordinate code lives in `src/geo/`. The spike (`spike/`) renders the assets with stylized materials and post-processing. A Playwright harness captures hero views and composites them beside reference frames for ADR 0001.

**Tech Stack:** Vite 8, React 19, TypeScript 7, Tailwind 4, Three.js 0.186, postprocessing 6, n8ao 2, proj4 2, Vitest 5, Playwright 1.64; Python 3.12 via uv with rasterio, numpy, scipy, pyproj, shapely, geopandas/pyogrio, osmnx 2, whitebox (WhiteboxTools), trimesh + mapbox-earcut, pytest.

**Spec:** `docs/superpowers/specs/2026-10-18-floodtrace-design.md`. This plan covers Milestone 0, plus the pipeline inputs the spike needs from the "Data pipeline" section.

**Plan sequence:** This is plan 1 of 6.
- Plan 2 (`2026-10-18-floodtrace-m1-pipeline-hydrology.md`, Milestone 1) only consumes this plan's outputs and can run next.
- Plans 3–6 (Milestones 2–5) are written after the user accepts ADR 0001, because the spike exists to change them.

**Plan decisions (rulings on spec gaps):**
- The spec calls the spike "throwaway". That applies to `spike/` only. The data scripts the spike needs are written once as the production pipeline, because data acquisition doesn't depend on the rendering verdict. Plan 2 completes the pipeline.
- Basin selection runs before the spike scene (Task 6), not after it. If basins force a bounds change, every asset regenerates before any screenshot is taken.
- The spike adds draped road ribbons. They aren't in the spec's spike list, but a city at close zoom without streets can't be judged against the reference. The ADR records whether Milestone 2 keeps them.

## Global Constraints

- **npm, not Bun.** In Git Bash on this machine the bare `node` and `npm` shims are broken, so every command uses `npm.cmd`, `npx.cmd` and `node.exe` (these work in Git Bash and PowerShell).
- **Gates per task:** once Task 1 lands, every task ends with `npm.cmd run build` clean and `npm.cmd test` passing. Pipeline tasks also end with `uv run --project pipeline pytest pipeline/tests -q` passing.
- **Commits:** every commit message ends with a blank line, then `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Python:** 3.12 (`requires-python = ">=3.12,<3.13"`), managed by uv in `pipeline/`. Stages run as `uv run --project pipeline python -m floodtrace_pipeline <stage>` from the repo root.
- **CRS:** EPSG:32651 (UTM zone 51N). Every pipeline raster sits on one grid:
  - 30 m cells, row 0 = north;
  - cell centres at `west + (col + 0.5)·30` and `north − (row + 0.5)·30`.
- **Scene frame:** +X = east, +Y = up, −Z = north, in metres. `x = E − originE`, `z = −(N − originN)`. Elevation is metres above MSL and never exaggerated.
- **Scene origin:** lon `120.2865`, lat `14.8386`, which is UTM E `207965.31938`, N `1642246.51774`. Defined once in `src/geo/bounds.ts` and mirrored in `pipeline/config.toml`. A test enforces that they match.
- **Study-area bounds:** west `120.22`, south `14.78`, east `120.38`, north `14.92`. They are provisional, and Task 6 may expand them. At these bounds the grid is west `200700`, north `1651350`, 582 × 524 cells.
- **Binary layout:** binary assets are little-endian, row-major, row 0 = north.
  - `.f32` = Float32;
  - `.u8` = Uint8;
  - an RGBA float raster is 4 floats per cell.
- **No runtime network access to sources:** downloads cache in `pipeline/cache/` (git-ignored), and runtime assets live in `public/data/`.
- **Overpass User-Agent:** Overpass requests send `floodtrace-pipeline/0.1 (research prototype)`. Overpass answers 406 without one. Never put personal data in requests.
- **Attribution:** every data source gets a line in `public/data/SOURCES.md`.
- **Spike isolation:** `spike/` is never imported by `src/` and is not in the production build. It may import from `src/`.
- **Desktop only:** there is no mobile work.

## Review Focus

1. **Interrupted download.** An aborted DEM or WorldCover download leaves a partial file. Rerunning the stage must re-download it, not crash on a truncated TIFF. Covered by `test_fetch_cached_replaces_partial_file` (Task 3).
2. **Nodata at grid edges after reprojection.** The heightmap must contain no NaN or nodata, because NaN breaks the mesh, HAND and every sampler. Covered by `test_reproject_fills_edge_nodata` (Task 3).
3. **Invalid OSM polygons.** Self-intersecting footprints and footprints with holes must still extrude. Covered by `test_extrude_handles_invalid_and_holes` (Task 7).
4. **Missing optional asset.** If an asset such as buildings is missing, the spike must still render terrain and show the missing layer on screen, not a blank canvas. Covered by `loadOptional` tests (Task 10).
5. **Camera below terrain.** Close hero views and orbiting next to hills must never put the camera underground. Covered by `clampAboveTerrain` tests (Task 10).

---

### Task 1: Project scaffold

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `src/main.tsx`, `src/App.tsx`, `src/index.css`, `src/App.test.tsx`, `.gitignore`, `.gitattributes`
- Create: `pipeline/pyproject.toml`, `pipeline/floodtrace_pipeline/__init__.py`, `pipeline/tests/test_smoke.py`

**Interfaces:**
- Produces:
  - npm scripts: `dev` = `vite`, `build` = `tsc --noEmit && vite build`, `test` = `vitest run`;
  - `export function App(): JSX.Element` in `src/App.tsx`;
  - the Python package `floodtrace_pipeline` with `__version__ = "0.1.0"`.

- [ ] **Step 1: Write `package.json`.** Include `"type": "module"`, `"private": true`, and these packages:
  - **dependencies:** `react@^19.3.1`, `react-dom@^19.3.1`, `three@^0.186.1`, `postprocessing@^6.39.5`, `n8ao@^2.0.1`, `proj4@^2.22.0`;
  - **devDependencies:** `vite@^8.3.4`, `@vitejs/plugin-react@^6.1.2`, `typescript@^7.0.2`, `@types/react@^19.3.0`, `@types/react-dom@^19.3.0`, `@types/three@^0.186.0`, `@types/node@^26.6.5`, `tailwindcss@^4.3.3`, `@tailwindcss/vite@^4.3.3`, `vitest@^5.0.5`, `smol-toml@^1.9.1`, `playwright@^1.64.1`.
  - Add `@types/proj4` only if `tsc` reports proj4 as untyped.

- [ ] **Step 2: Write `tsconfig.json` and `vite.config.ts`.**
  - **tsconfig:** strict, `noEmit`, target ES2022, `moduleResolution: "bundler"`, `jsx: "react-jsx"`, lib ES2023 + DOM + DOM.Iterable, types `vite/client` and `node`. Include `src`, `spike`, `scripts/**/*.ts` and `vite.config.ts`.
  - **vite.config:** plugins `react()` and `tailwindcss()`. `build.rollupOptions.input` is `index.html` only (this keeps `spike/` out of the build). Vitest settings: `include: ['src/**/*.test.{ts,tsx}', 'spike/**/*.test.ts']`, `environment: 'node'`.

- [ ] **Step 3: Write the failing test** `src/App.test.tsx`

```tsx
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App } from './App';

describe('App', () => {
  it('renders the FloodTrace placeholder', () => {
    expect(renderToString(<App />)).toContain('FloodTrace');
  });
});
```

- [ ] **Step 4: Run it.** `npm.cmd install && npm.cmd test` → FAIL: cannot resolve `./App`.

- [ ] **Step 5: Implement the placeholder.**
  - `App()` renders `<main>FloodTrace</main>`. The real shell arrives in Milestone 3.
  - `src/main.tsx` mounts it.
  - `src/index.css` is `@import "tailwindcss";`.
  - `index.html` loads `/src/main.tsx` and has the title `FloodTrace`.

- [ ] **Step 6: Verify.** `npm.cmd test` → 1 passed. `npm.cmd run build` → exits 0 and writes `dist/index.html`.

- [ ] **Step 7: Write `pipeline/pyproject.toml`.**
  - Project: name `floodtrace-pipeline`, version `0.1.0`, `requires-python = ">=3.12,<3.13"`.
  - Dependencies: `rasterio>=1.4`, `numpy>=2.1`, `scipy>=1.14`, `pyproj>=3.7`, `shapely>=2.0`, `geopandas>=1.0`, `pyogrio>=0.10`, `osmnx>=2.0`, `whitebox>=2.3`, `trimesh>=4.5`, `mapbox-earcut>=1.0`, `scikit-image>=0.24`, `requests>=2.32`, `pillow>=11`.
  - `[dependency-groups] dev = ["pytest>=8.3"]`.
  - Build backend hatchling, with wheel packages `["floodtrace_pipeline"]`.
  - `[tool.pytest.ini_options] testpaths = ["tests"]`.

- [ ] **Step 8: Write `pipeline/tests/test_smoke.py`.** It asserts `floodtrace_pipeline.__version__ == "0.1.0"`. Create the package with that `__version__`.

- [ ] **Step 9: Verify.** `uv sync --project pipeline && uv run --project pipeline pytest pipeline/tests -q` → 1 passed.

- [ ] **Step 10: Write `.gitignore` and `.gitattributes`.**
  - `.gitignore`: `node_modules/`, `dist/`, `pipeline/cache/`, `pipeline/work/`, `pipeline/.venv/`, `.superpowers/`, `test-results/`.
  - `.gitattributes`: `*.f32 binary`, `*.u8 binary`, `*.glb binary`, `*.png binary`, `*.tif binary`.

- [ ] **Step 11: Commit.** `git add -A && git commit -m "build: scaffold Vite React app and uv pipeline project"`

---

### Task 2: Shared coordinate frame (pipeline grid + `src/geo`)

**Files:**
- Create: `pipeline/config.toml`, `pipeline/floodtrace_pipeline/config.py`, `pipeline/floodtrace_pipeline/grid.py`, `pipeline/tests/test_grid.py`
- Create: `src/geo/bounds.ts`, `src/geo/projection.ts`, `src/geo/grid.ts`, `src/data/errors.ts`, `src/geo/projection.test.ts`, `src/geo/bounds.test.ts`, `src/geo/grid.test.ts`

**Interfaces:**
- Produces (Python):
  - `load_config() -> dict` reads `pipeline/config.toml` (located via `Path(__file__)`);
  - `repo_path(rel: str) -> Path` resolves against the repo root;
  - `lonlat_to_utm(lon, lat) -> (e, n)` and `utm_to_lonlat(e, n) -> (lon, lat)`;
  - `@dataclass(frozen=True) class Grid(crs: str, west: float, north: float, cell: float, width: int, height: int, origin_e: float, origin_n: float)` with methods:
    - `transform() -> rasterio.Affine`;
    - `cell_center(row, col) -> (e, n)`;
    - `to_scene(e, n) -> (x, z)`;
    - `refined(factor: int) -> Grid` (same edges and origin, `cell / factor`, `width·factor`, `height·factor`);
  - `make_grid(area: dict) -> Grid`;
  - `write_grid_json(grid, path)`.
- Produces (TS):
  - `ORIGIN_LNGLAT`, `BOUNDS_LNGLAT`, `CELL_SIZE_M`, `SCENE_CRS` in `bounds.ts`;
  - `type LngLat = [number, number]`, `ORIGIN_UTM`, `lngLatToUtm`, `utmToLngLat`, `lngLatToScene(p, elevation = 0): [x, y, z]`, `sceneToLngLat(x, z): LngLat` in `projection.ts`;
  - `interface GridInfo { crs; cellSize; width; height; west; north; originE; originN }`, `parseGrid(json: unknown): GridInfo`, `cellCenterScene(grid, row, col): [x, z]`, `sceneToGrid(grid, x, z): { col: number; row: number }` (fractional, centre-based) in `grid.ts`;
  - `class AssetFormatError extends Error` in `src/data/errors.ts`.
- `grid.json` keys: `crs`, `cellSize`, `width`, `height`, `west`, `north`, `originE`, `originN`, `originLonLat`, `boundsLonLat`.

- [ ] **Step 1: Write `pipeline/config.toml`.**

```toml
[area]
west = 120.22
south = 14.78
east = 120.38
north = 14.92
origin_lon = 120.2865
origin_lat = 14.8386
crs = "EPSG:32651"
cell_size_m = 30.0

[paths]
cache = "pipeline/cache"
work = "pipeline/work"
reports = "pipeline/reports"
public_data = "public/data"
```

- [ ] **Step 2: Write the failing tests** `pipeline/tests/test_grid.py`

```python
from floodtrace_pipeline.config import load_config
from floodtrace_pipeline.grid import Grid, make_grid, lonlat_to_utm, utm_to_lonlat, write_grid_json
import json

def study_grid() -> Grid:
    return make_grid(load_config()["area"])

def test_grid_matches_study_area():
    g = study_grid()
    assert (g.west, g.north, g.cell, g.width, g.height) == (200700.0, 1651350.0, 30.0, 582, 524)

def test_origin_utm():
    e, n = lonlat_to_utm(120.2865, 14.8386)
    assert abs(e - 207965.31938) < 1e-3 and abs(n - 1642246.51774) < 1e-3

def test_scene_frame_axes():
    g = study_grid()
    assert g.to_scene(g.origin_e, g.origin_n) == (0.0, 0.0)
    assert g.to_scene(g.origin_e + 500.0, g.origin_n + 1000.0) == (500.0, -1000.0)

def test_cell_center_convention():
    g = study_grid()
    assert g.cell_center(0, 0) == (g.west + 15.0, g.north - 15.0)

def test_refined_grid_keeps_edges():
    r = study_grid().refined(3)
    assert (r.cell, r.width, r.height, r.west, r.north) == (10.0, 1746, 1572, 200700.0, 1651350.0)

def test_lonlat_roundtrip():
    lon, lat = utm_to_lonlat(*lonlat_to_utm(120.30, 14.85))
    assert abs(lon - 120.30) < 1e-9 and abs(lat - 14.85) < 1e-9

def test_grid_json_keys(tmp_path):
    write_grid_json(study_grid(), tmp_path / "grid.json")
    data = json.loads((tmp_path / "grid.json").read_text())
    assert set(data) == {"crs", "cellSize", "width", "height", "west", "north",
                         "originE", "originN", "originLonLat", "boundsLonLat"}
    assert data["originLonLat"] == [120.2865, 14.8386]
```

- [ ] **Step 3: Run.** `uv run --project pipeline pytest pipeline/tests/test_grid.py -q` → FAIL: `ModuleNotFoundError: floodtrace_pipeline.config`.

- [ ] **Step 4: Implement `config.py` and `grid.py`.**
  - `make_grid`: transform the four lon/lat bound corners to UTM with pyproj (`always_xy=True`) and take the envelope. Snap west and south down, and east and north up, to multiples of `cell_size_m`.

- [ ] **Step 5: Run the tests** → 7 passed.

- [ ] **Step 6: Write the failing TS tests.**

```ts
// src/geo/projection.test.ts
import { describe, expect, it } from 'vitest';
import { ORIGIN_LNGLAT } from './bounds';
import { ORIGIN_UTM, lngLatToScene, lngLatToUtm, sceneToLngLat, utmToLngLat } from './projection';

describe('projection', () => {
  it('projects the origin to the known UTM 51N coordinate', () => {
    const [e, n] = lngLatToUtm(ORIGIN_LNGLAT);
    expect(e).toBeCloseTo(207965.31938, 3);
    expect(n).toBeCloseTo(1642246.51774, 3);
  });
  it('maps the origin to scene zero and north to -Z', () => {
    const [x, y, z] = lngLatToScene(ORIGIN_LNGLAT);
    expect([x, y, z].map((v) => Math.abs(v) < 1e-6)).toEqual([true, true, true]);
    const [x2, , z2] = lngLatToScene(utmToLngLat(ORIGIN_UTM[0] + 500, ORIGIN_UTM[1] + 1000));
    expect(x2).toBeCloseTo(500, 6);
    expect(z2).toBeCloseTo(-1000, 6);
  });
  it('round-trips scene coordinates', () => {
    const [x, , z] = lngLatToScene([120.31, 14.86]);
    const [lng, lat] = sceneToLngLat(x, z);
    expect(lng).toBeCloseTo(120.31, 9);
    expect(lat).toBeCloseTo(14.86, 9);
  });
});

// src/geo/bounds.test.ts — mirror check against pipeline/config.toml
import { readFileSync } from 'node:fs';
import { parse } from 'smol-toml';
import { describe, expect, it } from 'vitest';
import { BOUNDS_LNGLAT, CELL_SIZE_M, ORIGIN_LNGLAT, SCENE_CRS } from './bounds';

describe('bounds mirror', () => {
  it('matches pipeline/config.toml', () => {
    const cfg = parse(readFileSync(new URL('../../pipeline/config.toml', import.meta.url), 'utf8')) as any;
    expect([cfg.area.origin_lon, cfg.area.origin_lat]).toEqual(ORIGIN_LNGLAT);
    expect({ west: cfg.area.west, south: cfg.area.south, east: cfg.area.east, north: cfg.area.north }).toEqual(BOUNDS_LNGLAT);
    expect(cfg.area.cell_size_m).toBe(CELL_SIZE_M);
    expect(cfg.area.crs).toBe(SCENE_CRS);
  });
});

// src/geo/grid.test.ts
import { describe, expect, it } from 'vitest';
import { AssetFormatError } from '../data/errors';
import { cellCenterScene, parseGrid, sceneToGrid } from './grid';

const json = { crs: 'EPSG:32651', cellSize: 30, width: 4, height: 3, west: 1000, north: 5000,
  originE: 1060, originN: 4940, originLonLat: [0, 0], boundsLonLat: [0, 0, 0, 0] };

describe('grid', () => {
  it('places cell centres in the scene frame', () => {
    expect(cellCenterScene(parseGrid(json), 0, 0)).toEqual([-45, -45]);
  });
  it('inverts cell centres to fractional grid coordinates', () => {
    expect(sceneToGrid(parseGrid(json), -45, -45)).toEqual({ col: 0, row: 0 });
    expect(sceneToGrid(parseGrid(json), -30, -45)).toEqual({ col: 0.5, row: 0 });
  });
  it('rejects malformed grid json', () => {
    expect(() => parseGrid({ width: 4 })).toThrow(AssetFormatError);
  });
});
```

- [ ] **Step 7: Run.** `npm.cmd test` → FAIL: modules not found.

- [ ] **Step 8: Implement `bounds.ts`, `projection.ts`, `grid.ts` and `errors.ts`.** The proj4 definition for EPSG:32651 is `+proj=utm +zone=51 +datum=WGS84 +units=m +no_defs`.

- [ ] **Step 9: Verify.** `npm.cmd test` and `npm.cmd run build` pass.

- [ ] **Step 10: Commit.** `git commit -m "feat(geo): shared UTM 51N grid and scene frame for pipeline and app"`

---

### Task 3: Download cache, DEM and landcover on the grid

**Files:**
- Create: `pipeline/floodtrace_pipeline/fetch.py`, `pipeline/floodtrace_pipeline/terrain.py`, `pipeline/floodtrace_pipeline/__main__.py`, `pipeline/tests/test_terrain.py`, `public/data/SOURCES.md`
- Modify: `pipeline/config.toml` (add `[terrain]`)

**Interfaces:**
- Consumes: `Grid`, `make_grid` and `write_grid_json` from Task 2.
- Produces:
  - `fetch_cached(url: str, dest: Path, headers: dict | None = None) -> Path`;
  - `copernicus_tile_urls(area) -> list[str]` and `worldcover_tile_urls(area) -> list[str]`;
  - `worldcover_paths(cfg) -> list[Path]` (cached 10 m tiles);
  - `reproject_to_grid(srcs: list[Path], grid: Grid, resampling: Resampling) -> np.ndarray` (float32, edge nodata filled with the nearest valid value);
  - `sea_mask(height, sea_level_max_m) -> np.ndarray[bool]`;
  - `apply_bathymetry(height, sea, cell, min_depth_m, slope, max_depth_m) -> np.ndarray`;
  - the `terrain` stage, which writes:
    - `public/data/grid.json`;
    - `public/data/terrain/height.f32`;
    - `public/data/terrain/landcover.u8` (dominant WorldCover class per 30 m cell);
    - `public/data/terrain/sea.u8` (0/1);
    - `pipeline/work/terrain/height.tif` (GeoTIFF of the heightmap, nodata = −9999 on sea cells, for WhiteboxTools).
  - The CLI is `python -m floodtrace_pipeline <stage>... | all`, with stages registered in a `STAGES` dict in run order.

- [ ] **Step 1: Add the terrain parameters** to `config.toml`.

```toml
[terrain]
sea_level_max_m = 0.5
sea_min_depth_m = 2.0
sea_depth_slope = 0.02
sea_max_depth_m = 40.0
```

- [ ] **Step 2: Write the failing tests** `pipeline/tests/test_terrain.py`

```python
import numpy as np, rasterio
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from floodtrace_pipeline.grid import Grid
from floodtrace_pipeline.fetch import fetch_cached
from floodtrace_pipeline.terrain import (copernicus_tile_urls, worldcover_tile_urls, sea_mask,
                                          apply_bathymetry, reproject_to_grid)

AREA = dict(west=120.22, south=14.78, east=120.38, north=14.92)

def test_copernicus_tile_urls():
    assert copernicus_tile_urls(AREA) == [
        "https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N14_00_E120_00_DEM/"
        "Copernicus_DSM_COG_10_N14_00_E120_00_DEM.tif"]

def test_worldcover_tile_urls():
    assert worldcover_tile_urls(AREA) == [
        "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/"
        "ESA_WorldCover_10m_2021_v200_N12E120_Map.tif"]

def test_sea_mask_excludes_inland_depressions():
    h = np.full((5, 5), 10.0); h[:, 0] = 0.0; h[2, 3] = 0.0
    m = sea_mask(h, sea_level_max_m=0.5)
    assert m[:, 0].all() and not m[2, 3] and m.sum() == 5

def test_bathymetry_deepens_offshore():
    h = np.full((1, 6), 5.0); sea = np.zeros((1, 6), bool); sea[0, :4] = True
    out = apply_bathymetry(h, sea, cell=30.0, min_depth_m=2.0, slope=0.02, max_depth_m=40.0)
    assert np.allclose(out[0], [-4.4, -3.8, -3.2, -2.6, 5.0, 5.0])

def test_reproject_fills_edge_nodata(tmp_path):
    src = tmp_path / "half.tif"
    with rasterio.open(src, "w", driver="GTiff", width=2, height=4, count=1, dtype="float32",
                       crs="EPSG:32651", transform=from_origin(1000, 5000, 30, 30), nodata=-9999) as ds:
        ds.write(np.arange(8, dtype="float32").reshape(1, 4, 2))
    grid = Grid("EPSG:32651", 1000.0, 5000.0, 30.0, 4, 4, 1060.0, 4940.0)
    out = reproject_to_grid([src], grid, Resampling.nearest)
    assert out.shape == (4, 4) and np.isfinite(out).all() and (out != -9999).all()
    assert np.array_equal(out[:, 3], out[:, 1])

def test_fetch_cached_replaces_partial_file(tmp_path, monkeypatch):
    calls = []
    class Resp:
        def __enter__(self): return self
        def __exit__(self, *exc): return False
        def raise_for_status(self): pass
        def iter_content(self, chunk_size): yield b"complete"
    monkeypatch.setattr("floodtrace_pipeline.fetch.requests.get",
                        lambda url, **kw: calls.append(url) or Resp())
    dest = tmp_path / "a.tif"
    (tmp_path / "a.tif.part").write_bytes(b"trunc")
    assert fetch_cached("https://x/a.tif", dest).read_bytes() == b"complete"
    fetch_cached("https://x/a.tif", dest)
    assert calls == ["https://x/a.tif"] and not (tmp_path / "a.tif.part").exists()
```

- [ ] **Step 3: Run.** `uv run --project pipeline pytest pipeline/tests/test_terrain.py -q` → FAIL: modules not found.

- [ ] **Step 4: Implement `fetch.py` and `terrain.py`.**
  - **`fetch_cached`:** streams to `dest + ".part"` with `requests.get(url, stream=True, timeout=120)`, then renames. It returns early when `dest` already exists.
  - **Tile URLs:**
    - Copernicus uses 1° tiles named `Copernicus_DSM_COG_10_N{lat:02d}_00_E{lon:03d}_00_DEM`.
    - WorldCover uses 3° tiles named by their south-west corner, rounded down to multiples of 3, as `ESA_WorldCover_10m_2021_v200_N{lat:02d}E{lon:03d}_Map.tif`.
  - **`reproject_to_grid`:** reprojects each source into the grid transform with `rasterio.warp.reproject` and merges them (the first valid value wins). It then fills remaining nodata or NaN from the nearest valid cell using `scipy.ndimage.distance_transform_edt(..., return_indices=True)`.
  - **`sea_mask`:** uses 4-connected components (`scipy.ndimage.label`) of `height <= sea_level_max_m` that touch the border.
  - **`apply_bathymetry`:** sea cells become `-min(min_depth + slope·d, max_depth)`, where `d` is the Euclidean distance in metres from the sea cell's centre to the nearest land cell's centre.
  - **Landcover:** `landcover.u8` is `reproject_to_grid(worldcover, grid, Resampling.mode)`.
  - **`STAGES`:** register `"terrain"` in `__main__.py`.

- [ ] **Step 5: Run the tests** → 6 passed.

- [ ] **Step 6: Run the stage.** `uv run --project pipeline python -m floodtrace_pipeline terrain`.
  - Expected printout: grid `582 x 524`, height min ≤ −2 (sea), height max between 300 and 1300 m, sea fraction between 0.05 and 0.6.
  - Expected files: `public/data/terrain/height.f32` = 1,219,872 bytes, and `landcover.u8` and `sea.u8` = 304,968 bytes each.

- [ ] **Step 7: Write `public/data/SOURCES.md`** with lines for:
  - **Copernicus DEM GLO-30:** "produced using Copernicus WorldDEM-30 © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018 provided under COPERNICUS by the European Union and ESA; all rights reserved";
  - **ESA WorldCover 2021 v200:** "© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium", CC BY 4.0;
  - **Bathymetry:** "Sea-floor depth is synthetic (distance-based) and not survey data."

- [ ] **Step 8: Commit.** `git add pipeline public/data && git commit -m "feat(pipeline): terrain stage — DEM, sea mask, landcover on the shared grid"`

---

### Task 4: Drainage — flow routing, streams, HAND, outlets, tidal weight

**Files:**
- Create: `pipeline/floodtrace_pipeline/drainage.py`, `pipeline/tests/test_drainage.py`
- Modify: `pipeline/config.toml` (add `[drainage]`), `pipeline/floodtrace_pipeline/__main__.py` (register `drainage`)

**Interfaces:**
- Consumes: `pipeline/work/terrain/height.tif`, `sea.u8` and `Grid` from Task 3.
- Produces:
  - `D8_OFFSETS: dict[int, tuple[int, int]] = {1: (-1, 1), 2: (0, 1), 4: (1, 1), 8: (1, 0), 16: (1, -1), 32: (0, -1), 64: (-1, -1), 128: (-1, 0)}` (the WhiteboxTools default pointer, `esri_pntr=False`, as (drow, dcol));
  - `@dataclass DrainageRasters(conditioned, pointer, accum, streams, hand)`;
  - `condition_and_route(height_tif: Path, work_dir: Path, stream_threshold_cells: int, breach_dist_cells: int) -> DrainageRasters`;
  - `flow_direction_angle(pointer) -> np.ndarray[float32]`: radians, `atan2(north, east)` where north = −drow and east = dcol, and 0 where the pointer is 0;
  - `upstream_mask(pointer, outlet: tuple[int, int]) -> np.ndarray[bool]`;
  - `@dataclass Outlet(row, col, area_km2)`;
  - `coastal_outlets(pointer, accum, streams, sea, cell, top_n) -> list[Outlet]`: stream cells whose pointer is 0, or whose downstream cell is sea or off-grid, sorted by area descending;
  - `tidal_weight(sea, height, cell, reach_m, max_elev_m) -> np.ndarray[float32]`:
    - sea cells = 1;
    - land cells with `height ≤ max_elev_m` = `clamp(1 − d / reach_m, 0, 1)`, where `d` is the cell-centre Euclidean distance in metres to the nearest sea cell;
    - all other cells = 0;
  - the `drainage` stage, which writes:
    - `pipeline/work/drainage/{conditioned,pointer,accum,streams,hand,flow_angle,tidal_weight}.tif`;
    - `public/data/hydro/streams.geojson` (lon/lat lines, property `accumKm2`);
    - `pipeline/reports/outlets.json` (`[{rank, lngLat, areaKm2, row, col}]`).

- [ ] **Step 1: Add the drainage parameters** to `config.toml`.

```toml
[drainage]
stream_threshold_km2 = 1.0
breach_max_dist_cells = 10
tidal_reach_m = 2500.0
tidal_max_elev_m = 6.0
outlets_report_top_n = 12
```

- [ ] **Step 2: Write the failing tests** `pipeline/tests/test_drainage.py`.
  - The first two tests run the real WhiteboxTools binary. The `whitebox` package downloads it on first use.
  - Write synthetic DEMs with rasterio in `tmp_path`: EPSG:32651, 30 m cells, nodata −9999.

```python
import math
import numpy as np
from floodtrace_pipeline.drainage import (condition_and_route, flow_direction_angle, upstream_mask,
                                           coastal_outlets, tidal_weight)

def test_d8_pointer_encoding_matches_whitebox(tmp_path):
    h = np.tile(100.0 - np.arange(20, dtype=float), (20, 1))          # slopes down to the east
    r = condition_and_route(write_tif(tmp_path, h), tmp_path, stream_threshold_cells=5, breach_dist_cells=10)
    assert (r.pointer[5:15, 5:15] == 2).all()

def test_hand_in_v_valley(tmp_path):
    rows, cols = np.mgrid[0:30, 0:41]
    h = np.abs(cols - 20) * 1.0 + (29 - rows) * 0.05                  # valley along col 20, draining south
    # threshold 100 > the 20-cell lateral accumulation, so only the valley floor becomes a stream
    r = condition_and_route(write_tif(tmp_path, h), tmp_path, stream_threshold_cells=100, breach_dist_cells=10)
    assert r.hand[15, 20] == 0
    assert abs(r.hand[15, 25] - 5.0) < 0.3

def test_upstream_mask_collects_tributaries():
    p = np.array([[8, 8, 8], [8, 8, 8], [2, 0, 32]])                  # all cells drain to (2, 1)
    assert upstream_mask(p, (2, 1)).all()
    assert upstream_mask(p, (0, 0)).sum() == 1

def test_coastal_outlets_ranked_by_area():
    p = np.array([[32, 8, 32, 8]]); accum = np.array([[1, 50, 1, 80]], float)
    streams = np.array([[0, 1, 0, 1]], bool); sea = np.zeros((1, 4), bool)
    outs = coastal_outlets(p, accum, streams, sea, cell=30.0, top_n=5)    # pointer 8 leaves the grid
    assert [(o.col, round(o.area_km2, 4)) for o in outs] == [(3, 0.072), (1, 0.045)]

def test_tidal_weight_falloff():
    sea = np.zeros((2, 5), bool); sea[:, 0] = True
    h = np.ones((2, 5)); h[0, 2] = 10.0
    w = tidal_weight(sea, h, cell=30.0, reach_m=90.0, max_elev_m=6.0)
    assert np.allclose(w[1], [1.0, 2 / 3, 1 / 3, 0.0, 0.0])
    assert w[0, 2] == 0.0

def test_flow_direction_angle():
    a = flow_direction_angle(np.array([[2, 128, 8, 0]]))
    assert np.allclose(a, [[0.0, math.pi / 2, -math.pi / 2, 0.0]])
```

  `write_tif(tmp_path, h)` is a local helper in the test file. It writes `h` as a GeoTIFF and returns its path.

- [ ] **Step 3: Run.** `uv run --project pipeline pytest pipeline/tests/test_drainage.py -q` → FAIL: module not found.

- [ ] **Step 4: Implement `drainage.py`.**
  - **WhiteboxTools sequence** (absolute paths, `wbt.set_verbose_mode(False)`):
    1. `breach_depressions_least_cost(dem, out, dist=breach_dist_cells, fill=True)`;
    2. `d8_pointer(conditioned, pntr)`;
    3. `d8_flow_accumulation(pntr, accum, out_type="cells", pntr=True)`;
    4. `extract_streams(accum, streams, threshold=stream_threshold_cells)`;
    5. `elevation_above_stream(conditioned, streams, hand)`.
  - **Vectorizing streams:** use `raster_streams_to_vector(streams, pntr, shp)`, set the CRS to EPSG:32651 if the `.prj` is missing, reproject to EPSG:4326, and write GeoJSON with coordinates rounded to 6 decimals.
  - **Stage threshold:** `stream_threshold_cells = round(stream_threshold_km2·1e6 / cell²)`, which is 1111 for 30 m cells.
  - **Sea cells:** sea cells are nodata in `height.tif`, so routing ends at the coast. Set HAND to 0 on sea cells.

- [ ] **Step 5: Run the tests** → 6 passed.

- [ ] **Step 6: Run the stage.** `uv run --project pipeline python -m floodtrace_pipeline drainage` → prints the stream cell count and the top 12 outlet areas. Expected: the largest outlet is ≥ 5 km².

- [ ] **Step 7: Commit.** `git commit -m "feat(pipeline): drainage stage — WhiteboxTools routing, HAND, outlets, tidal weight"`

---

### Task 5: OSM extracts

**Files:**
- Create: `pipeline/floodtrace_pipeline/osm.py`, `pipeline/tests/test_osm.py`
- Modify: `pipeline/floodtrace_pipeline/__main__.py` (register `osm`), `public/data/SOURCES.md`

**Interfaces:**
- Produces:
  - `OSM_LAYERS = {"buildings": {"building": True}, "waterways": {"waterway": ["river", "stream", "canal", "drain"]}, "roads": {"highway": [...]}, "places": {"place": ["city", "town", "suburb", "quarter", "village", "neighbourhood", "hamlet"], "natural": "peak"}}`;
  - `normalize_buildings(gdf)`: columns `geometry`, `osm_id`, `kind`, `levels`, `height_m` (floats, NaN when the tag is unparsable);
  - `normalize_roads(gdf)`: columns `geometry`, `name`, `road_class` in `{"major", "minor", "local"}`, lines only;
  - `normalize_waterways(gdf)`: columns `geometry`, `name`, `kind`, lines only;
  - `normalize_places(gdf)`: columns `geometry` (points), `name`, `kind` (place value or `"peak"`), `ele`;
  - `write_geojson(gdf, path)` (EPSG:4326, 6-decimal coordinates);
  - the `osm` stage, which writes:
    - `pipeline/work/osm/{buildings,roads,waterways,places}.gpkg` (EPSG:4326);
    - `public/data/osm/{roads,waterways,places}.geojson`.

- [ ] **Step 1: Write the failing tests** `pipeline/tests/test_osm.py`. They use small GeoDataFrame fixtures built in the test, with no network.
  - `test_normalize_buildings_parses_levels_and_height`:
    - tags `building:levels="3"` and `height="12 m"` → `levels == 3.0`, `height_m == 12.0`;
    - `building:levels="abc"` → NaN;
    - point geometries are dropped.
  - `test_normalize_roads_classes`:
    - `primary` → `major`, `tertiary` → `minor`, `service` → `local`;
    - `footway` is dropped.
  - `test_normalize_places_uses_representative_points`: a polygon place becomes a point inside the polygon, and `natural=peak` gives `kind == "peak"` with `ele` parsed.
  - `test_write_geojson_rounds_to_6_decimals`.

- [ ] **Step 2: Run** → FAIL: module not found.

- [ ] **Step 3: Implement `osm.py`.**
  - Fetch with `osmnx.features.features_from_bbox(bbox=(west, south, east, north), tags=...)` (osmnx 2 order: left, bottom, right, top).
  - Set:
    - `ox.settings.http_user_agent = "floodtrace-pipeline/0.1 (research prototype)"`;
    - `ox.settings.use_cache = True`;
    - `ox.settings.cache_folder` = `pipeline/cache/osmnx`.
  - Road whitelist: `major = motorway|trunk|primary`, `minor = secondary|tertiary`, `local = residential|unclassified|service|living_street`.

- [ ] **Step 4: Run the tests** → 4 passed.

- [ ] **Step 5: Run the stage.** `uv run --project pipeline python -m floodtrace_pipeline osm`.
  - Expected: buildings ≥ 50,000 (57,080 measured on 2026-10-18).
  - The stage raises if the named waterways lack any of `Kalaklan River`, `Santa Rita River`, `Mabayuan River`.

- [ ] **Step 6: Record the source.** Append to SOURCES.md: "© OpenStreetMap contributors, ODbL 1.0".

- [ ] **Step 7: Commit.** `git commit -m "feat(pipeline): OSM stage — buildings, roads, waterways, places"`

---

### Task 6: Basin selection and basin raster

**Files:**
- Create: `pipeline/floodtrace_pipeline/basins.py`, `pipeline/tests/test_basins.py`
- Modify: `pipeline/config.toml` (add `[[basins]]`), `pipeline/floodtrace_pipeline/__main__.py` (register `basins`)

**Interfaces:**
- Consumes: Task 4's `D8_OFFSETS`, `upstream_mask`, `pointer.tif`, `accum.tif`, `streams.tif` and `outlets.json`; Task 5's `waterways.gpkg`; Task 3's `landcover.u8`.
- Produces:
  - `CN_BY_CLASS = {10: 70, 20: 74, 30: 79, 40: 81, 50: 92, 60: 86, 80: 98, 90: 85, 95: 80, 100: 70}` (default 79 for unknown classes);
  - `snap_pour_point(endpoints_rc: list[tuple[int, int]], streams, accum, radius_cells: int) -> tuple[int, int]`: the maximum-accumulation stream cell inside the square window `±radius_cells` rows and columns around any endpoint;
  - `basin_index_raster(pointer, pour_points: list[tuple[int, int]], sea) -> np.ndarray[int8]`: each cell gets the index of the first pour point on its downstream D8 path; −1 if none; −2 for sea;
  - `contributing_area_km2(accum, rc, cell) -> float`;
  - `curve_number(landcover, mask) -> float` (area-weighted);
  - the `basins` stage, which writes:
    - `public/data/hydro/basins.json`: `[{index, id, name, outletLngLat, areaKm2, curveNumber, touchesEdge}]`;
    - `pipeline/work/hydro/basin.tif` (int8);
    - names filled into `pipeline/reports/outlets.json` (nearest named waterway within 500 m, else null).
  - **Area and CN** use the full upstream area at the outlet, including nested tributary basins. Cell assignment is nested.

- [ ] **Step 1: Write the failing tests** `pipeline/tests/test_basins.py`

```python
import numpy as np
from floodtrace_pipeline.basins import basin_index_raster, snap_pour_point, curve_number, contributing_area_km2

def test_basin_index_nested():
    # column 0 flows south to an off-grid outlet at (3,0); pour points: A=(3,0), B=(1,0) upstream of A
    p = np.array([[8, 32], [8, 32], [8, 32], [8, 32]]); sea = np.zeros((4, 2), bool); sea[:, 1] = True
    idx = basin_index_raster(p, [(3, 0), (1, 0)], sea)
    assert idx[:, 0].tolist() == [1, 1, 0, 0] and (idx[:, 1] == -2).all()

def test_cells_without_pour_point_are_unassigned():
    p = np.array([[2, 0]]); idx = basin_index_raster(p, [], np.zeros((1, 2), bool))
    assert idx.tolist() == [[-1, -1]]

def test_snap_pour_point_picks_max_accumulation_within_radius():
    streams = np.zeros((5, 5), bool); streams[2, :] = True
    accum = np.zeros((5, 5)); accum[2] = [5, 9, 40, 7, 1]
    assert snap_pour_point([(0, 1)], streams, accum, radius_cells=2) == (2, 2)

def test_curve_number_area_weighted():
    lc = np.array([[10, 50], [10, 50]], dtype=np.uint8)
    assert curve_number(lc, np.ones((2, 2), bool)) == 81.0

def test_contributing_area_uses_accumulation():
    assert contributing_area_km2(np.array([[1111.0]]), (0, 0), cell=30.0) == 0.9999
```

- [ ] **Step 2: Run** → FAIL: module not found.

- [ ] **Step 3: Implement `basins.py` and write the initial `[[basins]]` config.**

```toml
[[basins]]
id = "kalaklan"
name = "Kalaklan River"
waterway_name = "Kalaklan River"

[[basins]]
id = "santa-rita"
name = "Santa Rita River"
waterway_name = "Santa Rita River"

[[basins]]
id = "mabayuan"
name = "Mabayuan River"
waterway_name = "Mabayuan River"
```

  - **Pour points:** for each `waterway_name`, `shapely.line_merge` all matching OSM ways. Candidate endpoints are the merged lines' endpoints, converted to grid row/col. Snap each candidate with a radius of `5` cells (150 m), and take the candidate with the largest accumulation.
  - **`basin_index_raster`:** follow pointers downstream with memoization. An iterative walk with a visited stack is fine. Stop when you reach a marked pour point, a sea cell, the grid edge, or pointer 0.

- [ ] **Step 4: Run the tests** → 5 passed.

- [ ] **Step 5: Run the stage, then apply the fourth-basin rule.**
  - Run `uv run --project pipeline python -m floodtrace_pipeline basins`.
  - **Fourth basin:** read `outlets.json` and find the largest outlet that meets all of these:
    - its upstream mask doesn't overlap a chosen basin;
    - `areaKm2 ≥ 2`;
    - its upstream mask holds ≥ 0.5 km² of landcover class 50.
  - If one exists, append `[[basins]]` with:
    - `id = "outlet-<rank>"`;
    - `name` = its waterway name, or `"Unnamed outlet <rank>"`;
    - `outlet_lonlat = [lon, lat]` instead of `waterway_name`. Support this key in `basins.py` and skip the snap.
  - Then rerun. Never exceed 4 basins, because the water shader uses a `vec4` of stages.

- [ ] **Step 6: Handle truncated basins.** If any basin has `touchesEdge: true`, expand the touching side(s) of `[area]` by 0.03° in `config.toml`, and mirror the change in `src/geo/bounds.ts`.
  - Update the literals in `test_grid_matches_study_area` to the new printed grid.
  - Rerun `python -m floodtrace_pipeline terrain drainage osm basins`.
  - Repeat at most twice. Record the final bounds in the commit message.
  - Expected end state: every basin has `touchesEdge: false`, and the stage prints the area and CN for each basin.

- [ ] **Step 7: Commit.** `git commit -m "feat(pipeline): basin selection, nested basin raster, per-basin area and CN"`

---

### Task 7: Buildings — heights, tiled GLB batches, coverage report

**Files:**
- Create: `pipeline/floodtrace_pipeline/buildings.py`, `pipeline/tests/test_buildings.py`
- Modify: `pipeline/floodtrace_pipeline/__main__.py` (register `buildings`)

**Interfaces:**
- Consumes: `buildings.gpkg` (Task 5); `height.f32`, `landcover.u8` and `Grid` (Task 3).
- Produces:
  - `LEVEL_HEIGHT_M = 3.0`;
  - `DEFAULT_HEIGHT_M = {"house": 5.0, "residential": 6.0, "apartments": 12.0, "commercial": 9.0, "retail": 7.0, "industrial": 8.0, "warehouse": 8.0, "church": 12.0, "school": 7.0, "hospital": 12.0}` (other kinds 5.5);
  - `building_height(levels, height_m, kind, osm_id) -> float`: the height tag, else levels × 3.0, else the default × a deterministic jitter in [0.85, 1.15] seeded by `osm_id`; clamped to [3, 120];
  - `extrude(polygon_local: Polygon, base_y: float, height: float) -> trimesh.Trimesh`:
    - the polygon is in local (E − originE, N − originN) metres;
    - output vertices are in the scene frame: `(a, b, c) → (a, base_y + c, −b)`;
    - it runs `shapely.make_valid` first and keeps polygon parts only;
  - `base_elevation(polygon_utm, heights, grid) -> float`: the minimum bilinear height over exterior vertices and centroid, minus 0.5;
  - `tile_key(x, z, tile_m=1000.0) -> tuple[int, int]` = `(floor(x / tile_m), floor(z / tile_m))`;
  - the `buildings` stage, which writes:
    - `public/data/buildings/b_{tx}_{tz}.glb`: one indexed mesh per tile with `POSITION` + `COLOR_0` (one wall colour per building, from `#d9cbb4`, `#cfc2a8`, `#e3d7c3`, `#bfae94` picked by `osm_id`) and **no** `NORMAL` (the renderer flat-shades);
    - `public/data/buildings/index.json`: `[{file, tx, tz, minX, minZ, maxX, maxZ, count, triangles}]`;
    - `pipeline/reports/osm-coverage.json`: per 1 km tile `builtupKm2` (class 50) and `footprintKm2`, plus `gapTiles` where `builtupKm2 ≥ 0.1 && footprintKm2 / builtupKm2 < 0.15`.

- [ ] **Step 1: Write the failing tests** `pipeline/tests/test_buildings.py`

```python
import numpy as np
from shapely.geometry import Polygon
from floodtrace_pipeline.buildings import building_height, extrude, tile_key

def test_building_height_priority():
    assert building_height(3.0, 12.0, "house", 1) == 12.0
    assert building_height(3.0, float("nan"), "house", 1) == 9.0
    h = building_height(float("nan"), float("nan"), "house", 42)
    assert 5.0 * 0.85 <= h <= 5.0 * 1.15 and h == building_height(float("nan"), float("nan"), "house", 42)

def test_extrude_unit_square_scene_axes():
    m = extrude(Polygon([(0, 0), (10, 0), (10, 10), (0, 10)]), base_y=5.0, height=3.0)
    v = np.round(m.vertices, 6)
    assert set(v[:, 0]) == {0.0, 10.0} and set(v[:, 1]) == {5.0, 8.0} and set(v[:, 2]) == {0.0, -10.0}

def test_extrude_handles_invalid_and_holes():
    bowtie = Polygon([(0, 0), (10, 10), (10, 0), (0, 10)])
    assert len(extrude(bowtie, 0.0, 3.0).faces) > 0
    ring = Polygon([(0, 0), (20, 0), (20, 20), (0, 20)], [[(5, 5), (15, 5), (15, 15), (5, 15)]])
    assert len(extrude(ring, 0.0, 3.0).vertices) > 8

def test_tile_key():
    assert tile_key(999.0, -1.0) == (0, -1) and tile_key(-0.5, 1500.0) == (-1, 1)
```

- [ ] **Step 2: Run** → FAIL: module not found.

- [ ] **Step 3: Implement `buildings.py`.**
  - Use `trimesh.creation.extrude_polygon`.
  - Merge each tile's meshes with `trimesh.util.concatenate`.
  - Remove normals before export by clearing the cached `vertex_normals` and exporting with `include_normals=False`.
  - Export with `mesh.export(path, file_type="glb")`.

- [ ] **Step 4: Run the tests** → 4 passed.

- [ ] **Step 5: Run the stage.** `uv run --project pipeline python -m floodtrace_pipeline buildings`.
  - It prints the tile count, total triangles, and the number of gap tiles.
  - The stage raises if fewer than 98% of input buildings are written.
  - Expected: total GLB size < 60 MB.

- [ ] **Step 6: Commit.** `git commit -m "feat(pipeline): buildings stage — tiled GLB extrusions and OSM coverage report"`

---

### Task 8: Vegetation scatter

**Files:**
- Create: `pipeline/floodtrace_pipeline/vegetation.py`, `pipeline/tests/test_vegetation.py`
- Modify: `pipeline/floodtrace_pipeline/__main__.py` (register `vegetation`)

**Interfaces:**
- Consumes:
  - `worldcover_paths`, `reproject_to_grid` and `Grid.refined(3)` (10 m grid);
  - `height.f32` and `sea.u8`;
  - building footprints (excluded cells).
- Produces:
  - `SPECIES = {0: "broadleaf", 1: "palm", 2: "shrub"}`;
  - `DENSITY_PER_HA = {10: 25.0, 20: 12.0, 30: 1.0, 40: 2.0, 50: 3.0, 95: 30.0}`;
  - `SPECIES_MIX = {10: {0: 0.9, 1: 0.1}, 20: {2: 1.0}, 30: {0: 1.0}, 40: {1: 0.7, 0: 0.3}, 50: {1: 0.5, 0: 0.5}, 95: {0: 1.0}}`;
  - `SCALE_RANGE = {0: (0.8, 1.3), 1: (0.9, 1.2), 2: (0.6, 1.0)}`;
  - `scatter(landcover10, grid10, sample_height, excluded, seed) -> np.ndarray` of shape `(N, 6)`, float32, with columns `[x, y, z, scale, rotationY, species]` in the scene frame;
  - `write_tiles(instances, out_dir, tile_m=1000.0, seed)`, which writes:
    - `public/data/vegetation/trees.f32` (N × 6 floats), grouped by `tile_key`, **shuffled within each tile** so that any prefix is a uniform subsample;
    - `public/data/vegetation/index.json`: `[{tx, tz, start, count, minX, minZ, maxX, maxZ}]`.

- [ ] **Step 1: Write the failing tests** `pipeline/tests/test_vegetation.py`.
  - `test_scatter_is_deterministic`: same inputs and seed give `np.array_equal`.
  - `test_scatter_density_matches_expectation`: 100 × 100 cells of class 10 with nothing excluded gives a count within ±5% of 2500.
  - `test_scatter_excludes_masked_cells_and_sea`: no instance falls inside an excluded 10 m cell.
  - `test_shrubland_is_all_shrub`: class 20 gives only species 2.
  - `test_tiles_are_contiguous_and_shuffled`: the index `start`/`count` ranges tile `[0, N)` exactly. For a 1 km tile holding ≥ 1000 instances, the first 10% span ≥ 80% of that tile's x-range.

- [ ] **Step 2: Run** → FAIL: module not found.

- [ ] **Step 3: Implement `vegetation.py`.**
  - Per cell, draw a Poisson count with `rng.poisson(DENSITY_PER_HA[c] * 0.01)`, where `rng = np.random.default_rng(seed)` and 0.01 ha is one 10 m cell.
  - Place each instance uniformly within its cell. Draw species from `SPECIES_MIX`, scale from `SCALE_RANGE`, and rotation from U(0, 2π).
  - `y` comes from bilinear sampling of the 30 m heightmap.
  - The stage seed is `20241021`.

- [ ] **Step 4: Run the tests** → 5 passed.

- [ ] **Step 5: Run the stage.** `uv run --project pipeline python -m floodtrace_pipeline vegetation` → prints counts per species. Expected: `trees.f32` < 25 MB.

- [ ] **Step 6: Commit.** `git commit -m "feat(pipeline): vegetation stage — seeded tree scatter from WorldCover, tiled"`

---

### Task 9: Visual-check harness

**Files:**
- Create: `docs/visual-checks/views.json`, `scripts/visual-check/reference.mjs`, `scripts/visual-check/capture.mjs`, `scripts/visual-check/compare.mjs`, `scripts/visual-check/stub.html`, `src/devtools/visualCheck.ts`, `src/devtools/visualCheck.test.ts`
- Modify: `package.json` (scripts `visual:reference`, `visual:capture`, `visual:compare`, `visual:selftest`)

**Interfaces:**
- Produces (TS):

```ts
export interface FrameMetrics {
  fpsAvg: number; fpsP5: number; frameMsP95: number;
  drawCalls: number; triangles: number; instances: number;
}
export interface VisualCheckApi {
  ready: Promise<void>;
  views(): string[];
  setView(name: string): Promise<void>;
  idle(): Promise<void>;                 // all pending loads done and 30 frames rendered since last change
  measure(ms: number): Promise<FrameMetrics>;
}
export function summarizeFrameTimes(frameMs: number[]): Pick<FrameMetrics, 'fpsAvg' | 'fpsP5' | 'frameMsP95'>;
export function installVisualCheck(api: VisualCheckApi): void;   // sets window.__visualCheck
```

- Produces (CLI):
  - `npm.cmd run visual:reference` writes `docs/visual-checks/reference/<view>.png`;
  - `npm.cmd run visual:capture -- --page spike|app|stub --out <dir> [--viewport 1560x800] [--metrics-only]` writes `<dir>/<view>.png` and `<dir>/metrics-<WxH>.json`;
  - `npm.cmd run visual:compare -- --out <dir>` writes `<dir>/<view>-compare.png` (reference left, FloodTrace right, each 1200 px wide);
  - pages are served at `--page spike` → `/spike/index.html?capture=1`, `--page app` → `/?capture=1`, and `--page stub` → `/scripts/visual-check/stub.html?capture=1`.

- [ ] **Step 1: Write `views.json`.**

```json
{
  "videoPath": "D:/downloads/I9C5fnlHLSd31oxb.mp4",
  "mapCrop": { "x": 0, "y": 82, "width": 2838, "height": 1456 },
  "outputWidth": 1560,
  "views": [
    { "name": "overview", "referenceTime": "00:00:00.500" },
    { "name": "oblique", "referenceTime": "00:00:54.000" },
    { "name": "close", "referenceTime": "00:01:30.000" }
  ]
}
```

- [ ] **Step 2: Write the failing test** `src/devtools/visualCheck.test.ts`

```ts
import { describe, expect, it } from 'vitest';
import { summarizeFrameTimes } from './visualCheck';

describe('summarizeFrameTimes', () => {
  it('reports average fps and the 95th-percentile frame time', () => {
    const frames = [...Array(95).fill(1000 / 60), ...Array(5).fill(50)];
    const s = summarizeFrameTimes(frames);
    expect(s.frameMsP95).toBeCloseTo(1000 / 60, 6);
    expect(s.fpsP5).toBeCloseTo(60, 6);
    expect(s.fpsAvg).toBeCloseTo(1000 / ((95 * 1000 / 60 + 250) / 100), 6);
  });
  it('treats the slowest frame as P95 when fewer than 20 frames exist', () => {
    expect(summarizeFrameTimes([10, 20, 30]).frameMsP95).toBe(30);
  });
});
```

  P95 uses the nearest rank: sort ascending and take index `ceil(0.95·n) − 1`.

- [ ] **Step 3: Run** → FAIL. **Step 4: Implement** `visualCheck.ts` (with `declare global { interface Window { __visualCheck?: VisualCheckApi } }`) → PASS.

- [ ] **Step 5: Implement the scripts.**
  - **`reference.mjs`:** runs `ffmpeg -ss <t> -i <video> -frames:v 1 -vf crop=W:H:X:Y,scale=1560:-1`.
  - **`capture.mjs`:**
    - starts Vite with `createServer({ server: { port: 5179, strictPort: true } })`;
    - launches Chromium **headed** (`headless: false`, `args: ['--ignore-gpu-blocklist']`) so the real GPU renders, with `deviceScaleFactor: 1`;
    - awaits `window.__visualCheck.ready`;
    - for each view: `setView` → `idle` → canvas screenshot → `measure(5000)`;
    - writes the metrics JSON;
    - `--metrics-only` skips screenshots.
  - **`compare.mjs`:** runs ffmpeg `hstack` of `reference/<view>.png` and `<out>/<view>.png`, both scaled to 1200 px wide.
  - **`stub.html`:** a 2D-canvas page that implements `VisualCheckApi` for the three views, used by `visual:selftest` to capture it into a temp dir.

- [ ] **Step 6: Verify.**
  - `npm.cmd run visual:reference` → 3 PNGs exist.
  - `npm.cmd run visual:selftest` → 3 PNGs plus `metrics-1560x800.json` in the temp dir, then exits 0.
  - `npm.cmd test` passes.
  - A Chromium window opens briefly on the desktop. That's expected.

- [ ] **Step 7: Commit.** Include the reference PNGs: `git commit -m "feat(devtools): visual-check harness — reference frames, headed capture, compare"`

---

### Task 10: Spike foundation — terrain, light, camera, check API

**Files:**
- Create: `spike/index.html`, `spike/main.ts`, `spike/data.ts`, `spike/terrain.ts`, `spike/atmosphere.ts`, `spike/camera.ts`, `spike/heroes.ts`, `spike/hud.ts`, `spike/data.test.ts`, `spike/camera.test.ts`
- Create: `src/geo/heightSampler.ts`, `src/geo/view.ts`, `src/geo/heightSampler.test.ts`, `src/geo/view.test.ts`

**Interfaces:**
- Consumes:
  - `GridInfo`, `parseGrid`, `lngLatToScene` and `sceneToLngLat` (Task 2);
  - `installVisualCheck`, `VisualCheckApi` and `summarizeFrameTimes` (Task 9);
  - assets at `/data/...` (Vite serves `public/`).
- Produces:
  - `createHeightSampler(grid: GridInfo, heights: Float32Array): (x: number, z: number) => number`: bilinear over cell centres, clamped to the edge cells;
  - `interface ViewSpec { target: LngLat; distance: number; pitchDeg: number; bearingDeg: number }`: pitch 0 = straight down, 90 = horizon; bearing = the compass direction the camera faces;
  - `viewToCamera(view: ViewSpec, targetY: number): { position: [number, number, number]; target: [number, number, number] }`;
  - `cameraToView(position, target): ViewSpec`;
  - `loadOptional<T>(url: string, read: (r: Response) => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }>`;
  - `clampAboveTerrain(position: [number, number, number], sample: (x: number, z: number) => number, clearanceM = 10): [number, number, number]`;
  - `VIEWS: Record<'overview' | 'oblique' | 'close', ViewSpec>`.

- [ ] **Step 1: Write the failing tests.**

```ts
// src/geo/view.test.ts
import { describe, expect, it } from 'vitest';
import { ORIGIN_LNGLAT } from './bounds';
import { cameraToView, viewToCamera } from './view';

describe('viewToCamera', () => {
  it('puts a north-facing horizon camera south of the target', () => {
    const { position } = viewToCamera({ target: ORIGIN_LNGLAT, distance: 100, pitchDeg: 90, bearingDeg: 0 }, 0);
    expect(position[0]).toBeCloseTo(0, 6); expect(position[1]).toBeCloseTo(0, 6); expect(position[2]).toBeCloseTo(100, 6);
  });
  it('puts an east-facing camera west of the target and lifts it by cos(pitch)', () => {
    const { position } = viewToCamera({ target: ORIGIN_LNGLAT, distance: 100, pitchDeg: 60, bearingDeg: 90 }, 10);
    expect(position[0]).toBeCloseTo(-100 * Math.sin(Math.PI / 3), 6);
    expect(position[1]).toBeCloseTo(10 + 50, 6);
    expect(position[2]).toBeCloseTo(0, 6);
  });
  it('round-trips through cameraToView', () => {
    const v = { target: [120.29, 14.84] as [number, number], distance: 2500, pitchDeg: 62, bearingDeg: 45 };
    const c = viewToCamera(v, 20);
    const back = cameraToView(c.position, c.target);
    expect(back.distance).toBeCloseTo(2500, 6); expect(back.pitchDeg).toBeCloseTo(62, 6); expect(back.bearingDeg).toBeCloseTo(45, 6);
    expect(back.target[0]).toBeCloseTo(120.29, 9); expect(back.target[1]).toBeCloseTo(14.84, 9);
  });
});

// src/geo/heightSampler.test.ts
// grid: { crs: 'EPSG:32651', cellSize: 30, width: 2, height: 2, west: 0, north: 60, originE: 30, originN: 30 }
//   → cell centres at x = -15, 15 and z = -15, 15; heights row-major (row 0 = north): [0, 10, 20, 30]
// expect sample(0, 0) toBeCloseTo 15; sample(-15, -15) === 0; sample(-1000, -1000) === 0; sample(1000, 1000) === 30

// spike/camera.test.ts
// expect(clampAboveTerrain([0, 5, 0], () => 20)).toEqual([0, 30, 0]);
// expect(clampAboveTerrain([0, 500, 0], () => 20)).toEqual([0, 500, 0]);

// spike/data.test.ts — stub globalThis.fetch with vi.stubGlobal
// a 404 Response → { ok: false, error: '404 /data/missing.bin' }
// a 200 Response → { ok: true, value } from the read callback
```

- [ ] **Step 2: Run** `npm.cmd test` → FAIL. **Step 3: Implement** the four helpers → PASS.

- [ ] **Step 4: Build the spike page.**
  - **Data:** loads grid, `height.f32`, `landcover.u8` and `sea.u8`.
  - **Missing layers:** the HUD lists each missing optional layer in red and keeps rendering.
  - **Renderer:** `WebGLRenderer({ antialias: false, powerPreference: 'high-performance' })`, `outputColorSpace = SRGBColorSpace`, `toneMapping = NoToneMapping`, `shadowMap.enabled = true` with `PCFSoftShadowMap`, pixel ratio 1.
  - **Camera:** `PerspectiveCamera(40, w/h, near, 120000)`. Each frame, `near = clamp(0.05 × height above ground, 0.5, 50)`.
  - **Controls:** `MapControls` from `three/examples/jsm/controls/MapControls.js`, with `maxPolarAngle` 80° and `clampAboveTerrain` applied every frame.
  - **Terrain:**
    - one mesh with vertices at cell centres;
    - `MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 })`, `receiveShadow`;
    - CPU vertex colours = class colour × slope/elevation tint × baked soft hillshade `0.55 + 0.45 × max(0, n·sunDir)`;
    - `onBeforeCompile` adds world-space value noise (8 m and 40 m octaves, ±8% brightness).
  - **Terrain palette:** sampled from the reference on 2026-10-18 and adapted.
    - WorldCover classes:

| Class | 10 | 20 | 30 | 40 | 50 | 60 | 80 | 90 | 95 | other |
|---|---|---|---|---|---|---|---|---|---|---|
| Colour | `#4f4a30` | `#6a6351` | `#9a8a68` | `#8f875c` | `#a39a88` | `#b9a37f` | `#5d6e6c` | `#6f7154` | `#44472c` | `#8a7d5e` |

    - **Slope tint:** toward `#8b7a56`, from 25° (none) to 40° (full).
    - **Elevation tint:** toward `#a49270` at 20% above 300 m.
  - **Atmosphere:**
    - sun azimuth 250°, elevation 32°, colour `#fff1dc`, intensity 2.0;
    - hemisphere sky `#cfd6d8`, ground `#5c5240`, intensity 0.8;
    - background `#b2b8b8`;
    - height fog with colour `#b2b8b8`, density `1.1e-4`/m, height falloff `0.0015`/m above y = 0, injected with `onBeforeCompile` into the fog chunks.
  - **Hero views (starting values):** the implementer tunes them and records the final values in the ADR.
    - `overview` (origin, 9000 m, pitch 62, bearing 45);
    - `oblique` (origin, 2800 m, pitch 60, bearing 70);
    - `close` (origin, 320 m, pitch 58, bearing 30).
  - **Composition targets:**
    - `overview` frames the city and bay with hills behind and the horizon haze in the top ~20%;
    - `oblique` follows a river through town;
    - `close` shows individual trees and houses at a ~100 m scale bar.
  - **HUD:** fps, draw calls, triangles, instances, the current `cameraToView` readout, and toggles for each layer, post-processing, AO and fog. It's hidden when `?capture=1` is set.
  - **Visual check:** `installVisualCheck` exposes the three views.

- [ ] **Step 5: Verify.**
  - `npm.cmd run build` passes.
  - `npm.cmd run visual:capture -- --page spike --out docs/visual-checks/m0/foundation` writes 3 non-blank terrain-only PNGs. Read them to confirm.

- [ ] **Step 6: Commit.** `git commit -m "feat(spike): terrain, atmosphere, camera rig and visual-check API"`

---

### Task 11: Spike content — buildings, trees, roads, sea, flood plane, basin overlay

**Files:**
- Create: `spike/buildings.ts`, `spike/vegetation.ts`, `spike/roads.ts`, `spike/water.ts`, `spike/overlays.ts`, `spike/vegetation.test.ts`
- Modify: `spike/main.ts`, `spike/hud.ts`

**Interfaces:**
- Consumes:
  - `public/data/buildings/index.json` + GLBs (Task 7);
  - `vegetation/trees.f32` + `index.json` (Task 8);
  - `osm/roads.geojson` (Task 5);
  - `hydro/streams.geojson` (Task 4) and `hydro/basins.json` (Task 6);
  - `createHeightSampler` and `lngLatToScene`.
- Produces:
  - `visibleCountForDistance(total: number, distanceM: number): number` = `total` within 2500 m, `floor(total·0.5)` within 5000 m, `floor(total·0.2)` beyond;
  - `createSpeciesGeometries(): Record<0 | 1 | 2, BufferGeometry>`, which builds procedural low-poly models in code (no external assets):
    - broadleaf ≤ 40 triangles;
    - palm ≤ 60;
    - shrub ≤ 20;
  - `buildVegetation(...)`: one `InstancedMesh` per tile per species with a computed bounding sphere. `update(camera)` sets each mesh's `count` from `visibleCountForDistance` and returns the visible total.

- [ ] **Step 1: Write the failing test** `spike/vegetation.test.ts`.
  - `visibleCountForDistance(1000, 1000) === 1000`, `(1000, 4000) === 500`, `(1000, 9000) === 200`.
  - Each species geometry's triangle count is within the budget above.

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** → PASS.

- [ ] **Step 4: Add the content layers.**
  - **Buildings:**
    - `GLTFLoader` per tile;
    - `MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9 })`;
    - `onBeforeCompile` picks a roof colour (`#8e5a44`, `#7d8286` or `#9b6a55`, by a hash of the vertex colour) where the world normal's y is > 0.7;
    - cast and receive shadows.
  - **Trees:**
    - colour from canopy vertex colours (`#656437` top to `#424327` bottom) and trunk `#5a4630`;
    - cast and receive shadows.
  - **Roads:** draped ribbons 0.3 m above the sampled terrain:
    - widths major 10 m, minor 7 m, local 5 m;
    - colour `#8f8270`;
    - one merged mesh.
  - **Sea:** a plane at y = 0 whose colour runs from shallow `#6f8f86` to deep `#3e5a66` by depth, read from a heights `DataTexture`, with fresnel and animated normal noise.
  - **Flood plane:** a flat plane on a HUD slider from 0 to 15 m, colour `#8a7350`, opacity 0.85.
  - **Overlay toggle:** stream lines (`#2f6f9f`, 2 m above ground) plus basin outlet markers labelled from `basins.json`.

- [ ] **Step 5: Verify.**
  - `npm.cmd run build` passes.
  - Capture to `docs/visual-checks/m0/content`. All layers are visible in the three PNGs (read them). The HUD instance count is > 0 at `close`.

- [ ] **Step 6: Commit.** `git commit -m "feat(spike): buildings, instanced vegetation, roads, sea, flood plane, basin overlay"`

---

### Task 12: Look development, budget check, ADR 0001

**Files:**
- Create: `spike/post.ts`, `spike/tuning.ts`, `spike/tuning.test.ts`, `docs/visual-checks/m0/iterations.md`, `docs/decisions/0001-visual-spike.md`
- Modify: `spike/main.ts`, `spike/atmosphere.ts`, `spike/terrain.ts`, `spike/heroes.ts` (tuning only)

**Interfaces:**
- Produces:
  - `aoRadiusForDistance(d: number): number` = `clamp(0.01·d, 3, 60)`;
  - `shadowExtentForDistance(d: number): number` = `clamp(1.2·d, 400, 8000)`;
  - `createPost(renderer, scene, camera)`:
    - postprocessing `EffectComposer` with `frameBufferType: HalfFloatType`;
    - `RenderPass`, then n8ao's postprocessing pass (`N8AOPostPass`; check `node_modules/n8ao/README.md` for the v2 API) with `aoRadius` from `aoRadiusForDistance`, `distanceFalloff` 1, `intensity` 3, quality `"Medium"`, then one `EffectPass` with:
      - `ToneMappingEffect({ mode: ToneMappingMode.AGX })`;
      - `BrightnessContrastEffect({ contrast: 0.05 })`;
      - `HueSaturationEffect({ saturation: -0.12 })`;
      - `VignetteEffect({ darkness: 0.35, offset: 0.3 })`;
      - `SMAAEffect()`.
  - These values are starting points.

- [ ] **Step 1: Write the failing test** `spike/tuning.test.ts`.
  - `aoRadiusForDistance(300) === 3`, `(2000) === 20`, `(9000) === 60`.
  - `shadowExtentForDistance(100) === 400`, `(2000) === 2400`, `(9000) === 8000`.

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** `tuning.ts` and `post.ts`, and wire the shadow camera to `shadowExtentForDistance` (map size 4096) → PASS.

- [ ] **Step 4: Iterate on the look, up to 8 rounds.** Each round:
  1. `npm.cmd run visual:capture -- --page spike --out docs/visual-checks/m0`, then `npm.cmd run visual:compare -- --out docs/visual-checks/m0`.
  2. Read the three `*-compare.png` files.
  3. Change one or two of: palette, sun, fog, AO, grade, tree density/scale, or hero framing.
  4. Append a row to `iterations.md`: `| round | change | overview fps | close fps | what improved / what still differs |`.

  Stop early after two consecutive rounds with no visible improvement.

  **Reference palette for matching** (dominant colours of the reference map area):
  - haze `#b2b8b8`;
  - sunlit slopes `#bcab8d` / `#938570`;
  - olive mid `#6a6351`;
  - forest floor `#524936`;
  - deep shadow `#282417`;
  - canopy `#656437` / `#424327`;
  - close ground `#af986f`.

- [ ] **Step 5: Check the budget.** Run `npm.cmd run visual:capture -- --page spike --out docs/visual-checks/m0 --viewport 1920x1080 --metrics-only`. Compare `metrics-1920x1080.json` against the spec budget: 60 fps target, 30 fps floor (`fpsP5`), < 300 draw calls, ≤ ~150k visible tree instances.

- [ ] **Step 6: Write `docs/decisions/0001-visual-spike.md`** with these sections:
  - **Status:** `Proposed — awaiting the user's visual sign-off`.
  - **Context.**
  - **What was built.**
  - **Evidence:**
    - a table per view linking `reference/<view>.png`, `m0/<view>.png` and `m0/<view>-compare.png`;
    - a metrics table from `metrics-1920x1080.json`;
    - OSM coverage summary and gap tiles from `pipeline/reports/osm-coverage.json`;
    - a basin table from `public/data/hydro/basins.json`;
    - final hero `ViewSpec` values;
    - final bounds.
  - **What worked / what didn't:** from `iterations.md`, including whether road ribbons, 2× terrain upsampling and height fog earned their cost.
  - **Exit criteria:** a checklist.
    - Style match is left unchecked for the user.
    - Performance, OSM coverage and basin set are checked or unchecked from the evidence.
  - **Proposed decision.**
  - **Consequences for Plans 3–6.**

- [ ] **Step 7: Verify.** `npm.cmd test`, `npm.cmd run build` and `uv run --project pipeline pytest pipeline/tests -q` all pass.

- [ ] **Step 8: Commit.** `git add spike docs && git commit -m "docs: visual spike look development, metrics, and ADR 0001 (proposed)"`
