"""Write where each landmark stands: position, turn, outline and the plain buildings it replaces.

The shapes themselves are code, in spike/landmarks. This file only supplies the map facts they need.
"""
from __future__ import annotations

import json

import geopandas as gpd
import numpy as np
import shapely
from shapely import affinity

from .buildings import _grid_from_json
from .config import load_config, repo_path
from .gapfill import FIRST_ID
from .grid import Grid, lonlat_to_utm

# angle: how far the building's long axis is turned from east towards north, in degrees, read off its outline.
# osm: the building whose outline is used. hide: every OpenStreetMap building the model replaces.
OUTLINED = {
    "marina-lighthouse": {"osm": 540967257, "angle": 0.0},
    "spanish-gate": {"osm": 29252684, "angle": -0.7},
    # The two extra ids are its bell towers.
    "st-joseph-church": {"osm": 103259772, "angle": 43.4, "hide": [103259772, 1420957195, 1420957196]},
    # The extra id is its canopy, a footprint added by the gapfill stage.
    "st-columban-church": {"osm": 114541568, "angle": 13.2, "hide": [114541568, 3000018763]},
    "city-hall": {"osm": 473937732, "angle": 42.4},
    "sm-central": {"osm": 836693084, "angle": -4.0},
    "sm-downtown": {"osm": 131639035, "angle": -4.0},
    "harbor-point-west": {"osm": 540975625, "angle": -0.5},
    "harbor-point-east": {"osm": 540975627, "angle": -1.9},
    "convention-center": {"osm": 148064870, "angle": -4.2},
}
# Garden and forecourt that a model draws around itself, as (u0, u1, v0, v1) in its own frame. City trees stay out of it.
GROUNDS = {
    "ulo-ng-apo": (-7, 7, -7, 7),
    "kalaklan-lighthouse": (-10, 10, -10, 36),
    "marina-lighthouse": (-11, 11, -11, 11),
    "spanish-gate": (-10.4, 11, -13.5, 13.5),
    "st-joseph-church": (-37, 30, -14, 14),
    "st-columban-church": (-24, 18, -37, 33),
    "city-hall": (-25, 30, -39, 25),
    "sm-central": (-100, 140, -105, 120),
    "sm-downtown": (-60, 62, -53, 56),
    "harbor-point-west": (-114, 106, -60, 78),
    "harbor-point-east": (-70, 130, -46, 42),
    "convention-center": (-81, 97, -58, 53),
    "hellships-memorial": (-27, 32, -7, 21),
    "inang-laya": (-32, 31, -7, 21),
    "marikit-park-jet": (-17, 17, -12, 12),
}
# Landmarks that are not mapped as buildings.
POINTS = {
    # Centre of the "Apo Rotonda" roundabout in OpenStreetMap.
    "ulo-ng-apo": {"lonlat": (120.28433, 14.838895), "angle": 0.0},
    # Position given by the Lighthouse Directory, https://www.ibiblio.org/lighthouse/phlnw.htm
    "kalaklan-lighthouse": {"lonlat": (120.268324, 14.823666), "angle": 0.0},
    # Both from the Historical Marker Database, https://www.hmdb.org. u runs along the shore, v towards the sea.
    "hellships-memorial": {"lonlat": (120 + 16.852 / 60, 14 + 49.005 / 60), "angle": 148.0},
    "inang-laya": {"lonlat": (120 + 16.822 / 60, 14 + 49.022 / 60), "angle": 148.0},
    # Atlas Obscura gives 14.837418, 120.283181, on the road edge. This is the middle of the park next to it.
    "marikit-park-jet": {"lonlat": (120.283047, 14.837463), "angle": 43.0},
}


def outline_site(identifier: str, geometry, angle: float, hide: list[int], grid: Grid) -> dict:
    """Describe an outline in the landmark's own frame: u along its axis, v to the left of it, in metres."""
    polygon = max(shapely.get_parts(geometry), key=shapely.area)
    centre = polygon.centroid
    local = affinity.rotate(affinity.translate(polygon, -centre.x, -centre.y), -angle, origin=(0, 0))
    ring = shapely.get_coordinates(shapely.orient_polygons(local.simplify(0.3)).exterior)[:-1]
    x, z = grid.to_scene(centre.x, centre.y)
    return {"id": identifier, "x": round(x, 2), "z": round(z, 2), "angleDeg": angle,
            "outline": np.round(ring, 2).tolist(), "replacesOsmIds": hide}


def point_site(identifier: str, lonlat: tuple[float, float], angle: float, grid: Grid) -> dict:
    x, z = grid.to_scene(*lonlat_to_utm(*lonlat))
    return {"id": identifier, "x": round(x, 2), "z": round(z, 2), "angleDeg": angle, "outline": [], "replacesOsmIds": []}


def grounds_polygon(site: dict, grid: Grid):
    """The landmark's own garden and forecourt, in the grid's CRS. Around large buildings it follows the outline."""
    u0, u1, v0, v1 = site["grounds"]
    shape = shapely.box(u0, v0, u1, v1)
    if len(site["outline"]) >= 3:
        shape = shape.intersection(shapely.Polygon(site["outline"]).buffer(18))
    turned = affinity.rotate(shape, site["angleDeg"], origin=(0, 0))
    return affinity.translate(turned, grid.origin_e + site["x"], grid.origin_n - site["z"])


def landmarks(cfg: dict | None = None) -> None:
    cfg = cfg or load_config()
    public = repo_path(cfg["paths"]["public_data"])
    grid = _grid_from_json(public / "grid.json")
    frame = gpd.read_file(repo_path(cfg["paths"]["work"]) / "osm" / "buildings.gpkg").to_crs(grid.crs)
    shapes = dict(zip(frame["osm_id"].astype(int), frame.geometry))
    sites = [point_site(name, site["lonlat"], site["angle"], grid) for name, site in POINTS.items()]
    for name, site in OUTLINED.items():
        hide = site.get("hide", [site["osm"]])
        missing = [i for i in hide if i < FIRST_ID and i not in shapes]
        if missing:
            raise RuntimeError(f"{name}: OpenStreetMap buildings {missing} are not in buildings.gpkg")
        sites.append(outline_site(name, shapes[site["osm"]], site["angle"], hide, grid))
    for site in sites:
        site["grounds"] = list(GROUNDS[site["id"]])
    out = public / "landmarks.json"
    out.write_text("[\n" + ",\n".join("  " + json.dumps(site) for site in sites) + "\n]\n", encoding="utf-8")
    print(f"landmarks: {len(sites)} sites")
