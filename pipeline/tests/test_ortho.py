from __future__ import annotations

import numpy as np
import pytest

from floodtrace_pipeline.ortho import (
    lonlat_to_tile_xy,
    reproject_mosaic_to_utm,
    tile_bounds_mercator,
    utm_bounds_to_lonlat_bbox,
)


def test_lonlat_to_tile_xy_olongapo_zoom14():
    x, y = lonlat_to_tile_xy(120.2865, 14.8386, 14)
    assert x == 13666
    assert y == 7509


def test_tile_bounds_mercator_orders_north_above_south():
    west, north, pixel = tile_bounds_mercator(13666, 7514, 13667, 7515, 14)
    assert west > 0
    assert north > 0
    assert pixel == pytest.approx(2 * 20037508.342789244 / (1 << 14) / 256.0)


def test_reproject_mosaic_preserves_solid_colour():
    x0, y0 = lonlat_to_tile_xy(120.26, 14.86, 13)
    x1, y1 = lonlat_to_tile_xy(120.31, 14.81, 13)
    mosaic = np.full(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256, 3), [42, 120, 88], dtype=np.uint8)
    src_w, src_n, src_px = tile_bounds_mercator(x0, y0, x1, y1, 13)
    warped = reproject_mosaic_to_utm(
        mosaic,
        src_w,
        src_n,
        src_px,
        "EPSG:32651",
        206500.0,
        1640500.0,
        209500.0,
        1643500.0,
        32,
        32,
    )
    assert warped.shape == (32, 32, 3)
    assert warped.dtype == np.uint8
    assert np.all(warped[4:-4, 4:-4] == np.array([42, 120, 88], dtype=np.uint8))


def test_utm_bounds_to_lonlat_bbox_wraps_olongapo():
    min_lon, min_lat, max_lon, max_lat = utm_bounds_to_lonlat_bbox(
        "EPSG:32651", 206000.0, 1640000.0, 210000.0, 1644000.0
    )
    assert 120.2 < min_lon < max_lon < 120.4
    assert 14.7 < min_lat < max_lat < 14.95
