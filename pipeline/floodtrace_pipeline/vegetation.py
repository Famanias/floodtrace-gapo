from __future__ import annotations

import json
import math
from collections import defaultdict
from pathlib import Path

import geopandas as gpd
import numpy as np
import shapely
from rasterio.enums import Resampling
from rasterio.features import rasterize

from .config import load_config, repo_path
from .grid import Grid
from .landmarks import grounds_polygon
from .terrain import reproject_to_grid, worldcover_paths

SPECIES = {0: "broadleaf", 1: "palm", 2: "shrub"}
DENSITY_PER_HA = {10: 25.0, 20: 12.0, 30: 1.0, 40: 2.0, 50: 3.0, 95: 30.0}
SPECIES_MIX = {10: {0: 0.9, 1: 0.1}, 20: {2: 1.0}, 30: {0: 1.0}, 40: {1: 0.7, 0: 0.3}, 50: {1: 0.5, 0: 0.5}, 95: {0: 1.0}}
# Clear distance in metres from a trunk to a wall, and from a trunk to a road's centre line.
WALL_CLEAR_M = 1.0
ROAD_CLEAR_M = {"major": 5.5, "minor": 4.0, "local": 2.75}
# Around the garden or forecourt that a landmark model draws itself.
LANDMARK_CLEAR_M = 1.5
SCALE_RANGE = {0: (0.8, 1.3), 1: (0.9, 1.2), 2: (0.6, 1.0)}


def _sample_height(east: np.ndarray, north: np.ndarray, heights: np.ndarray, grid: Grid) -> np.ndarray:
    """Bilinear height sampling, with edge clamping and NaN fallback."""
    h = np.asarray(heights, dtype=np.float32)
    if h.ndim != 2:
        raise ValueError("sample_height must be a two-dimensional array")
    col = (east - grid.west) / grid.cell - 0.5
    row = (grid.north - north) / grid.cell - 0.5
    rows, cols = h.shape
    col = np.clip(col, 0.0, cols - 1.0)
    row = np.clip(row, 0.0, rows - 1.0)
    c0, r0 = np.floor(col).astype(int), np.floor(row).astype(int)
    c1, r1 = np.minimum(c0 + 1, cols - 1), np.minimum(r0 + 1, rows - 1)
    fx, fy = col - c0, row - r0
    v00, v01, v10, v11 = h[r0, c0], h[r0, c1], h[r1, c0], h[r1, c1]
    out = v00 * (1 - fx) * (1 - fy) + v01 * fx * (1 - fy) + v10 * (1 - fx) * fy + v11 * fx * fy
    bad = ~np.isfinite(out)
    if np.any(bad):
        vals = np.stack((v00, v01, v10, v11), axis=0)
        out[bad] = np.nanmean(vals[:, bad], axis=0)
    return np.asarray(out, dtype=np.float32)


def scatter(landcover10: np.ndarray, grid10: Grid, sample_height: np.ndarray, excluded: np.ndarray | None, seed: int) -> np.ndarray:
    """Scatter deterministic vegetation instances in scene coordinates."""
    lc = np.asarray(landcover10)
    if lc.shape != (grid10.height, grid10.width):
        raise ValueError("landcover10 shape does not match grid10")
    mask = np.zeros(lc.shape, dtype=bool) if excluded is None else np.asarray(excluded, dtype=bool)
    if mask.shape != lc.shape:
        raise ValueError("excluded shape does not match landcover10")
    heights = np.asarray(sample_height)
    # Heights are normally the 30 m terrain raster while grid10 is refined(3).
    hgrid = grid10
    if heights.shape != lc.shape and grid10.width % heights.shape[1] == 0 and grid10.height % heights.shape[0] == 0:
        factor = grid10.width // heights.shape[1]
        hgrid = Grid(grid10.crs, grid10.west, grid10.north, grid10.cell * factor, heights.shape[1], heights.shape[0], grid10.origin_e, grid10.origin_n)
    rng = np.random.default_rng(seed)
    chunks: list[np.ndarray] = []
    for row, col in zip(*np.where((~mask) & np.isin(lc, list(DENSITY_PER_HA)))):
        code = int(lc[row, col])
        count = int(rng.poisson(DENSITY_PER_HA[code] * 0.01))
        if not count:
            continue
        u = rng.random((count, 2))
        east = grid10.west + (col + u[:, 0]) * grid10.cell
        north = grid10.north - (row + u[:, 1]) * grid10.cell
        x = east - grid10.origin_e
        z = grid10.origin_n - north
        y = _sample_height(east, north, heights, hgrid)
        species_ids = np.array(list(SPECIES_MIX[code]), dtype=np.int8)
        probs = np.array([SPECIES_MIX[code][int(s)] for s in species_ids], dtype=np.float64)
        probs = probs / probs.sum()
        species = rng.choice(species_ids, size=count, p=probs)
        scales = np.empty(count, dtype=np.float32)
        for sid, (lo, hi) in SCALE_RANGE.items():
            sel = species == sid
            scales[sel] = rng.uniform(lo, hi, int(sel.sum()))
        rotation = rng.uniform(0.0, 2 * math.pi, count).astype(np.float32)
        chunks.append(np.column_stack((x, y, z, scales, rotation, species)).astype(np.float32))
    return np.concatenate(chunks, axis=0) if chunks else np.empty((0, 6), dtype=np.float32)


def write_tiles(instances: np.ndarray, out_dir: str | Path, tile_m: float = 1000.0, seed: int = 20241021) -> None:
    arr = np.asarray(instances, dtype=np.float32)
    if arr.ndim != 2 or arr.shape[1] != 6:
        raise ValueError("instances must have shape (N, 6)")
    out = Path(out_dir) / "vegetation"
    out.mkdir(parents=True, exist_ok=True)
    groups: dict[tuple[int, int], list[int]] = defaultdict(list)
    for i, (x, _, z, *_rest) in enumerate(arr):
        groups[(math.floor(float(x) / tile_m), math.floor(float(z) / tile_m))].append(i)
    rng = np.random.default_rng(seed)
    pieces: list[np.ndarray] = []
    index: list[dict] = []
    start = 0
    for (tx, tz), ids in sorted(groups.items()):
        order = np.asarray(ids, dtype=np.int64)
        rng.shuffle(order)
        tile = arr[order]
        pieces.append(tile)
        x, z = tile[:, 0], tile[:, 2]
        index.append({"tx": tx, "tz": tz, "start": start, "count": len(tile), "minX": float(x.min()), "minZ": float(z.min()), "maxX": float(x.max()), "maxZ": float(z.max())})
        start += len(tile)
    merged = np.concatenate(pieces, axis=0) if pieces else np.empty((0, 6), dtype=np.float32)
    merged.tofile(out / "trees.f32")
    (out / "index.json").write_text(json.dumps(index, indent=2) + "\n", encoding="utf-8")


def blocked(instances: np.ndarray, obstacles, clear_m, grid: Grid) -> np.ndarray:
    """True for each instance that stands within clear_m of an obstacle. Obstacles are in the grid's CRS."""
    arr = np.asarray(instances, dtype=np.float64)
    hit = np.zeros(len(arr), dtype=bool)
    geometry = np.asarray(obstacles, dtype=object)
    if not len(arr) or not len(geometry):
        return hit
    points = shapely.points(arr[:, 0] + grid.origin_e, grid.origin_n - arr[:, 2])
    pairs = shapely.STRtree(points).query(geometry, predicate="dwithin", distance=clear_m)
    hit[pairs[1]] = True
    return hit


def obstacles_from(work: Path, public: Path, grid: Grid) -> list[tuple[np.ndarray, object]]:
    """Buildings, roads and landmarks that trees must not stand in, each with its clear distance."""
    found: list[tuple[np.ndarray, object]] = []
    for name in ("buildings", "buildings_ml"):
        source = work / "osm" / f"{name}.gpkg"
        if source.is_file():
            found.append((gpd.read_file(source).to_crs(grid.crs).geometry.values, WALL_CLEAR_M))
    source = work / "osm" / "roads.gpkg"
    if source.is_file():
        roads = gpd.read_file(source).to_crs(grid.crs)
        found.append((roads.geometry.values, roads["road_class"].map(ROAD_CLEAR_M).to_numpy(dtype=float)))
    source = public / "landmarks.json"
    if source.is_file():
        sites = json.loads(source.read_text(encoding="utf-8"))
        found.append((np.array([grounds_polygon(site, grid) for site in sites], dtype=object), LANDMARK_CLEAR_M))
    return found


def clear_trees(instances: np.ndarray, work: Path, public: Path, grid: Grid) -> np.ndarray:
    """Mask of the instances to keep."""
    keep = np.ones(len(instances), dtype=bool)
    for geometry, clear_m in obstacles_from(work, public, grid):
        keep &= ~blocked(instances, geometry, clear_m, grid)
    return keep


def vegetation_clear(cfg: dict | None = None) -> None:
    """Drop trees that stand in buildings, roads and landmarks from the committed files. Needs no network."""
    cfg = cfg or load_config()
    public = repo_path(cfg["paths"]["public_data"])
    grid = _grid_from_json(public / "grid.json")
    out = public / "vegetation"
    trees = np.fromfile(out / "trees.f32", dtype=np.float32).reshape(-1, 6)
    keep = clear_trees(trees, repo_path(cfg["paths"]["work"]), public, grid)
    # The order inside a tile is random and the viewer relies on it, so the kept trees stay in place.
    index: list[dict] = []
    start = 0
    for tile in json.loads((out / "index.json").read_text(encoding="utf-8")):
        part = trees[tile["start"]:tile["start"] + tile["count"]][keep[tile["start"]:tile["start"] + tile["count"]]]
        if not len(part):
            continue
        x, z = part[:, 0], part[:, 2]
        index.append({"tx": tile["tx"], "tz": tile["tz"], "start": start, "count": len(part), "minX": float(x.min()), "minZ": float(z.min()), "maxX": float(x.max()), "maxZ": float(z.max())})
        start += len(part)
    trees[keep].tofile(out / "trees.f32")
    (out / "index.json").write_text(json.dumps(index, indent=2) + "\n", encoding="utf-8")
    print(f"vegetation: removed {int((~keep).sum())} of {len(trees)} trees that stood in buildings, roads or landmarks")


def _grid_from_json(path: Path) -> Grid:
    data = json.loads(path.read_text(encoding="utf-8"))
    return Grid(str(data["crs"]), float(data["west"]), float(data["north"]), float(data["cellSize"]), int(data["width"]), int(data["height"]), float(data["originE"]), float(data["originN"]))


def vegetation(cfg: dict | None = None) -> None:
    cfg = cfg or load_config()
    public = repo_path(cfg["paths"]["public_data"])
    work = repo_path(cfg["paths"]["work"])
    grid = _grid_from_json(public / "grid.json")
    grid10 = grid.refined(3)
    landcover10 = reproject_to_grid(worldcover_paths(cfg), grid10, Resampling.mode).astype(np.uint8)
    heights = np.fromfile(public / "terrain" / "height.f32", dtype=np.float32).reshape((grid.height, grid.width))
    sea = np.fromfile(public / "terrain" / "sea.u8", dtype=np.uint8).reshape((grid.height, grid.width)).astype(bool)
    sea10 = np.repeat(np.repeat(sea, 3, axis=0), 3, axis=1)
    excluded = sea10
    source = work / "osm" / "buildings.gpkg"
    if source.is_file():
        frame = gpd.read_file(source)
        if frame.crs:
            frame = frame.to_crs(grid10.crs)
        excluded |= rasterize(((geom, 1) for geom in frame.geometry if geom is not None), out_shape=excluded.shape, transform=grid10.transform(), fill=0, dtype="uint8").astype(bool)
    instances = scatter(landcover10, grid10, heights, excluded, 20241021)
    instances = instances[clear_trees(instances, work, public, grid)]
    write_tiles(instances, public, seed=20241021)
    counts = {name: int(np.sum(instances[:, 5] == sid)) for sid, name in SPECIES.items()}
    print(f"vegetation: {len(instances)} instances, " + ", ".join(f"{k}={v}" for k, v in counts.items()))


run_vegetation = vegetation
