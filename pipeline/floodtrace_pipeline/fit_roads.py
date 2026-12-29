"""Give each road a width by its type, and fit the roads between the buildings.

Road lines and footprints are both drawn or detected from pictures, and each is off by one to three metres.
OpenStreetMap has almost no road widths here. So the widths are typical values for each type of road, and the
narrowing and the sideways moves are estimates from the gaps between the buildings, not surveyed facts.
"""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Mapping

import geopandas as gpd
import numpy as np
import pandas as pd
import scipy.sparse as sp
import shapely
from scipy.sparse.linalg import splu

from .config import load_config, repo_path
from .osm import ROAD_CLASSES

STEP_M = 2.5
"""Distance between the points of a road that can move."""
SLAB_OVERLAP_M = 0.3
OPEN_KINDS = {"roof", "carport", "canopy", "gate", "gateway", "grandstand"}
"""Buildings that roads may pass under."""
SEA_KINDS = {"ocean", "dock"}
"""Water in which a road without a bridge is a pier and stays."""
END_ON_BANK_M = 12.0
"""A road that is cut off at a river ends about this far from the water."""
STRAIGHT = np.cos(np.radians(150))
LIKELY_TYPE = {"major": "primary", "minor": "tertiary", "local": "residential"}
"""For a road whose type is not known."""


@dataclass(frozen=True)
class Network:
    """Roads as rows of points a few metres apart. Roads that meet share a point."""

    xy: np.ndarray
    """Point positions, metres."""
    nodes: np.ndarray
    """Point numbers of all roads, one road after the other. An index into this array is called a place."""
    starts: np.ndarray
    """The first place of each road, and the total at the end."""

    @property
    def road(self) -> np.ndarray:
        """Road number of each place."""
        return np.repeat(np.arange(len(self.starts) - 1), np.diff(self.starts))

    @property
    def edges(self) -> np.ndarray:
        """Places where an edge starts. It runs to the next place."""
        first = np.ones(len(self.nodes), dtype=bool)
        first[self.starts[1:] - 1] = False
        return np.nonzero(first)[0]

    def ends(self) -> tuple[np.ndarray, np.ndarray]:
        e = self.edges
        return self.xy[self.nodes[e]], self.xy[self.nodes[e + 1]]

    def along(self) -> np.ndarray:
        """Metres along the road at each place, with a big jump from road to road, so that it always grows."""
        p = self.xy[self.nodes]
        step = np.append(0.0, np.hypot(*np.diff(p, axis=0).T))
        step[self.starts[:-1]] = 0.0
        s = np.cumsum(step)
        return s - s[self.starts[self.road]] + self.road * 1e6

    def degree(self) -> np.ndarray:
        """How many edges meet at each point."""
        e = self.edges
        return np.bincount(np.append(self.nodes[e], self.nodes[e + 1]), minlength=len(self.xy))


def build_network(lines, keys: np.ndarray | None = None, step: float = STEP_M) -> Network:
    """*keys* are the coordinates by which shared points are recognised, such as those before a projection."""
    coords, line_of = shapely.get_coordinates(lines, return_index=True)
    _, vertex = np.unique(np.round(coords if keys is None else keys, 7), axis=0, return_inverse=True)
    vertex = vertex.ravel()
    xy = np.zeros((vertex.max() + 1, 2))
    xy[vertex] = coords
    gap = np.append(np.hypot(*np.diff(coords, axis=0).T), 0.0)
    gap[np.append(line_of[1:] != line_of[:-1], True)] = 0.0
    parts = np.maximum(1, np.ceil(gap / step)).astype(int)
    # Every vertex is followed by the points added on the way to the next one.
    source = np.repeat(np.arange(len(coords)), parts)
    k = np.arange(len(source)) - np.repeat(np.cumsum(parts) - parts, parts)
    new = k > 0
    after = np.minimum(source + 1, len(coords) - 1)
    share = (k / parts[source])[:, None]
    nodes = vertex[source]
    nodes[new] = len(xy) + np.arange(int(new.sum()))
    added = (coords[source] + (coords[after] - coords[source]) * share)[new]
    starts = np.append(0, np.cumsum(np.bincount(line_of[source])))
    return Network(np.vstack([xy, added]), nodes, starts)


# --- road types -------------------------------------------------------------------------------------

def in_spans(spans: str, share: float) -> bool:
    """Whether ``"0-0.4;0.9-1"`` covers this share of a line."""
    return any(float(a) <= share <= float(b) for a, b in (span.split("-") for span in spans.split(";") if span))


def match_details(net: Network, road_class: np.ndarray, details: gpd.GeoDataFrame, reach: float = 2.0) -> pd.DataFrame:
    """Type, mapped width and bridge or cover of each edge, from the mapped road that lies there."""
    a, b = net.ends()
    middle = shapely.points((a + b) / 2)
    own_class = road_class[net.road[net.edges]]
    shapes = details.geometry.values
    edge, found = shapely.STRtree(shapes).query(middle, predicate="dwithin", distance=reach)
    pairs = pd.DataFrame({"edge": edge, "found": found, "gap": shapely.distance(middle[edge], shapes[found])})
    classes = details["highway"].map(ROAD_CLASSES).to_numpy()
    # Where two mapped roads lie close together, take the one of the same class.
    pairs["gap"] += np.where(classes[found] == own_class[edge], 0.0, reach)
    best = pairs.sort_values("gap", kind="stable").drop_duplicates("edge").set_index("edge")["found"]
    out = pd.DataFrame({"highway": "", "subclass": "", "width_m": np.nan, "bridge": False, "covered": False}, index=np.arange(len(middle)))
    out.loc[best.index, ["highway", "subclass", "width_m"]] = details[["highway", "subclass", "width_m"]].to_numpy()[best]
    for name, columns in (("bridge", ["bridge"]), ("covered", ["covered", "tunnel"])):
        spans = details[columns].agg(";".join, axis=1).to_numpy()[best]
        some = np.array([value.strip(";") != "" for value in spans], dtype=bool)
        at = best.index.to_numpy()[some]
        share = shapely.line_locate_point(shapes[best.to_numpy()[some]], middle[at], normalized=True)
        out.loc[at, name] = [in_spans(*pair) for pair in zip(spans[some], share)]
    out["width_m"] = out["width_m"].astype(float)
    return _one_type_per_road(net, road_class, out)


def _one_type_per_road(net: Network, road_class: np.ndarray, found: pd.DataFrame) -> pd.DataFrame:
    a, b = net.ends()
    road = net.road[net.edges]
    known = found.assign(road=road, length=np.hypot(*(b - a).T))[found["highway"] != ""]
    longest = known.groupby(["road", "highway", "subclass"])["length"].sum().reset_index().sort_values("length", kind="stable").drop_duplicates("road", keep="last").set_index("road")
    types = pd.Series(road_class).map(LIKELY_TYPE)
    types.loc[longest.index] = longest["highway"]
    subclasses = pd.Series("", index=types.index)
    subclasses.loc[longest.index] = longest["subclass"]
    return found.assign(highway=types.to_numpy()[road], subclass=subclasses.to_numpy()[road])


def typical_half(details: pd.DataFrame, widths: Mapping[str, float]) -> np.ndarray:
    """Half the usual width of each edge's type, or half its mapped width."""
    usual = np.array([widths.get(sub) or widths[kind] for kind, sub in zip(details["highway"], details["subclass"])], dtype=float)
    return np.where(np.isfinite(details["width_m"]), details["width_m"], usual) / 2


# --- the room beside a road -------------------------------------------------------------------------

def lateral_parts(net: Network, shapes: np.ndarray, reach: float) -> pd.DataFrame:
    """How far to the left of each edge the shapes beside it lie: from ``lo`` to ``hi`` metres, negative on the right."""
    a, b = net.ends()
    along = b - a
    length = np.maximum(np.hypot(*along.T), 1e-6)[:, None]
    u = along / length
    n = np.column_stack([-u[:, 1], u[:, 0]])
    a, b = a - u * SLAB_OVERLAP_M, b + u * SLAB_OVERLAP_M
    slabs = shapely.polygons(np.stack([a - n * reach, b - n * reach, b + n * reach, a + n * reach], axis=1))
    edge, shape = shapely.STRtree(shapes).query(slabs, predicate="intersects")
    pieces, pair = shapely.get_parts(shapely.intersection(slabs[edge], shapes[shape]), return_index=True)
    solid = shapely.area(pieces) > 1e-3
    pieces, pair = pieces[solid], pair[solid]
    coords, piece = shapely.get_coordinates(pieces, return_index=True)
    k = edge[pair[piece]]
    side = ((coords - a[k]) * n[k]).sum(axis=1)
    first = np.nonzero(np.append(True, piece[1:] != piece[:-1]))[0] if len(piece) else np.zeros(0, int)
    lo = np.minimum.reduceat(side, first) if len(first) else side
    hi = np.maximum.reduceat(side, first) if len(first) else side
    return pd.DataFrame({"edge": edge[pair], "shape": shape[pair], "lo": lo, "hi": hi})


def in_tiles(shapes: np.ndarray, size: float = 200.0) -> np.ndarray:
    """Cut large shapes, such as a bay, into tiles, which makes every later cut much faster."""
    out = []
    for shape in shapes:
        x0, y0, x1, y1 = shape.bounds
        x, y = np.meshgrid(np.arange(x0, x1, size), np.arange(y0, y1, size))
        shapely.prepare(shape)
        tiles = shapely.box(x.ravel(), y.ravel(), x.ravel() + size, y.ravel() + size)
        out.append(shapely.intersection(tiles[shapely.intersects(shape, tiles)], shape))
    return np.concatenate(out) if out else np.zeros(0, dtype=object)


def choose_sides(parts: pd.DataFrame, road: np.ndarray) -> pd.DataFrame:
    """Add the road, the side a shape belongs to (1 left, -1 right) and its gap to the centre line there.

    A shape that a road runs through belongs to the side where most of it lies. Its gap is negative.
    """
    parts = parts.assign(road=road[parts["edge"]])
    keys = [parts["road"], parts["shape"]]
    crossed = ((parts["lo"] < 0) & (parts["hi"] > 0)).groupby(keys).transform("any")
    middle = parts["lo"] + parts["hi"]
    balance = middle.groupby(keys).transform("sum")
    side = np.where(np.where(crossed, balance, middle) >= 0, 1, -1)
    return parts.assign(side=side, gap=np.where(side > 0, parts["lo"], -parts["hi"]))


def nearest(parts: pd.DataFrame, count: int) -> tuple[np.ndarray, np.ndarray]:
    """Gap to the nearest shape on the left and on the right of each edge, infinite where there is none."""
    out = []
    for side in (1, -1):
        room = np.full(count, np.inf)
        own = parts["side"].to_numpy() == side
        np.minimum.at(room, parts["edge"].to_numpy()[own], parts["gap"].to_numpy()[own])
        out.append(room)
    return out[0], out[1]


def ribbons(net: Network, half: np.ndarray) -> np.ndarray:
    """The carriageway of each edge, as wide at each of its places as *half* says, with the bends filled in."""
    e = net.edges
    a, b = net.ends()
    u = (b - a) / np.maximum(np.hypot(*(b - a).T), 1e-6)[:, None]
    n = np.column_stack([-u[:, 1], u[:, 0]])
    ha, hb = half[e][:, None], half[e + 1][:, None]
    return shapely.convex_hull(shapely.multipoints(np.stack([a - n * ha, b - n * hb, b + n * hb, a + n * ha], axis=1)))


def false_detections(net: Network, half: np.ndarray, least: np.ndarray, osm: pd.DataFrame, added: pd.DataFrame, shapes: np.ndarray, clearance: float) -> np.ndarray:
    """Added footprints that lie mostly on a road which the mapped houses leave clear, so nothing can stand there.

    *osm* and *added* are parts with sides; the result marks the *shapes* that *added* refers to.
    """
    left, right = nearest(osm, len(half))
    clear = left + right - 2 * clearance >= 2 * least
    on_road = added[(added["lo"] < half[added["edge"]]) & (added["hi"] > -half[added["edge"]])]
    blocked = (~clear[on_road["edge"]]) | (np.minimum(left, right)[on_road["edge"]] < 0)
    share = np.zeros(len(shapes))
    e = net.edges
    wide = np.zeros(len(net.nodes))
    np.maximum.at(wide, e, half)
    np.maximum.at(wide, e + 1, half)
    touched = np.unique(on_road["edge"])
    strips = ribbons(net, wide)[touched]
    pairs = shapely.STRtree(strips).query(shapes, predicate="intersects")
    for shape, group in pd.Series(pairs[1]).groupby(pairs[0]):
        share[shape] = shapely.area(shapely.intersection(shapes[shape], shapely.union_all(strips[group]))) / shapely.area(shapes[shape])
    out = share > 0.5
    out[on_road["shape"].to_numpy()[blocked]] = False
    return out


# --- roads in the water -----------------------------------------------------------------------------

def wet_runs(net: Network, water: np.ndarray, bridge: np.ndarray) -> list[tuple[np.ndarray, float]]:
    """Stretches of road that lie along inside the water: the numbers of their edges, and their deepest point's distance to the bank.

    A stretch much longer than the water is wide there cannot be a crossing. Mapped bridges are never counted.
    """
    a, b = net.ends()
    middle = shapely.points((a + b) / 2)
    length = np.hypot(*(b - a).T)
    wet = np.zeros(len(middle), dtype=bool)
    wet[shapely.STRtree(water).query(middle, predicate="intersects")[0]] = True
    wet &= ~bridge
    road = net.road[net.edges]
    first = np.append(True, (wet[1:] != wet[:-1]) | (road[1:] != road[:-1]))
    out = []
    for run in np.split(np.arange(len(wet)), np.nonzero(first)[0][1:]):
        if not wet[run[0]] or length[run].sum() <= 15.0:
            continue
        shape = shapely.union_all(water[shapely.intersects(water, shapely.multipoints(middle[run]))])
        depth = float(shapely.distance(middle[run], shape.boundary).max())
        if length[run].sum() > 4.0 * depth + 8.0:
            out.append((run, depth))
    return out


def cut_out(net: Network, gone: np.ndarray, shortest: float) -> tuple[Network, np.ndarray]:
    """The network without the edges marked in *gone*, and the old road number of each road that is left.

    A stub that joins only one other road and is shorter than *shortest* goes too.
    """
    a, b = net.ends()
    length = np.hypot(*(b - a).T)
    road = net.road[net.edges]
    degree = np.bincount(np.append(net.nodes[net.edges[~gone]], net.nodes[net.edges[~gone] + 1]), minlength=len(net.xy))
    first = np.append(True, (gone[1:] != gone[:-1]) | (road[1:] != road[:-1]))
    rows, source = [], []
    for run in np.split(np.arange(len(gone)), np.nonzero(first)[0][1:]):
        r = road[run[0]]
        whole = len(run) == net.starts[r + 1] - net.starts[r] - 1
        ends = degree[net.nodes[[net.edges[run[0]], net.edges[run[-1]] + 1]]]
        if gone[run[0]] or (not whole and length[run].sum() < shortest and ends.min() < 2):
            continue
        rows.append(net.nodes[net.edges[run[0]]:net.edges[run[-1]] + 2])
        source.append(r)
    return Network(net.xy, np.concatenate(rows), np.append(0, np.cumsum([len(row) for row in rows]))), np.array(source)


def leave_water(net: Network, runs: list[np.ndarray], water: np.ndarray, half: np.ndarray, clearance: float, bridge: np.ndarray, furthest: float) -> Network:
    """Move whole stretches of road out of the water, to the side where the bank is nearer."""
    if not runs:
        return net
    tiles = in_tiles(water)
    pairs = straight_pairs(net)
    fixed = np.zeros(len(net.xy))
    on_bridge = net.edges[bridge]
    fixed[net.nodes[np.append(on_bridge, on_bridge + 1)]] = 1
    moves = np.zeros_like(net.xy)
    need = half + clearance
    i, j = net.nodes[net.edges], net.nodes[net.edges + 1]
    # How far each edge has to go in all. It only ever grows, or a road would slide back as soon as it is dry.
    low, high = np.full(len(half), -np.inf), np.full(len(half), np.inf)
    to_left = np.zeros(len(half), dtype=bool)
    for step in range(4):
        current = Network(net.xy + moves, net.nodes, net.starts)
        parts = lateral_parts(current, tiles, furthest + float(half.max()) + clearance)
        edge = parts["edge"].to_numpy()
        # Only water that the road stands in, or almost touches, has to be left behind.
        close = (parts["lo"] < need[edge]) & (parts["hi"] > -need[edge])
        left, right = np.zeros(len(half)), np.zeros(len(half))
        np.maximum.at(left, edge[close], (parts["hi"] + need[edge])[close])
        np.maximum.at(right, edge[close], (need[edge] - parts["lo"])[close])
        a, b = current.ends()
        normal = np.column_stack([(a - b)[:, 1], (b - a)[:, 0]]) / np.maximum(np.hypot(*(b - a).T), 1e-6)[:, None]
        done = ((moves[i] + moves[j]) / 2 * normal).sum(axis=1)
        for run in runs:
            if step == 0:
                to_left[run] = np.median(left[run]) < np.median(right[run])
            if to_left[run[0]]:
                low[run] = np.maximum(low[run], done[run] + left[run])
            else:
                high[run] = np.minimum(high[run], done[run] - right[run])
        moves = solve_moves(current, [Wish(low - done, high - done, 20.0)], moves, pairs, fixed, furthest, 1e-4)
    return Network(net.xy + moves, net.nodes, net.starts)


def out_of_water(net: Network, road_class: np.ndarray, details: gpd.GeoDataFrame, water: np.ndarray, cfg: Mapping) -> tuple[Network, pd.DataFrame, np.ndarray]:
    """Take roads that are drawn along inside a river to its bank, or cut them out where the bank is too far away.

    This is an estimate: the line or the water may be off, or the road may be a track on the river bed at low water.
    Returns the network, the type of each edge and the old road number of each road.
    """
    clearance, furthest = float(cfg["clearance_m"]), float(cfg["max_bank_move_m"])
    found = match_details(net, road_class, details)
    half = typical_half(found, cfg["width_m"])
    gone = np.zeros(len(found), dtype=bool)
    beside = np.zeros(len(found), dtype=bool)
    a, b = net.ends()
    beside[shapely.STRtree(water).query(shapely.points((a + b) / 2), predicate="dwithin", distance=END_ON_BANK_M)[0]] = True
    beside &= ~found["bridge"].to_numpy(dtype=bool)
    for run, depth in wet_runs(net, water, found["bridge"].to_numpy(dtype=bool)):
        if depth + half[run].max() + clearance > furthest:
            gone[run] = True
    # What is left ends on the bank, not in the water or at its edge.
    first, last = net.nodes[net.edges], net.nodes[net.edges + 1]
    for _ in range(int(2 * END_ON_BANK_M / STEP_M)):
        left = np.bincount(np.append(first[~gone], last[~gone]), minlength=len(net.xy))
        loose = np.zeros(len(net.xy), dtype=bool)
        loose[np.append(first[gone], last[gone])] = True
        loose &= left == 1
        gone |= beside & (loose[first] | loose[last])
    source = np.arange(len(road_class))
    if gone.any():
        net, source = cut_out(net, gone, 2 * float(cfg["settle_m"]))
        found = match_details(net, road_class[source], details)
        half = typical_half(found, cfg["width_m"])
    bridge = found["bridge"].to_numpy(dtype=bool)
    moved = [run for run, _ in wet_runs(net, water, bridge)]
    print(f"fit-roads: {int(gone.sum())} edges cut out of the water, {len(moved)} stretches taken to the bank")
    return leave_water(net, moved, water, half, clearance, bridge, furthest), found, source


# --- moving the roads -------------------------------------------------------------------------------

def straight_pairs(net: Network) -> np.ndarray:
    """Road ends that carry on straight into each other, as rows (inner place, end place, end place, inner place)."""
    ends = np.concatenate([np.column_stack([net.starts[:-1], net.starts[:-1] + 1]), np.column_stack([net.starts[1:] - 1, net.starts[1:] - 2])])
    out = []
    for _, group in pd.Series(np.arange(len(ends))).groupby(net.nodes[ends[:, 0]]):
        members = ends[group.to_numpy()]
        if len(members) < 2:
            continue
        away = net.xy[net.nodes[_further(net, members)]] - net.xy[net.nodes[members[:, 0]]]
        away /= np.maximum(np.hypot(*away.T), 1e-6)[:, None]
        cosine = away @ away.T
        np.fill_diagonal(cosine, 1.0)
        for i, j in enumerate(cosine.argmin(axis=1)):
            if i < j and cosine[i, j] < STRAIGHT and cosine[j].argmin() == i:
                out.append((members[i, 1], members[i, 0], members[j, 0], members[j, 1]))
    return np.array(out, dtype=np.int64).reshape(-1, 4)


def _further(net: Network, ends: np.ndarray, steps: int = 3) -> np.ndarray:
    """A place some metres into the road, so that a tiny first piece cannot mislead."""
    road = net.road[ends[:, 0]]
    return np.clip(ends[:, 0] + (ends[:, 1] - ends[:, 0]) * steps, net.starts[road], net.starts[road + 1] - 1)


@dataclass(frozen=True)
class Wish:
    """How far each edge's middle should move to the left, at least and at most, and how much that matters."""

    low: np.ndarray
    high: np.ndarray
    weight: float


def room_for(half: np.ndarray, left: np.ndarray, right: np.ndarray, clearance: float, weight: float) -> Wish:
    """The moves that leave room for this half width, or the middle of the gap where the gap is too narrow for it."""
    need = half + clearance
    low, high = need - right, left - need
    both = np.isfinite(left) & np.isfinite(right)
    middle = np.where(both, (np.where(both, left, 0) - np.where(both, right, 0)) / 2, 0.0)
    tight = low > high
    return Wish(np.where(tight, middle, low), np.where(tight, middle, high), weight)


def stay_dry(half: np.ndarray, water: tuple[np.ndarray, np.ndarray], clearance: float) -> Wish:
    """A road that already touches the water may stay where it is, but goes no further in."""
    need = half + clearance
    return Wish(-np.maximum(0.0, water[1] - need), np.maximum(0.0, water[0] - need), 20.0)


def solve_moves(net: Network, wishes: list[Wish], before: np.ndarray, pairs: np.ndarray, fixed: np.ndarray, furthest: float, slack: float = 0.01) -> np.ndarray:
    """The smallest smooth moves of the points that fulfil the wishes well enough.

    *before* holds the moves so far, which the wishes do not include. Wishes missed by less than *slack* do not count. Junctions stay whole because roads share points.
    """
    e = net.edges
    a, b = net.ends()
    length = np.maximum(np.hypot(*(b - a).T), 1e-6)
    normal = np.column_stack([-(b - a)[:, 1], (b - a)[:, 0]]) / length[:, None]
    i, j = net.nodes[e], net.nodes[e + 1]
    count = len(net.xy)
    done = ((before[i] + before[j]) / 2 * normal).sum(axis=1)
    wishes = [Wish(wish.low + done, wish.high + done, wish.weight) for wish in wishes]
    rows = np.arange(len(e))
    push = sp.csr_matrix(
        (np.concatenate([normal[:, 0], normal[:, 0], normal[:, 1], normal[:, 1]]) / 2, (np.tile(rows, 4), np.concatenate([i, j, i + count, j + count]))),
        shape=(len(e), 2 * count))
    stiff = _stiffness(net, pairs, fixed)
    # Points far from any trouble stay where they are, which keeps the system small.
    trouble = np.any([(wish.low > done) | (wish.high < done) for wish in wishes], axis=0) | (np.abs(done) > 1e-9)
    free = np.zeros(count, dtype=bool)
    free[i[trouble]] = free[j[trouble]] = True
    link = sp.csr_matrix((np.ones(2 * len(e)), (np.append(i, j), np.append(j, i))), shape=(count, count))
    for _ in range(24):
        free = free | (link @ free > 0)
    keep = np.nonzero(np.tile(free, 2))[0]
    if not len(keep):
        return before
    push, stiff = push[:, keep], stiff[keep][:, keep]
    moves = before.T.ravel()[keep]
    for _ in range(12):
        at = push @ moves
        pull, aim = np.zeros(len(at)), np.zeros(len(at))
        for wish in wishes:
            target = np.clip(at, wish.low, wish.high)
            weight = np.where(np.abs(target - at) > slack, wish.weight * length / STEP_M, 0.0)
            pull += weight
            aim += weight * target
        system = (stiff + push.T @ sp.diags(pull) @ push).tocsc()
        fresh = splu(system, permc_spec="MMD_AT_PLUS_A", diag_pivot_thresh=0.0, options={"SymmetricMode": True}).solve(push.T @ aim)
        change = np.abs(fresh - moves).max()
        moves = fresh
        if change < 0.02:
            break
    out = np.zeros(2 * count)
    out[keep] = moves
    out = out.reshape(2, count).T
    size = np.hypot(*out.T)
    return out * np.minimum(1.0, furthest / np.maximum(size, 1e-9))[:, None]


def _stiffness(net: Network, pairs: np.ndarray, fixed: np.ndarray) -> sp.csr_matrix:
    """What it costs to bend the moves, to change them along the road, to move at all, and to move a fixed point."""
    count = len(net.xy)
    e = net.edges
    a, b = net.ends()
    size = np.zeros(len(net.nodes))
    size[e] = np.hypot(*(b - a).T)
    rows = np.arange(len(e))
    slope = sp.csr_matrix((np.tile([-1.0, 1.0], len(e)), (np.repeat(rows, 2), np.column_stack([net.nodes[e], net.nodes[e + 1]]).ravel())), shape=(len(e), count))
    inner = np.setdiff1d(np.arange(len(net.nodes)), np.append(net.starts[:-1], net.starts[1:] - 1))
    triples = np.column_stack([net.nodes[inner - 1], net.nodes[inner], net.nodes[inner + 1]])
    spans = np.column_stack([size[inner - 1], size[inner]])
    if len(pairs):
        step = lambda p, q: np.hypot(*(net.xy[net.nodes[p]] - net.xy[net.nodes[q]]).T)
        triples = np.vstack([triples, net.nodes[pairs[:, [0, 1, 3]]]])
        spans = np.vstack([spans, np.column_stack([step(pairs[:, 0], pairs[:, 1]), step(pairs[:, 2], pairs[:, 3])])])
    ha, hb = np.maximum(spans, 0.5).T / STEP_M
    rows = np.arange(len(triples))
    bend = sp.csr_matrix((np.column_stack([1 / ha, -1 / ha - 1 / hb, 1 / hb]).ravel(), (np.repeat(rows, 3), triples.ravel())), shape=(len(triples), count))
    one = 4.0 * bend.T @ sp.diags((ha + hb) / 2) @ bend + 0.05 * slope.T @ slope + sp.diags(0.004 + 1000.0 * fixed)
    return sp.block_diag([one, one]).tocsr()


# --- widths -----------------------------------------------------------------------------------------

def around_junctions(net: Network, places: np.ndarray, settle: float) -> list[tuple[int, int]]:
    """The places of each road around each junction, from the first to one past the last, that should have one width."""
    s = net.along()
    road = net.road
    joints = np.nonzero(net.degree()[net.nodes] >= 3)[0]
    widest = np.zeros(len(net.xy))
    np.maximum.at(widest, net.nodes, places)
    reach = widest[net.nodes[joints]] + settle
    first = np.maximum(np.searchsorted(s, s[joints] - reach), net.starts[road[joints]])
    last = np.minimum(np.searchsorted(s, s[joints] + reach), net.starts[road[joints] + 1])
    return list(zip(first, last))


def widen_to_bridges(net: Network, half: np.ndarray, bridge: np.ndarray, pairs: np.ndarray, taper: float, settle: float) -> np.ndarray:
    """Widen the roads that lead up to a wider bridge, since often only the bridge has a mapped width."""
    e = net.edges
    wide = np.full(len(net.nodes), -1e3)
    np.maximum.at(wide, e[bridge], half[bridge])
    np.maximum.at(wide, e[bridge] + 1, half[bridge])
    road = net.road
    s = net.along() - road * 1e6
    apart = road * 1e4
    level = around_junctions(net, wide, settle)
    for _ in range(6):
        ahead = np.maximum.accumulate(wide + taper * s + apart) - taper * s - apart
        back = np.maximum.accumulate((wide - taper * s + (road.max() - road) * 1e4)[::-1])[::-1] + taper * s - (road.max() - road) * 1e4
        wide = np.maximum(ahead, back)
        for i, j in level:
            wide[i:j] = wide[i:j].max()
        if len(pairs):
            wide[pairs[:, 1]] = wide[pairs[:, 2]] = np.maximum(wide[pairs[:, 1]], wide[pairs[:, 2]])
    return np.maximum(half, np.maximum(wide[e], wide[e + 1]))


def runs_of(net: Network, marked: np.ndarray) -> list[tuple[int, int]]:
    """The first place of each unbroken run of marked edges, and one past its last."""
    on = np.zeros(len(net.nodes) + 1, dtype=bool)
    on[net.edges[marked]] = True
    change = np.diff(np.append(0, on.astype(int)))
    return list(zip(np.nonzero(change > 0)[0], np.nonzero(change < 0)[0] + 1))


def smooth_widths(net: Network, half: np.ndarray, pairs: np.ndarray, taper: float, settle: float, decks: list[tuple[int, int]] = ()) -> np.ndarray:
    """Half width at each place, from the half width that fits each edge.

    It narrows and widens gently along a road, stays the same through a junction and all along each of the *decks*,
    and is equal where one road carries on as another.
    """
    e = net.edges
    out = np.full(len(net.nodes), np.inf)
    np.minimum.at(out, e, half)
    np.minimum.at(out, e + 1, half)
    s = net.along()
    road = net.road
    apart = road * 1e4  # makes the running minimum start afresh at each road
    s_here = s - road * 1e6
    level = [*around_junctions(net, out, settle), *decks]
    for _ in range(30):
        previous = out.copy()
        ahead = np.minimum.accumulate(out - taper * s_here - apart) + taper * s_here + apart
        back = np.minimum.accumulate((out + taper * s_here - (road.max() - road) * 1e4)[::-1])[::-1] - taper * s_here + (road.max() - road) * 1e4
        out = np.minimum(ahead, back)
        for i, j in level:
            out[i:j] = out[i:j].min()
        if len(pairs):
            low = np.minimum(out[pairs[:, 1]], out[pairs[:, 2]])
            out[pairs[:, 1]] = out[pairs[:, 2]] = low
        if np.abs(out - previous).max() < 0.005:
            break
    return out


def limit_beside_roads(net: Network, half: np.ndarray, least: np.ndarray) -> np.ndarray:
    """Keep two roads that run side by side, such as the halves of a highway, from covering each other."""
    a, b = net.ends()
    road = net.road[net.edges]
    middle = (a + b) / 2
    u = (b - a) / np.maximum(np.hypot(*(b - a).T), 1e-6)[:, None]
    k, other = shapely.STRtree(shapely.points(middle)).query(shapely.points(middle), predicate="dwithin", distance=2 * half.max())
    offset = middle[other] - middle[k]
    side = np.abs(offset[:, 0] * -u[k][:, 1] + offset[:, 1] * u[k][:, 0])
    ahead = np.abs((offset * u[k]).sum(axis=1))
    parallel = np.abs((u[k] * u[other]).sum(axis=1)) > 0.95
    near = (road[k] != road[other]) & parallel & (ahead < STEP_M) & (side < half[k] + half[other] + 0.4) & (side > least[k] + least[other])
    out = half.copy()
    np.minimum.at(out, k[near], (side[near] - 0.4) * half[k[near]] / (half[k[near]] + half[other[near]]))
    return np.maximum(out, least)


def trim_dead_ends(net: Network, half: np.ndarray, shapes: np.ndarray, furthest: float, behind: float) -> tuple[np.ndarray, Network]:
    """Shorten a road that ends in or right against a building, so that its rounded end stays clear of it.

    Also returns the places that are left. *behind* is how far a lane may go on behind a house and still be cut there.
    """
    degree = net.degree()
    tree = shapely.STRtree(shapes)
    angles = np.linspace(-np.pi / 2, np.pi / 2, 9)
    first, last = net.starts[:-1].copy(), net.starts[1:] - 1
    for r in range(len(first)):
        for step in (1, -1):
            end = first[r] if step > 0 else last[r]
            if degree[net.nodes[end]] != 1:
                continue
            row = np.arange(end, (last[r] if step > 0 else first[r]) + step, step)
            joints = np.nonzero(degree[net.nodes[row]] >= 3)[0]
            row = row[: joints[0] if len(joints) else len(row)]
            p = net.xy[net.nodes[row]]
            if len(row) < 4 or not len(tree.query(shapely.LineString(p), predicate="dwithin", distance=half[end])):
                continue
            out = p[:-2] - p[2:]
            out /= np.maximum(np.hypot(*out.T), 1e-6)[:, None]
            heading = np.arctan2(out[:, 1], out[:, 0])[:, None] + angles
            caps = shapely.polygons(p[:-2, None] + half[row[:-2]][:, None, None] * np.stack([np.cos(heading), np.sin(heading)], axis=2))
            cap, shape = tree.query(caps, predicate="intersects")
            hit = np.bincount(cap, shapely.area(shapely.intersection(caps[cap], shapes[shape])), minlength=len(caps)) > 0.3
            far = np.hypot(*(p[:-2] - p[0]).T)
            # Only a stretch that lies in a building may be cut back further than *furthest*. A lane that runs through a
            # house and stops soon behind it ends at the house instead.
            inside = np.zeros(len(caps), dtype=bool)
            inside[tree.query(shapely.points(p[:-2]), predicate="intersects")[0]] = True
            stretch = np.argmin(inside) if not inside.all() else 0
            through = np.nonzero(inside & (far <= behind))[0]
            spare = furthest
            if len(through) > 1:
                stretch, spare = max(stretch, through[-1]), 2 * furthest
            good = np.nonzero(~hit & (np.arange(len(far)) >= stretch) & (far <= far[stretch] + spare))[0]
            if len(good) and good[0] > 0:
                if step > 0:
                    first[r] = row[good[0]]
                else:
                    last[r] = row[good[0]]
    keep = np.concatenate([np.arange(i, j + 1) for i, j in zip(first, last)])
    return keep, Network(net.xy, net.nodes[keep], np.append(0, np.cumsum(last - first + 1)))


# --- the whole fit ----------------------------------------------------------------------------------

@dataclass(frozen=True)
class Fit:
    net: Network
    half: np.ndarray
    """Half the carriageway width at each place, metres."""
    details: pd.DataFrame
    """Type, bridge and cover of each edge."""
    false_added: np.ndarray
    """Marks the added footprints that are taken for false detections."""
    moved: np.ndarray
    """How far each point moved, metres."""


def fit(net: Network, details: pd.DataFrame, osm_shapes: np.ndarray, added_shapes: np.ndarray, water: np.ndarray, cfg: Mapping) -> Fit:
    """*osm_shapes* and *added_shapes* are the buildings that block a road, so without canopies."""
    clearance, furthest = float(cfg["clearance_m"]), float(cfg["max_move_m"])
    half = typical_half(details, cfg["width_m"])
    least = np.minimum(half, details["highway"].map(cfg["least_width_m"]).to_numpy(dtype=float) / 2)
    pairs = straight_pairs(net)
    bridge = details["bridge"].to_numpy(dtype=bool)
    # Bridges are as wide as *decks* says, and the roads that lead up to them widen in time.
    usual_half = half
    wished = lambda decks: limit_beside_roads(net, widen_to_bridges(net, np.where(bridge, decks, usual_half), bridge, pairs, float(cfg["taper"]), float(cfg["settle_m"])), least)
    half = wished(usual_half)
    reach = float(half.max() + furthest + clearance)
    road = net.road[net.edges]
    open_edge = (details["bridge"] | details["covered"]).to_numpy(dtype=bool)
    beside = lambda n, shapes: (lambda parts: choose_sides(parts[~open_edge[parts["edge"]]], road))(lateral_parts(n, shapes, reach))

    false_added = false_detections(net, half, least, beside(net, osm_shapes), beside(net, added_shapes), added_shapes, clearance)
    shapes = np.concatenate([osm_shapes, added_shapes[~false_added]])
    water = in_tiles(water)
    fixed = np.zeros(len(net.xy))
    on_bridge = net.edges[bridge]
    fixed[net.nodes[np.append(on_bridge, on_bridge + 1)]] = 1

    def room(current: Network) -> tuple[pd.DataFrame, tuple[np.ndarray, np.ndarray]]:
        parts = beside(current, shapes)
        # A road cannot be bent around a building that stands squarely on it.
        need = least[parts["edge"]] + clearance - parts["gap"]
        hopeless = (need > furthest + 1.5).groupby([parts["road"], parts["shape"]]).transform("any")
        wet = beside(current, water)
        wet = wet[wet["gap"] > 0]
        return parts[~hopeless], nearest(wet, len(road))

    passable = least + 0.25 * (half - least)
    moves = np.zeros_like(net.xy)
    current = net
    for _ in range(3):
        parts, wet = room(current)
        left, right = nearest(parts, len(road))
        # Real streets get narrower rather than swerve, so room for the full width matters less than room to pass.
        wishes = [room_for(passable, left, right, clearance, 4.0), room_for(half, left, right, clearance, 0.1), stay_dry(half, wet, clearance)]
        moves = solve_moves(current, wishes, moves, pairs, fixed, furthest)
        current = Network(net.xy + moves, net.nodes, net.starts)
    parts, wet = room(current)
    left, right = nearest(parts, len(road))
    free = np.minimum(np.minimum(left, right), np.minimum(*wet)) - clearance
    decks = runs_of(net, bridge)
    for _ in range(3):
        fitted = np.clip(free, least, half)
        # At a real junction a wide road may end and a narrow one go on. Elsewhere, and between equals, the edges must meet.
        usual = np.zeros(len(net.nodes))
        usual[net.edges] = usual[net.edges + 1] = half
        equal = (np.abs(usual[pairs[:, 1]] - usual[pairs[:, 2]]) < 0.3) | (net.degree()[net.nodes[pairs[:, 1]]] == 2)
        places = smooth_widths(current, fitted, pairs[equal], float(cfg["taper"]), float(cfg["settle_m"]), decks)
        # A deck that came out narrower than its mapped width needs no wide approach.
        half = wished(places[net.edges])
    keep, trimmed = trim_dead_ends(current, places, shapes, furthest, float(cfg["behind_house_m"]))
    # Edges are counted by the place they start at, so look up which of them are left.
    number = np.full(len(net.nodes), -1)
    number[net.edges] = np.arange(len(net.edges))
    return Fit(trimmed, places[keep], details.iloc[number[keep[trimmed.edges]]].reset_index(drop=True), false_added, np.hypot(*moves.T))


# --- output -----------------------------------------------------------------------------------------

def thin_out(p: np.ndarray, half: np.ndarray, must: np.ndarray, tolerance: float) -> np.ndarray:
    """Places to keep so that a line drawn through them strays from the road, and its width, by at most *tolerance*."""
    s = np.append(0.0, np.cumsum(np.hypot(*np.diff(p, axis=0).T)))
    keep = np.zeros(len(p), dtype=bool)
    keep[[0, -1]] = True
    keep |= must
    stops = np.nonzero(keep)[0]
    stack = list(zip(stops[:-1], stops[1:]))
    while stack:
        i, j = stack.pop()
        if j - i < 2:
            continue
        chord = p[j] - p[i]
        length = np.hypot(*chord)
        inner = p[i + 1:j] - p[i]
        off = np.abs(inner @ np.array([-chord[1], chord[0]])) / length if length > 1e-6 else np.hypot(*inner.T)
        t = (s[i + 1:j] - s[i]) / max(s[j] - s[i], 1e-9)
        off = np.maximum(off, np.abs(half[i + 1:j] - half[i] - (half[j] - half[i]) * t))
        worst = int(off.argmax())
        if off[worst] > tolerance:
            keep[i + 1 + worst] = True
            stack += [(i, i + 1 + worst), (i + 1 + worst, j)]
    return np.nonzero(keep)[0]


def pieces_of_equal_width(half: np.ndarray, flags: np.ndarray, spread: float = 0.3) -> list[tuple[int, int]]:
    """Split a row of places where the width changes by more than *spread*, or where a bridge or a cover begins."""
    out, start = [], 0
    low = high = half[0]
    for i in range(1, len(half)):
        low, high = min(low, half[i]), max(high, half[i])
        if i - 1 > start and (high - low > spread or flags[i - 1] != flags[start]):
            out.append((start, i - 1))
            start, low, high = i - 1, min(half[i - 1], half[i]), max(half[i - 1], half[i])
    return [*out, (start, len(half) - 1)]


def write_browser_roads(result: Fit, roads: gpd.GeoDataFrame, path: Path, tolerance: float) -> None:
    """One line per road, as in roads.gpkg, so that junctions, lane paint and rows of lamps are not cut up.

    ``width`` is its greatest width in metres, and ``widths`` has one for each point where the width varies.
    ``bridges`` lists the mapped bridges, each as the numbers of its first and last point.
    """
    net = result.net
    shared = np.bincount(net.nodes, minlength=len(net.xy)) > 1
    lnglat = gpd.GeoSeries(gpd.points_from_xy(*net.xy.T), crs=roads.crs).to_crs("EPSG:4326")
    lnglat = np.round(np.column_stack([lnglat.x, lnglat.y]), 6)
    edge_of = np.cumsum(np.append(0, np.diff(net.starts) - 1))
    features = []
    for r, (name, road_class) in enumerate(zip(roads["name"], roads["road_class"])):
        own = net.nodes[net.starts[r]:net.starts[r + 1]]
        half = result.half[net.starts[r]:net.starts[r + 1]]
        details = result.details.iloc[edge_of[r]:edge_of[r + 1]]
        bridge = np.concatenate([[0], details["bridge"].to_numpy(dtype=int), [0]])
        change = np.diff(bridge)
        at = thin_out(net.xy[own], half, shared[own] | (change != 0), tolerance)
        widths = np.round(2 * half[at], 1)
        properties = {"name": name, "road_class": road_class, "width": float(widths.max())}
        if widths.max() - widths.min() > 0.15:
            properties["widths"] = widths.tolist()
        if details["covered"].any():
            properties["covered"] = True
        if change.any():
            properties["bridges"] = np.searchsorted(at, np.column_stack([np.nonzero(change > 0)[0], np.nonzero(change < 0)[0]])).tolist()
        features.append({"type": "Feature", "geometry": {"type": "LineString", "coordinates": lnglat[own[at]].tolist()}, "properties": properties})
    path.write_text(json.dumps({"type": "FeatureCollection", "features": features}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def fitted_frame(result: Fit, roads: gpd.GeoDataFrame, tolerance: float) -> gpd.GeoDataFrame:
    """The roads cut where their width changes, so that each piece has one ``half_width_m``. ``road`` is the row in roads.gpkg."""
    net = result.net
    shared = np.bincount(net.nodes, minlength=len(net.xy)) > 1
    edge_of = np.cumsum(np.append(0, np.diff(net.starts) - 1))
    flags = (result.details["bridge"].astype(int) + 2 * result.details["covered"].astype(int)).to_numpy()
    rows = []
    number = roads["road"].to_numpy() if "road" in roads else np.arange(len(roads))
    for r in range(len(roads)):
        own = net.nodes[net.starts[r]:net.starts[r + 1]]
        half = result.half[net.starts[r]:net.starts[r + 1]]
        first = result.details.iloc[edge_of[r]]
        for i, j in pieces_of_equal_width(half, flags[edge_of[r]:edge_of[r + 1]]):
            at = i + thin_out(net.xy[own[i:j + 1]], half[i:j + 1], shared[own[i:j + 1]], tolerance)
            flag = flags[edge_of[r] + i]
            rows.append({**roads.iloc[r].drop("geometry").to_dict(), "road": int(number[r]), "highway": first["highway"], "subclass": first["subclass"],
                         "half_width_m": round(float(half[i:j + 1].mean()), 2), "bridge": bool(flag & 1), "covered": bool(flag & 2),
                         "geometry": shapely.LineString(net.xy[own[at]])})
    return gpd.GeoDataFrame(rows, geometry="geometry", crs=roads.crs)


def load_fit(cfg: Mapping) -> tuple[Fit, gpd.GeoDataFrame, dict[str, gpd.GeoDataFrame]]:
    """Fit the committed roads to the committed buildings. Also returns the roads and buildings it used, in metres."""
    work = repo_path(cfg["paths"]["work"]) / "osm"
    crs = cfg["area"]["crs"]
    raw = gpd.read_file(work / "roads.gpkg")
    read = lambda name: gpd.read_file(work / f"{name}.gpkg").to_crs(crs)
    roads = raw.to_crs(crs)
    net = build_network(roads.geometry.values, shapely.get_coordinates(raw.geometry.values))
    water = read("water_areas")
    flowing = water.geometry.values[~water["kind"].isin(SEA_KINDS).to_numpy()]
    net, details, source = out_of_water(net, roads["road_class"].to_numpy(), read("road_details"), np.asarray(flowing), cfg["roads"])
    # Cutting a road leaves several, which are numbered after the row they came from.
    roads = roads.assign(road=np.arange(len(roads))).iloc[source].reset_index(drop=True)
    buildings = {name: read(name) for name in ("buildings", "buildings_ml")}
    mapped = buildings["buildings"]
    solid = mapped.geometry.values[~mapped["kind"].isin(OPEN_KINDS).to_numpy()]
    result = fit(net, details, np.asarray(solid), np.asarray(buildings["buildings_ml"].geometry.values), np.asarray(water.geometry.values), cfg["roads"])
    return result, roads, buildings


def fit_roads() -> None:
    cfg = load_config()
    result, roads, buildings = load_fit(cfg)
    tolerance = float(cfg["roads"]["tolerance_m"])
    fitted = fitted_frame(result, roads, tolerance)
    fitted.to_crs("EPSG:4326").to_file(repo_path(cfg["paths"]["work"]) / "osm" / "roads_fitted.gpkg", driver="GPKG", layer="roads_fitted", index=False)
    write_browser_roads(result, roads, repo_path(cfg["paths"]["public_data"]) / "osm" / "roads.geojson", tolerance)
    print(f"fit-roads: {len(roads)} roads in {len(fitted)} pieces; {int((result.moved > 0.1).sum())} of {len(result.moved)} points moved, "
          f"at most {result.moved.max():.1f} m; {int(result.false_added.sum())} added footprints taken for false detections")
