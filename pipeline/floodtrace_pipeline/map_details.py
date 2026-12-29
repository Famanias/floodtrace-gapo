"""Shapes and road details that the ``osm`` stage leaves out: river areas, the shore, bridges and road types.

They come from the Overture Maps copy of OpenStreetMap, the release that ``gapfill`` already uses, because
the OpenStreetMap servers are not reachable from every machine. Overture keeps only its latest releases
online, so the results are committed in ``pipeline/work/osm``.
"""
from __future__ import annotations

from pathlib import Path

import geopandas as gpd
import shapely

from .config import load_config, repo_path
from .gapfill import overture_rows

WATER_KINDS = {"river", "canal", "drain", "dock", "basin", "reservoir", "pond", "water", "ocean"}
ROAD_KINDS = {
    "motorway", "trunk", "primary", "secondary", "tertiary",
    "residential", "unclassified", "service", "living_street",
}
STRUCTURE_KINDS = {"bridge", "cantilever", "pier", "quay"}


def _name(row: dict) -> str:
    return (row.get("names") or {}).get("primary") or ""


def water_areas(rows: list[dict], bbox: tuple[float, float, float, float]) -> gpd.GeoDataFrame:
    """Mapped water areas. Bays are left out, since they are names rather than shapes."""
    area = shapely.box(*bbox)
    out = []
    for row in rows:
        if row["class"] not in WATER_KINDS or "Polygon" not in row["geometry"].geom_type:
            continue
        shape = shapely.make_valid(row["geometry"]).intersection(area)
        shape = shapely.union_all([part for part in getattr(shape, "geoms", [shape]) if "Polygon" in part.geom_type])
        if not shape.is_empty:
            out.append({"geometry": shape, "kind": row["class"], "name": _name(row), "gers_id": row["id"]})
    return _frame(out, ["geometry", "kind", "name", "gers_id"])


def road_details(rows: list[dict]) -> gpd.GeoDataFrame:
    """Road types and mapped widths. A bridge or a covered passage is given as the shares of the line it covers."""
    out = []
    for row in rows:
        if row["class"] not in ROAD_KINDS:
            continue
        widths = [rule["value"] for rule in row["width_rules"] or [] if rule["value"]]
        out.append({
            "geometry": row["geometry"], "highway": row["class"], "subclass": row["subclass"] or "", "name": _name(row),
            # A width that covers only part of the line still says more than a typical value.
            "width_m": min(widths) if widths else float("nan"),
            "bridge": _spans(row, "is_bridge"), "covered": _spans(row, "is_covered"), "tunnel": _spans(row, "is_tunnel"),
            "surface": ",".join(sorted({part["value"] for part in row["road_surface"] or []} - {"unknown"})),
            "gers_id": row["id"],
        })
    return _frame(out, ["geometry", "highway", "subclass", "name", "width_m", "bridge", "covered", "tunnel", "surface", "gers_id"])


def _spans(row: dict, flag: str) -> str:
    """``"0-0.4;0.9-1"`` for the parts of the line that carry *flag*, empty for none."""
    spans = [rule["between"] or [0.0, 1.0] for rule in row["road_flags"] or [] if flag in (rule["values"] or [])]
    return ";".join(f"{a:.6g}-{b:.6g}" for a, b in spans)


def structures(rows: list[dict]) -> gpd.GeoDataFrame:
    """Bridges, piers and quays, as they are mapped: areas or lines."""
    out = [{"geometry": row["geometry"], "kind": row["class"], "name": _name(row), "gers_id": row["id"]}
           for row in rows if row["class"] in STRUCTURE_KINDS and "Point" not in row["geometry"].geom_type]
    return _frame(out, ["geometry", "kind", "name", "gers_id"])


def _frame(rows: list[dict], columns: list[str]) -> gpd.GeoDataFrame:
    if not rows:
        raise RuntimeError("Overture returned nothing here; check the release name and the area")
    frame = gpd.GeoDataFrame(rows, geometry="geometry", crs="EPSG:4326")[columns]
    return frame.sort_values("gers_id").reset_index(drop=True)


def map_details() -> None:
    cfg = load_config()
    area, release = cfg["area"], cfg["gapfill"]["overture_release"]
    bbox = (area["west"], area["south"], area["east"], area["north"])
    layers = {
        "water_areas": water_areas(overture_rows(release, "base", "water", bbox), bbox),
        "road_details": road_details(overture_rows(release, "transportation", "segment", bbox)),
        "structures": structures(overture_rows(release, "base", "infrastructure", bbox)),
    }
    work: Path = repo_path(cfg["paths"]["work"]) / "osm"
    for name, frame in layers.items():
        frame.to_file(work / f"{name}.gpkg", driver="GPKG", layer=name, index=False)
        print(f"map-details: {len(frame)} {name}")
