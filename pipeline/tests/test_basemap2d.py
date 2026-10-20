import numpy as np

from floodtrace_pipeline.basemap2d import contour_lines, grid_corners_lnglat, hillshade
from floodtrace_pipeline.grid import Grid


def test_hillshade_flat_surface():
    out = hillshade(np.full((5, 5), 100.0), 30.0)
    assert np.allclose(out, 180, atol=1)


def test_hillshade_brighter_facing_sun():
    flat = hillshade(np.full((5, 5), 100.0), 1.0)
    east_south = np.add.outer(np.arange(5, dtype=float), np.arange(5, dtype=float))
    west_north = -east_south
    assert hillshade(east_south, 1.0, 315, 45).mean() != flat.mean()
    assert hillshade(east_south, 1.0, 315, 45).mean() > hillshade(west_north, 1.0, 315, 45).mean()


def test_contours_on_cone():
    y, x = np.mgrid[-75:76, -75:76]
    height = 100 - np.hypot(x, y)
    grid = Grid("EPSG:32651", 0, height.shape[0], 1, height.shape[1], height.shape[0], 0, 0)
    lines = contour_lines(height, grid, interval_m=20, index_every=5)
    levels = {item["properties"]["elev"] for item in lines}
    assert {40, 60, 80}.issubset(levels)
    level40 = next(item for item in lines if item["properties"]["elev"] == 40)
    assert level40["geometry"]["coordinates"][0] == level40["geometry"]["coordinates"][-1]
    assert all(item["properties"]["index"] is (item["properties"]["elev"] % 100 == 0) for item in lines if item["properties"]["elev"] in levels)


def test_corners_order():
    corners = grid_corners_lnglat(Grid("EPSG:32651", 200000, 1_650_000, 30, 2, 2, 200000, 1_649_940))
    assert len(corners) == 4
    assert corners[0][0] < corners[1][0]
    assert corners[0][1] > corners[3][1]
