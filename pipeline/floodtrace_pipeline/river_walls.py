"""Where the river walls stand, as lines along the water's edge that the browser builds the walls on.

``pipeline/river-walls.toml`` lists the banks that have one and where that is known from. This stage finds the drawn
water's edge along each of them. Heights come from the drawn ground, and the kind of wall depends on the room between the
water and the houses, because no survey gives either.

Writes ``public/data/terrain/river-walls.json``: runs of points ``[x, z, water level, top of the wall, fill]`` in
scene metres, with the land on the left. *fill* is how far behind the wall the ground stays below its top.
*open* lists the stretches, as places in the list of points, where a road passes over the top of the wall. No guard wall
stands there.
"""
from __future__ import annotations

import json
import tomllib
from collections.abc import Mapping

import numpy as np
import shapely
from scipy.ndimage import gaussian_filter1d, median_filter, minimum_filter1d

from .config import load_config, repo_path

CHANNEL = "SBFZ-Olongapo Drainage Channel"
STEP_M = 3.0
REACH_M = 90.0        # half of the widest river
JUMP_M = 7.0          # a bank that recedes this much more than its neighbours is the mouth of a side stream
MIN_RUN_M = 15.0
MIN_RISE_M, MAX_RISE_M = 1.2, 5.0
CREST_M = np.arange(5.0, 13.0, 1.0)  # the land behind the bank is measured here
FILL_MAX_M = 7.0
# Room in metres that a sloped wall of height h needs beside the water. These match src/city/riverWalls.ts.
ROOM = {"slabs": lambda h: 0.95 * h + 1.5 + 0.6, "stone": lambda h: 0.93 * h + 1.0}
UPRIGHT_ROOM_M = 0.65
GUARD_BAND_M = 0.5    # the guard wall stands within this distance of the wall's top edge
ROADSIDE_M = 0.5      # room for a kerb or the side of a bridge between a road and the guard wall
APPROACH_M = 20.0     # a road this close to a bridge leads onto it, and passes over the wall instead of beside it
LEAN = {"slabs": lambda h: 0.95 * h + 1.5, "stone": lambda h: 0.93 * h, "concrete": lambda h: 0 * h + 0.24}
KIND_WINDOW_M = 45.0  # the kind of wall does not change more often than this


def bilinear(values: np.ndarray, col: np.ndarray, row: np.ndarray) -> np.ndarray:
    size = values.shape[0]
    c, r = np.clip(col, 0, size - 1.001), np.clip(row, 0, size - 1.001)
    c0, r0 = c.astype(int), r.astype(int)
    fc, fr = c - c0, r - r0
    v = values.astype(np.float64, copy=False)
    return (v[r0, c0] * (1 - fc) + v[r0, c0 + 1] * fc) * (1 - fr) + (v[r0 + 1, c0] * (1 - fc) + v[r0 + 1, c0 + 1] * fc) * fr


def edge_distances(wet, middle: np.ndarray, normal: np.ndarray, reach: float = REACH_M, step: float = 0.5) -> np.ndarray:
    """Metres from each point of the middle to the water's edge on the side of *normal*; NaN where there is no water.

    *wet(points)* is positive in the water. The mapped middle may itself lie a little way up a bank.
    """
    along = np.arange(-15.0, reach + step, step)
    points = middle[:, None, :] + along[None, :, None] * normal[:, None, :]
    value = wet(points.reshape(-1, 2)).reshape(len(middle), -1)
    out = np.full(len(middle), np.nan)
    for i, v in enumerate(value):
        inside = np.nonzero(v > 0)[0]
        if len(inside) == 0:
            continue
        start = inside[np.argmin(np.abs(along[inside]))]
        dry = np.nonzero(v[start:] <= 0)[0]
        if len(dry) == 0:
            continue
        k = start + dry[0]
        out[i] = along[k - 1] + step * v[k - 1] / (v[k - 1] - v[k])
    return out


def split_runs(ok: np.ndarray, least: int) -> list[slice]:
    """Stretches of at least *least* true values."""
    edges = np.flatnonzero(np.diff(np.concatenate(([0], ok.astype(int), [0]))))
    return [slice(a, b) for a, b in zip(edges[::2], edges[1::2]) if b - a >= least]


def resample(line: np.ndarray, step: float, smooth: float) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Points every *step* metres, unit normals to the left, and distances along the original line."""
    along = np.concatenate(([0.0], np.cumsum(np.hypot(*np.diff(line, axis=0).T))))
    at = np.arange(0.0, along[-1], step)
    p = np.column_stack([np.interp(at, along, line[:, k]) for k in (0, 1)])
    p = gaussian_filter1d(p, smooth / step, axis=0, mode="nearest")
    t = np.gradient(gaussian_filter1d(p, smooth / step, axis=0, mode="nearest"), axis=0)
    t /= np.maximum(np.hypot(*t.T), 1e-9)[:, None]
    return p, np.column_stack((-t[:, 1], t[:, 0])), at


def joined(lines, start: np.ndarray) -> np.ndarray:
    """Follow a river that is mapped in pieces, from the end nearest to *start*, along the longer branch at a fork."""
    left = [shapely.get_coordinates(line) for line in lines]
    at, out = start, []
    while left:
        ends = [(min(np.hypot(*(p[k] - at)) for k in (0, -1)), i) for i, p in enumerate(left)]
        near = min(d for d, _ in ends)
        if out and near > 1.0:
            break
        i = max((i for d, i in ends if d <= near + 1.0), key=lambda i: np.hypot(*np.diff(left[i], axis=0).T).sum())
        piece = left.pop(i)
        if np.hypot(*(piece[-1] - at)) < np.hypot(*(piece[0] - at)):
            piece = piece[::-1]
        out.append(piece if not out else piece[1:])
        at = piece[-1]
    return np.concatenate(out)


def openings(edge: np.ndarray, normal: np.ndarray, back: np.ndarray, surfaces: shapely.STRtree) -> list[tuple[float, float]]:
    """Where a road covers the top of a wall that stands *back* metres behind the edge, as places in the list of points."""
    at = np.arange(0.0, len(edge) - 1 + 1e-9, 0.1)
    mix = lambda v: np.column_stack([np.interp(at, np.arange(len(edge)), c) for c in v.T])
    foot, out, d = mix(edge), mix(normal), np.interp(at, np.arange(len(edge)), back)[:, None]
    across = shapely.linestrings(np.stack((foot + (d - GUARD_BAND_M) * out, foot + (d + GUARD_BAND_M) * out), axis=1))
    covered = np.zeros(len(at), bool)
    covered[surfaces.query(across, predicate="intersects")[0]] = True
    return [(max(0.0, at[part.start] - 0.1), min(len(edge) - 1.0, at[part.stop - 1] + 0.1)) for part in split_runs(covered, 1)]


def river_walls(cfg: Mapping | None = None) -> None:
    import geopandas as gpd

    from .fit_roads import OPEN_KINDS

    cfg = cfg or load_config()
    public = repo_path(cfg["paths"]["public_data"])
    osm = repo_path(cfg["paths"]["work"]) / "osm"
    grid = json.loads((public / "grid.json").read_text(encoding="utf-8"))
    city = json.loads((public / "terrain" / "city.json").read_text(encoding="utf-8"))
    size, cell = city["size"], city["cellSize"]
    height = np.fromfile(public / "terrain" / "city-height.u16", dtype="<u2").reshape(size, size) * city["heightScale"] + city["heightOffset"]
    channel = np.fromfile(public / "terrain" / "city-channel.u8", dtype=np.uint8).reshape(size, size)
    water = np.fromfile(public / "terrain" / "city-water.f32", dtype="<f4").reshape(-1, 7)
    inside = (water[:, 0] >= 0) & (water[:, 1] >= 0) & (water[:, 0] < size) & (water[:, 1] < size)
    level = np.full((size, size), np.nan)
    level[water[inside, 1].astype(int), water[inside, 0].astype(int)] = water[inside, 2]

    def look(values, p):
        return bilinear(values, (p[:, 0] - city["west"]) / cell, (city["north"] - p[:, 1]) / cell)

    ways = gpd.read_file(osm / "waterways.gpkg").to_crs(grid["crs"])
    named = lambda name: ways.geometry.values[(ways["name"] == name).to_numpy()]
    kalaklan = shapely.get_coordinates(named("Kalaklan River")[0])
    if look(height, kalaklan[-1:])[0] < look(height, kalaklan[:1])[0]:
        kalaklan = kalaklan[::-1]
    head = kalaklan[-1]
    rivers = {"Kalaklan River": kalaklan, **{name: joined(named(name), head) for name in ("Mabayuan River", "Santa Rita River")}}
    # The channel leaves the Kalaklan at the flood gate, its end nearest to the upper river.
    rivers[CHANNEL] = joined(named(CHANNEL), head)

    footprints = np.concatenate([(b := gpd.read_file(osm / f"{n}.gpkg").to_crs(grid["crs"])).geometry.values[~b["kind"].isin(OPEN_KINDS).to_numpy()]
                                 for n in ("buildings", "buildings_ml")])
    roads = gpd.read_file(osm / "roads_fitted.gpkg").to_crs(grid["crs"])
    over = roads["bridge"].fillna(False).astype(bool).to_numpy()
    half = roads["half_width_m"].to_numpy(float)
    surfaces = shapely.STRtree(shapely.buffer(roads.geometry.values, half + ROADSIDE_M, cap_style="flat"))
    # A road beside the river takes room from the wall. A bridge and the ends that lead onto it pass over it.
    beside = shapely.difference(roads.geometry.values, shapely.union_all(shapely.buffer(roads.geometry.values[over], APPROACH_M)))
    kept = ~over & ~shapely.is_empty(beside)
    beside, half = beside[kept], half[kept]
    houses, streets = shapely.STRtree(footprints), shapely.STRtree(beside)

    out = []
    walls = tomllib.loads((repo_path("pipeline") / "river-walls.toml").read_text(encoding="utf-8"))["wall"]
    for wall in walls:
        # The channel is counted from its upper end, so its right bank is on the right of the line.
        downstream = wall["river"] == CHANNEL
        middle, left, at = resample(rivers[wall["river"]], STEP_M, 9.0)
        for side in ("right", "left") if wall["side"] == "both" else (wall["side"],):
            normal = left if (side == "left") == downstream else -left
            away = edge_distances(lambda p: look(channel, p) - city["bedMask"], middle, normal)
            known = np.isfinite(away)
            filled = np.interp(at, at[known], away[known])
            usual = median_filter(filled, int(75 / STEP_M) | 1, mode="nearest")
            ok = known & (filled < usual + JUMP_M) & (at >= wall["from"]) & (at <= wall["to"])
            for part in split_runs(ok, int(MIN_RUN_M / STEP_M)):
                run = _run(middle[part], normal[part], filled[part], look, height, level, houses, footprints, streets, beside, half, wall.get("look", "slabs"))
                for kind, points, inland in run:
                    x, z = points[:, 0] - grid["originE"], grid["originN"] - points[:, 1]
                    rows = np.column_stack((x, z, points[:, 2:]))
                    if normal is not left:  # keep the land on the left, walking along the line
                        rows = rows[::-1]
                    gaps = openings(points[:, :2], inland, LEAN[kind](points[:, 3] - points[:, 2]) - 0.3, surfaces)
                    if normal is not left:
                        gaps = [(len(rows) - 1 - b, len(rows) - 1 - a) for a, b in reversed(gaps)]
                    entry = {"river": wall["river"], "side": side, "kind": kind, "sure": wall["sure"], "points": np.round(rows, 2).tolist()}
                    out.append(entry | ({"open": [[round(a, 1), round(b, 1)] for a, b in gaps]} if gaps else {}))
    (public / "terrain" / "river-walls.json").write_text(json.dumps({"runs": out}, separators=(",", ":")) + "\n", encoding="utf-8")
    total = {}
    for run in out:
        p = np.array(run["points"])
        total[run["kind"]] = total.get(run["kind"], 0) + float(np.hypot(*np.diff(p[:, :2], axis=0).T).sum())
    print("river-walls:", len(out), "runs,", ", ".join(f"{k} {v:.0f} m" for k, v in sorted(total.items())))


def _run(middle, normal, away, look, height, level, houses, footprints, streets, street_lines, half, preferred):
    """Heights and kinds for one unbroken stretch of bank."""
    away = gaussian_filter1d(away, 1.5, mode="nearest")
    edge = middle + away[:, None] * normal
    # The water's level a little way in, where the surface is sure to be known.
    levels = np.full(len(edge), np.nan)
    for back in (4.0, 7.0, 2.0, 11.0, 0.0):
        missing = ~np.isfinite(levels)
        levels[missing] = look(level, edge[missing] - back * normal[missing])
    if not np.isfinite(levels).any():
        return []
    n = np.arange(len(edge))
    good = np.isfinite(levels)
    levels = gaussian_filter1d(np.interp(n, n[good], levels[good]), 3, mode="nearest")
    land = np.median([look(height, edge + d * normal) for d in CREST_M], axis=0)
    rise = np.clip(gaussian_filter1d(land - levels, 5, mode="nearest"), MIN_RISE_M, MAX_RISE_M)
    top = levels + rise

    # How far the bank is clear: to the nearest house wall or kerb.
    points = shapely.points(edge)
    def gap(tree, shapes, extra=None):
        out = np.full(len(points), 50.0)
        i, j = tree.query(points, predicate="dwithin", distance=30.0)
        d = shapely.distance(points[i], shapes[j]) - (0 if extra is None else extra[j])
        np.minimum.at(out, i, d)
        return out
    room = np.minimum(gap(houses, footprints), gap(streets, street_lines, half) - 0.3)
    window = max(1, int(KIND_WINDOW_M / STEP_M) | 1)
    sloped = minimum_filter1d((room >= ROOM[preferred](rise)).astype(int), window, mode="nearest")
    sloped = -minimum_filter1d(-sloped, window, mode="nearest") > 0  # and only where that is so for a while
    # A house or a bridge that reaches over the water interrupts the wall.
    clear = gap(houses, footprints) >= UPRIGHT_ROOM_M

    # Behind the wall the bank may still be rising to its height.
    fill = np.full(len(edge), FILL_MAX_M)
    lean = np.where(sloped, LEAN[preferred](rise), LEAN["concrete"](rise))
    for d in np.arange(FILL_MAX_M, 0.4, -0.5):
        fill[look(height, edge + (lean + d)[:, None] * normal) >= top - 0.1] = d
    fill = np.minimum(np.maximum(fill, 0.8), np.maximum(room - lean - 0.3, 0.3))

    table = np.column_stack((edge, levels, top, fill))
    parts = []
    for ok, kind in ((clear & sloped, preferred), (clear & ~sloped, "concrete")):
        for part in split_runs(ok, 3):
            # Reach the next station, so that two kinds of wall meet.
            stop = min(len(table), part.stop + 1) if part.stop < len(table) and clear[part.stop] else part.stop
            parts.append((kind, table[part.start:stop], normal[part.start:stop]))
    return parts
