# Task 5 report — OSM extracts

Implemented cached OSM extraction and normalization in `pipeline/floodtrace_pipeline/osm.py`.

- Added OSM layer tags, Overpass bbox extraction with the required User-Agent and cache folder.
- Added building, road, waterway, and place normalizers and six-decimal GeoJSON writing.
- Registered the `osm` pipeline stage, writing GeoPackage layers and public GeoJSON outputs.
- Added OSM attribution to `public/data/SOURCES.md`.
- Added four offline normalization/GeoJSON tests in `pipeline/tests/test_osm.py`.

Validation:
- `uv run --project pipeline pytest pipeline/tests/test_osm.py -q`: 4 passed
- `uv run --project pipeline pytest -q`: 26 passed
- `npm.cmd test -- --run`: 4 files / 8 tests passed
- `npm.cmd run build`: passed
- Live `uv run --project pipeline python -m floodtrace_pipeline osm` began Overpass requests and populated cache, but was interrupted after the requests exceeded the available run window; no output validation was completed.

## Follow-up fix

Hardened _first against pandas.NA and added a regression test for nullable place tags.

Validation: focused OSM 5 passed; all Python 27 passed; npm tests 8 passed; npm build passed. Live Overpass acceptance remains unverified because the prior extraction exceeded the available run window.

## Live stage acceptance

The cached Overpass stage completed successfully. pipeline/work/osm/buildings.gpkg contains 57,088 buildings. waterways.gpkg contains 199 features and includes Kalaklan River, Santa Rita River, and Mabayuan River. GeoJSON outputs were generated for places, roads, and waterways under public/data/osm/.
