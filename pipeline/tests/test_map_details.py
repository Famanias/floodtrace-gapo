import math

import shapely

from floodtrace_pipeline.map_details import road_details, structures, water_areas

SQUARE = shapely.box(0, 0, 2, 2)
LINE = shapely.LineString([(0, 0), (1, 1)])


def road(**changes):
    row = {"id": "a", "class": "service", "subclass": None, "names": {"primary": "Gate Road"}, "geometry": LINE,
           "width_rules": None, "road_flags": None, "road_surface": None}
    return {**row, **changes}


def test_water_areas_are_clipped_and_leave_out_bays_pools_and_lines():
    rows = [{"id": k, "class": kind, "names": None, "geometry": shape} for k, kind, shape in (
        ("a", "river", SQUARE), ("b", "bay", SQUARE), ("c", "swimming_pool", SQUARE), ("d", "river", LINE))]
    out = water_areas(rows, (1, 0, 5, 5))
    assert out["kind"].tolist() == ["river"]
    assert out.geometry.iloc[0].area == 2


def test_road_details_keep_type_width_and_the_parts_that_are_bridge_or_covered():
    rows = [road(width_rules=[{"value": 14.9, "between": [0.0, 0.5]}, {"value": 11.0, "between": [0.5, 1.0]}],
                 road_flags=[{"values": ["is_bridge"], "between": [0.25, 0.5]}, {"values": ["is_covered"], "between": None}]),
            road(id="b", **{"class": "footway"}), road(id="c")]
    out = road_details(rows)
    assert out["gers_id"].tolist() == ["a", "c"]
    assert out["width_m"].iloc[0] == 11 and math.isnan(out["width_m"].iloc[1])
    assert (out["bridge"].iloc[0], out["covered"].iloc[0], out["tunnel"].iloc[0]) == ("0.25-0.5", "0-1", "")


def test_structures_keep_bridges_and_piers():
    rows = [{"id": k, "class": kind, "names": None, "geometry": SQUARE} for k, kind in (("a", "pier"), ("b", "gate"))]
    assert structures(rows)["kind"].tolist() == ["pier"]
