"""Shore and river mouths outside the fine city square, for drawing only.

There the ground is the 30 m grid, whose shore comes from the satellite heights and can miss the mapped one by a cell
or two. This module works out new heights for the cells around the mapped shore, so that the drawn triangles pass
through sea level where OpenStreetMap has the water's edge. Heights and depths beside the shore are estimates. The
flood calculation keeps reading the untouched ``ground.f32`` and ``sea.u8``.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import scipy.sparse as sp
import shapely
from scipy.ndimage import distance_transform_edt, gaussian_filter, label

from .channels import RUNNING, polygons
from .grid import Grid

REACH_M = 45.0        # how far from the mapped edge heights may change: any triangle on it has its corners closer
LOW_RIVER_M = 4.0     # a river this low beside the bay stands at sea level
RIVER_HALF_M = 17.0   # a narrower channel falls between the 30 m cells, so it is drawn this wide
ROOM_M = 12.0         # clear ground that such a river needs on each side of its middle
DRY_M = 0.5           # lowest ground under houses and roads
WET_M = -0.4          # highest bed in the middle of a river
OWN_SIDE_M = 22.0
SHORE_SLOPE = 0.08
RAISE_M, DIG_M = 3.0, 1.5  # fitting may not raise or dig further than this
MESH_EDGES = np.array([[0, 1, 1], [1, 1, 1], [1, 1, 0]])  # neighbours that share a side of a drawn triangle


@dataclass
class LowWater:
    """Mapped water at sea level."""
    shape: object   # sea and river mouths together, rivers at least as wide as the grid can draw
    rivers: list    # the river areas as mapped
    lines: object   # their centre lines
    ocean: object


def low_water(kinds, shapes, waterways, houses: np.ndarray, ground: np.ndarray, sea: np.ndarray, grid: Grid) -> LowWater:
    """The mapped sea and the stretches of river that reach it over low ground.

    A river stops where *houses* stand so close to its middle that the 30 m cells cannot draw both.
    """
    shapes = shapely.make_valid(np.asarray(shapes, dtype=object))
    kinds = np.asarray(kinds, dtype=object)
    ocean = shapely.union_all(shapes[kinds == "ocean"])
    running = shapely.union_all(shapes[np.isin(kinds, RUNNING)])
    r, c = np.nonzero(sea | (ground < LOW_RIVER_M))
    e, n = grid.west + c * grid.cell, grid.north - (r + 1) * grid.cell
    cells = shapely.box(e, n, e + grid.cell, n + grid.cell)
    tree = shapely.STRtree(cells)
    beside = np.unique(tree.query(polygons(running), predicate="intersects")[1]) if not running.is_empty else []
    low = running.intersection(shapely.union_all(cells[beside])) if len(beside) else shapely.Polygon()
    if len(houses):
        middle = shapely.get_parts(shapely.segmentize(shapely.union_all(np.asarray(waterways, dtype=object)).intersection(low), 5.0))
        spots = shapely.points(shapely.get_coordinates(middle))
        near = np.unique(shapely.STRtree(spots).query(houses, predicate="dwithin", distance=ROOM_M)[1])
        low = low.difference(shapely.union_all(shapely.buffer(spots[near], ROOM_M)))
    rivers = [p for p in polygons(low) if p.distance(ocean) < 5.0]
    mouths = shapely.union_all(rivers)
    lines = shapely.union_all(np.asarray(waterways, dtype=object)).intersection(mouths)
    lines = shapely.union_all([p for p in shapely.get_parts(lines) if p.length > 0 and p.geom_type == "LineString"])
    return LowWater(shapely.union_all([ocean, mouths, lines.buffer(RIVER_HALF_M)]), rivers, lines, ocean)


def signed_distance(shape, points: np.ndarray) -> np.ndarray:
    """Metres from each point to the outline of *shape*, positive on land."""
    shapely.prepare(shape)
    edge = shapely.STRtree(shapely.get_parts(shapely.segmentize(shapely.boundary(shape), 200.0)))
    _, d = edge.query_nearest(points, return_distance=True, all_matches=False)
    return np.where(shapely.contains(shape, points), -d, d)


def corner_weights(e: np.ndarray, n: np.ndarray, grid: Grid) -> sp.csr_matrix:
    """How much each cell centre counts for the height at each point, in the two triangles that the browser draws."""
    col = np.clip((np.asarray(e) - grid.west) / grid.cell - 0.5, 0, grid.width - 1.001)
    row = np.clip((grid.north - np.asarray(n)) / grid.cell - 0.5, 0, grid.height - 1.001)
    c, r = col.astype(int), row.astype(int)
    fx, fz = col - c, row - r
    i = r * grid.width + c
    upper = fx + fz <= 1
    corner = np.where(upper, i, i + grid.width + 1)
    weights = np.where(upper, [1 - fx - fz, fx, fz], [fx + fz - 1, 1 - fz, 1 - fx])
    rows = np.tile(np.arange(len(i)), 3)
    cols = np.concatenate((corner, i + 1, i + grid.width))
    return sp.csr_matrix((weights.ravel(), (rows, cols)), shape=(len(i), grid.width * grid.height))


def settle(height: np.ndarray, free: np.ndarray, low: np.ndarray, high: np.ndarray, rules: list[tuple[sp.csr_matrix, float, int]],
           rounds: int = 80) -> np.ndarray:
    """Move the free heights a little at a time until the points of each rule are at, above (+1) or below (-1) its target.
    They stay between *low* and *high*.

    Where rules contradict each other they meet halfway; the last two get extra rounds of their own.
    """
    h = height.astype(np.float64).ravel()
    movable = np.nonzero(free.ravel())[0]
    ready = []
    for weights, target, side in rules:
        own = weights[:, movable]
        total = np.asarray(own.sum(axis=1)).ravel()
        use = total > 0.5  # the others depend mostly on heights that are fixed
        ready.append((weights[use], own[use].T.tocsr(), total[use], target, side))
    for step in range(rounds + rounds // 2):
        for weights, back, total, target, side in ready if step < rounds else ready[-2:]:
            miss = target - weights @ h
            wrong = miss * side > 0 if side else np.ones(len(miss), dtype=bool)
            pull = back @ np.where(wrong, miss / total, 0.0)
            h[movable] += pull / np.maximum(back @ wrong.astype(np.float64), 0.05)
        h[movable] = np.clip(h[movable], low.ravel()[movable], high.ravel()[movable])
    return h.reshape(height.shape)


def _along(shape, step: float) -> np.ndarray:
    return shapely.get_coordinates(shapely.segmentize(shape, step))


def dry_points(footprints: np.ndarray, road_lines, water, rivers) -> np.ndarray:
    """Points of buildings that stand on land and across roads that run on land.

    Close to the centre lines in *rivers* a road says nothing: it may be about to cross, and gets a deck there.
    """
    points = [shapely.get_coordinates(shapely.centroid(footprints)), _along(footprints, 5.0)]
    for coords, half in road_lines:
        p = shapely.get_coordinates(shapely.segmentize(shapely.linestrings(coords), 5.0))
        along = np.gradient(p, axis=0) if len(p) > 1 else np.zeros_like(p)
        across = np.column_stack((-along[:, 1], along[:, 0])) / np.maximum(np.hypot(*along.T), 1e-9)[:, None]
        points += [p, p + (half + 1.0) * across, p - (half + 1.0) * across]
    out = np.concatenate(points)
    on_road = np.arange(len(out)) >= len(points[0]) + len(points[1])
    shapely.prepare(water)
    free = on_road & (shapely.contains_xy(water, out[:, 0], out[:, 1]) | shapely.dwithin(rivers, shapely.points(out), 30.0))
    return out[~free]


def drawn_heights(ground: np.ndarray, sea: np.ndarray, grid: Grid, water: LowWater, dry: np.ndarray,
                  known, fixed: np.ndarray) -> np.ndarray:
    """The 30 m heights to draw. *known* is the area the map covers; cells in *fixed* stay as they are."""
    c, r = np.meshgrid(np.arange(grid.width), np.arange(grid.height))
    centres = shapely.points(grid.west + (c + 0.5) * grid.cell, grid.north - (r + 0.5) * grid.cell)
    inner = shapely.buffer(known, -60.0)
    d = signed_distance(water.shape, centres.ravel()).reshape(ground.shape)
    free = ~fixed & shapely.contains(inner, centres) & ((np.abs(d) < REACH_M) | (sea != (d < 0)) | (~sea & (ground < 0.2)))

    rr, cc = distance_transform_edt(sea, return_distances=False, return_indices=True)
    inland = gaussian_filter(ground[rr, cc], 2.0)
    land = np.where(sea, inland, ground)
    land = np.clip(land, np.minimum(DRY_M + SHORE_SLOPE * d, 2.0), 0.3 + 0.35 * np.maximum(d, 0.0))
    out = np.where(free, np.where(d >= 0, land, -np.maximum(SHORE_SLOPE * -d, 0.3)), ground)

    edge = _along(shapely.boundary(water.shape), 7.5)
    edge = edge[shapely.contains_xy(inner, edge[:, 0], edge[:, 1])]
    # A narrow river takes the width that the cells allow, as long as its middle is wet.
    edge = edge[~shapely.dwithin(water.lines, shapely.points(edge), RIVER_HALF_M + 5.0)]
    middle = _along(water.lines.buffer(4.0), 4.0)
    # The farther from the edge, the less a cell may cross sea level, so no spit or inlet appears that is not mapped.
    across = 1.0 - np.abs(d) / OWN_SIDE_M
    low = np.minimum(out, np.where(d > 0, -DIG_M * across, -DIG_M).clip(max=0.3))
    high = np.maximum(out, np.where(d < 0, RAISE_M * across, RAISE_M).clip(min=-0.3))
    out = settle(out, free, low, high, [(corner_weights(*p.T, grid), target, side) for p, target, side in
                             ((edge, 0.0, 0), (middle, WET_M, -1), (dry, DRY_M, 1)) if len(p)])
    out = np.where(free, out, ground)
    # Where houses leave a narrow river no room, only pools would remain. The ground stays closed there.
    pool, _ = label(out < 0, structure=MESH_EDGES)
    joined = np.isin(pool, np.unique(pool[sea & (d < -REACH_M)]))
    return np.where((out < 0) & ~joined, np.maximum(ground, DRY_M), out).astype(np.float32)


LAND, SEA, RIVER = 0, 1, 2


def water_kind(drawn: np.ndarray, mouths: LowWater, grid: Grid) -> np.ndarray:
    """Land, sea or river mouth for every cell. A river has no beaches, so the browser has to tell them apart."""
    kind = np.where(drawn < 0, SEA, LAND).astype(np.uint8)
    r, c = np.nonzero(kind == SEA)
    points = shapely.points(grid.west + (c + 0.5) * grid.cell, grid.north - (r + 0.5) * grid.cell)
    river = shapely.dwithin(shapely.union_all(mouths.rivers), points, REACH_M) & (shapely.distance(mouths.ocean, points) > grid.cell)
    kind[r[river], c[river]] = RIVER
    return kind


def encode_shore(before: np.ndarray, after: np.ndarray, kind: np.ndarray) -> bytes:
    """Only the changed cells: their indices as u32, then their new heights as f32, then what they are as u8."""
    cells = np.nonzero(np.abs(after - before).ravel() > 0.01)[0]
    return cells.astype("<u4").tobytes() + after.ravel()[cells].astype("<f4").tobytes() + kind.ravel()[cells].astype("u1").tobytes()


def apply_shore(heights: np.ndarray, data: bytes) -> np.ndarray:
    count = len(data) // 9
    out = np.array(heights, dtype=np.float32)
    out.ravel()[np.frombuffer(data, "<u4", count)] = np.frombuffer(data, "<f4", count, count * 4)
    return out
