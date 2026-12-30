"""Bare-ground estimate and the fine city ground with road grades and river channels.

Everything here is derived from the Copernicus DEM and OpenStreetMap. The 3.75 m spacing is interpolation, not a
finer survey. The water's edge follows the mapped water areas; where only a line is mapped, the channel is an
estimate (see channels.py). Depths, bank slopes and road grades are estimates.

``height.f32`` stays the untouched DEM. This stage adds:

* ``terrain/ground.f32``       same 30 m grid, rooftop bumps removed where the land is flat
* ``terrain/city.json``        header of the fine square
* ``terrain/city-height.u16``  fine heights, ``metres = value * scale + offset``
* ``terrain/city-channel.u8``  0 ground, 1-199 river bank, 200-255 river bed
* ``terrain/city-water.f32``   low-water surface vertices: col, row, level, depth, flowX, flowZ, bay
                               (bay runs from 0 in the river to 1 where it opens into the sea). River mouths outside
                               the square use the same columns and rows, which are then below 0 or past the last one.
* ``terrain/shore.bin``        new 30 m heights for the cells around the mapped shore outside the square, for drawing
                               only (see shore.py): cell indices as u32, heights as f32, and 0 land, 1 sea or 2 river as u8
"""
from __future__ import annotations

import heapq
import json
import math
from collections import defaultdict, deque
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Mapping, NamedTuple

import numpy as np
import shapely
from pyproj import Transformer
from scipy.ndimage import distance_transform_edt, gaussian_filter, gaussian_filter1d, grey_opening, map_coordinates
from scipy.spatial import cKDTree

from .channels import (
    CORNER_M, MIN_HALF_M, RUNNING, Clearance, RoadClearance, WaterShapes, edge_distance, fit_channels, polygons, ribbons, split_mapped, standing_in_water,
    yield_to_buildings,
)
from .config import load_config, repo_path
from .fit_roads import OPEN_KINDS
from .grid import Grid, make_grid
from .shore import LowWater, apply_shore, corner_weights, drawn_heights, dry_points, encode_shore, low_water, water_kind

HEIGHT_OFFSET_M = -60.0
HEIGHT_SCALE_M = 0.02
WATER_LEVEL_MIN_M = 0.08
STREAM_MAX_WIDTH_M = 6.0  # OpenStreetMap calls a waterway a stream when a person can jump across it
BED_MASK = 200  # channel mask value at the water's edge
BANK_REACH_M = 60.0  # how far from the water its bank can still be cut
BELOW_BANK_M = 0.4  # how far low water stays below the lower bank
BESIDE_M = (15.0, 25.0, 35.0)  # where the land beside a stream is measured, from its centre line
MAX_RAISE_M = 2.5  # the most a dip in the valley floor beside a stream is filled
VALLEY_DROP_M = 2.0  # land that falls away more than this between those points is a hillside, not a valley floor


def smoothstep(lo: float, hi: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((np.asarray(x, dtype=np.float32) - lo) / (hi - lo), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


# --- 30 m bare ground -------------------------------------------------------------------------------

def flatness(height: np.ndarray, cell: float) -> np.ndarray:
    """1 on flat land, 0 on hillsides, from the slope of a smoothed surface.

    The slope around each cell counts too: a hilltop is level at its summit but it is not a plain.
    """
    gy, gx = np.gradient(gaussian_filter(np.asarray(height, dtype=np.float32), 2.0), cell)
    slope = np.hypot(gx, gy)
    return (1.0 - smoothstep(0.05, 0.13, slope)) * (1.0 - smoothstep(0.08, 0.16, gaussian_filter(slope, 4.0)))


MAX_ROOF_M = 20.0


def bare_ground(height: np.ndarray, sea: np.ndarray, cell: float, window_m: float) -> np.ndarray:
    """Remove rooftop and canopy bumps narrower than *window_m* where the land is flat.

    The DEM is a surface model, so dense blocks sit metres above their streets. A grey opening keeps the
    low values between roofs; hillsides, where it would shave real ridges, are left as measured.
    """
    h = np.asarray(height, dtype=np.float32)
    sea = np.asarray(sea, dtype=bool)
    size = max(3, int(round(window_m / cell)) | 1)
    land = np.where(sea, 0.0, h)
    low = grey_opening(land, size=(size, size))
    # Smooth over land only, so the sea does not drag the shore down.
    weight = gaussian_filter((~sea).astype(np.float32), 1.2)
    smooth = gaussian_filter(np.where(sea, 0.0, low), 1.2) / np.maximum(weight, 1e-3)
    smooth = np.minimum(smooth, h + 0.5)  # keep narrow river lows
    # Anything much taller than a building is a knoll, not a roof.
    drop = np.maximum(h - smooth, 0.0)
    weight = flatness(land, cell) * (1.0 - smoothstep(MAX_ROOF_M, 1.8 * MAX_ROOF_M, drop))
    out = h + (smooth - h) * weight
    return np.where(sea, h, np.maximum(out, np.minimum(h, 0.5))).astype(np.float32)


def flow_accumulation(height: np.ndarray, sea: np.ndarray) -> np.ndarray:
    """Upstream cell counts by priority flood: every land cell drains towards the sea or the map edge."""
    h = np.asarray(height, dtype=np.float64)
    rows, cols = h.shape
    done = np.zeros(h.shape, dtype=bool)
    parent = np.full(h.size, -1, dtype=np.int64)
    heap: list[tuple[float, int]] = []
    edge = np.zeros(h.shape, dtype=bool)
    edge[[0, -1], :] = True
    edge[:, [0, -1]] = True
    seeds = np.asarray(sea, dtype=bool) | edge
    for r, c in zip(*np.nonzero(seeds)):
        done[r, c] = True
        heap.append((float(h[r, c]), int(r) * cols + int(c)))
    heapq.heapify(heap)
    order: list[int] = []
    while heap:
        level, i = heapq.heappop(heap)
        order.append(i)
        r, c = divmod(i, cols)
        for dr in (-1, 0, 1):
            for dc in (-1, 0, 1):
                rr, cc = r + dr, c + dc
                if (dr or dc) and 0 <= rr < rows and 0 <= cc < cols and not done[rr, cc]:
                    done[rr, cc] = True
                    j = rr * cols + cc
                    parent[j] = i
                    heapq.heappush(heap, (max(float(h[rr, cc]), level + 1e-4), j))
    accum = np.ones(h.size, dtype=np.float64)
    for i in reversed(order):
        if parent[i] >= 0:
            accum[parent[i]] += accum[i]
    return accum.reshape(h.shape)


# --- fine square ------------------------------------------------------------------------------------

@dataclass(frozen=True)
class CitySquare:
    """Fine samples whose corners sit exactly on 30 m cell centres."""
    row0: int
    col0: int
    cells: int
    factor: int
    west: float   # easting of sample column 0
    north: float  # northing of sample row 0
    step: float

    @property
    def size(self) -> int:
        return self.cells * self.factor + 1

    def as_grid(self, base: Grid) -> Grid:
        """The same samples as a cell-centred raster grid."""
        half = self.step / 2
        return Grid(base.crs, self.west - half, self.north + half, self.step, self.size, self.size, base.origin_e, base.origin_n)


class Window(NamedTuple):
    """A square of samples with the spacing of the fine square, anywhere on the map."""
    west: float
    north: float
    step: float
    size: int


def make_city_square(grid: Grid, center_x: float, center_z: float, cells: int, factor: int) -> CitySquare:
    half = cells * grid.cell / 2
    col0 = int(round((grid.origin_e + center_x - half - grid.west) / grid.cell - 0.5))
    row0 = int(round((grid.north - (grid.origin_n - center_z + half)) / grid.cell - 0.5))
    if col0 < 0 or row0 < 0 or col0 + cells >= grid.width or row0 + cells >= grid.height:
        raise ValueError("city square leaves the 30 m grid")
    e, n = grid.cell_center(row0, col0)
    return CitySquare(row0, col0, cells, factor, e, n, grid.cell / factor)


def upsample(values: np.ndarray, city: CitySquare, order: int) -> np.ndarray:
    pad = 4
    r0, c0 = max(0, city.row0 - pad), max(0, city.col0 - pad)
    part = np.asarray(values, dtype=np.float32)[r0:city.row0 + city.cells + 1 + pad, c0:city.col0 + city.cells + 1 + pad]
    t = np.arange(city.size, dtype=np.float32) / city.factor
    rr, cc = np.meshgrid(t + city.row0 - r0, t + city.col0 - c0, indexing="ij")
    return map_coordinates(part, [rr, cc], order=order, mode="nearest").astype(np.float32)


# --- rivers -----------------------------------------------------------------------------------------

@dataclass
class Stations:
    """Points every couple of metres along the waterways, with their low-water level."""
    e: np.ndarray
    n: np.ndarray
    width: np.ndarray
    depth: np.ndarray
    level: np.ndarray
    flow_e: np.ndarray
    flow_n: np.ndarray
    canal: np.ndarray
    links: np.ndarray  # pairs of stations that follow each other along a line
    valley: np.ndarray  # 1 where the land beside it is level, 0 on a hillside


def channel_width(area_km2: np.ndarray, factor: float, minimum: float) -> np.ndarray:
    return np.maximum(minimum, factor * np.sqrt(np.maximum(area_km2, 0.0)))


def channel_depth(width: np.ndarray) -> np.ndarray:
    return np.clip(0.05 * np.asarray(width) + 0.4, 0.5, 3.0)


def _topological(n: int, edges: list[tuple[int, int]]) -> tuple[list[int], dict[int, list[int]]]:
    down: dict[int, list[int]] = defaultdict(list)
    indegree = np.zeros(n, dtype=np.int64)
    for a, b in edges:
        down[a].append(b)
        indegree[b] += 1
    queue = deque(int(i) for i in np.nonzero(indegree == 0)[0])
    order: list[int] = []
    while queue:
        a = queue.popleft()
        order.append(a)
        for b in down[a]:
            indegree[b] -= 1
            if indegree[b] == 0:
                queue.append(b)
    return order, down


def falling_levels(z: np.ndarray, edges: list[tuple[int, int]]) -> np.ndarray:
    """Levels that never rise downstream: the mean of the lower and upper falling envelopes."""
    order, down = _topological(len(z), edges)
    low = np.asarray(z, dtype=np.float64).copy()
    high = low.copy()
    for a in order:
        for b in down[a]:
            low[b] = min(low[b], low[a])
    for a in reversed(order):
        for b in down[a]:
            high[a] = max(high[a], high[b])
    return (low + high) / 2


def _densify(coords: np.ndarray, step: float) -> np.ndarray:
    seg = np.hypot(*np.diff(coords, axis=0).T)
    keep = np.r_[True, seg > 1e-6]
    coords, seg = coords[keep], seg[keep[1:]]
    if len(coords) < 2:
        return coords
    s = np.r_[0.0, np.cumsum(seg)]
    t = np.unique(np.r_[np.arange(0.0, s[-1], step), s])
    return np.column_stack((np.interp(t, s, coords[:, 0]), np.interp(t, s, coords[:, 1])))


def _lines(frame):
    for geom, kind in zip(frame.geometry, frame["kind"]):
        for line in _parts(geom):
            yield line, kind


def _parts(geom):
    if geom is None or geom.is_empty:
        return
    for line in geom.geoms if geom.geom_type.startswith("Multi") else [geom]:
        yield np.asarray(line.coords, dtype=np.float64)[:, :2]


def _without_bridges(roads):
    """Roads that lie on the ground. A mapped bridge may cross at a slant and still never stands on the bank."""
    return roads[~roads["bridge"].to_numpy(dtype=bool)] if "bridge" in roads else roads


def _road_lines(roads, half_widths: Mapping[str, float]):
    """Centre lines with their half width: the road's own where one was fitted, otherwise that of its class."""
    own = roads["half_width_m"] if "half_width_m" in roads else [math.nan] * len(roads)
    for geom, road_class, half in zip(roads.geometry, roads["road_class"], own):
        width = half_widths[road_class] if half is None or math.isnan(half) else float(half)
        for line in _parts(geom):
            yield line, width


def build_stations(waterways, city: CitySquare, dem: np.ndarray, land: np.ndarray, area_km2: np.ndarray,
                   width_factor: float, step: float = 2.0) -> Stations:
    """Trace every waterway in the square and give it a width and a falling low-water level.

    *dem* is the measured surface, *land* the ground beside the river, *area_km2* the upstream area, all on
    the fine grid. OpenStreetMap draws waterways downstream; a line that clearly climbs is reversed.
    """
    size = city.size

    def sample(field: np.ndarray, pts: np.ndarray) -> np.ndarray:
        c = np.clip((pts[:, 0] - city.west) / city.step, 0, size - 1)
        r = np.clip((city.north - pts[:, 1]) / city.step, 0, size - 1)
        return map_coordinates(field, [r, c], order=1, mode="nearest")

    ids: dict[tuple[int, int], int] = {}
    cols: dict[str, list[float]] = {k: [] for k in ("e", "n", "z", "land", "area", "fe", "fn", "canal", "widest", "bank", "valley")}
    edges: list[tuple[int, int]] = []
    links: list[tuple[int, int]] = []
    margin = 30.0
    span = (size - 1) * city.step
    for coords, kind in _lines(waterways):
        pts = _densify(coords, step)
        if len(pts) < 2:
            continue
        inside = ((pts[:, 0] > city.west - margin) & (pts[:, 0] < city.west + span + margin)
                  & (pts[:, 1] < city.north + margin) & (pts[:, 1] > city.north - span - margin))
        # Keep the runs of the line that are inside the square.
        runs = np.split(np.arange(len(pts)), np.nonzero(np.diff(inside.astype(int)))[0] + 1)
        for run in runs:
            if len(run) < 2 or not inside[run[0]]:
                continue
            p = pts[run]
            z = gaussian_filter1d(sample(dem, p), 25.0 / step, mode="nearest")
            canal = kind in ("canal", "drain")
            if not canal and z[-1] > z[0] + 3.0:
                p, z = p[::-1], z[::-1]
            tangent = np.gradient(p, axis=0)
            tangent /= np.maximum(np.hypot(tangent[:, 0], tangent[:, 1]), 1e-6)[:, None]
            extra = sample(land, p), sample(area_km2, p)
            # The 30 m grid gives the last stretch before a junction the area of the larger river.
            tail = min(int(60.0 / step), len(p) // 2)
            extra[1][-tail:] = np.minimum(extra[1][-tail:], extra[1][-tail - 1])
            widest = STREAM_MAX_WIDTH_M if kind == "stream" else 1e3
            # The land beside the stream, on its lower side. Averaged along it, so that no single dip digs a trench.
            # On a hillside the map's line and the heights do not agree well enough to say which side is the bank.
            across = np.column_stack((-tangent[:, 1], tangent[:, 0]))
            sides = np.array([[sample(land, p + side * away * across) for away in BESIDE_M] for side in (-1.0, 1.0)])
            lower = np.take_along_axis(sides, sides.mean(axis=1).argmin(axis=0)[None, None, :], axis=0)[0]
            level_side = lower[0] - lower[-1] < VALLEY_DROP_M
            bank = np.where(level_side, lower.mean(axis=0), np.inf)
            bank = gaussian_filter1d(np.minimum(bank, z + 5.0), 25.0 / step, mode="nearest")
            valley = gaussian_filter1d(level_side.astype(np.float64), 25.0 / step, mode="nearest")
            previous = -1
            for i in range(len(p)):
                key = (int(round(p[i, 0] * 2)), int(round(p[i, 1] * 2)))
                node = ids.get(key)
                if node is None:
                    node = ids[key] = len(cols["e"])
                    for name, value in zip(cols, (p[i, 0], p[i, 1], z[i], extra[0][i], extra[1][i], tangent[i, 0], tangent[i, 1], float(canal), widest, bank[i], valley[i])):
                        cols[name].append(float(value))
                elif not canal:
                    # A shared node belongs to the natural river, not to the canal that leaves it.
                    cols["canal"][node] = 0.0
                cols["widest"][node] = max(cols["widest"][node], widest)
                if previous >= 0 and previous != node:
                    links.append((previous, node))
                    if not canal:
                        edges.append((previous, node))
                previous = node
    a = {k: np.asarray(v, dtype=np.float64) for k, v in cols.items()}
    canal = a["canal"] > 0
    order, down = _topological(len(a["e"]), edges)
    area = a["area"].copy()
    for i in order:
        for j in down[i]:
            area[j] = max(area[j], area[i])
    width = np.where(canal, 12.0, np.minimum(channel_width(area, width_factor, 3.0), a["widest"]))
    incision = np.clip(0.04 * width + 0.8, 0.8, 2.5)
    level = falling_levels(np.minimum(a["z"], a["land"] - incision), edges)
    # The falling line passes over dips in the land. Bring it down to the banks there, halfway if the land rises again.
    level = np.minimum(level, falling_levels(np.minimum(level, a["bank"] - BELOW_BANK_M), edges))
    # The drainage canal around the old base opens to the bay at both ends, so it stands at sea level.
    level = np.where(canal, WATER_LEVEL_MIN_M, np.maximum(level, WATER_LEVEL_MIN_M))
    return Stations(a["e"], a["n"], width, channel_depth(width), level, a["fe"], a["fn"], canal,
                    np.array(links, dtype=np.int64).reshape(-1, 2), a["valley"])


def _nearest_station(st: Stations, city: CitySquare) -> tuple[np.ndarray, np.ndarray]:
    """Index of, and exact distance to, the station whose channel each fine sample belongs to.

    That is the station whose bank is nearest, not whose centre line is: beside a mouth, the wide river wins
    over the ditch that joins it.
    """
    c = np.rint((st.e - city.west) / city.step).astype(int)
    r = np.rint((city.north - st.n) / city.step).astype(int)
    ok = (c >= 0) & (r >= 0) & (c < city.size) & (r < city.size)
    axis = np.arange(city.size) * city.step
    best = np.full((city.size, city.size), np.inf, dtype=np.float32)
    index = np.zeros((city.size, city.size), dtype=np.int32)
    dist = np.full((city.size, city.size), np.inf, dtype=np.float32)
    # Within a band of similar widths the nearest centre line also has the nearest bank. Canals are their own
    # band and give way to rivers near their mouths, where mapped water runs wider than the estimated river.
    bands = np.where(st.canal, 99, np.digitize(st.width, [8.0, 14.0, 22.0, 32.0]))
    for band in np.unique(bands[ok]):
        chosen = ok & (bands == band)
        owner = np.full(index.shape, -1, dtype=np.int32)
        owner[r[chosen], c[chosen]] = np.nonzero(chosen)[0]
        rr, cc = distance_transform_edt(owner < 0, return_distances=False, return_indices=True)
        i = owner[rr, cc]
        d = np.hypot(city.west + axis[None, :] - st.e[i], city.north - axis[:, None] - st.n[i]).astype(np.float32)
        gap = d - st.width[i].astype(np.float32) / 2 + (25.0 if band == 99 else 0.0)
        take = gap < best
        best[take], index[take], dist[take] = gap[take], i[take], d[take]
    return index, dist


def carve(ground: np.ndarray, offset: np.ndarray, level: np.ndarray, depth: np.ndarray, width: np.ndarray,
          bank_slope: float, step: float, keep: np.ndarray | None = None) -> tuple[np.ndarray, np.ndarray]:
    """Cut the bed and banks; return the new ground and the 0-255 channel mask.

    *offset* is the distance to the water's edge, positive in the water. Bed and bank start with the same slope, so
    that the ground drawn between two samples meets the water level at the edge and not up to a sample beside it.
    Samples in *keep* carry buildings and stay uncut.
    """
    out = np.asarray(ground, dtype=np.float32).copy()
    near = offset > -12.0
    out[near] = np.maximum(out[near], level[near] + 0.4)  # nothing beside the water sits below its low level
    height = np.maximum(out - level, 0.1)
    slope = np.clip(height / (1.2 * step), 0.25, bank_slope)
    bank = level + np.maximum(-offset, 0.0) * slope
    cut = (offset > -BANK_REACH_M) & (offset <= 0) & (bank < out)
    if keep is not None:
        cut &= ~keep
    out[cut] = bank[cut]
    wet = offset > 0
    t = np.clip(offset / np.maximum(2.5, 0.25 * width), 0.0, 1.0)
    bowl = depth * (1.0 - (1.0 - t) ** 2) * smoothstep(0.5 * step, 1.5 * step, offset)
    # The narrowest ditches hold a single row of samples, so all of those must be deep enough for the water to show.
    least = np.where(width < 5.5, 0.45, 0.05)
    out[wet] = (level - np.maximum(np.maximum(np.minimum(slope * offset, np.maximum(depth, 1.5)), bowl), least))[wet]
    # The mask passes BED_MASK where the ground passes the water level.
    mask = np.zeros(out.shape, dtype=np.uint8)
    beside = cut | (offset > -step)
    rise = (out - level) / (slope * step)
    mask[beside] = np.clip(BED_MASK * (1.0 - 0.5 * rise), 1, BED_MASK - 1)[beside].astype(np.uint8)
    mask[wet] = np.clip(BED_MASK * (1.0 - 0.5 * rise), BED_MASK, 255)[wet].astype(np.uint8)
    return out, mask


def raise_valley_floor(land: np.ndarray, away: np.ndarray, level: np.ndarray, valley: np.ndarray, step: float) -> np.ndarray:
    """Lift flat land that lies below the stream beside it to just above low water, fading out over BANK_REACH_M.

    Measured from space, a narrow valley floor gets dips that no real one has: the stream would have found them. *away* is
    the distance to the water's edge, *valley* 1 where the stream runs over a valley floor and 0 on hillsides, which keep their height.
    """
    missing = np.clip(level + BELOW_BANK_M - land, 0.0, MAX_RAISE_M) * valley * (away < BANK_REACH_M)
    missing = np.maximum(missing, gaussian_filter(missing, 6.0 / step))
    return (land + missing * (1.0 - smoothstep(0.6 * BANK_REACH_M, BANK_REACH_M, away))).astype(np.float32)


# --- roads ------------------------------------------------------------------------------------------

def grade_roads(ground: np.ndarray, roads, city: CitySquare, half_widths: Mapping[str, float], shoulder: float) -> np.ndarray:
    """Level the ground across each road and smooth it along the road, fading out over the shoulder."""
    size = city.size
    total = np.zeros((size, size), dtype=np.float64)
    count = np.zeros((size, size), dtype=np.int32)
    half = np.zeros((size, size), dtype=np.float32)
    step = city.step / 2
    for coords, half_width in _road_lines(roads, half_widths):
        p = _densify(coords, step)
        c = (p[:, 0] - city.west) / city.step
        r = (city.north - p[:, 1]) / city.step
        ok = (c >= 0) & (r >= 0) & (c <= size - 1) & (r <= size - 1)
        if ok.sum() < 2:
            continue
        c, r = c[ok], r[ok]
        z = gaussian_filter1d(map_coordinates(ground, [r, c], order=1, mode="nearest"), 18.0 / step, mode="nearest")
        ri, ci = np.rint(r).astype(int), np.rint(c).astype(int)
        np.add.at(total, (ri, ci), z)
        np.add.at(count, (ri, ci), 1)
        np.maximum.at(half, (ri, ci), half_width)
    if not count.any():
        return ground
    dist, (rr, cc) = distance_transform_edt(count == 0, return_indices=True)
    target = np.where(count > 0, total / np.maximum(count, 1), 0.0)[rr, cc].astype(np.float32)
    weight = 1.0 - smoothstep(0.0, 1.0, (dist * city.step - half[rr, cc] - 2.0) / shoulder)
    # Soften the steps between neighbouring roads' areas.
    target = gaussian_filter(target, 1.0)
    return (ground + (target - ground) * weight).astype(np.float32)


def roads_along_water(offset: np.ndarray, roads, city: CitySquare, half_widths: Mapping[str, float]) -> np.ndarray:
    """Corridors of roads that would run along inside the channel instead of crossing it.

    Water and roads are drawn by hand and do not always agree. A stretch much longer than a crossing is a road on
    the bank, and the water has to give way to it.
    """
    size = city.size
    keep = np.zeros((size, size), dtype=bool)
    reach = np.zeros((size, size), dtype=np.float32)
    step = city.step / 2
    for coords, half_width in _road_lines(_without_bridges(roads), half_widths):
        p = _densify(coords, step)
        c = np.rint((p[:, 0] - city.west) / city.step).astype(int)
        r = np.rint((city.north - p[:, 1]) / city.step).astype(int)
        ok = (c >= 0) & (r >= 0) & (c < size) & (r < size)
        c, r = c[ok], r[ok]
        if len(c) < 2:
            continue
        wet = offset[r, c] > 0
        for run in np.split(np.arange(len(c)), np.nonzero(np.diff(wet.astype(int)))[0] + 1):
            # Twice the deepest point's distance to the bank is the width actually crossed here.
            crossing = 2.0 * float(offset[r[run], c[run]].max())
            if wet[run[0]] and len(run) * step > max(15.0, 2.0 * crossing + 8.0):
                keep[r[run], c[run]] = True
                reach[r[run], c[run]] = half_width + 1.0
    if not keep.any():
        return keep
    dist, (rr, cc) = distance_transform_edt(~keep, return_indices=True)
    return dist * city.step <= reach[rr, cc]


# --- stage ------------------------------------------------------------------------------------------

@dataclass
class MapLayers:
    """What the map knows about the water and what stands next to it."""
    waterways: object
    water_areas: object
    roads: object
    buildings: np.ndarray  # footprints of both building sets, without open roofs
    piers: np.ndarray      # mapped piers and quays


def fine_ground(cfg: Mapping, grid: Grid, ground30: np.ndarray, sea30: np.ndarray, dem: np.ndarray, area30: np.ndarray,
                layers: MapLayers, city: CitySquare, drawn30: np.ndarray, mouths: LowWater) -> dict[str, np.ndarray]:
    """The fine square. *drawn30* is the 30 m ground that the browser draws around it, where the rivers in *mouths* run on."""
    gcfg = cfg["ground"]
    size, step = city.size, city.step
    span = (size - 1) * step
    mapped = split_mapped(layers.water_areas["kind"], layers.water_areas.geometry.values,
                          shapely.box(city.west, city.north - span, city.west + span, city.north))
    flat = np.clip(upsample(flatness(np.where(sea30, 0, ground30), grid.cell), city, 1), 0, 1)
    land30 = np.where(sea30, np.nan, ground30)
    holes = ~np.isfinite(land30)
    if holes.any():
        rr, cc = distance_transform_edt(holes, return_distances=False, return_indices=True)
        land30 = land30[rr, cc]
    smooth = upsample(land30, city, 3)
    # Where the 30 m grid has sea, the DEM knows nothing about the land the map shows there.
    unknown = upsample(sea30.astype(np.float32), city, 1) > 0.0
    surface = np.where(unknown, smooth, dem)
    base = np.maximum(surface + (smooth - surface) * flat, 0.6)

    # Rebuild the flat land beside rivers from the ground just outside them, so banks are crisp edges
    # instead of the wide troughs a 30 m grid leaves behind.
    line_mask = np.zeros((size, size), dtype=bool)
    area = upsample(_local_max(area30, 1), city, 1)
    for coords, _ in _lines(layers.waterways):
        p = _densify(coords, step)
        c, r = np.rint((p[:, 0] - city.west) / step).astype(int), np.rint((city.north - p[:, 1]) / step).astype(int)
        ok = (c >= 0) & (r >= 0) & (c < size) & (r < size)
        line_mask[r[ok], c[ok]] = True
    sea_edge = edge_distance(mapped.sea, city)
    trough = (distance_transform_edt(~line_mask) * step < 28.0) | (edge_distance(mapped.running, city) > -18.0)
    rr, cc = distance_transform_edt(trough | (sea_edge > 0), return_distances=False, return_indices=True)
    filled = gaussian_filter(base[rr, cc], 14.0 / step)
    fill_weight = gaussian_filter((trough | (sea_edge > 0)).astype(np.float32), 8.0 / step)
    land = base + np.maximum(filled - base, 0.0) * np.clip(fill_weight * 1.6, 0, 1) * flat

    land = grade_roads(land, layers.roads, city, gcfg["road_half_width_m"], float(gcfg["road_shoulder_m"]))
    # The shore rises to 1.5 m within ten metres, clear of the highest tides.
    land = np.maximum(land, np.where(unknown, 0.6 + 0.09 * np.clip(-sea_edge, 0.0, 10.0), 0.6)).astype(np.float32)

    stations = build_stations(layers.waterways, city, dem, land, area, float(gcfg["channel_width_factor"]))
    ramp = np.minimum(np.arange(size), np.arange(size)[::-1]) * step
    border = np.minimum(ramp[None, :], ramp[:, None])  # metres to the edge of the square
    onward = edge_distance(_running_on(mapped.running, mouths, city), city) > -40.0
    fine = _draw_water(cfg, city, land, stations, mapped, layers, np.where(onward, 1e3, border))

    # Meet the 30 m terrain exactly on the edge of the square.
    # Rivers that run on keep their own banks almost to the edge.
    inner = smoothstep(0.0, 1.0, border / np.where(onward, grid.cell, float(gcfg["edge_blend_m"])))
    fine["height"] = (upsample(drawn30, city, 1) * (1 - inner) + fine["height"] * inner).astype(np.float32)
    fine["channel"] = np.where(inner > 0.5, fine["channel"], fine["channel"] * 2 * inner).astype(np.uint8)
    water = fine["water"]
    water = water[((inner > 0.5) | onward)[water[:, 1].astype(int), water[:, 0].astype(int)]]
    # Right at the edge a river that runs on is as wide as the 30 m ground makes it, so its surface has to reach as far.
    wider = _local_max((fine["height"] < WATER_LEVEL_MIN_M) & onward & (border < 80.0) & (sea_edge < 0), 1)
    wider[water[:, 1].astype(int), water[:, 0].astype(int)] = False
    r, c = np.nonzero(wider)
    level = np.full(len(r), WATER_LEVEL_MIN_M)
    fine["water"] = np.concatenate((water, np.column_stack((c, r, level, level - fine["height"][r, c], *np.zeros((3, len(r)))))))
    return fine


def _running_on(running, mouths: LowWater, city: CitySquare):
    """The river stretches at the edge of the square that the ground outside carries on to the sea."""
    span = (city.size - 1) * city.step
    edge = shapely.box(city.west, city.north - span, city.west + span, city.north).exterior
    crossings = shapely.union_all(mouths.rivers).intersection(edge)
    return running.intersection(crossings.buffer(400.0))


def _taper(offset: np.ndarray, border: np.ndarray, step: float) -> np.ndarray:
    """Let the water narrow to a point before the edge of the square, because the ground outside has no room for it."""
    closing = 1.0 - smoothstep(40.0, 150.0, border)
    half = np.maximum(_local_max(offset, int(20.0 / step)), 0.0)
    return np.where(closing > 0, offset - closing * (half + 2.0), offset).astype(np.float32)


def outer_mouths(grid: Grid, drawn30: np.ndarray, mouths: LowWater, water_areas, waterways, city: CitySquare) -> np.ndarray:
    """The low-water surface of river mouths outside the square, as vertices on the same grid of columns and rows."""
    lines = [(p, np.gradient(p, axis=0)) for p in (_densify(coords, 5.0) for coords, _ in _lines(waterways)) if len(p) > 1]
    tree = cKDTree(np.concatenate([p for p, _ in lines]))
    along = np.concatenate([t / np.maximum(np.hypot(*t.T), 1e-6)[:, None] for _, t in lines])
    found: dict[tuple[int, int], tuple] = {}
    for river in mouths.rivers:
        x0, y0, x1, y1 = river.buffer(90.0).bounds
        col, row = int((x0 - city.west) / city.step), int((city.north - y1) / city.step)
        size = int(max(x1 - x0, y1 - y0) / city.step) + 2
        window = Window(city.west + col * city.step, city.north - row * city.step, city.step, size)
        here = split_mapped(water_areas["kind"], water_areas.geometry.values, shapely.box(x0, y0, x1, y1))
        shapes = WaterShapes(river, [], here.sea)
        r, c = np.meshgrid(np.arange(size), np.arange(size), indexing="ij")
        outside = (r + row < 0) | (c + col < 0) | (r + row >= city.size) | (c + col >= city.size)
        points = np.column_stack((window.west + c.ravel() * city.step, window.north - r.ravel() * city.step))
        height = (corner_weights(*points.T, grid) @ drawn30.ravel()).reshape(size, size)
        near = edge_distance(river, window) > -40.0
        out_to_sea = _beyond_mouth(shapes, window, edge_distance(shapes.sea, window) > 0)
        # A square of the surface needs all four corners, so it reaches a whole diagonal past the edge.
        wet = _local_max((height < WATER_LEVEL_MIN_M) & near & (out_to_sea < 1.0), 1) & outside
        r, c = np.nonzero(wet)
        flow = along[tree.query(points[r * size + c])[1]] if len(r) else np.zeros((0, 2))
        bay = smoothstep(-0.7, 1.0, out_to_sea[r, c])
        for i in range(len(r)):
            found[int(r[i]) + row, int(c[i]) + col] = (WATER_LEVEL_MIN_M, WATER_LEVEL_MIN_M - height[r[i], c[i]], flow[i, 0], -flow[i, 1], bay[i])
    return np.array([(c, r, *rest) for (r, c), rest in found.items()], dtype=np.float32).reshape(-1, 7)


def water_shapes(stations: Stations, city: CitySquare, mapped: WaterShapes, layers: MapLayers, half_widths: Mapping[str, float]):
    """Outlines of all the water, the stations moved onto their channels, and the core no road may interrupt."""
    points = np.column_stack((stations.e, stations.n))
    where = [(city.north - stations.n) / city.step, (stations.e - city.west) / city.step]
    inside = edge_distance(mapped.running, city, 200.0)
    depth = map_coordinates(inside, where, order=1, mode="nearest")
    everything = shapely.union_all([mapped.running, mapped.sea, *mapped.still])
    on_land = layers.buildings[~standing_in_water(layers.buildings, everything, layers.piers)]
    fit = fit_channels(points, stations.links, stations.width, depth, Clearance(on_land),
                       RoadClearance(list(_road_lines(layers.roads, half_widths))))
    # Mapped areas narrower than the samples can show still need an unbroken channel.
    narrow = map_coordinates(_local_max(inside, 4), where, order=0, mode="nearest") < 1.2 * MIN_HALF_M
    core = np.where(fit.mapped, np.where(narrow, MIN_HALF_M, 0.0), np.minimum(fit.half, MIN_HALF_M))
    unbroken = ribbons(fit.points, core, stations.links)
    channels = ribbons(fit.points, np.maximum(np.where(fit.mapped, 0.0, fit.half), core), stations.links)
    joined = shapely.union_all([mapped.running, channels]).buffer(CORNER_M).buffer(-CORNER_M)
    running = shapely.union_all([yield_to_buildings(joined, on_land), channels])
    sea = yield_to_buildings(mapped.sea, on_land).difference(running)
    still = [yield_to_buildings(p, on_land) for p in mapped.still if not p.intersects(running)]
    return WaterShapes(running, [p for p in still if not p.is_empty], sea), fit, unbroken


def _draw_water(cfg: Mapping, city: CitySquare, land: np.ndarray, stations: Stations, mapped: WaterShapes,
                layers: MapLayers, border: np.ndarray) -> dict[str, np.ndarray]:
    """Cut rivers, ponds and the sea floor into *land* and lay the low-water surface over them.

    *border* is the distance to the edge of the square, large where the water runs on past it.
    """
    gcfg, tcfg = cfg["ground"], cfg["terrain"]
    step = city.step
    shapes, fit, unbroken = water_shapes(stations, city, mapped, layers, gcfg["road_half_width_m"])
    river = edge_distance(shapes.running, city)
    pond = edge_distance(shapely.union_all(shapes.still), city)
    shore = edge_distance(shapes.sea, city)
    # One outline around all of it, so that no bank rises where a river opens into the bay.
    offset = edge_distance(shapely.union_all([shapes.running, shapes.sea, *shapes.still]).buffer(0.5).buffer(-0.5), city)
    border = np.where(shore > -30.0, 1e3, border)
    offset, river, pond = (_taper(field, border, step) for field in (offset, river, pond))
    beside = roads_along_water(offset, layers.roads, city, gcfg["road_half_width_m"])
    if beside.any():
        # Even under a road the channel stays connected, as it would through a culvert.
        limit = np.maximum(distance_transform_edt(~beside).astype(np.float32) * step - 1.0, edge_distance(unbroken, city))
        offset, river, pond, shore = (np.minimum(field, limit) for field in (offset, river, pond, shore))
    sea = shore > 0

    index, _ = _nearest_station(stations, city)
    level = stations.level[index].astype(np.float32)
    width = np.where(fit.mapped, stations.width, 2 * fit.half)[index].astype(np.float32)
    depth = channel_depth(width).astype(np.float32)
    flow = np.stack((stations.flow_e[index], -stations.flow_n[index]))
    # Water has no steps in it: ease the level between a river and what joins it.
    wetted = (offset > -8.0).astype(np.float32)
    eased = gaussian_filter(level * wetted, 15.0 / step) / np.maximum(gaussian_filter(wetted, 15.0 / step), 1e-3)
    level = np.where(wetted > 0, eased, level).astype(np.float32)
    # Where the river meets the bay its surface settles to sea level.
    level = np.where(shore > -60.0, np.minimum(level, WATER_LEVEL_MIN_M + np.maximum(-shore, 0.0) * 0.01), level)
    for p in shapes.still:
        near = settle_pond(p, land, level, np.maximum(river, shore), city)
        depth[near] = 1.5
        flow[:, near[0], near[1]] = 0.0
    at_sea = (shore > river) & (shore > pond)
    level = np.where(at_sea, 0.0, level).astype(np.float32)

    beside_river = (river > np.maximum(pond, shore)) & ~stations.canal[index]
    land = raise_valley_floor(land, np.where(beside_river, -river, np.inf), level, stations.valley[index], step)
    keep = np.zeros(land.shape, dtype=bool)
    r, c = np.nonzero((offset > -14.0) & (offset <= -1.2))
    keep[r, c] = Clearance(layers.buildings)(np.column_stack((city.west + c * step, city.north - r * step))) < 2.0
    carved, channel = carve(land, offset, level, depth, width, float(gcfg["bank_slope"]), step, keep)

    # Sea floor: shelve from the shore line to the synthetic depth the 30 m terrain already uses.
    d = np.maximum(offset, 0.0)
    deep = float(tcfg["sea_min_depth_m"]) + float(tcfg["sea_depth_slope"]) * d
    floor = -np.minimum(np.minimum(np.clip(0.35 * d, 0.05, 0.25 + 0.12 * d), deep), float(tcfg["sea_max_depth_m"]))
    # Beside a river mouth the floor is scoured, so it drops off quickly instead of shelving like a beach.
    scoured = 1.0 - smoothstep(20.0, 110.0, -river)
    floor = np.minimum(floor, -np.minimum(0.35 * d, 2.5) * scoured)
    height = np.where(sea, floor, carved).astype(np.float32)
    channel = np.where(at_sea, 0, channel).astype(np.uint8)

    # Low-water surface, carried slightly under the banks so the ground itself draws the water's edge. It runs on
    # through the mouth and fades out over the sea.
    out_to_sea = _beyond_mouth(shapes, city, sea)
    # A square of the surface needs all four corners, so it reaches a whole diagonal past the edge.
    wet = np.where(sea, out_to_sea < 1.0, np.maximum(river, pond) > -1.5 * step)
    r, c = np.nonzero(wet)
    bay = smoothstep(-0.7, 1.0, out_to_sea[r, c])
    water = np.column_stack((c, r, level[r, c] + np.where(sea[r, c], WATER_LEVEL_MIN_M, 0.0), depth[r, c], *flow[:, r, c], bay))
    return {"height": height, "channel": channel, "water": water.astype(np.float32), "offset": offset}


def _around(shape, city: CitySquare, reach: float) -> tuple[tuple[np.ndarray, np.ndarray], np.ndarray]:
    """Samples in and within *reach* of *shape*, and how far outside it each one lies."""
    x0, y0, x1, y1 = shape.buffer(reach).bounds
    c = np.arange(max(0, int((x0 - city.west) / city.step)), min(city.size, int((x1 - city.west) / city.step) + 2))
    r = np.arange(max(0, int((city.north - y1) / city.step)), min(city.size, int((city.north - y0) / city.step) + 2))
    rr, cc = (g.ravel() for g in np.meshgrid(r, c, indexing="ij"))
    away = shapely.distance(shape, shapely.points(city.west + cc * city.step, city.north - rr * city.step))
    near = away <= reach
    return (rr[near], cc[near]), away[near]


def settle_pond(pond, land: np.ndarray, level: np.ndarray, others: np.ndarray, city: CitySquare
                ) -> tuple[np.ndarray, np.ndarray]:
    """Set *level* for a pond, a little below the lowest ground on its shore; return the samples in and right beside it.

    Its banks take its level too, not that of a river far below the hill it lies on. *others* is the distance to the
    edge of any river or the sea, which keep the banks nearer to them.
    """
    (r, c), away = _around(pond, city, BANK_REACH_M)
    near = away <= 8.0
    if near.any():
        own = near | (-away >= others[r, c])
        level[r[own], c[own]] = land[r[near], c[near]].min() - 0.4
    return r[near], c[near]


def _beyond_mouth(shapes: WaterShapes, city: CitySquare, sea: np.ndarray) -> np.ndarray:
    """How far each sample lies past the nearest river mouth: 0 at the mouth, 1 in the open bay, below 0 in the river.

    The river keeps its colour farther out where its mouth is wide.
    """
    out = np.full(sea.shape, 9.0, dtype=np.float32)
    if shapes.sea.is_empty or shapes.running.is_empty:
        return np.where(sea, out, -9.0)
    inland = np.full(sea.shape, 9.0, dtype=np.float32)
    seam = shapes.running.buffer(1.0).intersection(shapes.sea.buffer(1.0))
    for mouth in polygons(seam.buffer(2.0)):
        reach = float(np.clip(mouth.length / 2, 8.0, 60.0))
        far = np.maximum(-edge_distance(mouth, city, reach + 20.0), 0.0) / reach
        out, inland = np.minimum(out, far), np.minimum(inland, far)
    return np.where(sea, out, -inland)


def _local_max(values: np.ndarray, radius: int) -> np.ndarray:
    from scipy.ndimage import maximum_filter
    return maximum_filter(values, size=2 * radius + 1)


def encode_height(height: np.ndarray) -> np.ndarray:
    return np.rint((height - HEIGHT_OFFSET_M) / HEIGHT_SCALE_M).clip(0, 65535).astype("<u2")


def _draw_shore(cfg: Mapping, grid: Grid, ground30: np.ndarray, sea: np.ndarray, city: CitySquare, layers: MapLayers,
                on_land: np.ndarray, water, mouths: LowWater) -> np.ndarray:
    """The 30 m heights to draw outside the fine square, moved to the mapped shore."""
    area = cfg["area"]
    corners = [(area["west"], area["south"]), (area["east"], area["south"]), (area["east"], area["north"]), (area["west"], area["north"])]
    known = shapely.Polygon(np.column_stack(Transformer.from_crs(4326, grid.crs, always_xy=True).transform(*zip(*corners))))
    dry = dry_points(on_land, _road_lines(_without_bridges(layers.roads), cfg["ground"]["road_half_width_m"]), water, mouths.lines)
    # The fine ground looks after everything inside the square except right at its edge.
    span = (city.size - 1) * city.step
    e, n = dry.T
    dry = dry[(e < city.west + 10) | (e > city.west + span - 10) | (n > city.north - 10) | (n < city.north - span + 10)]
    # Inside the square only the cells count that its own ground is blended with along the edge.
    rim = math.ceil(float(cfg["ground"]["edge_blend_m"]) / grid.cell) + 1
    fixed = np.zeros(ground30.shape, dtype=bool)
    fixed[city.row0 + rim:city.row0 + city.cells + 1 - rim, city.col0 + rim:city.col0 + city.cells + 1 - rim] = True
    return drawn_heights(ground30, sea, grid, mouths, dry, known, fixed)


def _read_layers(osm: Path, grid: Grid, city: CitySquare) -> tuple[MapLayers, np.ndarray]:
    """The layers around the square, and the footprints of the whole map."""
    import geopandas as gpd

    def read(name: str):
        return gpd.read_file(osm / f"{name}.gpkg").to_crs(grid.crs)

    # The road-fitting stage saves its own copy, with moved lines and a half width for every road.
    roads = read("roads_fitted" if (osm / "roads_fitted.gpkg").exists() else "roads")
    span = (city.size - 1) * city.step
    square = shapely.box(city.west, city.north - span, city.west + span, city.north).buffer(200.0)
    sets = [read(name) for name in ("buildings", "buildings_ml")]
    # Roofs on posts and gates let the water through beneath them, so they say nothing about the bank.
    footprints = np.concatenate([b.geometry.values[~b["kind"].isin(OPEN_KINDS).to_numpy()] for b in sets])
    structures = read("structures")
    layers = MapLayers(read("waterways"), read("water_areas"), roads, footprints[shapely.intersects(footprints, square)],
                       structures.geometry.values[structures["kind"].isin(["pier", "quay"])])
    return layers, footprints


def ground(cfg: Mapping | None = None) -> None:
    from rasterio.enums import Resampling

    from .terrain import _dem_paths, reproject_to_grid

    cfg = cfg or load_config()
    gcfg = cfg["ground"]
    grid = make_grid(cfg["area"])
    out = repo_path(cfg["paths"]["public_data"]) / "terrain"
    osm = repo_path(cfg["paths"]["work"]) / "osm"
    shape = (grid.height, grid.width)
    height = np.fromfile(out / "height.f32", dtype="<f4").reshape(shape)
    sea = np.fromfile(out / "sea.u8", dtype=np.uint8).reshape(shape).astype(bool)
    ground30 = bare_ground(height, sea, grid.cell, float(gcfg["roof_window_m"]))
    ground30.astype("<f4").tofile(out / "ground.f32")

    city = make_city_square(grid, float(gcfg["center_x_m"]), float(gcfg["center_z_m"]), int(gcfg["cells"]), int(gcfg["factor"]))
    layers, footprints = _read_layers(osm, grid, city)
    areas = layers.water_areas
    water = shapely.union_all(shapely.make_valid(areas.geometry.values[areas["kind"].isin(["ocean", *RUNNING]).to_numpy()]))
    on_land = footprints[~standing_in_water(footprints, water, layers.piers)]
    mouths = low_water(areas["kind"], areas.geometry.values, layers.waterways.geometry.values, on_land, ground30, sea, grid)
    drawn30 = _draw_shore(cfg, grid, ground30, sea, city, layers, on_land, water, mouths)
    (out / "shore.bin").write_bytes(encode_shore(ground30, drawn30, water_kind(drawn30, mouths, grid)))
    result = fine_ground(
        cfg, grid, ground30, sea, reproject_to_grid(_dem_paths(cfg), city.as_grid(grid), Resampling.cubic),
        flow_accumulation(height, sea) * grid.cell ** 2 / 1e6, layers, city, drawn30, mouths,
    )
    result["water"] = np.concatenate((result["water"], outer_mouths(grid, drawn30, mouths, layers.water_areas, layers.waterways, city)))
    encode_height(result["height"]).tofile(out / "city-height.u16")
    result["channel"].tofile(out / "city-channel.u8")
    result["water"].astype("<f4").tofile(out / "city-water.f32")
    header = {
        "size": city.size, "cellSize": city.step, "west": city.west, "north": city.north,
        "row0": city.row0, "col0": city.col0, "cells": city.cells,
        "heightScale": HEIGHT_SCALE_M, "heightOffset": HEIGHT_OFFSET_M,
        "bedMask": BED_MASK, "waterVertices": int(len(result["water"])),
        "note": "Interpolated from the 30 m Copernicus DEM. Water edges follow OpenStreetMap; channels mapped only as a line, depths, banks and road grades are estimates, not survey data.",
    }
    (out / "city.json").write_text(json.dumps(header, indent=2) + "\n", encoding="utf-8")
    print(f"ground: {city.size}x{city.size} at {city.step} m, {len(result['water'])} water vertices")


# --- lookup for other stages ------------------------------------------------------------------------

@lru_cache(maxsize=1)
def _committed():
    public = repo_path(load_config()["paths"]["public_data"])
    g = json.loads((public / "grid.json").read_text(encoding="utf-8"))
    c = json.loads((public / "terrain" / "city.json").read_text(encoding="utf-8"))
    coarse = np.fromfile(public / "terrain" / "ground.f32", dtype="<f4").reshape(g["height"], g["width"])
    coarse = apply_shore(coarse, (public / "terrain" / "shore.bin").read_bytes())
    fine = np.fromfile(public / "terrain" / "city-height.u16", dtype="<u2").reshape(c["size"], c["size"])
    return g, c, coarse, fine


def _bilinear(values: np.ndarray, row: np.ndarray, col: np.ndarray) -> np.ndarray:
    rows, cols = values.shape
    row, col = np.clip(row, 0, rows - 1), np.clip(col, 0, cols - 1)
    r0, c0 = np.minimum(row.astype(int), rows - 2), np.minimum(col.astype(int), cols - 2)
    fr, fc = row - r0, col - c0
    top = values[r0, c0] * (1 - fc) + values[r0, c0 + 1] * fc
    bottom = values[r0 + 1, c0] * (1 - fc) + values[r0 + 1, c0 + 1] * fc
    return top * (1 - fr) + bottom * fr


def sample_ground(x, z) -> np.ndarray:
    """Drawn ground height in metres at scene x/z (arrays or scalars), read from the committed files."""
    g, c, coarse, fine = _committed()
    x, z = np.broadcast_arrays(np.asarray(x, dtype=np.float64), np.asarray(z, dtype=np.float64))
    e, n = g["originE"] + x, g["originN"] - z
    out = np.asarray(_bilinear(coarse, (g["north"] - n) / g["cellSize"] - 0.5, (e - g["west"]) / g["cellSize"] - 0.5), dtype=np.float64)
    row, col = (c["north"] - n) / c["cellSize"], (e - c["west"]) / c["cellSize"]
    inside = (row >= 0) & (col >= 0) & (row <= c["size"] - 1) & (col <= c["size"] - 1)
    if np.any(inside):
        out = np.where(inside, _bilinear(fine, np.where(inside, row, 0), np.where(inside, col, 0)) * c["heightScale"] + c["heightOffset"], out)
    return out


run_ground = ground
