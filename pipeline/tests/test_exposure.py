import numpy as np

from floodtrace_pipeline.exposure import count_points


def test_points_are_counted_per_cell_and_strays_are_dropped():
    counts = count_points(np.array([0, 0, 1, -1, 5]), np.array([1, 1, 0, 0, 0]), (2, 2))
    assert counts.tolist() == [[0, 2], [1, 0]]
