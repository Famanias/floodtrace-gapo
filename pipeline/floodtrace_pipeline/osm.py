from __future__ import annotations


import json
import math
import re
from pathlib import Path
from typing import Any

import geopandas as gpd
import pandas as pd
import osmnx as ox
from shapely.geometry import mapping

from .config import load_config, repo_path

OSM_LAYERS = {
    "buildings": {"building": True},
    "waterways": {"waterway": ["river", "stream", "canal", "drain"]},
    "roads": {"highway": [
        "motorway", "trunk", "primary", "secondary", "tertiary",
        "residential", "unclassified", "service", "living_street",
    ]},
    "places": {
        "place": ["city", "town", "suburb", "quarter", "village", "neighbourhood", "hamlet"],
        "natural": "peak",
    },
}

ROAD_CLASSES = {
    "motorway": "major", "trunk": "major", "primary": "major",
    "secondary": "minor", "tertiary": "minor",
    "residential": "local", "unclassified": "local", "service": "local",
    "living_street": "local",
}


def _first(value: Any, default: Any = None) -> Any:
    if isinstance(value, (list, tuple)):
        return _first(value[0], default) if value else default
    if value is None:
        return default
    try:
        missing = pd.isna(value)
        if isinstance(missing, bool) and missing:
            return default
    except (TypeError, ValueError):
        pass
    return value


def _number(value: Any) -> float:
    if value is None:
        return math.nan
    match = re.search(r"[-+]?\d+(?:[.,]\d+)?", str(value))
    if not match:
        return math.nan
    try:
        return float(match.group(0).replace(",", "."))
    except ValueError:
        return math.nan


def _tag(gdf: gpd.GeoDataFrame, name: str, default: Any = None):
    if name in gdf.columns:
        return gdf[name]
    return [default] * len(gdf)


def _ensure_wgs84(gdf: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    if gdf.crs is None:
        return gdf.set_crs("EPSG:4326")
    return gdf.to_crs("EPSG:4326")


def normalize_buildings(gdf: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    gdf = _ensure_wgs84(gdf)
    mask = gdf.geometry.geom_type.isin(["Polygon", "MultiPolygon"])
    out = gdf.loc[mask].copy()
    ids = out["osmid"] if "osmid" in out.columns else out.index.get_level_values(-1) if hasattr(out.index, "get_level_values") else out.index
    out["osm_id"] = list(ids)
    out["kind"] = [_first(v, "building") for v in _tag(out, "building", "building")]
    out["levels"] = [_number(v) for v in _tag(out, "building:levels")]
    out["height_m"] = [_number(v) for v in _tag(out, "height")]
    return out[["geometry", "osm_id", "kind", "levels", "height_m"]].reset_index(drop=True)


def normalize_roads(gdf: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    gdf = _ensure_wgs84(gdf)
    out = gdf[gdf.geometry.geom_type.isin(["LineString", "MultiLineString"])].copy()
    classes = [_first(v) for v in _tag(out, "highway")]
    out["road_class"] = [ROAD_CLASSES.get(v) for v in classes]
    out = out[out["road_class"].notna()].copy()
    out["name"] = [_first(v, "") for v in _tag(out, "name", "")]
    return out[["geometry", "name", "road_class"]].reset_index(drop=True)


def normalize_waterways(gdf: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    gdf = _ensure_wgs84(gdf)
    out = gdf[gdf.geometry.geom_type.isin(["LineString", "MultiLineString"])].copy()
    out["name"] = [_first(v, "") for v in _tag(out, "name", "")]
    out["kind"] = [_first(v, "") for v in _tag(out, "waterway", "")]
    return out[["geometry", "name", "kind"]].reset_index(drop=True)


def normalize_places(gdf: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    gdf = _ensure_wgs84(gdf)
    rows = []
    for _, row in gdf.iterrows():
        geom = row.geometry
        if geom is None or geom.is_empty:
            continue
        if geom.geom_type not in ("Point", "MultiPoint"):
            geom = geom.representative_point()
        elif geom.geom_type == "MultiPoint":
            geom = geom.geoms[0]
        place = _first(row.get("place"))
        natural = _first(row.get("natural"))
        kind = place or ("peak" if natural == "peak" else None)
        if not kind:
            continue
        rows.append({"geometry": geom, "name": _first(row.get("name"), ""), "kind": kind, "ele": _number(row.get("ele"))})
    return gpd.GeoDataFrame(rows, geometry="geometry", crs="EPSG:4326", columns=["geometry", "name", "kind", "ele"])


def _rounded_coords(coords):
    if coords and isinstance(coords[0], (float, int)):
        return [round(float(c), 6) for c in coords]
    return [_rounded_coords(c) for c in coords]


def write_geojson(gdf: gpd.GeoDataFrame, path: str | Path) -> None:
    gdf = _ensure_wgs84(gdf)
    features = []
    for _, row in gdf.iterrows():
        props = {}
        for k, v in row.items():
            if k == "geometry":
                continue
            if isinstance(v, float) and math.isnan(v):
                props[k] = None
            elif hasattr(v, "item"):
                props[k] = v.item()
            else:
                props[k] = v
        geom = mapping(row.geometry)
        geom["coordinates"] = _rounded_coords(geom["coordinates"])
        features.append({"type": "Feature", "geometry": geom, "properties": props})
    payload = {"type": "FeatureCollection", "features": features}
    dest = Path(path); dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

def _fetch(bbox: tuple[float, float, float, float], tags: dict) -> gpd.GeoDataFrame:
    ox.settings.http_user_agent = "floodtrace-pipeline/0.1 (research prototype)"
    ox.settings.use_cache = True
    ox.settings.cache_folder = str(repo_path("pipeline/cache/osmnx"))
    return ox.features.features_from_bbox(bbox=bbox, tags=tags)


def osm() -> None:
    cfg = load_config(); area = cfg["area"]
    bbox = (area["west"], area["south"], area["east"], area["north"])
    layers = {name: _fetch(bbox, tags) for name, tags in OSM_LAYERS.items()}
    normalized = {
        "buildings": normalize_buildings(layers["buildings"]),
        "roads": normalize_roads(layers["roads"]),
        "waterways": normalize_waterways(layers["waterways"]),
        "places": normalize_places(layers["places"]),
    }
    waterways = normalized["waterways"]
    names = set(waterways["name"].dropna().astype(str))
    required = {"Kalaklan River", "Santa Rita River", "Mabayuan River"}
    missing = sorted(required - names)
    if missing:
        raise RuntimeError(f"named waterways missing: {', '.join(missing)}")
    work = repo_path("pipeline/work/osm"); work.mkdir(parents=True, exist_ok=True)
    for name, frame in normalized.items():
        frame.to_file(work / f"{name}.gpkg", driver="GPKG", layer=name, index=False)
    public = repo_path("public/data/osm"); public.mkdir(parents=True, exist_ok=True)
    for name in ("roads", "waterways", "places"):
        write_geojson(normalized[name], public / f"{name}.geojson")






