import json
import numpy as np
import shapely
from floodtrace_pipeline.grid import Grid
from floodtrace_pipeline.vegetation import blocked, scatter, write_tiles


def grid10(n=100):
    return Grid("EPSG:32651", 0, n * 10, 10.0, n, n, 0.0, n * 10)


def test_scatter_is_deterministic():
    g = grid10(20); lc = np.full((20, 20), 10, np.uint8); h = np.zeros_like(lc, dtype=np.float32)
    assert np.array_equal(scatter(lc, g, h, None, 4), scatter(lc, g, h, None, 4))


def test_scatter_density_matches_expectation():
    g = grid10(100); lc = np.full((100, 100), 10, np.uint8)
    assert abs(len(scatter(lc, g, np.zeros_like(lc, dtype=np.float32), None, 2024)) - 2500) <= 125


def test_scatter_excludes_masked_cells_and_sea():
    g = grid10(10); lc = np.full((10, 10), 10, np.uint8); ex = np.zeros((10, 10), bool); ex[2, 3] = True
    out = scatter(lc, g, np.zeros_like(lc, dtype=np.float32), ex, 2)
    assert not np.any((out[:, 0] >= 30) & (out[:, 0] < 40) & (out[:, 2] >= 20) & (out[:, 2] < 30))


def test_shrubland_is_all_shrub():
    g = grid10(30); lc = np.full((30, 30), 20, np.uint8)
    out = scatter(lc, g, np.zeros_like(lc, dtype=np.float32), None, 1)
    assert np.all(out[:, 5] == 2)


def test_tiles_are_contiguous_and_shuffled(tmp_path):
    g = grid10(100); lc = np.full((100, 100), 10, np.uint8)
    out = scatter(lc, g, np.zeros_like(lc, dtype=np.float32), None, 3)
    write_tiles(out, tmp_path, seed=8)
    idx = json.loads((tmp_path / "vegetation" / "index.json").read_text())
    assert [(r["start"], r["count"]) for r in idx] and sum(r["count"] for r in idx) == len(out)
    assert all(a["start"] + a["count"] == b["start"] for a, b in zip(idx, idx[1:]))
    tile = idx[0]; data = np.fromfile(tmp_path / "vegetation" / "trees.f32", dtype=np.float32).reshape(-1, 6)[tile["start"]:tile["start"] + tile["count"]]
    if len(data) >= 1000:
        span = data[:, 0].max() - data[:, 0].min(); first = data[:max(1, len(data)//10), 0]
        assert first.max() - first.min() >= .8 * span


def test_blocked_uses_the_clear_distance_of_each_obstacle():
    g = grid10(10)
    trees = np.zeros((4, 6), dtype=np.float32)
    trees[:, 0] = [15, 20.5, 25, 60]; trees[:, 2] = 50  # north 50
    house = shapely.box(10, 45, 20, 55); road = shapely.LineString([(62, 0), (62, 100)])
    assert blocked(trees, [house], 1.0, g).tolist() == [True, True, False, False]
    assert blocked(trees, [house, road], np.array([1.0, 3.0]), g).tolist() == [True, True, False, True]
    assert not blocked(trees, [], 1.0, g).any()
