from __future__ import annotations

import hashlib
import json
import math
import random
import shutil
from collections import defaultdict
from pathlib import Path
from typing import Iterable

import geopandas as gpd
import numpy as np
import trimesh
from shapely import make_valid
from shapely.affinity import translate
from shapely.geometry import Polygon, box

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
_WALL_COLOURS = ("#d9cbb4", "#cfc2a8", "#e3d7c3", "#bfae94")


def _finite(value: object) -> bool:
    try:
        return math.isfinite(float(value))
    except (TypeError, ValueError):
        return False


def _stable_seed(value: object) -> int:
    digest = hashlib.sha256(str(value).encode("utf-8")).digest()
    return int.from_bytes(digest[:8], "little", signed=False)


def building_height(levels, height_m, kind, osm_id) -> float:
    """Resolve an OSM building height according to the project's priority rules."""
    if _finite(height_m):
        result = float(height_m)
    elif _finite(levels):
        result = float(levels) * LEVEL_HEIGHT_M
    else:
        default = DEFAULT_HEIGHT_M.get(str(kind).lower(), 5.5)
        jitter = random.Random(_stable_seed(osm_id)).uniform(0.85, 1.15)
        result = default * jitter
    return float(np.clip(result, 3.0, 120.0))


def _polygon_parts(geometry) -> list[Polygon]:
    """Return polygonal parts after repairing an arbitrary Shapely geometry."""
    if geometry is None or geometry.is_empty:
        return []
    repaired = make_valid(geometry)
    if repaired.is_empty:
        return []
    if repaired.geom_type == "Polygon":
        return [repaired]
    if repaired.geom_type == "MultiPolygon":
        return [part for part in repaired.geoms if not part.is_empty]
    if repaired.geom_type == "GeometryCollection":
        parts: list[Polygon] = []
        for child in repaired.geoms:
            parts.extend(_polygon_parts(child))
        return parts
    return []


def extrude(polygon_local: Polygon, base_y: float, height: float) -> trimesh.Trimesh:
    """Extrude local (east, north) coordinates into the scene (x, y, z) frame."""
    meshes: list[trimesh.Trimesh] = []
    for part in _polygon_parts(polygon_local):
        if part.area <= 0:
            continue
        try:
            mesh = trimesh.creation.extrude_polygon(part, float(height))
        except (ValueError, RuntimeError):
            continue
        # Trimesh's 2-D extrusion uses (a, b, c).  The scene's north axis is -Z.
        source_vertices = np.asarray(mesh.vertices, dtype=np.float64)
        vertices = np.empty_like(source_vertices)
        vertices[:, 0] = source_vertices[:, 0]
        vertices[:, 1] = float(base_y) + source_vertices[:, 2]
        vertices[:, 2] = -source_vertices[:, 1]
        mesh.vertices = vertices
        meshes.append(mesh)
    if not meshes:
        return trimesh.Trimesh(vertices=np.empty((0, 3)), faces=np.empty((0, 3), dtype=np.int64), process=False)
    merged = trimesh.util.concatenate(meshes)
    merged._cache.cache.pop("vertex_normals", None)
    return merged


def _bilinear(east: float, north: float, heights: np.ndarray, grid: Grid) -> float:
    # Raster values are cell-centered: convert world coordinates to pixel-center
    # coordinates, then clamp at the edge so building vertices outside a cell do
    # not produce missing elevations.
    col = (float(east) - grid.west) / grid.cell - 0.5
    row = (grid.north - float(north)) / grid.cell - 0.5
    rows, cols = heights.shape
    col = float(np.clip(col, 0.0, cols - 1.0))
    row = float(np.clip(row, 0.0, rows - 1.0))
    c0, r0 = int(math.floor(col)), int(math.floor(row))
    c1, r1 = min(c0 + 1, cols - 1), min(r0 + 1, rows - 1)
    fx, fy = col - c0, row - r0
    values = np.asarray(
        [heights[r0, c0], heights[r0, c1], heights[r1, c0], heights[r1, c1]], dtype=float
    )
    if not np.isfinite(values).all():
        finite = values[np.isfinite(values)]
        return float(finite.mean()) if finite.size else math.nan
    return float(
        values[0] * (1 - fx) * (1 - fy)
        + values[1] * fx * (1 - fy)
        + values[2] * (1 - fx) * fy
        + values[3] * fx * fy
    )


def base_elevation(polygon_utm, heights: np.ndarray, grid: Grid) -> float:
    """Return the minimum sampled terrain height beneath a footprint minus 0.5 m."""
    parts = _polygon_parts(polygon_utm)
    samples: list[float] = []
    for part in parts:
        coords = list(part.exterior.coords)
        points = [(float(x), float(y)) for x, y in coords]
        centroid = part.centroid
        points.append((float(centroid.x), float(centroid.y)))
        samples.extend(v for v in (_bilinear(x, y, heights, grid) for x, y in points) if np.isfinite(v))
    return float(min(samples) - 0.5) if samples else -0.5


def tile_key(x: float, z: float, tile_m: float = 1000.0) -> tuple[int, int]:
    return (math.floor(float(x) / tile_m), math.floor(float(z) / tile_m))


def _colour_for_id(osm_id: object) -> np.ndarray:
    colour = _WALL_COLOURS[_stable_seed(osm_id) % len(_WALL_COLOURS)]
    rgb = tuple(int(colour[i : i + 2], 16) for i in (1, 3, 5))
    return np.asarray((*rgb, 255), dtype=np.uint8)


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
            tx0, tz0 = tile_key(min_x, min_z)
            tx1, tz1 = tile_key(max_x, max_z)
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
    work = repo_path(cfg["paths"]["work"])
    public = repo_path(cfg["paths"]["public_data"])
    source = work / "osm" / "buildings.gpkg"
    if not source.is_file():
        raise FileNotFoundError(source)
    grid = _grid_from_json(public / "grid.json")
    heights = np.fromfile(public / "terrain" / "height.f32", dtype=np.float32).reshape((grid.height, grid.width))
    landcover = np.fromfile(public / "terrain" / "landcover.u8", dtype=np.uint8).reshape((grid.height, grid.width))
    frame = gpd.read_file(source)
    frame = frame.to_crs(grid.crs) if frame.crs else frame.set_crs(grid.crs)

    out_dir = public / "buildings"
    if out_dir.exists():
        for old in out_dir.glob("b_*.glb"):
            old.unlink()
    out_dir.mkdir(parents=True, exist_ok=True)

    tile_meshes: dict[tuple[int, int], list[trimesh.Trimesh]] = defaultdict(list)
    tile_counts: dict[tuple[int, int], int] = defaultdict(int)
    written = 0
    for _, row in frame.iterrows():
        geom = row.geometry
        parts = _polygon_parts(geom)
        if not parts:
            continue
        osm_id = row.get("osm_id", row.name)
        height = building_height(row.get("levels"), row.get("height_m"), row.get("kind", "building"), osm_id)
        centroid = geom.centroid
        tx, tz = tile_key(float(centroid.x) - grid.origin_e, grid.origin_n - float(centroid.y))
        meshes: list[trimesh.Trimesh] = []
        for part in parts:
            local = translate(part, xoff=-grid.origin_e, yoff=-grid.origin_n)
            mesh = extrude(local, base_elevation(part, heights, grid), height)
            if len(mesh.faces):
                mesh.visual.vertex_colors = np.tile(_colour_for_id(osm_id), (len(mesh.vertices), 1))
                meshes.append(mesh)
        if not meshes:
            continue
        tile_meshes[(tx, tz)].append(trimesh.util.concatenate(meshes))
        tile_counts[(tx, tz)] += 1
        written += 1

    total_input = len(frame)
    if total_input and written < 0.98 * total_input:
        raise RuntimeError(f"only wrote {written}/{total_input} buildings ({written / total_input:.1%})")

    index: list[dict] = []
    total_triangles = 0
    for (tx, tz), meshes in sorted(tile_meshes.items()):
        mesh = trimesh.util.concatenate(meshes)
        mesh._cache.cache.pop("vertex_normals", None)
        filename = f"b_{tx}_{tz}.glb"
        mesh.export(out_dir / filename, file_type="glb", include_normals=False)
        bounds = np.asarray(mesh.bounds)
        triangles = int(len(mesh.faces))
        total_triangles += triangles
        index.append({
            "file": filename,
            "tx": tx,
            "tz": tz,
            "minX": float(bounds[0, 0]), "minZ": float(bounds[0, 2]),
            "maxX": float(bounds[1, 0]), "maxZ": float(bounds[1, 2]),
            "count": int(tile_counts[(tx, tz)]), "triangles": triangles,
        })
    (out_dir / "index.json").write_text(json.dumps(index, indent=2) + "\n", encoding="utf-8")

    reports = repo_path(cfg["paths"]["reports"])
    reports.mkdir(parents=True, exist_ok=True)
    coverage = _coverage(landcover, grid, frame)
    (reports / "osm-coverage.json").write_text(json.dumps(coverage, indent=2) + "\n", encoding="utf-8")
    print(f"buildings: {len(index)} tiles, {total_triangles} triangles, {len(coverage['gapTiles'])} gap tiles")


run_buildings = buildings

