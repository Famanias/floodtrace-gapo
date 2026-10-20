from __future__ import annotations

import re
import zipfile
from pathlib import Path
from typing import Iterable

import geopandas as gpd
import numpy as np
from rasterio.features import rasterize

from .config import load_config, repo_path
from .fetch import fetch_cached
from .grid import Grid
from .osm import write_geojson

COD_AB_GDB_URL = (
    "https://data.humdata.org/dataset/caf116df-f984-4deb-85ca-41b349d3f313/"
    "resource/3fa0dbcf-e07d-4506-9821-ba15baa6da07/download/phl_admin_boundaries.gdb.zip"
)


def find_field(columns: Iterable[str], *patterns: str) -> str:
    names = list(columns)
    for pattern in patterns:
        regex = re.compile(pattern, flags=re.IGNORECASE)
        match = next((name for name in names if regex.search(str(name))), None)
        if match:
            return match
    raise KeyError(f"none of {patterns!r} found in columns: {names!r}")


def select_olongapo(gdf: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    city_field = find_field(gdf.columns, r"^adm3(?:_|$)", r"adm3.*name")
    name_field = find_field(gdf.columns, r"^adm4(?:_|$).*?(?:en|name)$", r"adm4.*name")
    pcode_field = find_field(gdf.columns, r"adm4.*pcode", r"pcode")
    selected = gdf[gdf[city_field].astype(str).str.contains("olongapo", case=False, na=False)].copy()
    selected["name"] = selected[name_field].astype(str)
    selected["pcode"] = selected[pcode_field].astype(str)
    return selected[["name", "pcode", "geometry"]].reset_index(drop=True)


def rasterize_barangays(gdf_utm: gpd.GeoDataFrame, grid: Grid) -> np.ndarray:
    ordered = gdf_utm.sort_values("name", key=lambda values: values.astype(str).str.casefold()).reset_index(drop=True)
    shapes = ((geometry, index) for index, geometry in enumerate(ordered.geometry) if geometry is not None)
    return rasterize(
        shapes,
        out_shape=(grid.height, grid.width),
        transform=grid.transform(),
        fill=255,
        dtype="uint8",
    )


def _find_gdb(root: Path) -> Path:
    candidates = list(root.rglob("*.gdb"))
    if not candidates:
        raise FileNotFoundError("HDX archive did not contain a .gdb directory")
    return candidates[0]


def barangays(cfg: dict | None = None) -> None:
    cfg = cfg or load_config()
    public = repo_path(cfg["paths"]["public_data"])
    cache = repo_path(cfg["paths"]["cache"]) / "hdx"
    cache.mkdir(parents=True, exist_ok=True)
    archive = fetch_cached(COD_AB_GDB_URL, cache / "phl_admin_boundaries.gdb.zip")
    extract = cache / "phl_admin_boundaries"
    extract.mkdir(exist_ok=True)
    with zipfile.ZipFile(archive) as zipped:
        zipped.extractall(extract)
    gdb = _find_gdb(extract)
    layers = gpd.list_layers(gdb)["name"].tolist()
    layer = next((name for name in layers if "admin4" in name.lower()), layers[0])
    selected = select_olongapo(gpd.read_file(gdb, layer=layer))
    if len(selected) != 17:
        raise RuntimeError(f"expected exactly 17 Olongapo barangays, found {len(selected)}")

    grid_data = __import__("json").loads((public / "grid.json").read_text(encoding="utf-8"))
    grid = Grid(
        grid_data["crs"], grid_data["west"], grid_data["north"], grid_data["cellSize"],
        grid_data["width"], grid_data["height"], grid_data["originE"], grid_data["originN"],
    )
    utm = selected.to_crs(grid.crs)
    ordered = utm.sort_values("name", key=lambda values: values.astype(str).str.casefold()).reset_index(drop=True)
    ordered["index"] = np.arange(len(ordered), dtype=np.uint8)
    raster = rasterize_barangays(ordered, grid)
    hydro_dir = public / "hydro"
    overlay_dir = public / "overlays"
    hydro_dir.mkdir(parents=True, exist_ok=True)
    overlay_dir.mkdir(parents=True, exist_ok=True)
    raster.tofile(hydro_dir / "barangay.u8")
    write_geojson(ordered[["geometry", "index", "name", "pcode"]], overlay_dir / "barangays.geojson")
    print(f"barangays: {len(selected)}")


run_barangays = barangays
