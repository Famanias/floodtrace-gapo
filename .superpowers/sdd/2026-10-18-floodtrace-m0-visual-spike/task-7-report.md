# Task 7 report — building extrusions and OSM coverage

Implemented the Milestone 0 buildings stage in the isolated FloodTrace worktree.

## Implementation

- Added `pipeline/floodtrace_pipeline/buildings.py` with deterministic height resolution, polygon repair and extrusion, terrain base elevation sampling, tile keys, tiled GLB export, and class-50 OSM coverage accounting.
- Registered the `buildings` CLI stage in `pipeline/floodtrace_pipeline/__main__.py`.
- Added the four focused building tests in `pipeline/tests/test_buildings.py`.
- Preserved the project source attribution for the OSM-derived building data (`© OpenStreetMap contributors, ODbL 1.0`).

## Runtime outputs

- `public/data/buildings/index.json` indexes 209 tile GLBs containing 58,089 input buildings and 773,372 triangles.
- Total GLB size is 17,524,352 bytes (under the 60 MB limit); each GLB contains indexed `POSITION` and `COLOR_0` attributes and no `NORMAL` attribute.
- `pipeline/reports/osm-coverage.json` reports class-50 built-up area, OSM footprint area, and 5 coverage gap tiles.
- The stage completed with `buildings: 209 tiles, 773372 triangles, 5 gap tiles`.

## Validation

- `uv run --project pipeline pytest pipeline/tests/test_buildings.py -q`: 4 passed
- `uv run --project pipeline pytest pipeline/tests -q`: 36 passed
- `npm.cmd test -- --run`: 4 files / 8 tests passed
- `npm.cmd run build`: passed
- `uv run --project pipeline python -m floodtrace_pipeline buildings`: completed successfully

## Concerns

Building footprints crossing a 1 km tile boundary are assigned to the tile containing their centroid, while coverage areas are clipped across tile boundaries. This keeps each building in one indexed GLB and avoids duplicate counts.
