from datetime import datetime, timedelta

import pytest

from floodtrace_pipeline.storms import PHT, fit_totals, sharpen, storm_event, tide_at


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


def test_era5_rain_that_came_late_is_moved_earlier():
    hours = {f"2026-08-27T{h:02d}": [9.0 if h == 10 else 1.0, 0, 0, 25, 25] for h in range(16)}
    storm = {"id": "x", "name": "x", "start": "2026-08-27T08:00", "hours": 12, "sources": [],
             "totals": [{"from": "2026-08-27T08:00", "to": "2026-08-27T20:00", "mm": 40}]}
    constants = {"epoch": "2000-01-01T00:00:00Z", "constituents": []}
    era5 = {"hoursUtc": hours, "retrieved": "2026-12-29"}
    rain = lambda late: storm_event({**storm, "era5_late_hours": late}, era5, constants, 1.0)["weather"]["rainfallMm"]
    # The hour that ends at 10:00 UTC starts at 17:00 in Olongapo, nine hours into the storm.
    assert rain(0).index(max(rain(0))) == 9
    assert rain(2).index(max(rain(2))) == 7
    assert sum(rain(2)) == pytest.approx(40, abs=0.05)


def test_a_preset_stays_dry_outside_its_measured_days():
    storm = {
        "id": "preset", "name": "Preset", "start": "2024-07-24T00:00", "hours": 5, "dry_outside_totals": True, "sources": [],
        "totals": [{"from": "2024-07-24T00:00", "to": "2024-07-24T03:00", "mm": 30}],
    }
    begin = datetime(2024, 7, 23, 16)
    era5 = {"retrieved": "2024-08-01", "hoursUtc": {(begin + timedelta(hours=h)).strftime("%Y-%m-%dT%H"): [2.0, 1.0, 1.0, 27.0, 25.0] for h in range(8)}}
    rain = storm_event(storm, era5, {"epoch": "2024-01-01T00:00:00Z", "constituents": []}, 1.0)["weather"]["rainfallMm"]
    assert rain == pytest.approx([10, 10, 10, 0, 0])
