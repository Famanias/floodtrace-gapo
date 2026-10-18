import numpy as np
from shapely.geometry import Polygon

from floodtrace_pipeline.buildings import building_height, extrude, tile_key


def test_building_height_priority():
    assert building_height(3.0, 12.0, "house", 1) == 12.0
    assert building_height(3.0, float("nan"), "house", 1) == 9.0
    h = building_height(float("nan"), float("nan"), "house", 42)
    assert 5.0 * 0.85 <= h <= 5.0 * 1.15 and h == building_height(float("nan"), float("nan"), "house", 42)


def test_extrude_unit_square_scene_axes():
    m = extrude(Polygon([(0, 0), (10, 0), (10, 10), (0, 10)]), base_y=5.0, height=3.0)
    v = np.round(m.vertices, 6)
    assert set(v[:, 0]) == {0.0, 10.0} and set(v[:, 1]) == {5.0, 8.0} and set(v[:, 2]) == {0.0, -10.0}


def test_extrude_handles_invalid_and_holes():
    bowtie = Polygon([(0, 0), (10, 10), (10, 0), (0, 10)])
    assert len(extrude(bowtie, 0.0, 3.0).faces) > 0
    ring = Polygon([(0, 0), (20, 0), (20, 20), (0, 20)], [[(5, 5), (15, 5), (15, 15), (5, 15)]])
    assert len(extrude(ring, 0.0, 3.0).vertices) > 8


def test_tile_key():
    assert tile_key(999.0, -1.0) == (0, -1) and tile_key(-0.5, 1500.0) == (-1, 1)
