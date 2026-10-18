import numpy as np
from floodtrace_pipeline.basins import basin_index_raster, snap_pour_point, curve_number, contributing_area_km2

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
