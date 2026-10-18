import numpy as np
import pytest
from rasterio.transform import from_origin
from floodtrace_pipeline.basins import basin_index_raster, snap_pour_point, curve_number, contributing_area_km2
from floodtrace_pipeline.basins import _load_configured_pour_points

def test_basin_index_nested():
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

def test_configured_outlets_are_snapped_to_distinct_stream_cells():
    streams = np.zeros((20, 20), dtype=bool); streams[5, 5] = True; streams[14, 14] = True
    accum = np.zeros((20, 20), dtype=float); accum[5, 5] = 12; accum[14, 14] = 8
    profile = {"crs": "EPSG:4326", "transform": from_origin(0, 20, 1, 1)}
    cfg = {"basins": [
        {"id": "north", "name": "North", "outlet_lonlat": [5.5, 14.5]},
        {"id": "south", "name": "South", "outlet_lonlat": [14.5, 5.5]},
    ]}
    specs, points = _load_configured_pour_points(cfg, None, streams, accum, profile)
    assert points == [(5, 5), (14, 14)]
    assert specs[0]["outlet_lonlat_resolved"] != specs[1]["outlet_lonlat_resolved"]

def test_configured_outlets_reject_duplicate_stream_cells():
    streams = np.zeros((20, 20), dtype=bool); streams[5, 5] = True
    accum = np.zeros((20, 20), dtype=float); accum[5, 5] = 12
    profile = {"crs": "EPSG:4326", "transform": from_origin(0, 20, 1, 1)}
    cfg = {"basins": [
        {"id": "north", "name": "North", "outlet_lonlat": [5.5, 14.5]},
        {"id": "duplicate", "name": "Duplicate", "outlet_lonlat": [5.5, 14.5]},
    ]}
    with pytest.raises(RuntimeError, match="duplicate pour point"):
        _load_configured_pour_points(cfg, None, streams, accum, profile)
