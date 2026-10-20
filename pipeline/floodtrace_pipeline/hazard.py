from __future__ import annotations

from typing import Mapping

import numpy as np
from pyproj import Transformer
from rasterio.features import shapes
from shapely.geometry import shape
from shapely.ops import transform as transform_geometry

from .grid import Grid

HAZARD_THRESHOLDS_M = {"5-year": 1.5, "25-year": 2.5, "100-year": 3.5}


def hazard_masks(hand: np.ndarray, basin: np.ndarray) -> dict[str, np.ndarray]:
    hand = np.asarray(hand)
    basin = np.asarray(basin)
    if hand.shape != basin.shape:
        raise ValueError("hand and basin shapes must match")
    land = basin >= 0
    return {name: land & np.isfinite(hand) & (hand < threshold) for name, threshold in HAZARD_THRESHOLDS_M.items()}


def polygonize(mask: np.ndarray, grid: Grid, simplify_m: float = 15.0):
    to_lonlat = Transformer.from_crs(grid.crs, "EPSG:4326", always_xy=True).transform
    out = []
    for geometry, value in shapes(np.asarray(mask, dtype=np.uint8), mask=np.asarray(mask, dtype=bool), transform=grid.transform()):
        if value != 1:
            continue
        polygon = shape(geometry)
        if simplify_m:
            polygon = polygon.simplify(simplify_m, preserve_topology=True)
        out.append(transform_geometry(to_lonlat, polygon))
    return out
