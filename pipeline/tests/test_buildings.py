import json

import geopandas as gpd
import numpy as np
from shapely.geometry import MultiPolygon, Polygon, box

from floodtrace_pipeline.building_heights import footprint_height
from floodtrace_pipeline.buildings import (
    NEIGHBOR_GUESS, OSM_HEIGHT, OSM_LEVELS, SATELLITE_ESTIMATE,
    building_height, clean_polygon, resolve_heights, write_footprints,
)
from floodtrace_pipeline.grid import Grid

NAN = float("nan")
GRID = Grid("EPSG:32651", 0.0, 1000.0, 30.0, 40, 40, 100.0, 500.0)


def _frame(geometries, **columns):
    count = len(geometries)
    data = {"osm_id": list(range(1, count + 1)), "kind": ["house"] * count, "levels": [NAN] * count, "height_m": [NAN] * count}
    return gpd.GeoDataFrame({**data, **columns}, geometry=geometries, crs="EPSG:32651")


def test_building_height_priority():
    assert building_height(3.0, 12.0, "house", 1, 20.0) == 12.0
    assert building_height(3.0, NAN, "house", 1, 20.0) == 9.0
    assert building_height(0.0, NAN, "house", 1, 20.0) == 20.0
    h = building_height(NAN, NAN, "house", 42)
    assert 5.0 * 0.85 <= h <= 5.0 * 1.15 and h == building_height(NAN, NAN, "house", 42)


def test_footprint_height_ignores_weak_or_missing_signal():
    heights, presence = np.full(50, 6.0), np.full(50, 0.8)
    assert footprint_height(heights, presence, 80.0) == 6.0
    assert np.isnan(footprint_height(heights, np.full(50, 0.1), 80.0))
    assert np.isnan(footprint_height(np.full(50, -99.0), np.full(50, -99.0), 80.0))
    # A 9 m2 hut cannot be as tall as the tower beside it.
    assert footprint_height(np.full(50, 40.0), presence, 9.0) < 10.0


def test_resolve_heights_labels_every_source():
    shapes = [box(x, 0, x + 10, 10) for x in range(0, 120, 20)]
    frame = _frame(shapes, height_m=[15.0] + [NAN] * 5, levels=[NAN, 2.0] + [NAN] * 4)
    heights, sources = resolve_heights(frame, {3: 7.0, 4: 7.0, 5: 7.0})
    assert sources.tolist() == [OSM_HEIGHT, OSM_LEVELS] + [SATELLITE_ESTIMATE] * 3 + [NEIGHBOR_GUESS]
    assert heights[:5].tolist() == [15.0, 6.0, 7.0, 7.0, 7.0]
    assert 6.2 <= heights[5] <= 7.8


def test_clean_polygon_drops_points_on_a_wall_and_winds_counterclockwise():
    clockwise = Polygon([(0, 0), (0, 10), (5, 10.01), (10, 10), (10, 0)])
    result = clean_polygon(clockwise)
    assert len(result.exterior.coords) == 5 and result.exterior.is_ccw


def test_write_footprints_round_trip(tmp_path):
    bowtie = Polygon([(0, 0), (10, 10), (10, 0), (0, 10)])
    ring = Polygon([(100, 500), (120, 500), (120, 520), (100, 520)], [[(105, 505), (115, 505), (115, 515), (105, 515)]])
    frame = _frame([ring, bowtie, MultiPolygon([box(0, 0, 5, 5), box(20, 0, 25, 5)])])
    meta = write_footprints(frame, tmp_path, "test", GRID, {1: 9.0})
    raw = (tmp_path / "test.bin").read_bytes()
    assert json.loads((tmp_path / "test.json").read_text()) == meta and len(raw) == meta["byteLength"]

    def column(name):
        c = meta["columns"][name]
        return np.frombuffer(raw, dtype="<" + c["type"], count=c["length"], offset=c["offset"])

    assert column("id").tolist() == [1, 2, 2, 3, 3]
    assert column("ringCount").tolist() == [2, 1, 1, 1, 1]
    assert column("heightCm")[0] == 900 and column("heightSource")[0] == SATELLITE_ESTIMATE
    points = column("points").reshape(-1, 2)
    assert len(points) == column("ringLength").sum()
    assert points[:4, 0].min() == 0.0 and points[:4, 0].max() == 20.0
    assert points[:4, 1].min() == -20.0 and points[:4, 1].max() == 0.0
    assert all(c["offset"] % int(c["type"][1]) == 0 for c in meta["columns"].values())
