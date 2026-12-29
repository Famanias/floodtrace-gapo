"""Count mapped buildings on the flood model grid, so the model can say how many stand in water."""
from __future__ import annotations

from typing import Mapping

import geopandas as gpd
import numpy as np

from .config import load_config, repo_path
from .grid import make_grid


def count_points(rows: np.ndarray, cols: np.ndarray, shape: tuple[int, int]) -> np.ndarray:
    inside = (rows >= 0) & (rows < shape[0]) & (cols >= 0) & (cols < shape[1])
    counts = np.bincount(rows[inside] * shape[1] + cols[inside], minlength=shape[0] * shape[1])
    return np.minimum(counts, 255).astype(np.uint8).reshape(shape)


def building_count(cfg: Mapping | None = None) -> None:
    cfg = cfg or load_config()
    grid = make_grid(cfg["area"])
    public = repo_path(cfg["paths"]["public_data"])
    buildings = gpd.read_file(public / "basemap" / "buildings.geojson").to_crs(grid.crs)
    centres = buildings.geometry.representative_point()
    rows = np.floor((grid.north - centres.y.to_numpy()) / grid.cell).astype(int)
    cols = np.floor((centres.x.to_numpy() - grid.west) / grid.cell).astype(int)
    counts = count_points(rows, cols, (grid.height, grid.width))
    counts.tofile(public / "hydro" / "building-count.u8")
    print(f"building-count: {int(counts.sum())} buildings, up to {int(counts.max())} in one cell")
