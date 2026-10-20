from __future__ import annotations

import json
import math
from dataclasses import dataclass
from pathlib import Path

import rasterio
from pyproj import Transformer

from .config import load_config

_CRS = "EPSG:32651"
_TO_UTM = Transformer.from_crs("EPSG:4326", _CRS, always_xy=True)
_FROM_UTM = Transformer.from_crs(_CRS, "EPSG:4326", always_xy=True)


def lonlat_to_utm(lon: float, lat: float) -> tuple[float, float]:
    e, n = _TO_UTM.transform(lon, lat)
    return float(e), float(n)


def utm_to_lonlat(e: float, n: float) -> tuple[float, float]:
    lon, lat = _FROM_UTM.transform(e, n)
    return float(lon), float(lat)


@dataclass(frozen=True)
class Grid:
    crs: str
    west: float
    north: float
    cell: float
    width: int
    height: int
    origin_e: float
    origin_n: float

    def transform(self) -> rasterio.Affine:
        return rasterio.transform.from_origin(self.west, self.north, self.cell, self.cell)

    def cell_center(self, row: int, col: int) -> tuple[float, float]:
        return (self.west + (col + 0.5) * self.cell, self.north - (row + 0.5) * self.cell)

    def to_scene(self, e: float, n: float) -> tuple[float, float]:
        return (e - self.origin_e, self.origin_n - n)

    def refined(self, factor: int) -> Grid:
        if factor <= 0 or int(factor) != factor:
            raise ValueError("factor must be a positive integer")
        return Grid(self.crs, self.west, self.north, self.cell / factor,
                    self.width * factor, self.height * factor, self.origin_e, self.origin_n)


def make_grid(area: dict) -> Grid:
    crs = area.get("crs", _CRS)
    to_utm = Transformer.from_crs("EPSG:4326", crs, always_xy=True)
    corners = [
        to_utm.transform(area["west"], area["south"]),
        to_utm.transform(area["west"], area["north"]),
        to_utm.transform(area["east"], area["south"]),
        to_utm.transform(area["east"], area["north"]),
    ]
    min_e = min(p[0] for p in corners)
    max_e = max(p[0] for p in corners)
    min_n = min(p[1] for p in corners)
    max_n = max(p[1] for p in corners)
    cell = float(area["cell_size_m"])
    west = math.floor(min_e / cell) * cell
    south = math.floor(min_n / cell) * cell
    east = math.ceil(max_e / cell) * cell
    north = math.ceil(max_n / cell) * cell
    width = int(round((east - west) / cell))
    height = int(round((north - south) / cell))
    origin_e, origin_n = to_utm.transform(area["origin_lon"], area["origin_lat"])
    return Grid(crs, west, north, cell, width, height, float(origin_e), float(origin_n))


def write_grid_json(grid: Grid, path: str | Path) -> None:
    cfg = load_config()["area"]
    data = {
        "crs": grid.crs,
        "cellSize": grid.cell,
        "width": grid.width,
        "height": grid.height,
        "west": grid.west,
        "north": grid.north,
        "originE": grid.origin_e,
        "originN": grid.origin_n,
        "originLonLat": [cfg["origin_lon"], cfg["origin_lat"]],
        "boundsLonLat": [cfg["west"], cfg["south"], cfg["east"], cfg["north"]],
    }
    Path(path).write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
