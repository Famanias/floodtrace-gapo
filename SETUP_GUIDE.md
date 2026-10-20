# FloodTrace setup guide

FloodTrace is a Vite/React application with an offline Python data pipeline. The browser reads bundled files from `public/data`; it does not call the source APIs at runtime.

## Requirements

- Windows 11 or a comparable desktop environment
- Node.js 24+
- npm
- Python 3.12
- [`uv`](https://docs.astral.sh/uv/)
- FFmpeg only if you want to run visual-reference comparisons

This repository was developed on Windows where the working commands are `node.exe` and `npm.cmd`. If `node` or `npm` resolves to a broken shim, use those exact names.

Check the tools:

```powershell
node.exe --version
npm.cmd --version
py -3.12 --version
uv --version
ffmpeg -version
```

## Install dependencies

From the repository root:

```powershell
npm.cmd install
uv sync --project pipeline
```

The first `uv` command creates `pipeline/.venv`. Source downloads and intermediate geospatial files are stored in ignored directories:

- `pipeline/cache/` — downloaded DEM, OSM, Open-Meteo, and HDX inputs
- `pipeline/work/` — intermediate rasters and GeoPackages

## Start the app

Start the Vite development server:

```powershell
npm.cmd run dev
```

Open the URL printed by Vite, normally `http://localhost:5173`.

The current React shell is the production app entry point. The completed M0 visual spike is available separately at:

```text
http://localhost:5173/spike/index.html
```

## Run checks

Run the JavaScript tests:

```powershell
npm.cmd test
```

Build the application:

```powershell
npm.cmd run build
```

Run the Python pipeline tests:

```powershell
uv run --project pipeline pytest pipeline/tests -q
```

Check runtime dependency advisories:

```powershell
npm.cmd audit --omit=dev --audit-level=high
```

## Rebuild pipeline data

The checked-in `public/data` directory contains the terrain, buildings, vegetation, basin, hydro, tide, and replay assets needed by the current code. Rebuilding all data is optional and requires network access.

Run individual stages in this order:

```powershell
uv run --project pipeline python -m floodtrace_pipeline grid
uv run --project pipeline python -m floodtrace_pipeline terrain
uv run --project pipeline python -m floodtrace_pipeline drainage
uv run --project pipeline python -m floodtrace_pipeline osm
uv run --project pipeline python -m floodtrace_pipeline basins
uv run --project pipeline python -m floodtrace_pipeline buildings
uv run --project pipeline python -m floodtrace_pipeline vegetation
uv run --project pipeline python -m floodtrace_pipeline hydro-pack
uv run --project pipeline python -m floodtrace_pipeline barangays
uv run --project pipeline python -m floodtrace_pipeline overlays
uv run --project pipeline python -m floodtrace_pipeline basemap
uv run --project pipeline python -m floodtrace_pipeline event
```

Or run the complete sequence:

```powershell
uv run --project pipeline python -m floodtrace_pipeline all
```

The `barangays` stage downloads the Philippines administrative-boundary archive from OCHA HDX, which is a large download. It must produce exactly 17 Olongapo barangays. The `overlays` stage depends on that output and on the drainage rasters.

After the event and hydro assets exist, generate provisional rating-curve coefficients with:

```powershell
npm.cmd run calibrate
```

The calibration script expects:

```text
public/data/events/carina-2024.json
public/data/hydro/hydro.f32
public/data/hydro/tide-constants.json
public/data/hydro/barangay.u8
public/data/overlays/barangays.geojson
```

## Visual checks

Visual capture uses Playwright, a headed Chromium window, and port `5179`.

Install the Playwright browser once if needed:

```powershell
npx.cmd playwright install chromium
```

Run the harness self-test:

```powershell
npm.cmd run visual:selftest
```

Capture the M0/M1 spike:

```powershell
npm.cmd run visual:capture -- --page spike --out docs/visual-checks/m1 --viewport 1560x800
```

Compare the captured views with the reference frames:

```powershell
npm.cmd run visual:compare -- --out docs/visual-checks/m1
```

Reference extraction uses the video path in `docs/visual-checks/views.json`:

```text
D:/downloads/I9C5fnlHLSd31oxb.mp4
```

Change that path if the reference video is stored elsewhere. If port `5179` is already in use, stop the old Vite/visual-check process before retrying.

## Useful files

```text
src/                    React shell, data parsers, and hydrology engine
spike/                  M0 Three.js visual spike
pipeline/               Offline Python data pipeline
public/data/            Bundled runtime assets
docs/data/hydrology.md  Hydrology equations, sources, and limitations
pipeline/config.toml    Study area, source paths, basin, and event configuration
```

For a clean rebuild, remove `pipeline/cache` and `pipeline/work`, then rerun the pipeline stages. Those directories are ignored by Git and can be regenerated.
