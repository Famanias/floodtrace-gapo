"""Bare-ground estimate and the fine city ground with road grades and river channels.

Everything here is derived from the Copernicus DEM, OpenStreetMap lines and ESA WorldCover that the
project already uses. The 3.75 m spacing is interpolation, not a finer survey. Channel widths, depths,
bank slopes and road grades are estimates.

``height.f32`` stays the untouched DEM. This stage adds:

* ``terrain/ground.f32``       same 30 m grid, rooftop bumps removed where the land is flat
* ``terrain/city.json``        header of the fine square
* ``terrain/city-height.u16``  fine heights, ``metres = value * scale + offset``
* ``terrain/city-channel.u8``  0 ground, 1-199 river bank, 200-255 river bed
* ``terrain/city-water.f32``   low-water surface vertices: col, row, level, depth, flowX, flowZ, bay
                               (bay runs from 0 in the river to 1 where it opens into the sea)
"""
from __future__ import annotations

import heapq
import json
import math
from collections import defaultdict, deque
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Mapping

import numpy as np
from scipy.ndimage import distance_transform_edt, gaussian_filter, gaussian_filter1d, grey_opening, label, map_coordinates

from .config import load_config, repo_path
from .grid import Grid, make_grid

HEIGHT_OFFSET_M = -60.0
HEIGHT_SCALE_M = 0.02
WATER_LEVEL_MIN_M = 0.08
OPEN_SEA_M = 90.0  # half the width at which a river mouth counts as open bay
BED_MASK = 200  # channel mask value at the water's edge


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
    for geom, kind in zip(frame.geometry, frame.get("kind", frame.get("road_class"))):
        if geom is None or geom.is_empty:
            continue
        for line in geom.geoms if geom.geom_type.startswith("Multi") else [geom]:
            yield np.asarray(line.coords, dtype=np.float64)[:, :2], kind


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
    cols: dict[str, list[float]] = {k: [] for k in ("e", "n", "z", "land", "area", "fe", "fn", "canal")}
    edges: list[tuple[int, int]] = []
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
            previous = -1
            for i in range(len(p)):
                key = (int(round(p[i, 0] * 2)), int(round(p[i, 1] * 2)))
                node = ids.get(key)
                if node is None:
                    node = ids[key] = len(cols["e"])
                    for name, value in zip(cols, (p[i, 0], p[i, 1], z[i], extra[0][i], extra[1][i], tangent[i, 0], tangent[i, 1], float(canal))):
                        cols[name].append(float(value))
                elif not canal:
                    # A shared node belongs to the natural river, not to the canal that leaves it.
                    cols["canal"][node] = 0.0
                if previous >= 0 and previous != node and not canal:
                    edges.append((previous, node))
                previous = node
    a = {k: np.asarray(v, dtype=np.float64) for k, v in cols.items()}
    canal = a["canal"] > 0
    order, down = _topological(len(a["e"]), edges)
    area = a["area"].copy()
    for i in order:
        for j in down[i]:
            area[j] = max(area[j], area[i])
    width = np.where(canal, 12.0, channel_width(area, width_factor, 5.0))
    incision = np.clip(0.04 * width + 0.8, 0.8, 2.5)
    level = falling_levels(np.minimum(a["z"], a["land"] - incision), edges)
    # The drainage canal around the old base opens to the bay at both ends, so it stands at sea level.
    level = np.where(canal, WATER_LEVEL_MIN_M, np.maximum(level, WATER_LEVEL_MIN_M))
    return Stations(a["e"], a["n"], width, channel_depth(width), level, a["fe"], a["fn"], canal)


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


def signed_distance(mask: np.ndarray, step: float) -> np.ndarray:
    """Metres to the mask edge, positive inside."""
    if not mask.any():
        return np.full(mask.shape, -1e6, dtype=np.float32)
    if mask.all():
        return np.full(mask.shape, 1e6, dtype=np.float32)
    return ((distance_transform_edt(mask) - distance_transform_edt(~mask)) * step).astype(np.float32)


def river_offset(dist: np.ndarray, width: np.ndarray, open_water: np.ndarray, buildings: np.ndarray, step: float) -> np.ndarray:
    """Metres inside (+) or outside (-) the wetted channel.

    The channel is the line buffer joined with mapped open water. It yields to building footprints, except
    for a narrow core that keeps the river continuous.
    """
    line = width / 2 - dist
    inside = np.maximum(line, signed_distance(open_water, step))
    if buildings.any():
        inside = np.minimum(inside, distance_transform_edt(~buildings).astype(np.float32) * step - 2.0)
    return np.maximum(inside, np.maximum(2.5, 0.2 * width) - dist)


def carve(ground: np.ndarray, offset: np.ndarray, level: np.ndarray, depth: np.ndarray, width: np.ndarray, bank_slope: float) -> tuple[np.ndarray, np.ndarray]:
    """Cut the bed and banks; return the new ground and the 0-255 channel mask."""
    out = np.asarray(ground, dtype=np.float32).copy()
    near = offset > -12.0
    out[near] = np.maximum(out[near], level[near] + 0.4)  # nothing beside the river sits below its low water
    bank = level + np.maximum(-offset, 0.0) * bank_slope
    cut = (offset > -60.0) & (offset <= 0) & (bank < out)
    height = np.maximum(out - level, 0.1)
    mask = np.zeros(out.shape, dtype=np.uint8)
    mask[cut] = np.clip((1.0 - (bank[cut] - level[cut]) / height[cut]) * (BED_MASK - 1), 1, BED_MASK - 1).astype(np.uint8)
    out[cut] = bank[cut]
    wet = offset > 0
    t = np.clip(offset / np.maximum(2.5, 0.25 * width), 0.0, 1.0)
    out[wet] = (level - 0.15 - (depth - 0.15) * (1.0 - (1.0 - t) ** 2))[wet]
    mask[wet] = (BED_MASK + 55 * t[wet]).astype(np.uint8)
    return out, mask


# --- roads ------------------------------------------------------------------------------------------

def grade_roads(ground: np.ndarray, roads, city: CitySquare, half_widths: Mapping[str, float], shoulder: float) -> np.ndarray:
    """Level the ground across each road and smooth it along the road, fading out over the shoulder."""
    size = city.size
    total = np.zeros((size, size), dtype=np.float64)
    count = np.zeros((size, size), dtype=np.int32)
    half = np.zeros((size, size), dtype=np.float32)
    step = city.step / 2
    for coords, road_class in _lines(roads):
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
        np.maximum.at(half, (ri, ci), half_widths[road_class])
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

    Channel widths are estimates, so a riverside road can fall in the water. A stretch much longer than a
    crossing is a road on the bank, and the channel has to give way to it.
    """
    size = city.size
    keep = np.zeros((size, size), dtype=bool)
    reach = np.zeros((size, size), dtype=np.float32)
    step = city.step / 2
    for coords, road_class in _lines(roads):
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
            if wet[run[0]] and len(run) * step > max(60.0, 2.0 * crossing + 20.0):
                keep[r[run], c[run]] = True
                reach[r[run], c[run]] = half_widths[road_class] + 2.0
    if not keep.any():
        return keep
    dist, (rr, cc) = distance_transform_edt(~keep, return_indices=True)
    return dist * city.step <= reach[rr, cc]


# --- stage ------------------------------------------------------------------------------------------

def _open_water(landcover: np.ndarray, sea: np.ndarray, ground: np.ndarray, near_line: np.ndarray, city: CitySquare) -> np.ndarray:
    """Mapped water that joins a waterway line, low enough to be river or canal rather than a hill pond."""
    water = gaussian_filter((landcover == 80).astype(np.float32), 5.0 / city.step) > 0.5
    water &= ground < 6.0
    parts, n = label(water | sea, structure=np.ones((3, 3), dtype=int))
    if not n:
        return water
    keep = np.zeros(n + 1, dtype=bool)
    keep[np.unique(parts[near_line & water])] = True
    keep[np.unique(parts[sea])] = True
    keep[0] = False
    return keep[parts] & water & ~sea


def fine_ground(cfg: Mapping, grid: Grid, ground30: np.ndarray, sea30: np.ndarray, dem: np.ndarray, landcover: np.ndarray,
                area30: np.ndarray, buildings: np.ndarray, waterways, roads, city: CitySquare) -> dict[str, np.ndarray]:
    gcfg = cfg["ground"]
    size, step = city.size, city.step
    # Round off the 30 m stair steps of the shore. The sea plane runs on under the land, which hides it.
    sea = gaussian_filter(upsample(sea30.astype(np.float32), city, 1), 12.0 / step) >= 0.5
    flat = np.clip(upsample(flatness(np.where(sea30, 0, ground30), grid.cell), city, 1), 0, 1)
    land30 = np.where(sea30, np.nan, ground30)
    holes = ~np.isfinite(land30)
    if holes.any():
        rr, cc = distance_transform_edt(holes, return_distances=False, return_indices=True)
        land30 = land30[rr, cc]
    smooth = upsample(land30, city, 3)
    surface = np.where(sea, smooth, dem)
    base = np.maximum(surface + (smooth - surface) * flat, 0.6)

    # Rebuild the flat land beside rivers from the ground just outside them, so banks are crisp edges
    # instead of the wide troughs a 30 m grid leaves behind.
    line_mask = np.zeros((size, size), dtype=bool)
    area = upsample(_local_max(area30, 1), city, 1)
    for coords, _ in _lines(waterways):
        p = _densify(coords, step)
        c, r = np.rint((p[:, 0] - city.west) / step).astype(int), np.rint((city.north - p[:, 1]) / step).astype(int)
        ok = (c >= 0) & (r >= 0) & (c < size) & (r < size)
        line_mask[r[ok], c[ok]] = True
    line_dist = distance_transform_edt(~line_mask).astype(np.float32) * step
    open_water = _open_water(landcover, sea, base, line_dist < 25.0, city)
    # Mapped water hugging the shore belongs to the bay; the rest must lie along a waterway.
    sea |= open_water & (distance_transform_edt(~sea) * step < 30.0) & (line_dist > 40.0)
    open_water &= ~sea & (line_dist < 350.0)
    trough = (line_dist < 28.0) | (distance_transform_edt(~open_water) * step < 18.0)
    rr, cc = distance_transform_edt(trough | sea, return_distances=False, return_indices=True)
    filled = gaussian_filter(base[rr, cc], 14.0 / step)
    fill_weight = gaussian_filter((trough | sea).astype(np.float32), 8.0 / step)
    land = base + np.maximum(filled - base, 0.0) * np.clip(fill_weight * 1.6, 0, 1) * flat

    land = grade_roads(land, roads, city, gcfg["road_half_width_m"], float(gcfg["road_shoulder_m"]))
    land = np.maximum(land, 0.6)

    stations = build_stations(waterways, city, dem, land, area, float(gcfg["channel_width_factor"]))
    index, dist = _nearest_station(stations, city)
    width = stations.width[index].astype(np.float32)
    level = stations.level[index].astype(np.float32)
    depth = stations.depth[index].astype(np.float32)
    offset = river_offset(dist, width, open_water, buildings, step)
    beside = roads_along_water(offset, roads, city, gcfg["road_half_width_m"])
    if beside.any():
        offset = np.minimum(offset, distance_transform_edt(~beside).astype(np.float32) * step - 1.0)
    # Water has no steps in it: ease the level between a river and what joins it.
    wetted = (offset > -8.0).astype(np.float32)
    eased = gaussian_filter(level * wetted, 15.0 / step) / np.maximum(gaussian_filter(wetted, 15.0 / step), 1e-3)
    level = np.where(wetted > 0, eased, level).astype(np.float32)
    shore = signed_distance(sea, step)
    # Where the river meets the bay its surface settles to sea level.
    level = np.where(shore > -60.0, np.minimum(level, WATER_LEVEL_MIN_M + np.maximum(-shore, 0.0) * 0.01), level)
    carved, channel = carve(land, offset, level, depth, width, float(gcfg["bank_slope"]))

    # Sea floor: shelve from the shore line to the synthetic depth the 30 m terrain already uses.
    tcfg = cfg["terrain"]
    d = np.maximum(shore, 0.0)
    deep = float(tcfg["sea_min_depth_m"]) + float(tcfg["sea_depth_slope"]) * d
    floor = -np.minimum(np.minimum(0.25 + 0.12 * d, deep), float(tcfg["sea_max_depth_m"]))
    # The mouth is scoured by the river, so it drops off quickly instead of shelving like a beach.
    open_sea = distance_transform_edt(distance_transform_edt(sea) * step <= OPEN_SEA_M) * step <= OPEN_SEA_M
    open_sea &= sea
    mouth = sea & ~open_sea & (line_dist < 110.0)
    floor = np.where(mouth, np.minimum(floor, -np.minimum(0.4 + 0.5 * d, 2.5)), floor)
    fine = np.where(sea, np.where(offset > 0, np.minimum(floor, carved), floor), carved)
    channel = np.where(sea, 0, channel)

    # Meet the 30 m terrain exactly on the edge of the square.
    ramp = np.minimum(np.arange(size), np.arange(size)[::-1]) * step
    inner = smoothstep(0.0, float(gcfg["edge_blend_m"]), np.minimum(ramp[None, :], ramp[:, None]))
    fine = upsample(ground30, city, 1) * (1 - inner) + fine * inner
    channel = np.where(inner > 0.5, channel, 0).astype(np.uint8)

    # Low-water surface, carried slightly under the banks so the ground itself draws the water's edge. It also
    # covers the narrow part of the mouth, where the DEM already reads as sea, and fades out at the open bay.
    wet = (((offset > -5.0) & ~(shore > step)) | (signed_distance(mouth, step) > -5.0)) & (inner > 0.5)
    seaward = smoothstep(-260.0, -10.0, signed_distance(open_sea, step))
    bay = seaward * smoothstep(0.05, 0.45, gaussian_filter(sea.astype(np.float32), 20.0 / step))
    r, c = np.nonzero(wet)
    i = index[r, c]
    water = np.column_stack((c, r, level[r, c], depth[r, c], stations.flow_e[i], -stations.flow_n[i], bay[r, c])).astype(np.float32)
    return {"height": fine.astype(np.float32), "channel": channel, "water": water, "offset": offset}


def _local_max(values: np.ndarray, radius: int) -> np.ndarray:
    from scipy.ndimage import maximum_filter
    return maximum_filter(values, size=2 * radius + 1)


def encode_height(height: np.ndarray) -> np.ndarray:
    return np.rint((height - HEIGHT_OFFSET_M) / HEIGHT_SCALE_M).clip(0, 65535).astype("<u2")


def ground(cfg: Mapping | None = None) -> None:
    import geopandas as gpd
    from rasterio.enums import Resampling
    from rasterio.features import rasterize

    from .terrain import _dem_paths, reproject_to_grid, worldcover_paths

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
    fine_grid = city.as_grid(grid)
    layers = {name: gpd.read_file(osm / f"{name}.gpkg").to_crs(grid.crs) for name in ("waterways", "roads", "buildings")}
    buildings = rasterize(((g, 1) for g in layers["buildings"].geometry if g is not None and not g.is_empty),
                          out_shape=(city.size, city.size), transform=fine_grid.transform(), fill=0, dtype="uint8").astype(bool)
    result = fine_ground(
        cfg, grid, ground30, sea,
        reproject_to_grid(_dem_paths(cfg), fine_grid, Resampling.cubic),
        reproject_to_grid(worldcover_paths(cfg), fine_grid, Resampling.nearest),
        flow_accumulation(height, sea) * grid.cell ** 2 / 1e6,
        buildings, layers["waterways"], layers["roads"], city,
    )
    encode_height(result["height"]).tofile(out / "city-height.u16")
    result["channel"].tofile(out / "city-channel.u8")
    result["water"].astype("<f4").tofile(out / "city-water.f32")
    header = {
        "size": city.size, "cellSize": city.step, "west": city.west, "north": city.north,
        "row0": city.row0, "col0": city.col0, "cells": city.cells,
        "heightScale": HEIGHT_SCALE_M, "heightOffset": HEIGHT_OFFSET_M,
        "bedMask": BED_MASK, "waterVertices": int(len(result["water"])),
        "note": "Interpolated from the 30 m Copernicus DEM. Channel widths, depths, banks and road grades are estimates, not survey data.",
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
