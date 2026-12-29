"""Sample satellite-estimated building heights for every footprint.

Source: Google Open Buildings 2.5D Temporal v1 (CC BY 4.0). A model estimates the
heights from Sentinel-2 images with an effective resolution of about 4 m, so every
value here is an estimate, not a survey.
"""
from __future__ import annotations

import csv
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import geopandas as gpd
import numpy as np
import rasterio
from rasterio.features import rasterize
from rasterio.windows import Window
from shapely import STRtree, box

from .config import load_config, repo_path

HEIGHT_BAND = 2
PRESENCE_BAND = 3
# Below this mean model confidence the raster shows no clear building under the footprint.
MIN_PRESENCE = 0.25
MIN_HEIGHT_M = 2.0
# Large roofs mix several levels, so take the height near their top.
LARGE_FOOTPRINT_M2 = 400.0
BLOCK_PX = 1024
MARGIN_PX = 160


def footprint_height(heights: np.ndarray, presence: np.ndarray, area_m2: float) -> float:
    """Return the estimated height in meters, or NaN when the raster shows no clear building."""
    valid = np.asarray(heights) >= 0
    heights, presence = np.asarray(heights)[valid], np.asarray(presence)[valid]
    if heights.size < 4 or float(presence.mean()) < MIN_PRESENCE:
        return float("nan")
    height = float(np.percentile(heights, 90 if area_m2 >= LARGE_FOOTPRINT_M2 else 75))
    if height < MIN_HEIGHT_M:
        return float("nan")
    # A tall neighbor bleeds into a small footprint at this resolution, so limit how slender a building gets.
    return min(height, 4.0 + 1.6 * float(np.sqrt(area_m2)))


def _sample_block(url: str, window: Window, geometries, tree: STRtree) -> list[tuple[int, float]]:
    with rasterio.open(url) as source:
        block = box(*source.window_bounds(window))
        # Each footprint belongs to the one block that holds its centroid.
        members = [i for i in tree.query(block) if block.contains(geometries[i].centroid)]
        if not members:
            return []
        padded = Window(
            window.col_off - MARGIN_PX, window.row_off - MARGIN_PX,
            window.width + 2 * MARGIN_PX, window.height + 2 * MARGIN_PX,
        ).intersection(Window(0, 0, source.width, source.height))
        heights, presence = source.read([HEIGHT_BAND, PRESENCE_BAND], window=padded)
        transform = source.window_transform(padded)
    labels = rasterize(
        ((geometries[i], n + 1) for n, i in enumerate(members)),
        out_shape=heights.shape, transform=transform, dtype="int32",
    ).ravel()
    order = np.argsort(labels, kind="stable")
    bounds = np.searchsorted(labels[order], np.arange(1, len(members) + 2))
    heights, presence = heights.ravel()[order], presence.ravel()[order]
    return [
        (int(i), footprint_height(heights[a:b], presence[a:b], float(geometries[i].area)))
        for i, a, b in zip(members, bounds[:-1], bounds[1:])
    ]


def sample_heights(frame: gpd.GeoDataFrame, urls: list[str]) -> np.ndarray:
    """Return one height per row of frame, NaN where the raster gives none."""
    result = np.full(len(frame), np.nan)
    overlap = np.zeros(len(frame), dtype=bool)
    options = {"GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR", "GDAL_HTTP_MAX_RETRY": 5, "GDAL_HTTP_RETRY_DELAY": 1}
    for url in urls:
        with rasterio.Env(**options), rasterio.open(url) as source:
            geometries = frame.geometry.to_crs(source.crs).values
            tree = STRtree(geometries)
            windows = [
                Window(col, row, min(BLOCK_PX, source.width - col), min(BLOCK_PX, source.height - row))
                for row in range(0, source.height, BLOCK_PX)
                for col in range(0, source.width, BLOCK_PX)
            ]
            windows = [w for w in windows if len(tree.query(box(*source.window_bounds(w))))]

        def job(window: Window):
            with rasterio.Env(**options):
                return _sample_block(url, window, geometries, tree)

        with ThreadPoolExecutor(12) as pool:
            for rows in pool.map(job, windows):
                for i, height in rows:
                    overlap[i] = True
                    # Rasters overlap a little at their edges; keep the first clear value.
                    if np.isnan(result[i]):
                        result[i] = height
    print(f"building heights: {int(np.isfinite(result).sum())} of {len(frame)} footprints, {int((~overlap).sum())} outside the rasters")
    return result


def heights_path(name: str) -> Path:
    return repo_path(f"pipeline/data/{name}-heights.csv")


def read_heights(name: str) -> dict[int, float]:
    path = heights_path(name)
    if not path.is_file():
        return {}
    with path.open(encoding="utf-8", newline="") as fh:
        return {int(row["osm_id"]): float(row["height_m"]) for row in csv.DictReader(fh)}


def write_heights(name: str, frame: gpd.GeoDataFrame, heights: np.ndarray) -> None:
    path = heights_path(name)
    path.parent.mkdir(parents=True, exist_ok=True)
    rows = sorted((int(i), float(h)) for i, h in zip(frame["osm_id"], heights) if np.isfinite(h))
    with path.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.writer(fh, lineterminator="\n")
        writer.writerow(["osm_id", "height_m"])
        writer.writerows((i, f"{h:.1f}") for i, h in rows)


def building_heights(cfg: dict | None = None, source: str = "buildings") -> None:
    cfg = cfg or load_config()
    settings = cfg["building_heights"]
    frame = gpd.read_file(repo_path(cfg["paths"]["work"]) / "osm" / f"{source}.gpkg")
    urls = [f"/vsicurl/{settings['base_url']}/{tile}" for tile in settings["tiles"]]
    write_heights(source, frame, sample_heights(frame, urls))
