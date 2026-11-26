from __future__ import annotations

import json
import math
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image
import rasterio
from rasterio.warp import Resampling, reproject
from pyproj import Transformer

from .config import load_config, repo_path
from .fetch import fetch_cached
from .grid import Grid

ESRI_IMAGERY_URL = (
    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
)
USER_AGENT = "floodtrace-pipeline/0.1 (research prototype)"
WEB_MERCATOR_ORIGIN_SHIFT = 20037508.342789244
TILE_PX = 256


def lonlat_to_tile_xy(lon: float, lat: float, zoom: int) -> tuple[int, int]:
    """Convert WGS84 lon/lat to Slippy Map / Web Mercator XYZ tile coordinates."""
    n = 1 << zoom
    lat_clamped = max(-85.05112878, min(85.05112878, float(lat)))
    lat_rad = math.radians(lat_clamped)
    x = int(math.floor((float(lon) + 180.0) / 360.0 * n))
    y = int(math.floor((1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n))
    return max(0, min(n - 1, x)), max(0, min(n - 1, y))


def tile_bounds_mercator(x0: int, y0: int, x1: int, y1: int, zoom: int) -> tuple[float, float, float]:
    """Return (west_m, north_m, pixel_size_m) in EPSG:3857 for an inclusive tile range."""
    n = 1 << zoom
    tile_span = (2.0 * WEB_MERCATOR_ORIGIN_SHIFT) / n
    west = -WEB_MERCATOR_ORIGIN_SHIFT + x0 * tile_span
    north = WEB_MERCATOR_ORIGIN_SHIFT - y0 * tile_span
    pixel_size = tile_span / TILE_PX
    return west, north, pixel_size


def utm_bounds_to_lonlat_bbox(
    crs: str, west: float, south: float, east: float, north: float
) -> tuple[float, float, float, float]:
    """Return (min_lon, min_lat, max_lon, max_lat) covering a UTM bounding box."""
    to_wgs84 = Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
    corners = [
        to_wgs84.transform(west, south),
        to_wgs84.transform(west, north),
        to_wgs84.transform(east, south),
        to_wgs84.transform(east, north),
    ]
    lons = [p[0] for p in corners]
    lats = [p[1] for p in corners]
    return min(lons), min(lats), max(lons), max(lats)


def reproject_mosaic_to_utm(
    mosaic_rgb: np.ndarray,
    src_west: float,
    src_north: float,
    src_pixel_size: float,
    dst_crs: str,
    dst_west: float,
    dst_south: float,
    dst_east: float,
    dst_north: float,
    out_width: int,
    out_height: int,
) -> np.ndarray:
    """Warp an RGB (H, W, 3) uint8 Web Mercator mosaic into a target UTM grid."""
    if mosaic_rgb.ndim != 3 or mosaic_rgb.shape[2] != 3:
        raise ValueError("mosaic_rgb must have shape (H, W, 3)")
    src_bands = np.moveaxis(mosaic_rgb, 2, 0)
    src_transform = rasterio.transform.from_origin(src_west, src_north, src_pixel_size, src_pixel_size)
    dst_pixel_x = (dst_east - dst_west) / out_width
    dst_pixel_y = (dst_north - dst_south) / out_height
    dst_transform = rasterio.transform.from_origin(dst_west, dst_north, dst_pixel_x, dst_pixel_y)
    dst_bands = np.zeros((3, out_height, out_width), dtype=np.uint8)
    for band in range(3):
        reproject(
            source=src_bands[band],
            destination=dst_bands[band],
            src_transform=src_transform,
            src_crs="EPSG:3857",
            dst_transform=dst_transform,
            dst_crs=dst_crs,
            resampling=Resampling.bilinear,
        )
    return np.moveaxis(dst_bands, 0, 2)


def _grid_from_json(path: Path) -> Grid:
    data = json.loads(path.read_text(encoding="utf-8"))
    return Grid(
        str(data["crs"]),
        float(data["west"]),
        float(data["north"]),
        float(data["cellSize"]),
        int(data["width"]),
        int(data["height"]),
        float(data["originE"]),
        float(data["originN"]),
    )


def _fetch_tile(url_template: str, cache_dir: Path, z: int, x: int, y: int) -> tuple[int, int, Path]:
    url = url_template.format(z=z, y=y, x=x)
    dest = cache_dir / f"z{z}" / f"{y}_{x}.jpg"
    fetch_cached(url, dest, headers={"User-Agent": USER_AGENT})
    return x, y, dest


def _build_layer(
    name: str,
    url_template: str,
    cache_dir: Path,
    out_dir: Path,
    grid: Grid,
    utm_bounds: tuple[float, float, float, float],
    zoom: int,
    out_size: int,
    quality: int,
) -> dict:
    west, south, east, north = utm_bounds
    min_lon, min_lat, max_lon, max_lat = utm_bounds_to_lonlat_bbox(grid.crs, west, south, east, north)
    x0, y0 = lonlat_to_tile_xy(min_lon, max_lat, zoom)
    x1, y1 = lonlat_to_tile_xy(max_lon, min_lat, zoom)
    coords = [(x, y) for y in range(y0, y1 + 1) for x in range(x0, x1 + 1)]
    print(f"ortho[{name}]: z={zoom}, {len(coords)} tiles ({x1 - x0 + 1}x{y1 - y0 + 1})")

    mosaic = np.zeros(((y1 - y0 + 1) * TILE_PX, (x1 - x0 + 1) * TILE_PX, 3), dtype=np.uint8)
    with ThreadPoolExecutor(max_workers=8) as pool:
        futures = [pool.submit(_fetch_tile, url_template, cache_dir, zoom, x, y) for x, y in coords]
        for future in futures:
            x, y, path = future.result()
            with Image.open(path) as img:
                tile_rgb = np.asarray(img.convert("RGB"), dtype=np.uint8)
            row0 = (y - y0) * TILE_PX
            col0 = (x - x0) * TILE_PX
            mosaic[row0 : row0 + TILE_PX, col0 : col0 + TILE_PX] = tile_rgb

    src_west, src_north, src_pixel = tile_bounds_mercator(x0, y0, x1, y1, zoom)
    warped = reproject_mosaic_to_utm(
        mosaic,
        src_west,
        src_north,
        src_pixel,
        grid.crs,
        west,
        south,
        east,
        north,
        out_size,
        out_size,
    )
    filename = f"ortho_{name}.webp"
    out_path = out_dir / filename
    Image.fromarray(warped, mode="RGB").save(out_path, format="WEBP", quality=quality, method=4)

    min_x = west - grid.origin_e
    max_x = east - grid.origin_e
    min_z = grid.origin_n - north
    max_z = grid.origin_n - south
    print(f"ortho[{name}]: wrote {out_path.name} ({out_path.stat().st_size // 1024} KB)")
    return {
        "name": name,
        "file": filename,
        "width": out_size,
        "height": out_size,
        "minX": float(min_x),
        "maxX": float(max_x),
        "minZ": float(min_z),
        "maxZ": float(max_z),
    }


def ortho(cfg: dict | None = None) -> None:
    cfg = cfg or load_config()
    public = repo_path(cfg["paths"]["public_data"])
    cache_dir = repo_path(cfg["paths"]["cache"]) / "ortho" / "esri"
    out_dir = public / "ortho"
    out_dir.mkdir(parents=True, exist_ok=True)
    grid = _grid_from_json(public / "grid.json")

    ortho_cfg = cfg.get("ortho", {})
    url_template = str(ortho_cfg.get("url", ESRI_IMAGERY_URL))
    quality = int(ortho_cfg.get("webp_quality", 86))
    wide_zoom = int(ortho_cfg.get("wide_zoom", 14))
    wide_size = int(ortho_cfg.get("wide_size", 2048))
    core_zoom = int(ortho_cfg.get("core_zoom", 16))
    core_size = int(ortho_cfg.get("core_size", 2048))
    core_bbox = ortho_cfg.get("core_bbox", [120.264, 14.816, 120.306, 14.856])

    wide_bounds = (
        grid.west,
        grid.north - grid.height * grid.cell,
        grid.west + grid.width * grid.cell,
        grid.north,
    )
    to_utm = Transformer.from_crs("EPSG:4326", grid.crs, always_xy=True)
    cw, cs = to_utm.transform(float(core_bbox[0]), float(core_bbox[1]))
    ce, cn = to_utm.transform(float(core_bbox[2]), float(core_bbox[3]))
    core_bounds = (float(cw), float(cs), float(ce), float(cn))

    wide_meta = _build_layer(
        "wide", url_template, cache_dir, out_dir, grid, wide_bounds, wide_zoom, wide_size, quality
    )
    core_meta = _build_layer(
        "core", url_template, cache_dir, out_dir, grid, core_bounds, core_zoom, core_size, quality
    )
    manifest = {
        "source": "Esri World Imagery",
        "wide": wide_meta,
        "core": core_meta,
    }
    (out_dir / "index.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


run_ortho = ortho
