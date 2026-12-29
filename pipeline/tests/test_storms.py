from datetime import datetime, timedelta

import pytest

from floodtrace_pipeline.storms import PHT, fit_totals, sharpen, tide_at


def test_sharpen_keeps_the_total_and_raises_the_peak():
    rain = sharpen([1.0, 2.0, 5.0], 1.4)
    assert sum(rain) == pytest.approx(8.0)
    assert rain[2] > 5.0


def test_short_windows_hold_inside_a_longer_total():
    start = datetime(2024, 7, 24, tzinfo=PHT)
    times = [start + timedelta(hours=h) for h in range(5)]
    rain, scale = fit_totals(times, [1, 1, 2, 1, 1], [
        {"from": "2024-07-24T00:00", "to": "2024-07-24T04:00", "mm": 40},
        {"from": "2024-07-24T02:00", "to": "2024-07-24T03:00", "mm": 10},
    ])
    assert rain == pytest.approx([10, 10, 10, 10, 10])
    assert scale == pytest.approx(10)


def test_impossible_totals_are_rejected():
    start = datetime(2024, 7, 24, tzinfo=PHT)
    times = [start + timedelta(hours=h) for h in range(2)]
    with pytest.raises(ValueError, match="cannot reach"):
        fit_totals(times, [1, 1], [
            {"from": "2024-07-24T00:00", "to": "2024-07-24T01:00", "mm": 9},
            {"from": "2024-07-24T00:00", "to": "2024-07-24T02:00", "mm": 5},
        ])


def test_tide_repeats_with_its_constituent():
    constants = {"epoch": "2000-01-01T00:00:00Z", "constituents": [{"speedDegPerHour": 30.0, "amplitudeM": 0.5, "phaseDeg": 0}]}
    noon = datetime(2024, 7, 24, 8, tzinfo=PHT)
    assert tide_at(constants, noon) == pytest.approx(0.5)
    assert tide_at(constants, noon + timedelta(hours=6)) == pytest.approx(-0.5)
