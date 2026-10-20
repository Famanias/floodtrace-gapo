from __future__ import annotations

import json
import math
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Iterable, Sequence

import numpy as np
import requests

from .config import load_config, repo_path

ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive"
MARINE_URL = "https://marine-api.open-meteo.com/v1/marine"
HOURLY_VARS = ["precipitation", "temperature_2m", "relative_humidity_2m", "wind_speed_10m", "wind_direction_10m"]
CONSTITUENTS = [("M2", 28.9841042), ("S2", 30.0), ("K1", 15.0410686), ("O1", 13.9430356)]
EPOCH = datetime(2000, 1, 1, tzinfo=timezone.utc)


@dataclass(frozen=True)
class HarmonicFit:
    z0: float
    amplitudes: list[float]
    phases_deg: list[float]
    rms: float


def hours_since_epoch(local_iso: str, utc_offset_s: int) -> float:
    value = datetime.fromisoformat(local_iso)
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone(timedelta(seconds=utc_offset_s)))
    return (value.astimezone(timezone.utc) - EPOCH).total_seconds() / 3600.0


def select_event_window(rain: Sequence[float], window_hours: int, lead_in_hours: int) -> tuple[int, int]:
    values = np.asarray(rain, dtype=float)
    if values.size == 0 or window_hours <= 0:
        return (0, 0)
    width = min(int(window_hours), values.size)
    sums = np.convolve(values, np.ones(width), mode="valid")
    best = int(np.nanargmax(sums))
    return max(0, best - int(lead_in_hours)), min(values.size, best + int(window_hours))


def fit_harmonics(t_hours: Sequence[float], values: Sequence[float], constituents: Sequence[tuple[str, float]]) -> HarmonicFit:
    t = np.asarray(t_hours, dtype=float)
    y = np.asarray(values, dtype=float)
    if t.shape != y.shape or t.ndim != 1 or t.size == 0 or not np.isfinite(y).all():
        raise ValueError("t_hours and values must be matching finite one-dimensional arrays")
    columns = [np.ones_like(t)]
    for _, speed in constituents:
        omega = math.radians(speed)
        columns.extend((np.cos(omega * t), np.sin(omega * t)))
    design = np.column_stack(columns)
    coefficients, *_ = np.linalg.lstsq(design, y, rcond=None)
    predicted = design @ coefficients
    amplitudes: list[float] = []
    phases: list[float] = []
    for index in range(len(constituents)):
        a = float(coefficients[1 + 2 * index])
        b = float(coefficients[2 + 2 * index])
        amplitudes.append(math.hypot(a, b))
        phases.append(math.degrees(math.atan2(b, a)) % 360.0)
    return HarmonicFit(float(coefficients[0]), amplitudes, phases, float(np.sqrt(np.mean((predicted - y) ** 2))))


def harmonic_series(fit: HarmonicFit, t_hours: Sequence[float]) -> np.ndarray:
    t = np.asarray(t_hours, dtype=float)
    output = np.zeros_like(t, dtype=float)
    for amplitude, phase, (_, speed) in zip(fit.amplitudes, fit.phases_deg, CONSTITUENTS):
        output += amplitude * np.cos(math.radians(speed) * t - math.radians(phase))
    return output


def marine_to_msl(values: Sequence[float | None], z0: float, expected_len: int) -> list[float] | None:
    if len(values) != expected_len:
        return None
    if any(value is None for value in values):
        return None
    actual = np.asarray(values, dtype=float)
    if not np.isfinite(actual).all() or np.any(np.abs(actual - z0) > 3):
        return None
    return (actual - z0).tolist()


def event_tide(marine_values: Sequence[float | None] | None, z0: float, fit: HarmonicFit, t_hours: Sequence[float]):
    expected = len(t_hours)
    marine = marine_to_msl(marine_values, z0, expected) if marine_values is not None else None
    if marine is not None:
        return {"source": "marine-api", "valuesMsl": marine}
    return {"source": "harmonic", "valuesMsl": harmonic_series(fit, t_hours).tolist()}


def _request_json(url: str, params: dict, cache_path: Path) -> dict:
    if cache_path.is_file():
        return json.loads(cache_path.read_text(encoding="utf-8"))
    response = requests.get(url, params=params, timeout=120)
    response.raise_for_status()
    payload = response.json()
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache_path.write_text(json.dumps(payload), encoding="utf-8")
    return payload


def _format_local_time(value: str) -> str:
    parsed = datetime.fromisoformat(value)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone(timedelta(hours=8)))
    return parsed.strftime("%Y-%m-%dT%H:%M%z")[:-2] + ":" + parsed.strftime("%z")[-2:]


def event(cfg: dict | None = None) -> None:
    cfg = cfg or load_config()
    event_cfg = cfg["event"]
    cache = repo_path(cfg["paths"]["cache"]) / "openmeteo"
    weather = _request_json(ARCHIVE_URL, {
        "latitude": event_cfg["weather_lat"], "longitude": event_cfg["weather_lon"],
        "start_date": event_cfg["search_start"], "end_date": event_cfg["search_end"],
        "hourly": ",".join(HOURLY_VARS), "timezone": "Asia/Manila",
    }, cache / "archive-2024-07.json")
    marine = _request_json(MARINE_URL, {
        "latitude": event_cfg["marine_lat"], "longitude": event_cfg["marine_lon"],
        "start_date": event_cfg["tide_fit_start"], "end_date": event_cfg["tide_fit_end"],
        "hourly": "sea_level_height_msl", "cell_selection": "sea", "timezone": "Asia/Manila",
    }, cache / "marine-2024.json")
    rain = weather["hourly"]["precipitation"]
    start, end = select_event_window(rain, int(event_cfg["window_hours"]), int(event_cfg["lead_in_hours"]))
    times = [_format_local_time(value) for value in weather["hourly"]["time"][start:end]]
    utc_offset = int(weather.get("utc_offset_seconds", 28800))
    marine_values = marine["hourly"]["sea_level_height_msl"]
    marine_offset = int(marine.get("utc_offset_seconds", utc_offset))
    marine_times = [hours_since_epoch(value, marine_offset) for value in marine["hourly"]["time"]]
    valid_pairs = [(t, value) for t, value in zip(marine_times, marine_values) if value is not None and math.isfinite(float(value))]
    fit = fit_harmonics([pair[0] for pair in valid_pairs], [pair[1] for pair in valid_pairs], CONSTITUENTS)
    z0 = float(np.mean([pair[1] for pair in valid_pairs]))
    tide_times = np.asarray([hours_since_epoch(value, utc_offset) for value in times])
    marine_by_time = {_format_local_time(time): value for time, value in zip(marine["hourly"]["time"], marine_values)}
    tide = event_tide([marine_by_time.get(time) for time in times], z0, fit, tide_times)
    event_data = {
        "id": event_cfg["id"], "name": event_cfg["name"], "location": event_cfg["location"],
        "utcOffsetSeconds": utc_offset, "start": times[0], "hours": len(times),
        "weather": {"time": times, "rainfallMm": weather["hourly"]["precipitation"][start:end],
                    "temperatureC": weather["hourly"]["temperature_2m"][start:end],
                    "humidityPct": weather["hourly"]["relative_humidity_2m"][start:end],
                    "windKph": weather["hourly"]["wind_speed_10m"][start:end],
                    "windDirDeg": weather["hourly"]["wind_direction_10m"][start:end]},
        "tide": tide, "authoredEvents": [],
        "sources": [{"name": "Open-Meteo Historical Weather API", "url": ARCHIVE_URL, "retrieved": datetime.now(timezone.utc).date().isoformat()},
                    {"name": "Open-Meteo Marine API", "url": MARINE_URL, "retrieved": datetime.now(timezone.utc).date().isoformat()}],
    }
    public = repo_path(cfg["paths"]["public_data"])
    (public / "events").mkdir(parents=True, exist_ok=True)
    (public / "hydro").mkdir(parents=True, exist_ok=True)
    (public / "events" / f"{event_cfg['id']}.json").write_text(json.dumps(event_data, indent=2) + "\n", encoding="utf-8")
    constants = {"z0": z0, "epoch": "2000-01-01T00:00:00Z",
                 "fitPeriod": [event_cfg["tide_fit_start"], event_cfg["tide_fit_end"]], "rmsResidualM": fit.rms,
                 "constituents": [{"name": name, "speedDegPerHour": speed, "amplitudeM": amplitude, "phaseDeg": phase}
                                  for (name, speed), amplitude, phase in zip(CONSTITUENTS, fit.amplitudes, fit.phases_deg)]}
    (public / "hydro" / "tide-constants.json").write_text(json.dumps(constants, indent=2) + "\n", encoding="utf-8")
    print(f"event: {times[0]} -> {times[-1]}, hours={len(times)}, rainfall={sum(rain[start:end]):.1f} mm, tide={tide['source']}, z0={z0:.3f}, rms={fit.rms:.5f}")


run_event = event
