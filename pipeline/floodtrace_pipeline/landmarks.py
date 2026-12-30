"""Write where each landmark stands: position, turn, outline and the plain buildings it replaces.

The shapes themselves are code, in src/city/landmarks. This file only supplies the map facts they need.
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
# move: metres east and south that the model stands from the mapped place.
# osm: the building whose outline is used. hide: every OpenStreetMap building the model replaces.
OUTLINED = {
    # Mapped 6 m from the hotel's wall, which leaves no room for the tower's round garden. An aerial photo shows it farther away.
    "marina-lighthouse": {"osm": 540967257, "angle": 0.0, "move": (-4.33, 4.98)},
    "spanish-gate": {"osm": 29252684, "angle": -0.7},
    # The two extra ids are its bell towers.
    "st-joseph-church": {"osm": 103259772, "angle": 43.4, "hide": [103259772, 1420957195, 1420957196]},
    # The extra id is its canopy, a footprint added by the gapfill stage.
    "st-columban-church": {"osm": 114541568, "angle": 13.2, "hide": [114541568, 3000018763]},
    "city-hall": {"osm": 473937732, "angle": 42.4},
    "sm-central": {"osm": 836693084, "angle": -4.0},
    # The extra ids of these two are huts that the gapfill stage found on their forecourts.
    "sm-downtown": {"osm": 131639035, "angle": -4.0, "hide": [131639035, 3000002855]},
    "harbor-point-west": {"osm": 540975625, "angle": -0.5},
    "harbor-point-east": {"osm": 540975627, "angle": -1.9},
    "convention-center": {"osm": 148064870, "angle": -4.2, "hide": [148064870, 3000004078, 3000012974]},
    "marina-hotel": {"osm": 245141608, "angle": 49.0},
}
# Garden and forecourt that a model draws around itself, as (u0, u1, v0, v1) in its own frame. City trees stay out of it.
GROUNDS = {
    "ulo-ng-apo": (-7, 7, -7, 7),
    "kalaklan-lighthouse": (-10, 10, -10, 10),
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
    "marina-hotel": (-68, 34, -41, 19),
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
}
# Parks, a campus, a pier and a market whose edge is drawn by hand between the mapped streets, in scene metres.
DRAWN = {
    # Atlas Obscura gives 14.837418, 120.283181, on the road edge. It stands in the park next to it, with its nose along Old Hospital Road.
    "marikit-park-jet": {
        "x": -378.55, "z": 120.35, "angle": 132.6, "grounds": (-17, 17, -12, 12),
        "outline": [],
        "hide": [],
    },
    # The rock that carries Kalaklan Lighthouse, the ridge behind it and the breakwater, in the lighthouse's own frame.
    "kalaklan-headland": {
        "x": -1977.64, "z": 1629.55, "angle": 0.0, "grounds": (-27, 14, -18, 104),
        "outline": [[-87, -17], [-85, -5], [-48, 2], [-20, 8], [-27, 50], [-27, 104], [-10, 112], [-29, 142], [-21, 144], [-4, 112], [6, 104], [13, 50], [16, 0], [8, -16], [-12, -20], [-46, -11]],
        "hide": [],
    },
    # The oval, the college and the schools around it.
    "gordon-college": {
        "x": -414, "z": 649, "angle": -2.6, "grounds": (-71, 76, -121, 107),
        "outline": [[-46, -38], [-46, -58], [-30, -70], [-6, -78], [5, -109.6], [39.5, -120.7], [45.2, -103.2], [30, -72], [46, -34], [60, -27], [60, 91], [-2, 101], [-56, 102], [-60, 89], [-60, -38]],
        "hide": [245576363, 245603184, 245603237, 245744776, 245744876, 114749408],
    },
    # The old pier at the end of the marina road.
    "marina-port": {
        "x": -1622, "z": 1965, "angle": 0.0, "grounds": (-22, 42, -56, 16),
        "outline": [[-6, 12], [-6, -4], [36, -54], [42, -49], [16, -10], [40, 36], [34, 36]],
        "hide": [],
    },
    # Between Old Hospital Road, Rizal Avenue and the river.
    "marikit-park": {
        "x": -340, "z": 180, "angle": 42.6, "grounds": (-21, 50.5, -63, 106),
        "outline": [[-20.4, -44], [1, -45.6], [13, -51], [36, -63], [50, -56], [50.5, 0], [50, 60], [46.5, 90], [28, 97.5], [8, 106], [-21, 106]],
        "hide": [198254755, 1169210376, 1169210377, 1169210378, 1169211307],
    },
    # The block between 20th and East 21st Street. No building is mapped there.
    "public-market": {
        "x": 20, "z": -205, "angle": 43, "grounds": (-50.4, 66.6, -39, 44.5),
        "outline": [[-48.5, -36.5], [65, -36.5], [65, 29.5], [-48.5, 29.5]],
        "hide": [],
    },
    # Between Rizal Avenue, Arthur Street and West 22nd Place.
    "rizal-triangle": {
        "x": 60, "z": -335, "angle": 43, "grounds": (-36, 53, -13, 8),
        "outline": [[-46, -12.4], [55.4, -13.2], [53.6, 42], [52.6, 58.4], [44.4, 55.2], [14.8, 40.3], [-2.2, 31.4], [-23.8, 16], [-36.5, 8], [-46.6, 2.2], [-49, -4]],
        "hide": [103258548, 3000020023],
    },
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
        placed = outline_site(name, shapes[site["osm"]], site["angle"], hide, grid)
        east, south = site.get("move", (0, 0))
        placed.update(x=round(placed["x"] + east, 2), z=round(placed["z"] + south, 2))
        sites.append(placed)
    for site in sites:
        site["grounds"] = list(GROUNDS[site["id"]])
    sites += [{"id": name, "x": site["x"], "z": site["z"], "angleDeg": site["angle"], "outline": site["outline"],
               "replacesOsmIds": site["hide"], "grounds": list(site["grounds"])} for name, site in DRAWN.items()]
    out = public / "landmarks.json"
    out.write_text("[\n" + ",\n".join("  " + json.dumps(site) for site in sites) + "\n]\n", encoding="utf-8")
    print(f"landmarks: {len(sites)} sites")
