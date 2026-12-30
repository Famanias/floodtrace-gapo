from __future__ import annotations

import math
import json
from typing import Mapping

import geopandas as gpd
import numpy as np
import rasterio
from shapely.geometry import LineString, MultiLineString

from .config import load_config, repo_path
from .grid import Grid
from .hazard import hazard_masks, polygonize
from .osm import write_geojson


def _lnglat(point) -> list[float]:
    return [float(point.x), float(point.y)]


def _merged_longest(frame: gpd.GeoDataFrame, name: str):
    lines = [geometry for geometry in frame.loc[frame["name"].astype(str).str.casefold() == name.casefold(), "geometry"] if geometry is not None]
    if not lines:
        return None
    merged = MultiLineString([line for geometry in lines for line in (geometry.geoms if geometry.geom_type == "MultiLineString" else [geometry])])
    return max(merged.geoms, key=lambda geometry: geometry.length)


def build_labels(basins, waterways: gpd.GeoDataFrame, barangays: gpd.GeoDataFrame, places: gpd.GeoDataFrame):
    labels = []
    barangay_names = {str(name).casefold() for name in barangays["name"]} if "name" in barangays else set()
    for basin in basins:
        waterway_name = basin.get("waterwayName", basin.get("waterway_name", basin.get("name", "")))
        line = _merged_longest(waterways, waterway_name)
        if line is not None:
            point = line.interpolate(0.5, normalized=True)
            labels.append({"kind": "river", "name": basin.get("name", waterway_name), "lngLat": _lnglat(point), "elevation": None, "priority": 3})
    for _, row in barangays.iterrows():
        point = row.geometry.representative_point()
        labels.append({"kind": "barangay", "name": str(row["name"]), "lngLat": _lnglat(point), "elevation": None, "priority": 2})
    for _, row in places.iterrows():
        name = str(row.get("name", ""))
        kind = str(row.get("kind", ""))
        point = row.geometry
        if kind == "peak":
            elevation = row.get("ele")
            try:
                elevation = float(elevation)
            except (TypeError, ValueError):
                elevation = None
            # A missing height reads as NaN, which browsers reject in JSON.
            if elevation is not None and not math.isfinite(elevation):
                elevation = None
            labels.append({"kind": "peak", "name": name, "lngLat": _lnglat(point), "elevation": elevation, "priority": 2})
        elif kind in {"suburb", "quarter", "neighbourhood", "village"} and name.casefold() not in barangay_names:
            labels.append({"kind": "place", "name": name, "lngLat": _lnglat(point), "elevation": None, "priority": 1})
    return labels


def overlays(cfg: dict | None = None) -> None:
    cfg = cfg or load_config()
    public = repo_path(cfg["paths"]["public_data"])
    work = repo_path(cfg["paths"]["work"])
    grid_data = json.loads((public / "grid.json").read_text(encoding="utf-8"))
    grid = Grid(
        grid_data["crs"], grid_data["west"], grid_data["north"], grid_data["cellSize"],
        grid_data["width"], grid_data["height"], grid_data["originE"], grid_data["originN"],
    )
    with rasterio.open(work / "drainage" / "hand.tif") as source:
        hand = source.read(1, masked=True).filled(np.nan)
    with rasterio.open(work / "hydro" / "basin.tif") as source:
        basin = source.read(1, masked=True).filled(-1).astype(np.int8)
    basins = json.loads((public / "hydro" / "basins.json").read_text(encoding="utf-8"))
    config_basins = {item["id"]: item for item in cfg.get("basins", [])}
    for item in basins:
        item["waterwayName"] = config_basins.get(item["id"], {}).get("waterway_name", item["name"])
    waterways = gpd.read_file(work / "osm" / "waterways.gpkg")
    places = gpd.read_file(work / "osm" / "places.gpkg")
    barangays = gpd.read_file(public / "overlays" / "barangays.geojson")
    labels = build_labels(basins, waterways, barangays, places)
    overlay_dir = public / "overlays"
    overlay_dir.mkdir(parents=True, exist_ok=True)
    (overlay_dir / "labels.json").write_text(json.dumps(labels, indent=2, allow_nan=False) + "\n", encoding="utf-8")

    features = []
    for zone, mask in hazard_masks(hand, basin).items():
        for geometry in polygonize(mask, grid):
            features.append({"geometry": geometry, "zone": zone, "source": "HAND-derived (indicative)"})
    hazard_frame = gpd.GeoDataFrame(features, geometry="geometry", crs="EPSG:4326")
    write_geojson(hazard_frame, overlay_dir / "hazard-zones.geojson")
    areas = {zone: float(np.count_nonzero(mask) * grid.cell * grid.cell / 1e6) for zone, mask in hazard_masks(hand, basin).items()}
    print(f"overlays: {len(labels)} labels, hazard area km²={areas}")
