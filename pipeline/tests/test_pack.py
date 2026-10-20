import numpy as np
import pytest

from floodtrace_pipeline.pack import pack_hydro


def test_pack_channel_order_and_sea_encoding():
    hand = np.array([[0.0, 2.5]])
    basin = np.array([[1, -1]], np.int8)
    weight = np.array([[0.3, 0.0]])
    angle = np.array([[1.0, 0.5]])
    sea = np.array([[False, True]])

    out = pack_hydro(hand, basin, weight, angle, sea)

    assert out.dtype == np.float32
    assert out.shape == (1, 2, 4)
    assert out[0, 0].tolist() == pytest.approx([0.0, 1.0, 0.3, 1.0])
    assert out[0, 1].tolist() == [0.0, -2.0, 1.0, 0.0]


def test_pack_marks_undrained_cells_unfloodable():
    out = pack_hydro(
        np.array([[np.nan]]),
        np.array([[0]], np.int8),
        np.zeros((1, 1)),
        np.zeros((1, 1)),
        np.zeros((1, 1), bool),
    )

    assert out[0, 0, 0] == 999.0
