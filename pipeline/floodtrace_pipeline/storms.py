"""Rebuild the rain, wind and tide of recorded storms as event files for the flood model."""
from __future__ import annotations

import json
import math
import tomllib
from datetime import datetime, timedelta, timezone
from typing import Mapping, Sequence

from .config import load_config, repo_path

PHT = timezone(timedelta(hours=8))


def _local(value: str) -> datetime:
    return datetime.fromisoformat(value).replace(tzinfo=PHT)


def sharpen(rain: Sequence[float], power: float) -> list[float]:
    """Raise rain to a power and keep its total, so wet hours get wetter and drizzle fades."""
    raised = [value**power for value in rain]
    total = sum(raised)
    return [value * sum(rain) / total for value in raised] if total else list(rain)


def fit_totals(times: Sequence[datetime], rain: Sequence[float], totals: Sequence[Mapping]) -> tuple[list[float], float]:
    """Scale hourly rain so that every recorded window adds up to its total.

    Shorter windows are fixed first; a longer window then only rescales the hours still free. Each time marks the
    start of its hour. Hours outside every window use the scale of the longest one, which is returned.
    """
    out = [math.nan] * len(rain)
    scale = 1.0
    for window in sorted(totals, key=lambda item: _local(item["to"]) - _local(item["from"])):
        inside = [i for i, time in enumerate(times) if _local(window["from"]) <= time < _local(window["to"])]
        free = [i for i in inside if math.isnan(out[i])]
        fixed = sum(out[i] for i in inside if not math.isnan(out[i]))
        weight = sum(rain[i] for i in free)
        rest = window["mm"] - fixed
        if rest < 0 or not free or weight <= 0:
            raise ValueError(f"window {window['from']} to {window['to']} cannot reach {window['mm']} mm")
        scale = rest / weight
        for i in free:
            out[i] = rain[i] * scale
    return [rain[i] * scale if math.isnan(value) else value for i, value in enumerate(out)], scale


def tide_at(constants: Mapping, time: datetime) -> float:
    hours = (time - datetime.fromisoformat(constants["epoch"].replace("Z", "+00:00"))).total_seconds() / 3600
    return sum(c["amplitudeM"] * math.cos(math.radians(c["speedDegPerHour"] * hours - c["phaseDeg"])) for c in constants["constituents"])


def storm_event(storm: Mapping, era5: Mapping, constants: Mapping, power: float) -> dict:
    hourly = {datetime.fromisoformat(key + ":00+00:00"): row for key, row in era5["hoursUtc"].items()}
    # ERA5 rain is stamped at the end of its hour. Shift it so that a time marks the start of the hour.
    starts = sorted(time - timedelta(hours=1) for time in hourly)
    windows = list(storm.get("totals", [])) or list(storm.get("ratio_from", []))
    first = min([_local(storm["start"]), *(_local(w["from"]) for w in windows)])
    last = max([_local(storm["start"]) + timedelta(hours=storm["hours"]), *(_local(w["to"]) for w in windows)])
    times = [time for time in starts if first <= time < last]
    # Where the bridges show that the real rain came sooner than in ERA5, its pattern is read that many hours later.
    late = timedelta(hours=1 + storm.get("era5_late_hours", 0))
    raw = [hourly[time + late][0] for time in times]
    if "hourly" in storm:
        if len(storm["hourly"]) != storm["hours"]:
            raise ValueError(f"{storm['id']} needs one rain value for each hour")
        times = [_local(storm["start"]) + timedelta(hours=h) for h in range(storm["hours"])]
        rain = list(storm["hourly"])
    elif "totals" in storm:
        rain, _ = fit_totals(times, sharpen(raw, power), storm["totals"])
    else:
        ratios = []
        for window in windows:
            covered = [r for time, r in zip(times, raw) if _local(window["from"]) <= time < _local(window["to"])]
            ratios.append(window["mm"] / sum(covered))
        ratio = sum(ratios) / len(ratios)
        begin = _local(storm["start"])
        own = [r for time, r in zip(times, raw) if begin <= time < begin + timedelta(hours=storm["hours"])]
        times = [begin + timedelta(hours=h) for h in range(storm["hours"])]
        rain = [value * ratio for value in sharpen(own, power)]
    if storm.get("dry_outside_totals"):
        rain = [value if any(_local(w["from"]) <= time < _local(w["to"]) for w in windows) else 0.0 for time, value in zip(times, rain)]
    by_time = dict(zip(times, rain))
    steps = [_local(storm["start"]) + timedelta(hours=h) for h in range(storm["hours"])]
    rows = [hourly[time.astimezone(timezone.utc)] for time in steps]
    saturation = lambda celsius: math.exp(17.625 * celsius / (243.04 + celsius))
    return {
        "id": storm["id"],
        "name": storm["name"],
        "location": "Olongapo City, Zambales",
        "utcOffsetSeconds": 28800,
        "start": steps[0].isoformat(timespec="minutes"),
        "hours": storm["hours"],
        "weather": {
            "time": [time.isoformat(timespec="minutes") for time in steps],
            "rainfallMm": [round(by_time[time], 2) for time in steps],
            "temperatureC": [round(row[3], 1) for row in rows],
            "humidityPct": [round(min(100.0, 100 * saturation(row[4]) / saturation(row[3])), 1) for row in rows],
            "windKph": [round(3.6 * math.hypot(row[1], row[2]), 1) for row in rows],
            "windDirDeg": [round((270 - math.degrees(math.atan2(row[2], row[1]))) % 360, 1) for row in rows],
        },
        "tide": {"source": "harmonic", "valuesMsl": [round(tide_at(constants, time), 4) for time in steps]},
        "wetGround": not storm.get("dry_ground", False),
        "authoredEvents": [],
        "sources": [
            *({**source, "retrieved": era5["retrieved"]} for source in storm["sources"]),
            {"name": "ERA5 hourly pattern and wind, Copernicus Climate Change Service", "url": "https://doi.org/10.24381/cds.adbb2d47", "retrieved": era5["retrieved"]},
        ],
    }


def storms(cfg: Mapping | None = None) -> None:
    cfg = cfg or load_config()
    public = repo_path(cfg["paths"]["public_data"])
    config = tomllib.loads(repo_path("pipeline/storms.toml").read_text(encoding="utf-8"))
    era5 = json.loads(repo_path("pipeline/data/era5-hourly.json").read_text(encoding="utf-8"))
    constants = json.loads((public / "hydro" / "tide-constants.json").read_text(encoding="utf-8"))
    for storm in config["storms"]:
        event = storm_event(storm, era5, constants, config["sharpening"])
        path = public / "events" / f"{storm['id']}.json"
        path.write_text(json.dumps(event, indent=2) + "\n", encoding="utf-8")
        rain = event["weather"]["rainfallMm"]
        print(f"{storm['id']}: {sum(rain):.0f} mm, wettest hour {max(rain):.0f} mm")
