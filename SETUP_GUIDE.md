# FloodTrace setup guide

FloodTrace is a Vite and Three.js application with an offline Python data pipeline. The browser reads bundled files from `public/data`; it does not call the source APIs at runtime.

## Requirements

- Windows 11 or a comparable desktop environment
- [Bun](https://bun.sh/) 1.3 or newer. Node.js and npm are not needed.
- Python 3.12
- [`uv`](https://docs.astral.sh/uv/)
- FFmpeg only if you want to run visual-reference comparisons

Check the tools:

```powershell
bun --version
py -3.12 --version
uv --version
ffmpeg -version
```

## Install dependencies

From the repository root:

```powershell
bun install
uv sync --project pipeline
```

The first `uv` command creates `pipeline/.venv`. Source downloads and intermediate geospatial files are stored in ignored directories:

- `pipeline/cache/` — downloaded DEM, OSM, Open-Meteo, and HDX inputs
- `pipeline/work/` — intermediate rasters and GeoPackages

## Start the app

Start the Vite development server:

```powershell
bun run dev
```

Open the URL printed by Vite, normally `http://localhost:5173`. The landing page opens there, and the 3D city is at `/explore`.

Do not add `--host` unless you need it: it opens the server to everyone on your network. Vite before 8.3.7 has a critical security flaw there (CVE-2026-140097), so run `bun install` after pulling to get the fixed version.

## Run checks

Run the JavaScript tests:

```powershell
bun run test
```

Build the application:

```powershell
bun run build
```

Run the Python pipeline tests:

```powershell
uv run --project pipeline pytest pipeline/tests -q
```

Check runtime dependency advisories:

```powershell
bun audit --prod --audit-level=high
```

## Rebuild pipeline data

The checked-in `public/data` directory contains the data-complete M1 bundle: terrain, buildings, vegetation, basins, hydro rasters, the 17 Olongapo barangays, hazard overlays, labels, basemap assets, tide constants, six storms, and their calculated floods. The project uses no satellite photos: the ground is drawn by code in `src/city/ground.ts`. Rebuilding all data is optional and requires network access.

Run individual stages in this order:

```powershell
uv run --project pipeline python -m floodtrace_pipeline grid
uv run --project pipeline python -m floodtrace_pipeline terrain
uv run --project pipeline python -m floodtrace_pipeline drainage
uv run --project pipeline python -m floodtrace_pipeline osm
uv run --project pipeline python -m floodtrace_pipeline ground
uv run --project pipeline python -m floodtrace_pipeline river-walls
uv run --project pipeline python -m floodtrace_pipeline basins
uv run --project pipeline python -m floodtrace_pipeline building-heights
uv run --project pipeline python -m floodtrace_pipeline buildings
uv run --project pipeline python -m floodtrace_pipeline vegetation
uv run --project pipeline python -m floodtrace_pipeline hydro-pack
uv run --project pipeline python -m floodtrace_pipeline barangays
uv run --project pipeline python -m floodtrace_pipeline overlays
uv run --project pipeline python -m floodtrace_pipeline basemap
uv run --project pipeline python -m floodtrace_pipeline building-count
uv run --project pipeline python -m floodtrace_pipeline event
uv run --project pipeline python -m floodtrace_pipeline storms
```

The `event` stage also fits the tide cycles that `storms` needs. `storms` then writes the rain, wind and tide of every storm in `pipeline/storms.toml`, and replaces the Carina file from `event`.

After changing the ground, the rivers or a storm, calculate the floods that the 3D view plays:

```powershell
bun run simulate
```

It takes one to two minutes for each storm. Add a storm's id, such as `bun run simulate monsoon-2013`, to run only that one.

Or run the complete sequence:

```powershell
uv run --project pipeline python -m floodtrace_pipeline all
```

The `barangays` stage downloads the Philippines administrative-boundary archive from OCHA HDX, which is a large download. It must produce exactly 17 Olongapo barangays. The `overlays` stage depends on that output and on the drainage rasters. The generated files are:

```text
public/data/hydro/barangay.u8
public/data/overlays/barangays.geojson
public/data/overlays/hazard-zones.geojson
public/data/overlays/labels.json
public/data/basemap/hillshade.png
public/data/basemap/contours.geojson
public/data/basemap/corners.json
public/data/basemap/buildings.geojson
```

After the event and hydro assets exist, generate provisional rating-curve coefficients with:

```powershell
bun run calibrate
```

The calibration script expects the following files, which are included in the checked-in M1 bundle:

```text
public/data/events/carina-2024.json
public/data/hydro/hydro.f32
public/data/hydro/tide-constants.json
public/data/hydro/barangay.u8
public/data/overlays/barangays.geojson
```

It prints the calibrated `a` coefficient for each basin. The current provisional coefficients are already applied in `src/hydrology/basins.ts`.

## Visual checks

Visual capture uses Playwright, a headed Chromium window, and port `5179`.

Install the Playwright browser once if needed:

```powershell
bunx playwright install chromium
```

Run the harness self-test:

```powershell
bun run visual:selftest
```

Capture the city with a lightweight viewport:

```powershell
bun run visual:capture --out docs/visual-checks/m1 --viewport 800x410
```

The reference frames and side-by-side comparisons are not included in this repository because they show third-party video. If you have the reference video, set its path as described below, extract the frames, and then compare the captured views with them:

```powershell
bun run visual:reference
bun run visual:compare --out docs/visual-checks/m1
```

The `800x410` viewport keeps the reference aspect ratio while reducing GPU load. The original `1560x800` capture is available when a full-resolution pass is needed.

Reference extraction uses the video path in `docs/visual-checks/views.json`:

```text
D:/downloads/I9C5fnlHLSd31oxb.mp4
```

Change that path if the reference video is stored elsewhere. If port `5179` is already in use, stop the old Vite/visual-check process before retrying.

## Useful files

```text
explore.html            The 3D city's page, at /explore
public/index.html       The landing page at the root address, built from landing/
src/city/               The 3D city, its controls and the storm player
src/hydrology/          Flood calculations
src/data/, src/geo/     Data parsers and map coordinates
scripts/                Flood simulation, calibration and visual checks
pipeline/               Offline Python data pipeline
public/data/            Bundled runtime assets
docs/visual-checks/m1/ M1 low-load captures and metrics
docs/data/hydrology.md  Hydrology equations, sources, and limitations
pipeline/config.toml    Study area, source paths, basin, and event configuration
```

For a clean rebuild, remove `pipeline/cache` and `pipeline/work`, then rerun the pipeline stages. Those directories are ignored by Git and can be regenerated.
