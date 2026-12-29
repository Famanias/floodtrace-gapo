import numpy as np
import pytest
import shapely

from floodtrace_pipeline.river_walls import edge_distances, joined, openings, split_runs


def test_edge_distances_finds_the_waters_edge_from_inside_and_from_the_bank():
    middle = np.array([[0.0, 0.0], [10.0, 0.0]])
    north = np.array([[0.0, 1.0], [0.0, 1.0]])
    # Water from y = -20 to 12.3, then from y = 5 on, which is a mapped middle that lies on the south bank.
    assert np.allclose(edge_distances(lambda p: np.minimum(12.3 - p[:, 1], p[:, 1] + 20), middle, north), 12.3)
    assert np.allclose(edge_distances(lambda p: np.minimum(12.3 - p[:, 1], p[:, 1] - 5), middle, north), 12.3)
    assert np.isnan(edge_distances(lambda p: np.full(len(p), -1.0), middle, north)).all()


def test_split_runs_drops_short_ones():
    assert split_runs(np.array([1, 1, 0, 1, 1, 1], bool), 3) == [slice(3, 6)]


def test_joined_follows_the_longer_branch_whichever_way_pieces_are_drawn():
    lines = [shapely.LineString(p) for p in ([[10, 0], [0, 0]], [[10, 0], [10, 3]], [[10, 0], [40, 0]])]
    assert joined(lines, np.array([0.0, 0.0])).tolist() == [[0, 0], [10, 0], [40, 0]]


def test_openings_follow_a_slanting_road_to_the_top_of_the_wall():
    edge = np.column_stack((np.arange(0.0, 101.0, 2.0), np.zeros(51)))
    normal, back = np.tile([0.0, 1.0], (51, 1)), np.full(51, 5.0)
    slanting = shapely.LineString([[40, -10], [65, 15]]).buffer(3, cap_style="flat")
    beside = shapely.LineString([[0, 9], [100, 9]]).buffer(3, cap_style="flat")
    [(a, b)] = openings(edge, normal, back, shapely.STRtree([slanting, beside]))
    # Over the edge the road's middle is at x = 50, but over the top of the wall it is at x = 55.
    assert 2 * a < 55 - 4.2 and 2 * b > 55 + 4.2
    assert (a + b) == pytest.approx(55, abs=0.3)
