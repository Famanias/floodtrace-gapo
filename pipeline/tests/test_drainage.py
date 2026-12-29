import math
from pathlib import Path

import numpy as np
import pytest
import rasterio
from rasterio.transform import from_origin

from floodtrace_pipeline.drainage import (
    coastal_outlets,
    condition_and_route,
    flow_direction_angle,
    tidal_weight,
    upstream_mask,
)


def test_whitebox_binary_is_real_when_available():
    from floodtrace_pipeline.drainage import _whitebox_tools

    try:
        wbt = _whitebox_tools()
    except (ImportError, OSError):
        pytest.skip("WhiteboxTools executable is unavailable")
    assert Path(wbt.exe_path, wbt.exe_name).is_file()


def write_tif(tmp_path, height):
    path = tmp_path / "height.tif"
    with rasterio.open(path, "w", driver="GTiff", width=height.shape[1], height=height.shape[0], count=1, dtype="float32", crs="EPSG:32651", transform=from_origin(500000, 500000, 30, 30), nodata=-9999) as dst:
        dst.write(np.asarray(height, dtype=np.float32), 1)
    return path


def test_d8_pointer_encoding_matches_whitebox(tmp_path):
    h = np.tile(100.0 - np.arange(20, dtype=float), (20, 1))
    r = condition_and_route(write_tif(tmp_path, h), tmp_path, stream_threshold_cells=5, breach_dist_cells=10)
    assert (r.pointer[5:15, 5:15] == 2).all()


def test_hand_in_v_valley(tmp_path):
    rows, cols = np.mgrid[0:30, 0:41]
    h = np.abs(cols - 20) * 1.0 + (29 - rows) * 0.05
    r = condition_and_route(write_tif(tmp_path, h), tmp_path, stream_threshold_cells=100, breach_dist_cells=10)
    assert r.hand[15, 20] == 0
    assert abs(r.hand[15, 25] - 5.0) < 0.3
    assert np.isfinite(r.hand).all()


def test_hand_undrained_land_is_finite(tmp_path):
    h = np.tile(100.0 - np.arange(12, dtype=float), (12, 1))
    r = condition_and_route(write_tif(tmp_path, h), tmp_path, stream_threshold_cells=100_000, breach_dist_cells=10)
    assert np.isfinite(r.hand).all()
    assert (r.hand >= 0).all()


def test_upstream_mask_collects_tributaries():
    p = np.array([[8, 8, 8], [8, 8, 8], [2, 0, 32]])
    assert upstream_mask(p, (2, 1)).all()
    assert upstream_mask(p, (0, 0)).sum() == 1


def test_coastal_outlets_ranked_by_area():
    p = np.array([[32, 8, 32, 8]])
    accum = np.array([[1, 50, 1, 80]], float)
    streams = np.array([[0, 1, 0, 1]], bool)
    sea = np.zeros((1, 4), bool)
    outs = coastal_outlets(p, accum, streams, sea, cell=30.0, top_n=5)
    assert [(o.col, round(o.area_km2, 4)) for o in outs] == [(3, 0.072), (1, 0.045)]


def test_tidal_weight_falloff():
    sea = np.zeros((2, 5), bool)
    sea[:, 0] = True
    h = np.ones((2, 5))
    h[0, 2] = 10.0
    w = tidal_weight(sea, h, cell=30.0, reach_m=90.0, max_elev_m=6.0)
    assert np.allclose(w[1], [1.0, 2 / 3, 1 / 3, 0.0, 0.0])
    assert w[0, 2] == 0.0


def test_flow_direction_angle():
    a = flow_direction_angle(np.array([[2, 128, 8, 0]]))
    assert np.allclose(a, [[0.0, math.pi / 2, -math.pi / 2, 0.0]])


def test_pointer_and_accumulation_survive_the_published_angle():
    from floodtrace_pipeline.drainage import accumulate, flow_direction_angle, pointer_from_flow_angle
    pointer = np.array([[2, 4, 8], [2, 2, 8], [1, 128, 0]], dtype=np.uint8)
    sea = np.zeros((3, 3), bool); sea[2, 2] = True
    restored = pointer_from_flow_angle(flow_direction_angle(pointer), sea)
    assert restored.tolist() == pointer.tolist()
    accum = accumulate(restored, sea)
    assert accum[2, 2] == 0
    assert accum[1, 2] == 8
