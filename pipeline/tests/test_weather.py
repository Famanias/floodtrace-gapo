import numpy as np
import pytest

from floodtrace_pipeline.weather import (
    CONSTITUENTS,
    event_tide,
    fit_harmonics,
    harmonic_series,
    hours_since_epoch,
    marine_to_msl,
    select_event_window,
)


def test_hours_since_epoch():
    assert hours_since_epoch("2000-01-01T08:00", 28800) == 0.0
    assert hours_since_epoch("2000-01-02T08:00", 28800) == 24.0


def test_select_event_window_picks_wettest_block():
    rain = [0] * 10 + [5] * 6 + [0] * 10
    assert select_event_window(rain, 6, 2) == (8, 16)


def test_fit_harmonics_recovers_synthetic_constants():
    t = 210000 + np.arange(8760.0)
    values = np.full_like(t, 0.6)
    expected = [(0.3, 40), (0.1, 200), (0.25, 120), (0.2, 10)]
    for (_, speed), (amplitude, phase) in zip(CONSTITUENTS, expected):
        values += amplitude * np.cos(np.deg2rad(speed) * t - np.deg2rad(phase))
    fit = fit_harmonics(t, values, CONSTITUENTS)
    assert fit.z0 == pytest.approx(0.6, abs=1e-6)
    assert fit.amplitudes == pytest.approx([value[0] for value in expected], abs=1e-6)
    assert fit.phases_deg == pytest.approx([value[1] for value in expected], abs=1e-6)
    assert fit.rms < 1e-9


def test_marine_to_msl_rejects_gaps_and_outliers():
    assert marine_to_msl([0.7, None], 0.6, 2) is None
    assert marine_to_msl([0.7], 0.6, 2) is None
    assert marine_to_msl([5.0], 0.6, 1) is None
    assert marine_to_msl([0.7, 0.5], 0.6, 2) == pytest.approx([0.1, -0.1])


def test_event_tide_falls_back_to_harmonic_when_marine_missing():
    t = np.arange(4.0)
    fit = fit_harmonics(t, np.zeros(4), CONSTITUENTS)
    result = event_tide([None] * 4, 0.6, fit, t)
    assert result["source"] == "harmonic"
    assert len(result["valuesMsl"]) == 4
