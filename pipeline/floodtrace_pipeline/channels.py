"""Shapes of the rivers, streams and shore in the fine city square, as outlines in metres.

Where OpenStreetMap maps a water area, its outline is the water's edge. Many waterways are only a line, drawn by
hand. Their channel is an estimate: it is laid in the middle of the building-free gap around the line, moved by a
few metres at most, and kept narrower than that gap.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import shapely
from scipy.ndimage import distance_transform_edt, gaussian_filter1d, minimum_filter1d
from scipy.spatial import cKDTree

RUNNING = ("river", "canal", "drain")  # mapped areas that flow; the other kinds are still water or sea
MAX_SHIFT_M = 5.0      # how far a hand-drawn line may be moved
BANK_M = 1.0           # dry strip between the water and a building
MIN_HALF_M = 1.9       # half a channel that the 3.75 m samples can still draw without gaps
SLOPPY_M = 15.0        # a line that leaves its own mapped area by less than this and returns still belongs to it
NOOK_M = 2.5           # slivers of water between houses narrower than twice this are filled in
CORNER_M = 3.0         # rounding where a stream meets a river


def polygons(shape) -> list:
    """The polygons in a shape, without the stray lines and points that cutting leaves behind."""
    return [p for p in shapely.get_parts(shapely.get_parts([shape])) if p.geom_type == "Polygon" and not p.is_empty]


def edge_distance(shape, city, reach: float = 60.0) -> np.ndarray:
    """Metres from every fine sample to the outline of *shape*, positive inside. Exact near the outline."""
    from rasterio.features import rasterize
    from rasterio.transform import from_origin

    size, step = city.size, city.step
    parts = polygons(shape)
    if not parts:
        return np.full((size, size), -1e6, dtype=np.float32)
    inside = rasterize(((p, 1) for p in parts), out_shape=(size, size), fill=0, dtype="uint8",
                       transform=from_origin(city.west - step / 2, city.north + step / 2, step, step)).astype(bool)
    tree = cKDTree(shapely.get_coordinates(shapely.segmentize(shapely.boundary(parts), 0.3)))
    if inside.all() or not inside.any():
        rough = np.full(inside.shape, 1e6, dtype=np.float32)
        near = np.ones(inside.shape, dtype=bool)
    else:
        rough = np.where(inside, distance_transform_edt(inside), distance_transform_edt(~inside)).astype(np.float32) * step
        near = rough < reach
    r, c = np.nonzero(near)
    rough[near] = np.minimum(tree.query(np.column_stack((city.west + c * step, city.north - r * step)), workers=-1)[0], 1e6)
    return np.where(inside, rough, -rough)


class Clearance:
    """Distance from any point to the nearest building, negative inside one."""

    def __init__(self, footprints) -> None:
        self.shapes = np.asarray(footprints, dtype=object)
        self.inside = shapely.STRtree(self.shapes)
        points = shapely.get_coordinates(shapely.segmentize(shapely.boundary(self.shapes), 0.5)) if len(self.shapes) else np.zeros((0, 2))
        self.edge = cKDTree(points) if len(points) else None

    def __call__(self, points: np.ndarray) -> np.ndarray:
        flat = np.asarray(points, dtype=np.float64).reshape(-1, 2)
        if self.edge is None:
            return np.full(np.shape(points)[:-1], 1e6)
        out = self.edge.query(flat, workers=-1)[0]
        hit = np.unique(self.inside.query(shapely.points(flat), predicate="intersects")[0])
        out[hit] *= -1.0
        return out.reshape(np.shape(points)[:-1])


class RoadClearance:
    """Distance from any point to the edge of the nearest carriageway."""

    def __init__(self, lines: list[tuple[np.ndarray, float]]) -> None:
        points, half = [], []
        for coords, width in lines:
            p = shapely.get_coordinates(shapely.segmentize(shapely.linestrings(coords), 2.0))
            points.append(p)
            half.append(np.full(len(p), width))
        self.tree = cKDTree(np.concatenate(points)) if points else None
        self.half = np.concatenate(half) if half else np.zeros(0)

    def __call__(self, points: np.ndarray) -> np.ndarray:
        if self.tree is None:
            return np.full(np.shape(points)[:-1], 1e6)
        d, i = self.tree.query(points, workers=-1)
        return d - self.half[i]


# --- lines without a mapped area --------------------------------------------------------------------

def chains(count: int, links: np.ndarray) -> tuple[list[np.ndarray], np.ndarray]:
    """Runs of linked nodes between junctions and ends, and the number of links at every node."""
    neighbours: list[list[int]] = [[] for _ in range(count)]
    for a, b in links:
        if b not in neighbours[a]:
            neighbours[a].append(int(b))
            neighbours[b].append(int(a))
    degree = np.array([len(n) for n in neighbours], dtype=int)
    seen: set[tuple[int, int]] = set()
    out = []

    def walk(start: int, following: int) -> None:
        run = [start]
        before, here = start, following
        seen.add((before, here))
        while True:
            run.append(here)
            seen.add((here, before))
            if degree[here] != 2 or here == start:
                break
            after = neighbours[here][0] if neighbours[here][0] != before else neighbours[here][1]
            before, here = here, after
            seen.add((before, here))
        out.append(np.array(run))

    ends = np.nonzero((degree > 0) & (degree != 2))[0]
    for node in [*ends, *np.nonzero(degree == 2)[0]]:
        for other in neighbours[node]:
            if (node, other) not in seen:
                walk(int(node), other)
    return out, degree


@dataclass
class Fit:
    """Where the channel of each station really runs."""
    points: np.ndarray  # stations moved into the gap between the buildings
    half: np.ndarray    # half width of the channel there
    mapped: np.ndarray  # stations whose water's edge is a mapped area


def _shortfall(points: np.ndarray, need: np.ndarray, buildings: Clearance, roads: RoadClearance) -> np.ndarray:
    """How badly a channel that needs *need* metres on each side fits at *points*. Buildings count more than roads."""
    return np.maximum(need - buildings(points), 0.0) ** 2 + 0.3 * np.maximum(need - roads(points), 0.0) ** 2


def _cheapest_path(cost: np.ndarray, stiffness: float) -> np.ndarray:
    """One column per row, moving by at most one column at a time, with the smallest total cost."""
    rows, cols = cost.shape
    total = cost[0].copy()
    came = np.zeros((rows, cols), dtype=np.int64)
    for i in range(1, rows):
        wall = np.r_[np.inf, total, np.inf]
        options = np.stack((wall[1:-1], wall[:-2] + stiffness, wall[2:] + stiffness))
        best = options.argmin(axis=0)
        came[i] = np.arange(cols) + np.array([0, -1, 1])[best]
        total = options.min(axis=0) + cost[i]
    path = np.zeros(rows, dtype=np.int64)
    path[-1] = int(total.argmin())
    for i in range(rows - 1, 0, -1):
        path[i - 1] = came[i, path[i]]
    return path


def fit_channels(points: np.ndarray, links: np.ndarray, guess: np.ndarray, area_depth: np.ndarray,
                 buildings: Clearance, roads: RoadClearance) -> Fit:
    """Move the stations of unmapped waterways into the gap between the buildings and size the channel to it.

    *guess* is the width expected from the upstream area and *area_depth* the distance to the edge of the mapped
    water, positive inside it. The shift is a cheapest path over side steps of half a metre: clear of buildings
    first, then roads, then as close to the mapped line and as straight as possible.
    """
    runs, degree = chains(len(points), links)
    mapped = area_depth > 0
    for run in runs:
        # A hand-drawn river line can slip out of its own mapped area for a while.
        for part in np.split(np.arange(len(run)), np.nonzero(np.diff(mapped[run].astype(int)))[0] + 1):
            between = part[0] > 0 and part[-1] < len(run) - 1
            if between and not mapped[run[part[0]]] and area_depth[run[part]].min() > -SLOPPY_M:
                mapped[run[part]] = True
    want = guess / 2 + BANK_M
    side = np.arange(-MAX_SHIFT_M, MAX_SHIFT_M + 0.1, 0.5)
    shift = np.zeros_like(points)

    # Junctions first, so that everything that meets there moves together.
    around = np.stack(np.meshgrid(side, side), axis=-1).reshape(-1, 2)
    around = around[np.hypot(*around.T) <= MAX_SHIFT_M]
    joints = np.nonzero((degree > 2) & ~mapped)[0]
    if len(joints):
        spots = points[joints][:, None] + around[None]
        cost = _shortfall(spots, want[joints][:, None], buildings, roads) + 0.05 * (around ** 2).sum(axis=1)
        shift[joints] = around[cost.argmin(axis=1)]

    half = np.zeros(len(points))
    for run in runs:
        if mapped[run].all():
            continue
        p = points[run]
        along = np.gradient(np.column_stack([gaussian_filter1d(p[:, k], 3.0, mode="nearest") for k in (0, 1)]), axis=0)
        along /= np.maximum(np.hypot(*along.T), 1e-9)[:, None]
        normal = np.column_stack((-along[:, 1], along[:, 0]))
        cost = _shortfall(p[:, None] + side[None, :, None] * normal[:, None], want[run][:, None], buildings, roads)
        cost = np.where(mapped[run][:, None], 0.0, cost) + 0.05 * side ** 2
        for end in (0, -1):
            if degree[run[end]] > 2 or mapped[run[end]]:
                held = np.abs(side - shift[run[end]] @ normal[end]).argmin()
                cost[end, np.arange(len(side)) != held] = 1e9
        moved = gaussian_filter1d(side[_cheapest_path(cost, 0.3)], 2.0, mode="nearest")[:, None] * normal
        # Ends that other lines share must land exactly on the shared point.
        reach = np.arange(len(run))
        for end, steps in ((0, reach), (-1, reach[::-1])):
            if degree[run[end]] > 2 or mapped[run[end]]:
                moved += (shift[run[end]] - moved[end]) * np.clip(1.0 - steps / 6.0, 0.0, 1.0)[:, None]
        shift[run] = moved
        room = np.maximum(buildings(p + moved) - BANK_M, MIN_HALF_M)
        fits = np.minimum(np.maximum(guess[run] / 2, MIN_HALF_M), np.where(mapped[run], np.inf, room))
        half[run] = np.minimum(fits, gaussian_filter1d(minimum_filter1d(fits, 5, mode="nearest"), 4.0, mode="nearest"))
    return Fit(points + shift, half, mapped)


def ribbons(points: np.ndarray, half: np.ndarray, links: np.ndarray):
    """One shape that covers every link with its own half width at each end."""
    links = np.asarray(links).reshape(-1, 2)
    a, b = links[:, 0], links[:, 1]
    use = (half[a] > 0) & (half[b] > 0)
    lines = shapely.linestrings(np.stack((points[a[use]], points[b[use]]), axis=1))
    return shapely.union_all(shapely.buffer(lines, (half[a[use]] + half[b[use]]) / 2, quad_segs=6))


# --- all the water together -------------------------------------------------------------------------

@dataclass
class WaterShapes:
    running: object  # rivers, streams, canals
    still: list      # ponds and basins that touch nothing else
    sea: object


def split_mapped(kinds, shapes, bounds) -> WaterShapes:
    """Sort the mapped areas inside *bounds* into running water, still water and sea.

    A harbour basin or dock that touches the ocean is part of the bay, and a "pond" that opens into a river is a ditch.
    """
    kinds = np.asarray(kinds, dtype=object)
    shapes = shapely.make_valid(np.asarray(shapes, dtype=object))
    near = shapely.intersects(shapes, bounds)
    kinds, shapes = kinds[near], shapes[near]
    running = np.isin(kinds, RUNNING)
    sea = kinds == "ocean"
    if sea.any():
        sea = sea | (~running & (shapely.distance(shapes, shapely.union_all(shapes[sea])) < 1.0))
    if running.any():
        running = running | (~sea & (shapely.distance(shapes, shapely.union_all(shapes[running])) < 1.0))
    cut = bounds.buffer(200.0)
    return WaterShapes(shapely.union_all(shapes[running]).intersection(cut), polygons(shapely.union_all(shapes[~running & ~sea])),
                       shapely.union_all(shapes[sea]).intersection(cut))


def standing_in_water(footprints: np.ndarray, water, structures: np.ndarray) -> np.ndarray:
    """True for buildings that really are over the water: nearly all of it inside a mapped area, or on a mapped pier.

    A house that only straddles the mapped edge is no proof of stilts. Outlines are drawn by hand and miss the bank
    by a few metres, so there the bank gives way instead.
    """
    area = np.maximum(shapely.area(footprints), 1e-6)
    out = np.zeros(len(footprints), dtype=bool)
    tree = shapely.STRtree(footprints)
    touched = np.unique(tree.query(polygons(water), predicate="intersects")[1]) if not water.is_empty else np.zeros(0, int)
    shapely.prepare(water)
    out[touched] = shapely.area(shapely.intersection(footprints[touched], water)) > 0.9 * area[touched]
    if len(structures):
        on_pier = np.unique(tree.query(structures, predicate="intersects")[1])
        out[np.intersect1d(on_pier, touched)] = True
    return out


def yield_to_buildings(shape, footprints: np.ndarray):
    """Pull the water's edge back from buildings that stand on land, and round off what that leaves."""
    if shape.is_empty or not len(footprints):
        return shape
    beside = footprints[np.unique(shapely.STRtree(footprints).query(polygons(shape), predicate="dwithin", distance=BANK_M)[1])]
    if not len(beside):
        return shape
    return shape.difference(shapely.union_all(shapely.buffer(beside, BANK_M, join_style="mitre"))).buffer(-NOOK_M).buffer(NOOK_M)
