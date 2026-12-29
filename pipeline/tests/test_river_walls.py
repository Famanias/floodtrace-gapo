import numpy as np
import shapely

from floodtrace_pipeline.river_walls import crossings, edge_distances, joined, split_runs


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


def test_crossings_give_the_length_under_a_deck():
    edge = np.array([[0.0, 0.0], [100.0, 0.0]])
    decks = [shapely.LineString([[50, -20], [50, 20]]), shapely.LineString([[50, 5], [60, 5]])]
    [(x, y, reach)] = crossings(edge, decks, np.array([3.0, 3.0]))
    assert (x, y, reach) == (50, 0, 3.5)
