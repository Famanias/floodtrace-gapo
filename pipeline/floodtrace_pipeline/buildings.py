"""Pack building footprints and heights for the browser, which builds the 3D shapes itself."""
from __future__ import annotations

import hashlib
import json
import math
import random
from collections import defaultdict
from pathlib import Path

import geopandas as gpd
import numpy as np
from scipy.spatial import cKDTree
from shapely import make_valid
from shapely.geometry import Polygon, box
from shapely.geometry.polygon import orient

from .building_heights import read_heights
from .config import load_config, repo_path
from .grid import Grid


LEVEL_HEIGHT_M = 3.0
DEFAULT_HEIGHT_M = {
    "house": 5.0,
    "residential": 6.0,
    "apartments": 12.0,
    "commercial": 9.0,
    "retail": 7.0,
    "industrial": 8.0,
    "warehouse": 8.0,
    "church": 12.0,
    "school": 7.0,
    "hospital": 12.0,
}
MIN_HEIGHT_M, MAX_HEIGHT_M = 2.4, 120.0

# Where a height comes from. The browser reads these numbers, so only append to the list.
HEIGHT_SOURCES = ("osm-height", "osm-levels", "satellite-estimate", "neighbor-guess")
OSM_HEIGHT, OSM_LEVELS, SATELLITE_ESTIMATE, NEIGHBOR_GUESS = range(4)

# Building types that change how the browser draws a building. Everything else is "other".
KINDS = (
    "other", "house", "commercial", "industrial", "school", "church", "canopy", "tank", "civic", "apartments",
)
_KIND_OF_TAG = {
    "house": "house", "detached": "house", "residential": "house", "hut": "house", "farm": "house", "terrace": "house",
    "commercial": "commercial", "retail": "commercial", "supermarket": "commercial", "hotel": "commercial",
    "office": "commercial",
    "industrial": "industrial", "warehouse": "industrial", "shed": "industrial", "garage": "industrial",
    "school": "school", "college": "school",
    "church": "church", "chapel": "church",
    "roof": "canopy", "carport": "canopy", "grandstand": "canopy",
    "silo": "tank", "storage_tank": "tank",
    "public": "civic", "civic": "civic", "hospital": "civic", "fire_station": "civic", "mosque": "civic",
    "apartments": "apartments",
}


def _positive(value: object) -> bool:
    try:
        return math.isfinite(float(value)) and float(value) > 0
    except (TypeError, ValueError):
        return False


def _stable_seed(value: object) -> int:
    digest = hashlib.sha256(str(value).encode("utf-8")).digest()
    return int.from_bytes(digest[:8], "little", signed=False)


def building_height(levels, height_m, kind, osm_id, estimate=None) -> float:
    """Resolve a height: OSM height, OSM levels, the given estimate, then a default for the kind."""
    if _positive(height_m):
        result = float(height_m)
    elif _positive(levels):
        result = float(levels) * LEVEL_HEIGHT_M
    elif _positive(estimate):
        result = float(estimate)
    else:
        default = DEFAULT_HEIGHT_M.get(str(kind).lower(), 5.5)
        result = default * random.Random(_stable_seed(osm_id)).uniform(0.85, 1.15)
    return float(np.clip(result, MIN_HEIGHT_M, MAX_HEIGHT_M))


def resolve_heights(frame: gpd.GeoDataFrame, estimates: dict[int, float]) -> tuple[np.ndarray, np.ndarray]:
    """Return the height and the height source of every row. Frame must be in a metric CRS."""
    count = len(frame)
    areas = frame.geometry.area.to_numpy()
    centers = np.column_stack((frame.geometry.centroid.x, frame.geometry.centroid.y))
    satellite = np.asarray([estimates.get(int(i), math.nan) for i in frame["osm_id"]], dtype=float)
    heights, sources = np.empty(count), np.empty(count, dtype=np.uint8)

    known = np.flatnonzero(np.isfinite(satellite))
    tree = cKDTree(centers[known]) if known.size else None
    for n, (levels, height_m, kind, osm_id) in enumerate(
        zip(frame["levels"], frame["height_m"], frame["kind"], frame["osm_id"])
    ):
        estimate = satellite[n]
        if _positive(height_m):
            sources[n] = OSM_HEIGHT
        elif _positive(levels):
            sources[n] = OSM_LEVELS
        elif np.isfinite(estimate):
            sources[n] = SATELLITE_ESTIMATE
        else:
            sources[n] = NEIGHBOR_GUESS
            if tree is not None:
                _, near = tree.query(centers[n], k=min(24, known.size))
                near = known[np.atleast_1d(near)]
                # Compare like with like: a hut beside a mall says little about the mall.
                ratio = areas[near] / max(areas[n], 1.0)
                similar = near[(ratio > 0.33) & (ratio < 3.0)]
                pool = similar if similar.size >= 3 else near
                jitter = random.Random(_stable_seed(osm_id)).uniform(0.9, 1.1)
                estimate = float(np.median(satellite[pool])) * jitter
                estimate = min(estimate, 2.4 + 0.45 * math.sqrt(areas[n]))
        heights[n] = building_height(levels, height_m, kind, osm_id, estimate)
    return heights, sources


def _polygon_parts(geometry) -> list[Polygon]:
    """Return polygonal parts after repairing an arbitrary Shapely geometry."""
    if geometry is None or geometry.is_empty:
        return []
    repaired = make_valid(geometry)
    if repaired.is_empty:
        return []
    if repaired.geom_type == "Polygon":
        return [repaired]
    if repaired.geom_type in ("MultiPolygon", "GeometryCollection"):
        return [part for child in repaired.geoms for part in _polygon_parts(child)]
    return []


def clean_polygon(polygon: Polygon, tolerance_m: float = 0.15) -> Polygon | None:
    """Drop points that do not change the outline, and wind the outer ring counterclockwise."""
    simple = polygon.simplify(tolerance_m, preserve_topology=True)
    if simple.geom_type != "Polygon" or not simple.is_valid or simple.area <= 0:
        simple = polygon
    if simple.area < 0.5:
        return None
    holes = [ring for ring in simple.interiors if Polygon(ring).area >= 1.0]
    return orient(Polygon(simple.exterior, holes), 1.0)


def read_placement(work: Path) -> dict[int, Polygon | None]:
    """The corrected shape of every footprint the ``placement`` stage changed, by id. None means it is left out."""
    path = work / "osm" / "placement.gpkg"
    if not path.is_file():
        return {}
    frame = gpd.read_file(path)
    frame = frame[frame["action"] != "kept"]
    return {int(i): None if shape is None or shape.is_empty else shape for i, shape in zip(frame["osm_id"], frame.geometry)}


def read_gates(work: Path) -> set[int]:
    """Ids of the buildings that a road runs through, which are drawn as open roofs."""
    path = work / "osm" / "placement.gpkg"
    if not path.is_file():
        return set()
    frame = gpd.read_file(path)
    return {int(i) for i in frame["osm_id"][frame["kind"] == "roof"]}


def write_footprints(frame: gpd.GeoDataFrame, out_dir: Path, name: str, grid: Grid, estimates: dict[int, float],
                     placed: dict[int, Polygon | None] | None = None, gates: set[int] = frozenset()) -> dict:
    """Write {name}.bin and {name}.json and return the metadata.

    The binary holds little-endian columns one after another. The JSON lists the offset,
    type and length of each. A building with separate parts becomes one record per part.
    Points are scene meters: x to the east, z to the south.
    *placed* holds corrected shapes. A corrected building keeps the height of its mapped shape.
    *gates* are the buildings to draw as open roofs, because a road runs through them.
    """
    frame = frame.to_crs(grid.crs) if frame.crs else frame.set_crs(grid.crs)
    heights, sources = resolve_heights(frame, estimates)
    if placed:
        stays = np.array([placed.get(int(i), shape) is not None for i, shape in zip(frame["osm_id"], frame.geometry)], dtype=bool)
        frame, heights, sources = frame[stays], heights[stays], sources[stays]
        frame = frame.set_geometry([placed.get(int(i), shape) for i, shape in zip(frame["osm_id"], frame.geometry)], crs=frame.crs)
    ids, kinds, record_heights, record_sources, ring_counts, ring_lengths, points = [], [], [], [], [], [], []
    written = 0
    for geometry, osm_id, kind, height, source in zip(frame.geometry, frame["osm_id"], frame["kind"], heights, sources):
        parts = [p for p in map(clean_polygon, _polygon_parts(geometry)) if p is not None]
        written += bool(parts)
        for part in parts:
            rings = [part.exterior, *part.interiors]
            ids.append(int(osm_id))
            kinds.append(KINDS.index("canopy" if int(osm_id) in gates else _KIND_OF_TAG.get(str(kind).lower(), "other")))
            record_heights.append(height)
            record_sources.append(source)
            ring_counts.append(len(rings))
            for ring in rings:
                coords = np.asarray(ring.coords)[:-1]
                ring_lengths.append(len(coords))
                points.append(np.column_stack((coords[:, 0] - grid.origin_e, grid.origin_n - coords[:, 1])))
    if len(frame) and written < 0.98 * len(frame):
        raise RuntimeError(f"only wrote {written}/{len(frame)} buildings ({written / len(frame):.1%})")

    # Widest type first, so that every column starts at an offset its type can be read from.
    columns = {
        "points": np.concatenate(points).astype("<f4").ravel() if points else np.empty(0, "<f4"),
        "id": np.asarray(ids, dtype="<u4"),
        "heightCm": np.round(np.asarray(record_heights) * 100).astype("<u2"),
        "ringLength": np.asarray(ring_lengths, dtype="<u2"),
        "ringCount": np.asarray(ring_counts, dtype="<u2"),
        "kind": np.asarray(kinds, dtype="u1"),
        "heightSource": np.asarray(record_sources, dtype="u1"),
    }
    out_dir.mkdir(parents=True, exist_ok=True)
    layout, offset = {}, 0
    with (out_dir / f"{name}.bin").open("wb") as fh:
        for key, values in columns.items():
            layout[key] = {"offset": offset, "type": values.dtype.str.lstrip("<|"), "length": int(values.size)}
            fh.write(values.tobytes())
            offset += values.nbytes
    counts = np.bincount(sources, minlength=len(HEIGHT_SOURCES))
    meta = {
        "version": 1,
        "buildings": written,
        "records": len(ids),
        "byteLength": offset,
        "kinds": list(KINDS),
        "heightSources": {key: int(value) for key, value in zip(HEIGHT_SOURCES, counts)},
        "columns": layout,
    }
    (out_dir / f"{name}.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    return meta


def _tile_key(x: float, z: float, tile_m: float = 1000.0) -> tuple[int, int]:
    return (math.floor(float(x) / tile_m), math.floor(float(z) / tile_m))


def _grid_from_json(path: Path) -> Grid:
    data = json.loads(path.read_text(encoding="utf-8"))
    return Grid(
        str(data["crs"]), float(data["west"]), float(data["north"]), float(data["cellSize"]),
        int(data["width"]), int(data["height"]), float(data["originE"]), float(data["originN"])
    )


def _coverage(landcover: np.ndarray, grid: Grid, buildings: gpd.GeoDataFrame) -> dict:
    builtup: dict[tuple[int, int], float] = defaultdict(float)
    rows, cols = np.where(np.asarray(landcover) == 50)
    if rows.size:
        xs = grid.west + (cols + 0.5) * grid.cell - grid.origin_e
        zs = grid.origin_n - (grid.north - (rows + 0.5) * grid.cell)
        keys, counts = np.unique(np.column_stack((np.floor(xs / 1000).astype(int), np.floor(zs / 1000).astype(int))), axis=0, return_counts=True)
        for key, count in zip(keys, counts):
            builtup[(int(key[0]), int(key[1]))] = float(count) * grid.cell * grid.cell / 1_000_000.0

    footprint: dict[tuple[int, int], float] = defaultdict(float)
    for geom in buildings.geometry:
        for part in _polygon_parts(geom):
            min_e, min_n, max_e, max_n = part.bounds
            min_x, min_z = min_e - grid.origin_e, grid.origin_n - max_n
            max_x, max_z = max_e - grid.origin_e, grid.origin_n - min_n
            tx0, tz0 = _tile_key(min_x, min_z)
            tx1, tz1 = _tile_key(max_x, max_z)
            for tx in range(tx0, tx1 + 1):
                for tz in range(tz0, tz1 + 1):
                    tile = box(grid.origin_e + tx * 1000, grid.origin_n - (tz + 1) * 1000, grid.origin_e + (tx + 1) * 1000, grid.origin_n - tz * 1000)
                    area = part.intersection(tile).area
                    if area > 0:
                        footprint[(tx, tz)] += area / 1_000_000.0
    keys = set(builtup) | set(footprint)
    rows_out = [
        {"tx": tx, "tz": tz, "builtupKm2": round(builtup.get((tx, tz), 0.0), 6), "footprintKm2": round(footprint.get((tx, tz), 0.0), 6)}
        for tx, tz in sorted(keys)
    ]
    gap_tiles = [
        {"tx": row["tx"], "tz": row["tz"]}
        for row in rows_out
        if row["builtupKm2"] >= 0.1 and row["footprintKm2"] / row["builtupKm2"] < 0.15
    ]
    return {"tiles": rows_out, "gapTiles": gap_tiles}


def buildings(cfg: dict | None = None) -> None:
    cfg = cfg or load_config()
    public = repo_path(cfg["paths"]["public_data"])
    grid = _grid_from_json(public / "grid.json")
    landcover = np.fromfile(public / "terrain" / "landcover.u8", dtype=np.uint8).reshape((grid.height, grid.width))
    frame = gpd.read_file(repo_path(cfg["paths"]["work"]) / "osm" / "buildings.gpkg").to_crs(grid.crs)

    work = repo_path(cfg["paths"]["work"])
    meta = write_footprints(frame, public / "buildings", "osm", grid, read_heights("buildings"), read_placement(work), read_gates(work))

    reports = repo_path(cfg["paths"]["reports"])
    reports.mkdir(parents=True, exist_ok=True)
    coverage = _coverage(landcover, grid, frame)
    (reports / "osm-coverage.json").write_text(json.dumps(coverage, indent=2) + "\n", encoding="utf-8")
    print(f"buildings: {meta['buildings']} buildings, {meta['byteLength']} bytes, heights {meta['heightSources']}, {len(coverage['gapTiles'])} gap tiles")
