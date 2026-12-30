"""Put every footprint on land, off the roads and clear of its neighbours, moving as little as possible.

Footprints, roads and rivers are drawn by different people from different pictures, and road and river widths
are partly estimates, so some houses end up a little way into a street or a stream. This stage decides what to do
with each of them by fixed rules: leave real cases alone, else move, else trim, and remove only machine-detected
shapes that stand mostly in the way. The results are estimates of where the walls are, not a survey.

The mapped sources stay as they are. The corrections go to ``pipeline/work/osm/placement.gpkg``. The ``buildings`` and
``gapfill-pack`` stages apply them when they pack the footprints for the browser, and this stage runs both at its end.

The machine-detected footprints get no general shift. Compared with Google's presence raster they lie up to 10 m off the
mapped buildings, but the direction changes across the city, and moving them that way would push them into their
mapped neighbours and, in most places, onto the roads. So there is no shift that the data agree on.
"""
from __future__ import annotations

import json
import math
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

import geopandas as gpd
import numpy as np
import shapely
import shapely.ops
from shapely import STRtree
from skimage.measure import find_contours

from .buildings import _KIND_OF_TAG, _grid_from_json, buildings
from .config import load_config, repo_path
from .gapfill import gapfill_pack
from .grid import Grid
from .shore import apply_shore

FILE = "placement.gpkg"
MAX_MOVE_M = 2.5
# A corrected wall keeps this far from the road or water where it can, which leaves room for its foot and pipes.
GAP_M = 0.3
STEP_M = 0.1
# Largest share of a footprint that may be cut off.
MAX_CUT = 0.25
# A mapped building that is still in the way after that may lose this much. Beyond it, one of two is a double drawing.
LAST_CUT = 0.5
# Less overlap than this cannot be seen, and is far below the accuracy of the maps.
TOLERANCE_M2 = 0.3
# Neighbours often share a wall, so shapes may touch or overlap by this much.
WALL_M = 0.1
# Two mapped buildings that overlap by more than this are set apart.
CLASH_M2 = 1.0
MIN_AREA_M2 = 6.0
MIN_WIDTH_M = 1.6
# A mapped building that lies this far inside mapped water stands there on purpose.
IN_WATER = 0.5
# Roads and their covered parts come from two copies of the map that differ by a few metres.
COVERED_MARGIN_M = 6.0
PIER_MARGIN_M = 2.0
PIER_WET_SHARE = 0.25  # a pier with less of it over water is part of the shore
# Smaller buildings that a road crosses are houses drawn in the wrong place, not gates or halls.
GATE_AREA_M2, HALL_AREA_M2 = 100.0, 300.0
# A road that comes out again on the other side needs an open ground floor, unless the building is a large works or mall.
OPEN_AREA_M2 = 1000.0
# A landmark's gardens and paving count up to this width. Wider plots have land of others inside the box.
WIDE_PLOT_M = 110.0
# With more of a building than this inside, a landmark's box reaches over somebody else's land.
PLOT_SHARE_M2 = 60.0
# Halls mapped in the sea at the water's edge that are no vessels. This one stands beside the Wawandue Fish Dock.
ON_A_QUAY = frozenset({1085548925})
QUAY_EDGE_M = 5.0
# Landmarks without a mapped outline are drawn about this wide.
POINT_LANDMARK_RADIUS_M = 6.0
DEFAULT_HALF_WIDTH_M = {"major": 4.75, "minor": 3.25, "local": 2.25}


# ---- What buildings must stay clear of ----

def spans(line, text: str) -> list:
    """The parts of a line that ``"0-0.4;0.9-1"`` names, as shares of its length."""
    parts = [tuple(map(float, part.split("-"))) for part in str(text or "").split(";") if part and part != "nan"]
    return [shapely.ops.substring(line, a, b, normalized=True) for a, b in parts if b > a]


def covered_areas(details: gpd.GeoDataFrame, margin_m: float = COVERED_MARGIN_M) -> np.ndarray:
    """Where a road runs under a roof or through a tunnel, so that a building above it is right."""
    return np.array([part.buffer(margin_m, cap_style="flat") for line, *texts in
                     zip(details.geometry, details["covered"], details["tunnel"]) for text in texts for part in spans(line, text)],
                    dtype=object)


def road_ribbons(roads: gpd.GeoDataFrame, covered: np.ndarray, half_widths: dict) -> np.ndarray:
    """The carriageways as areas, without their covered parts."""
    if "half_width_m" in roads:
        half = roads["half_width_m"].to_numpy(dtype=float)
    else:
        half = roads["road_class"].map(half_widths).to_numpy(dtype=float)
    ribbons = shapely.buffer(roads.geometry.to_numpy(), half, cap_style="flat", quad_segs=4)
    if len(covered):
        ribbons = shapely.difference(ribbons, shapely.union_all(covered))
    return ribbons[~shapely.is_empty(ribbons)]


def area_above(values: np.ndarray, level: float, west: float, north: float, cell: float) -> np.ndarray:
    """Polygons where a grid of samples, read bilinearly as the browser does, reaches *level*."""
    # Just below the level, because lines through samples of exactly that value would touch themselves.
    level -= 1e-3 * max(1.0, abs(level))
    padded = np.pad(values.astype(np.float32), 1, constant_values=min(float(values.min()), level) - 1.0)
    lines = [shapely.linestrings(np.column_stack((west + (line[:, 1] - 1) * cell, north - (line[:, 0] - 1) * cell)))
             for line in find_contours(padded, level) if len(line) > 3]
    return shapely.get_parts(shapely.build_area(shapely.geometrycollections(lines))) if lines else np.empty(0, dtype=object)


def in_squares(shapes: np.ndarray, size: float = 100.0) -> np.ndarray:
    """The same areas cut along a grid. A river in one piece has too many corners to compare with every house."""
    parts = shapely.get_parts(shapes)
    pieces = []
    for part in parts:
        shapely.prepare(part)
        x0, y0, x1, y1 = np.floor(np.array(part.bounds) / size).astype(int)
        cols, rows = (side.ravel() for side in np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1)))
        squares = shapely.box(cols * size, rows * size, (cols + 1) * size, (rows + 1) * size)
        squares = squares[shapely.intersects(part, squares)]
        full = shapely.contains(part, squares)
        pieces += [squares[full], shapely.get_parts(shapely.intersection(squares[~full], part))]
    cut = np.concatenate(pieces) if pieces else np.empty(0, dtype=object)
    return cut[shapely.area(cut) > 0]


def drawn_water(public: Path, grid: Grid) -> tuple[np.ndarray, np.ndarray]:
    """River beds and the bay, as the browser draws them."""
    head = json.loads((public / "terrain" / "city.json").read_text(encoding="utf-8"))
    shape, where = (head["size"], head["size"]), (head["west"], head["north"], head["cellSize"])
    channel = np.fromfile(public / "terrain" / "city-channel.u8", dtype=np.uint8).reshape(shape)
    height = np.fromfile(public / "terrain" / "city-height.u16", dtype="<u2").reshape(shape) * head["heightScale"] + head["heightOffset"]
    beds = area_above(channel, head["bedMask"], *where)
    low = area_above(-height, 0.0, *where)
    sea = np.fromfile(public / "terrain" / "sea.u8", dtype=np.uint8).reshape(grid.height, grid.width)
    mids = shapely.points(*(np.array(grid.cell_center(*np.nonzero(sea == 1)))))
    # Low ground behind the shore stays dry, because the bay is only drawn where the sea mask is.
    bay = low[np.unique(STRtree(low).query(mids, predicate="intersects")[1])] if len(low) else low
    # Around the fine square the 30 m ground is drawn, with the mapped shore in it.
    coarse = np.fromfile(public / "terrain" / "ground.f32", dtype="<f4").reshape(grid.height, grid.width)
    coarse = apply_shore(coarse, (public / "terrain" / "shore.bin").read_bytes())
    far = area_above(-coarse, 0.0, grid.west + grid.cell / 2, grid.north - grid.cell / 2, grid.cell)
    far = far[np.unique(STRtree(far).query(mids, predicate="intersects")[1])] if len(far) else far
    reach = (head["size"] - 1) * head["cellSize"]
    square = shapely.box(head["west"], head["north"] - reach, head["west"] + reach, head["north"])
    outside = shapely.difference(in_squares(far), square)
    return in_squares(beds), np.concatenate((in_squares(bay), outside[~shapely.is_empty(outside)]))


# ---- Moving and trimming one footprint ----

def _offsets(shape) -> np.ndarray:
    """Steps to try, nearest first: straight out from the building's own walls, and all around."""
    corners = shapely.get_coordinates(shapely.minimum_rotated_rectangle(shape))
    side = corners[1] - corners[0]
    own = math.atan2(side[1], side[0]) + np.arange(4) * math.pi / 2
    angles = np.concatenate((own, np.arange(16) * math.pi / 8))
    reach = np.arange(1, round(MAX_MOVE_M / STEP_M) + 1) * STEP_M
    steps = reach[:, None, None] * np.column_stack((np.cos(angles), np.sin(angles)))[None]
    return steps.reshape(-1, 2)


def _moved(shape, offsets: np.ndarray) -> np.ndarray:
    shift = np.repeat(offsets, shapely.get_num_coordinates(shape), axis=0)
    return shapely.transform(np.repeat(np.array([shape], dtype=object), len(offsets)), lambda points: points + shift)


def sensible(rest, before) -> bool:
    """Whether what is left of a building still looks like one."""
    return (rest.geom_type == "Polygon" and rest.area >= min(MIN_AREA_M2, 0.75 * before.area)
            and not rest.buffer(-min(MIN_WIDTH_M / 2, 0.3 * math.sqrt(before.area))).is_empty)


def _largest(shape):
    parts = [part for part in shapely.get_parts(shape) if part.geom_type == "Polygon"]
    return max(parts, key=shapely.area, default=shapely.Polygon())


def _straight_cut(shape, bad):
    """Cut a part off along one straight line that follows the edge it crosses the building with."""
    rest = shape.difference(bad)
    edge = shapely.get_coordinates(bad.boundary.intersection(shape.buffer(-0.02)))
    if len(edge) < 2 or rest.is_empty:
        return rest
    along = np.linalg.svd(edge - edge.mean(axis=0), full_matrices=False)[2][0]
    normal = np.array([-along[1], along[0]])
    if normal @ (shapely.get_coordinates(rest.centroid)[0] - edge.mean(axis=0)) < 0:
        normal = -normal
    # A hair further back, so that rounding does not leave a sliver.
    far = shapely.get_coordinates(bad) @ normal
    x0, y0, x1, y1 = shape.bounds
    size = 2 * math.hypot(x1 - x0, y1 - y0) + 10
    foot = normal * (far.max() + 0.02) + along * (along @ edge.mean(axis=0))
    corners = [foot - along * size, foot + along * size, foot + along * size - normal * size, foot - along * size - normal * size]
    return shape.difference(shapely.Polygon(corners))


def trim(shape, obstacle, limit: float = MAX_CUT):
    """The footprint without the part inside the obstacle, or None when too much or too odd a shape would go."""
    full = shapely.area(shape)

    def straight(area):
        rest = shape
        for bad in shapely.get_parts(shape.intersection(area)):
            if bad.area > 0.01:
                rest = _straight_cut(rest, bad)
        return rest

    for cut in (lambda: straight(obstacle.buffer(GAP_M)), lambda: straight(obstacle), lambda: shape.difference(obstacle).simplify(0.2)):
        rest = cut()
        rest = _largest(rest)
        if full - rest.area <= limit * full and sensible(rest, shape) and rest.intersection(obstacle).area <= TOLERANCE_M2:
            return rest
    return None


def comes_out(shape, lines) -> bool:
    """Whether a road runs in at one wall and out at another, so that solid walls would block it."""
    inside = shapely.line_merge(shapely.union_all(lines).intersection(shape))
    walls = shape.boundary
    return any(part.length > 5.0 and all(shapely.Point(part.coords[end]).distance(walls) < 0.1 for end in (0, -1))
               for part in shapely.get_parts(inside) if part.geom_type == "LineString")


def is_passage(shape, ribbon, service) -> bool:
    """Whether a road seems to run through the building on the ground floor, as at a gate or a loading bay.

    Either the building stands on both sides of the road, or a service road runs well into a large one.
    """
    sides = np.sort(shapely.area(shapely.get_parts(shape.difference(ribbon))))[::-1]
    if shape.area >= GATE_AREA_M2 and len(sides) > 1 and sides[1] > 0.15 * shape.area:
        return True
    return shape.area >= HALL_AREA_M2 and service.intersection(shape).length > 10.0


@dataclass
class Result:
    shape: object
    moved_m: float = 0.0
    cut: float = 0.0


def clear(shape, obstacle, neighbours, limit: float = MAX_CUT) -> Result | None:
    """Free a footprint from the obstacle without pushing it into a neighbour. None when that is not possible."""
    if shape.intersection(obstacle).area <= TOLERANCE_M2:
        return Result(shape)
    offsets = _offsets(shape)
    tries = _moved(shape, offsets)
    # What it overlaps already is not a new conflict.
    crowd = shapely.union_all(shapely.buffer(neighbours, -WALL_M)).difference(shape) if len(neighbours) else shapely.Polygon()
    shapely.prepare(crowd)
    room = ~shapely.intersects(crowd, tries)
    for margin in (GAP_M, -0.03):
        blocked = obstacle.buffer(margin)
        shapely.prepare(blocked)
        free = np.flatnonzero(room & ~shapely.intersects(blocked, tries))
        if len(free):
            break
    if len(free):
        return Result(tries[free[0]], moved_m=float(np.hypot(*offsets[free[0]])))
    rest = trim(shape, obstacle, limit)
    if rest is not None:
        return Result(rest, cut=1 - rest.area / shape.area)
    # Both together: step to where the least is in the way, then trim.
    room = np.flatnonzero(room)
    if len(room):
        left = np.round(shapely.area(shapely.intersection(tries[room], obstacle)), 1)
        best = room[int(np.argmin(left))]
        rest = trim(tries[best], obstacle, limit)
        if rest is not None:
            return Result(rest, moved_m=float(np.hypot(*offsets[best])), cut=1 - rest.area / shape.area)
    return None


# ---- Buildings mapped twice ----

def mapped_twice(shapes: np.ndarray, kinds: np.ndarray, ids: np.ndarray) -> dict[int, str]:
    """Rows of mapped buildings that repeat others, with the reason. Everything else that overlaps is left alone."""
    area = shapely.area(shapes)
    a, b = STRtree(shapes).query(shapes, predicate="intersects")
    pair = (area[a] > area[b]) | ((area[a] == area[b]) & (a < b))
    a, b = a[pair], b[pair]
    shared = shapely.area(shapely.intersection(shapes[a], shapes[b]))
    drop: dict[int, str] = {}
    inside = shared > 0.9 * area[b]
    for outer in np.unique(a[inside]):
        inner = b[inside & (a == outer)]
        # Three or more buildings on a quarter of the plot: this is the outline of a compound, not a roof.
        if len(inner) >= 3 and area[inner].sum() > 0.25 * area[outer]:
            drop[int(outer)] = f"outline of a compound with {len(inner)} mapped buildings in it"
    for outer, inner in zip(a[inside], b[inside]):
        # A house has no second house inside its walls. A hall can carry the tower of a church.
        if outer not in drop and (area[outer] < HALL_AREA_M2 or _KIND_OF_TAG.get(str(kinds[inner]).lower()) != "church"):
            drop.setdefault(int(inner), "drawn inside another mapped building")
    for one, two in zip(*(side[shared > 0.5 * (area[a] + area[b] - shared)] for side in (a, b))):
        if one in drop or two in drop:
            continue
        # Keep the one that says more, or else the later drawing.
        worse = min((one, two), key=lambda i: (str(kinds[i]) not in ("yes", "building"), ids[i]))
        drop[int(worse)] = "mapped twice"
    return drop


# ---- The whole city ----

@dataclass
class City:
    """Everything the rules look at. Shapes are in metres."""
    roads: np.ndarray
    rivers: np.ndarray
    # Drawn from 30 m ground heights, so its shore can be tens of metres off.
    bay: np.ndarray
    covered: np.ndarray
    # Centre lines of driveways, car parks and yards.
    service: np.ndarray
    piers: np.ndarray
    mapped_water: np.ndarray
    open_sea: np.ndarray
    landmarks: np.ndarray
    # The landmarks with the gardens and paving that their models draw.
    plots: np.ndarray = field(default_factory=lambda: np.empty(0, dtype=object))
    # Centre lines of the drawn roads.
    lines: np.ndarray = field(default_factory=lambda: np.empty(0, dtype=object))
    # Mapped buildings that a landmark model stands in for.
    replaced: set[int] = field(default_factory=set)


class Nearby:
    """Shapes that can be looked up by place."""

    def __init__(self, shapes: np.ndarray):
        self.shapes = shapes
        self.tree = STRtree(shapes)

    def touched(self, shapes: np.ndarray) -> np.ndarray:
        """Whether each of the given shapes meets one of these."""
        hit = np.zeros(len(shapes), dtype=bool)
        if len(self.shapes):
            hit[self.tree.query(shapes, predicate="intersects")[0]] = True
        return hit

    def around(self, shape, reach: float = MAX_MOVE_M + 0.5) -> np.ndarray:
        if not len(self.shapes):
            return self.shapes
        x0, y0, x1, y1 = shape.bounds
        return self.shapes[np.sort(self.tree.query(shapely.box(x0 - reach, y0 - reach, x1 + reach, y1 + reach)))]

    def overlap(self, shape) -> float:
        return float(shape.intersection(shapely.union_all(self.around(shape, 0))).area)


def place(mapped: gpd.GeoDataFrame, added: gpd.GeoDataFrame, city: City) -> list[dict]:
    """One entry for every footprint that is changed, removed, kept on purpose or still in conflict."""
    count = len(mapped)
    ids = np.concatenate((mapped["osm_id"], added["osm_id"])).astype(np.int64)
    kinds = np.concatenate((mapped["kind"], added["kind"]))
    first = shapely.make_valid(np.concatenate((mapped.geometry.to_numpy(), added.geometry.to_numpy())))
    shapes = first.copy()
    # Footprints never leave MAX_MOVE_M, so the tree of the first positions stays good for all.
    tree = STRtree(first)
    gone = np.isin(ids, list(city.replaced)) & (np.arange(len(ids)) < count)
    hidden = gone.copy()
    area = shapely.area(first)
    roads, water, bay, covered, service, piers, mapped_water, open_sea, landmarks, plots, lines = (Nearby(part) for part in (
        city.roads, np.concatenate((city.rivers, city.bay)), city.bay, city.covered,
        city.service, city.piers, city.mapped_water, city.open_sea, city.landmarks, city.plots, city.lines))
    entries: dict[int, dict] = {}

    def note(i: int, action: str, reason: str, **facts) -> None:
        entries[i] = {"row": i, "id": int(ids[i]), "set": "osm" if i < count else "ml", "action": action, "reason": reason, **facts}

    for i, reason in mapped_twice(first[:count], kinds[:count], ids[:count]).items():
        if not hidden[i]:
            gone[i] = True
            note(i, "removed", reason)

    def neighbours(i: int) -> np.ndarray:
        x0, y0, x1, y1 = first[i].bounds
        reach = 2 * MAX_MOVE_M + 0.5
        near = tree.query(shapely.box(x0 - reach, y0 - reach, x1 + reach, y1 + reach))
        return np.sort(near[(near != i) & ~gone[near]])

    def over_water(i: int) -> bool:
        """Mapped inside a water area, or in a notch that the mapper cut into it for the building."""
        ring = first[i].buffer(3.0).difference(first[i])
        return mapped_water.overlap(first[i]) > IN_WATER * area[i] or mapped_water.overlap(ring) > IN_WATER * ring.area

    # Mapped buildings first, then the added ones. In both the small give way to the large.
    order = np.concatenate((np.lexsort((ids[:count], -area[:count])), count + np.lexsort((ids[count:], -area[count:]))))
    rank = np.empty(len(ids), dtype=np.int64)
    rank[order] = np.arange(len(ids))

    def obstacles(i: int, skip_water: bool) -> dict[str, np.ndarray]:
        found = {"the road": roads.around(first[i]), "the water": water.around(first[i])[:0 if skip_water else None]}
        if i >= count or doubled[i]:
            near = neighbours(i)
            found["another building"] = shapes[near[rank[near] < rank[i]]]
        found["a landmark"] = landmarks.around(first[i]) if i >= count else plots.around(first[i])[:None if by_landmark[i] else 0]
        return found

    on_road, in_water, at_covered = roads.touched(first), water.touched(first), covered.touched(first)
    at_pier, by_landmark = piers.touched(first), landmarks.touched(first)
    by_landmark[:count] = False
    for i in np.flatnonzero(plots.touched(first)[:count]):
        by_landmark[i] = TOLERANCE_M2 < plots.overlap(first[i]) <= min(PLOT_SHARE_M2, LAST_CUT * area[i])
    pairs = tree.query(first, predicate="intersects")
    beside = np.zeros(len(ids), dtype=bool)
    beside[pairs[0][pairs[0] != pairs[1]]] = True
    # Mapped neighbours often share a wall that is drawn twice, so only a clear overlap between them counts.
    a, b = pairs[:, (pairs[0] < pairs[1]) & (pairs[1] < count)]
    a, b = (side[~gone[a] & ~gone[b]] for side in (a, b))
    shared = shapely.area(shapely.intersection(first[a], first[b]))
    clash = (shared > CLASH_M2) & (shared < 0.9 * np.minimum(area[a], area[b]))
    doubled = np.zeros(len(ids), dtype=bool)
    doubled[np.where(rank[a] > rank[b], a, b)[clash]] = True

    # Where the map says that a road is covered, or in a hall too large to trim, the road is right and the walls are not.
    through = np.zeros(len(ids), dtype=bool)
    for i in np.flatnonzero(lines.touched(first)[:count] & (area[:count] < OPEN_AREA_M2)):
        through[i] = _KIND_OF_TAG.get(str(kinds[i]).lower()) not in ("canopy", "church") and (at_covered[i] or area[i] >= HALL_AREA_M2) and comes_out(
            first[i], lines.around(first[i], 0))

    todo = []
    for i in order:
        if gone[i] or not (through[i] or on_road[i] or in_water[i] or doubled[i] or by_landmark[i] or (i >= count and beside[i])):
            continue
        road, wet = roads.overlap(first[i]) if on_road[i] else 0.0, water.overlap(first[i]) if in_water[i] else 0.0
        skip_water = False
        if i < count:
            if road > TOLERANCE_M2 and (_KIND_OF_TAG.get(str(kinds[i]).lower()) == "canopy" or at_covered[i]):
                solid = _KIND_OF_TAG.get(str(kinds[i]).lower()) != "canopy" and area[i] < HALL_AREA_M2
                note(i, "kept", "the road passes under it", **({"kind": "roof"} if solid else {}))
                continue
            if through[i]:
                note(i, "kept", "the road runs through it", kind="roof")
                continue
            if road > TOLERANCE_M2 and is_passage(first[i], shapely.union_all(roads.around(first[i], 0)), shapely.union_all(service.around(first[i], 0))):
                # Drawn with walls, a gate would block its own road.
                note(i, "kept", "the road runs through it", **({"kind": "roof"} if area[i] < HALL_AREA_M2 else {}))
                continue
            if wet > TOLERANCE_M2 and at_pier[i]:
                skip_water = True
                note(i, "kept", "stands on a pier or quay")
            elif int(ids[i]) in ON_A_QUAY:
                skip_water = True
                note(i, "kept", "a hall at the edge of the sea, drawn on a quay")
            elif wet > TOLERANCE_M2 and open_sea.overlap(first[i]) > IN_WATER * area[i]:
                gone[i] = True
                note(i, "removed", "floats in the open sea, so it is probably a vessel or a floating dock")
                continue
            elif wet > TOLERANCE_M2 and over_water(i):
                skip_water = True
                note(i, "kept", "mapped as standing over water")
        if wet > TOLERANCE_M2 and not skip_water and bay.overlap(first[i]) > TOLERANCE_M2 and mapped_water.overlap(first[i]) <= TOLERANCE_M2:
            skip_water = True
            note(i, "conflict", "in the drawn bay, but the mapped shore is further out", share=round(wet / area[i], 3))
        todo.append((i, skip_water))

    # A house that moves can make room for the next one, so whoever is stuck gets a second try.
    for last in (False, True):
        stuck = []
        for i, skip_water in todo:
            near = obstacles(i, skip_water)
            obstacle = shapely.union_all(np.concatenate(list(near.values())))
            blocked = {name: float(shapes[i].intersection(shapely.union_all(parts)).area) for name, parts in near.items() if len(parts)}
            if sum(blocked.values()) <= TOLERANCE_M2:
                continue
            why = " and ".join(name for name, amount in blocked.items() if amount > 0.05)
            result = clear(shapes[i], obstacle, shapes[neighbours(i)])
            if result is None and last and i < count:
                result = clear(shapes[i], obstacle, shapes[neighbours(i)], LAST_CUT)
            if result is not None:
                shapes[i] = result.shape
                action = "trimmed" if result.cut > 0 else "moved"
                note(i, action, f"overlapped {why}", movedM=round(result.moved_m, 2), cutShare=round(result.cut, 3), changed=True)
            elif not last:
                stuck.append((i, skip_water))
            else:
                share = float(shapes[i].intersection(obstacle).area) / area[i]
                again = blocked.get("another building", 0.0) / area[i]
                if i >= count and share > MAX_CUT:
                    gone[i] = True
                    note(i, "removed", "detected twice" if share <= 0.5 and again > MAX_CUT else f"detected largely inside {why}", share=round(share, 3))
                elif i < count and again > LAST_CUT:
                    gone[i] = True
                    note(i, "removed", "drawn mostly inside another building", share=round(share, 3))
                else:
                    note(i, "conflict", f"still overlaps {why}", share=round(share, 3))
        todo = stuck

    centres = shapely.centroid(first)
    for i, entry in entries.items():
        entry["shape"] = shapes[i] if entry.pop("changed", False) else None
        entry["centre"] = centres[i]
    return [entries[i] for i in sorted(entries)]


# ---- Files ----

def landmark_shapes(sites: list[dict], grid: Grid) -> np.ndarray:
    shapes = []
    for site in sites:
        x, y = grid.origin_e + site["x"], grid.origin_n - site["z"]
        if not site["outline"]:
            shapes.append(shapely.Point(x, y).buffer(POINT_LANDMARK_RADIUS_M))
            continue
        turn = math.radians(site["angleDeg"])
        u, v = np.array(site["outline"]).T
        shapes.append(shapely.Polygon(np.column_stack((x + u * math.cos(turn) - v * math.sin(turn), y + u * math.sin(turn) + v * math.cos(turn)))))
    return shapely.make_valid(np.array(shapes, dtype=object))


def landmark_plots(sites: list[dict], grid: Grid) -> np.ndarray:
    """The boxes that the smaller landmark models fill with their own gardens and paving."""
    boxes = []
    for site in sites:
        if not site["outline"] or not site.get("grounds"):
            continue
        u0, u1, v0, v1 = site["grounds"]
        if u1 - u0 <= WIDE_PLOT_M:
            boxes.append({**site, "outline": [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]})
    return landmark_shapes(boxes, grid) if boxes else np.empty(0, dtype=object)


def load_city(work: Path, public: Path, grid: Grid, half_widths: dict) -> City:
    def layer(name: str) -> gpd.GeoDataFrame:
        return gpd.read_file(work / f"{name}.gpkg").to_crs(grid.crs)

    details = layer("road_details")
    covered = covered_areas(details)
    fitted = (work / "roads_fitted.gpkg").is_file()
    structures = layer("structures")
    areas = layer("water_areas")
    piers = structures.geometry[structures["kind"].isin(["pier", "quay"])].to_numpy()
    sites = json.loads((public / "landmarks.json").read_text(encoding="utf-8"))
    rivers, bay = drawn_water(public, grid)
    drawn = layer("roads_fitted" if fitted else "roads")
    return City(
        roads=road_ribbons(drawn, covered, half_widths),
        rivers=rivers, bay=bay, covered=covered,
        service=details.geometry[details["highway"] == "service"].to_numpy(), piers=shapely.buffer(piers, PIER_MARGIN_M),
        mapped_water=in_squares(shapely.make_valid(areas.geometry.to_numpy())),
        open_sea=in_squares(shapely.make_valid(areas.geometry[areas["kind"] == "ocean"].to_numpy())), landmarks=landmark_shapes(sites, grid),
        plots=landmark_plots(sites, grid), lines=drawn.geometry.to_numpy(),
        replaced={int(i) for site in sites for i in site["replacesOsmIds"]},
    )


def report(entries: list[dict], totals: dict[str, int]) -> dict:
    counts = {}
    for name, total in totals.items():
        mine = [entry for entry in entries if entry["set"] == name]
        moves = [entry["movedM"] for entry in mine if entry.get("movedM")]
        counts[name] = {
            "footprints": total,
            **{action: sum(entry["action"] == action for entry in mine) for action in ("moved", "trimmed", "removed", "kept", "conflict")},
            "averageMoveM": round(float(np.mean(moves)), 2) if moves else 0.0, "largestMoveM": max(moves, default=0.0),
            "reasons": dict(sorted(Counter(f"{entry['action']}: {entry['reason']}" for entry in mine).items())),
        }
    centres = gpd.GeoSeries([entry["centre"] for entry in entries], crs="EPSG:32651").to_crs("EPSG:4326")
    listed = [{"id": entry["id"], "set": entry["set"], "lng": round(point.x, 6), "lat": round(point.y, 6), "action": entry["action"],
               **{key: entry[key] for key in ("movedM", "cutShare", "share") if entry.get(key)}, "reason": entry["reason"]}
              for entry, point in zip(entries, centres)]
    return {"note": "Decided by rules from estimated road and river widths, not from a survey.", "counts": counts, "buildings": listed}


def write_report(data: dict, path: Path) -> None:
    rows = ",\n".join("    " + json.dumps(row) for row in data["buildings"])
    head = json.dumps({key: value for key, value in data.items() if key != "buildings"}, indent=2)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(f'{head[:-2]},\n  "buildings": [\n{rows}\n  ]\n}}\n', encoding="utf-8")


def standing_piers(structures: gpd.GeoDataFrame, water: gpd.GeoDataFrame, quays: gpd.GeoSeries | None = None) -> dict:
    """The piers mapped as an area that stand over water, for the browser. The others are part of the ground there."""
    wet = shapely.union_all(shapely.make_valid(water.geometry.to_numpy()))
    piers = structures[(structures["kind"] == "pier") & structures.geom_type.isin(["Polygon", "MultiPolygon"])]
    piers = piers[shapely.area(shapely.intersection(piers.geometry.to_numpy(), wet)) > PIER_WET_SHARE * piers.area.to_numpy()]
    features = [{"type": "Feature", "properties": {"name": name} if name else {},
                 "geometry": {"type": "Polygon", "coordinates": [[[round(x, 7), round(y, 7)] for x, y in ring.coords]
                                                                  for ring in (part.exterior, *part.interiors)]}}
                for name, shape in zip(piers["name"].fillna(""), piers.geometry.to_crs("EPSG:4326"))
                for part in getattr(shape, "geoms", [shape])]
    # A guess: the map has the hall but not what it stands on.
    for shape in [] if quays is None else quays.buffer(QUAY_EDGE_M, join_style="mitre").to_crs("EPSG:4326"):
        features.append({"type": "Feature", "properties": {"source": "guess"},
                         "geometry": {"type": "Polygon", "coordinates": [[[round(x, 7), round(y, 7)] for x, y in shape.exterior.coords]]}})
    return {"type": "FeatureCollection", "features": features}


def placement(cfg: dict | None = None) -> None:
    cfg = cfg or load_config()
    work, public = repo_path(cfg["paths"]["work"]) / "osm", repo_path(cfg["paths"]["public_data"])
    grid = _grid_from_json(public / "grid.json")
    mapped, added = (gpd.read_file(work / f"{name}.gpkg").to_crs(grid.crs) for name in ("buildings", "buildings_ml"))
    city = load_city(work, public, grid, cfg.get("ground", {}).get("road_half_width_m", DEFAULT_HALF_WIDTH_M))
    entries = place(mapped, added, city)
    changed = [entry for entry in entries if entry["shape"] is not None or entry["action"] == "removed" or "kind" in entry]
    # In metres, so that a shape is not rounded on its way to the browser.
    gpd.GeoDataFrame({"osm_id": [entry["id"] for entry in changed], "action": [entry["action"] for entry in changed],
                      "kind": [entry.get("kind", "") for entry in changed]},
                     geometry=[entry["shape"] for entry in changed], crs=grid.crs).to_file(work / FILE, driver="GPKG", layer="placement", index=False)
    piers = standing_piers(*(gpd.read_file(work / f"{name}.gpkg").to_crs(grid.crs) for name in ("structures", "water_areas")),
                           mapped.geometry[mapped["osm_id"].isin(ON_A_QUAY)])
    (public / "osm" / "piers.geojson").write_text(json.dumps(piers, separators=(",", ":")) + "\n", encoding="utf-8")
    data = report(entries, {"osm": len(mapped), "ml": len(added)})
    write_report(data, repo_path(cfg["paths"]["reports"]) / "placement.json")
    for name, row in data["counts"].items():
        print(f"placement: {name} " + ", ".join(f"{key} {value}" for key, value in row.items() if key != "reasons"))
    buildings(cfg)
    gapfill_pack(cfg)
