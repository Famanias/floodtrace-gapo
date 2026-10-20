from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Mapping

import geopandas as gpd
import numpy as np
from PIL import Image
from rasterio.features import shapes
from scipy.ndimage import zoom
from shapely.geometry import mapping
from skimage.measure import find_contours

from .buildings import building_height
from .config import load_config, repo_path
from .grid import Grid, utm_to_lonlat
from .osm import write_geojson


def upsample(height: np.ndarray, factor: int = 3) -> np.ndarray:
    if factor <= 0 or int(factor) != factor:
        raise ValueError("factor must be a positive integer")
    return zoom(np.asarray(height, dtype=np.float32), int(factor), order=3)


def hillshade(
    height: np.ndarray,
    cell: float,
    azimuth_deg: float = 315.0,
    altitude_deg: float = 45.0,
) -> np.ndarray:
    """Return GDAL-style single-band hillshade using a north-up DEM."""
    values = np.asarray(height, dtype=np.float64)
    if values.ndim != 2:
        raise ValueError("height must be two-dimensional")
    dy_row, dx = np.gradient(values, float(cell), float(cell))
    dy_north = -dy_row
    nx, ny, nz = -dx, np.ones_like(values), -dy_north
    length = np.sqrt(nx * nx + ny * ny + nz * nz)
    nx, ny, nz = nx / length, ny / length, nz / length
    azimuth = math.radians(float(azimuth_deg))
    altitude = math.radians(float(altitude_deg))
    sun_x = math.sin(azimuth) * math.cos(altitude)
    sun_y = math.sin(altitude)
    sun_z = math.cos(azimuth) * math.cos(altitude)
    intensity = nx * sun_x + ny * sun_y + nz * sun_z
    return np.rint(np.clip(intensity, 0.0, 1.0) * 255.0).astype(np.uint8)


def contour_lines(
    height: np.ndarray,
    grid: Grid,
    interval_m: float = 20.0,
    index_every: int = 5,
) -> list[dict]:
    values = np.asarray(height, dtype=np.float64)
    if values.ndim != 2:
        raise ValueError("height must be two-dimensional")
    finite = values[np.isfinite(values)]
    if finite.size == 0:
        return []
    minimum = math.ceil(float(finite.min()) / interval_m) * interval_m
    maximum = math.floor(float(finite.max()) / interval_m) * interval_m
    lines: list[dict] = []
    for level in np.arange(minimum, maximum + interval_m * 0.5, interval_m):
        sample = np.where(np.isfinite(values), values, level - 1e9)
        for contour in find_contours(sample, float(level)):
            coordinates = []
            for row, col in contour:
                east = grid.west + (float(col) + 0.5) * grid.cell
                north = grid.north - (float(row) + 0.5) * grid.cell
                coordinates.append(list(utm_to_lonlat(east, north)))
            if len(coordinates) >= 2:
                elev = float(round(level, 6))
                lines.append({"type": "Feature", "geometry": {"type": "LineString", "coordinates": coordinates},
                              "properties": {"elev": elev, "index": bool(round(elev / interval_m) % index_every == 0)}})
    return lines


def grid_corners_lnglat(grid: Grid) -> list[list[float]]:
    east = grid.west + grid.width * grid.cell
    south = grid.north - grid.height * grid.cell
    return [list(utm_to_lonlat(grid.west, grid.north)), list(utm_to_lonlat(east, grid.north)),
            list(utm_to_lonlat(east, south)), list(utm_to_lonlat(grid.west, south))]


def basemap(cfg: Mapping | None = None) -> None:
    cfg = cfg or load_config()
    public = repo_path(cfg["paths"]["public_data"])
    work = repo_path(cfg["paths"]["work"])
    data = json.loads((public / "grid.json").read_text(encoding="utf-8"))
    grid = Grid(data["crs"], data["west"], data["north"], data["cellSize"], data["width"], data["height"], data["originE"], data["originN"])
    height = np.fromfile(public / "terrain" / "height.f32", dtype=np.float32).reshape((grid.height, grid.width))
    sea = np.fromfile(public / "terrain" / "sea.u8", dtype=np.uint8).reshape((grid.height, grid.width)).astype(bool)
    refined = grid.refined(3)
    shade = hillshade(upsample(height), refined.cell)
    sea_refined = np.repeat(np.repeat(sea, 3, axis=0), 3, axis=1)
    rgba = np.stack((shade, shade, shade, np.where(sea_refined, 0, 255).astype(np.uint8)), axis=-1)
    out = public / "basemap"
    out.mkdir(parents=True, exist_ok=True)
    Image.fromarray(rgba, mode="RGBA").save(out / "hillshade.png")
    contours = contour_lines(height, grid)
    (out / "contours.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": contours}, separators=(",", ":")), encoding="utf-8")
    (out / "corners.json").write_text(json.dumps({"corners": grid_corners_lnglat(grid)}, indent=2) + "\n", encoding="utf-8")
    buildings = gpd.read_file(work / "osm" / "buildings.gpkg").to_crs("EPSG:4326")
    buildings["heightM"] = [building_height(row.get("levels"), row.get("height_m"), row.get("kind"), row.get("osm_id")) for _, row in buildings.iterrows()]
    buildings["geometry"] = buildings.geometry.simplify(1.0, preserve_topology=True)
    write_geojson(buildings[["geometry", "heightM"]], out / "buildings.geojson")
    print(f"basemap: hillshade {rgba.shape[1]}×{rgba.shape[0]}, {len(contours)} contour features")


run_basemap = basemap
