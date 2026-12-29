import json

import geopandas as gpd
import numpy as np
import pandas as pd
import pytest
import shapely

from floodtrace_pipeline.fit_roads import (
    build_network, choose_sides, fit, fitted_frame, in_spans, lateral_parts, match_details, out_of_water, pieces_of_equal_width, ribbons,
    typical_half, write_browser_roads,
)

CFG = {
    "width_m": {"primary": 9.5, "tertiary": 6.5, "residential": 4.5, "service": 3.5, "alley": 2.8},
    "least_width_m": {"primary": 6.0, "tertiary": 4.2, "residential": 2.4, "service": 2.4},
    "clearance_m": 0.3, "max_move_m": 3.0, "taper": 0.12, "settle_m": 6.0, "max_bank_move_m": 12.0, "behind_house_m": 30.0,
}
NOTHING = np.zeros(0, dtype=object)


def details_for(net, highway="residential", **changes):
    count = len(net.edges)
    return pd.DataFrame({"highway": highway, "subclass": "", "width_m": np.nan, "bridge": False, "covered": False, **changes}, index=np.arange(count))


def fit_lines(coords, houses=(), added=(), water=(), **changes):
    net = build_network(np.array([shapely.LineString(line) for line in coords]))
    array = lambda shapes: np.array(list(shapes), dtype=object) if len(shapes) else NOTHING
    return fit(net, details_for(net, **changes), array(houses), array(added), array(water), CFG)


def on_road(result, shape):
    return shapely.union_all(ribbons(result.net, result.half)).intersection(shape).area


def test_roads_that_cross_share_the_point_where_they_meet():
    net = build_network(np.array([shapely.LineString([(0, 0), (10, 0), (20, 0)]), shapely.LineString([(10, 0), (10, 9)])]))
    assert net.degree()[net.nodes[net.starts[1]]] == 3
    assert net.along()[net.starts[1] - 1] == pytest.approx(20)
    assert (np.hypot(*(np.subtract(*net.ends())).T) <= 2.5 + 1e-9).all()


def test_a_road_moves_out_of_a_house_smoothly_and_stays_put_elsewhere():
    house = shapely.box(95, -9, 105, -1)
    result = fit_lines([[(0, 0), (200, 0)]], [house])
    assert on_road(result, house) < 0.1
    y = result.net.xy[result.net.nodes][:, 1]
    assert 0.5 < y.max() < 2.5
    assert np.abs(np.diff(y)).max() < 0.4
    assert abs(y[0]) < 0.05 and abs(y[-1]) < 0.05
    # It gives a little of its width as well, rather than swerve.
    assert 1.9 < result.half.min() < 2.25 and result.half.max() == 2.25


def test_a_tight_spot_narrows_only_the_road_beside_it():
    houses = [shapely.box(95, 1.7, 105, 9), shapely.box(95, -9, 105, -1.7)]
    result = fit_lines([[(0, 0), (200, 0)]], houses)
    x = result.net.xy[result.net.nodes][:, 0]
    assert result.half[np.abs(x - 100) < 4] == pytest.approx(1.4, abs=0.05)
    assert result.half[np.abs(x - 100) > 20] == pytest.approx(2.25)
    # Never below the least width, even where the houses leave less.
    houses = [shapely.box(95, 0.5, 105, 9), shapely.box(95, -9, 105, -0.5)]
    assert fit_lines([[(0, 0), (200, 0)]], houses).half.min() == pytest.approx(1.2)


def test_a_crossing_stays_joined_when_one_road_moves():
    houses = [shapely.box(90, -9, 98, -1)]
    result = fit_lines([[(0, 0), (100, 0), (200, 0)], [(100, 0), (100, 80)]], houses)
    net = result.net
    assert net.xy[net.nodes[net.starts[1]]][1] > 0.8
    assert net.nodes[net.starts[1]] in net.nodes[: net.starts[1]]


def test_roads_do_not_bend_for_buildings_that_stand_squarely_on_them_or_are_covered_or_bridges():
    block = shapely.box(80, -12, 120, 10)
    assert fit_lines([[(0, 0), (200, 0)]], [block]).moved.max() < 0.01
    house = shapely.box(95, -9, 105, -1)
    for flag in ("bridge", "covered"):
        result = fit_lines([[(0, 0), (200, 0)]], [house], **{flag: True})
        assert result.moved.max() < 0.01 and result.half == pytest.approx(2.25)


def test_a_road_is_not_pushed_into_the_river():
    house, river = shapely.box(90, -9, 110, -1), shapely.box(0, 2.8, 200, 40)
    result = fit_lines([[(0, 0), (200, 0)]], [house], water=[river])
    assert on_road(result, river) < 0.2
    assert result.net.xy[result.net.nodes][:, 1].max() < 1.0


def test_an_added_footprint_on_a_clear_road_is_a_false_detection():
    houses = [shapely.box(80, 4, 120, 12), shapely.box(80, -12, 120, -4)]
    result = fit_lines([[(0, 0), (200, 0)]], houses, [shapely.box(98, -2, 102, 1.5), shapely.box(40, -9, 50, -1.5)])
    assert result.false_added.tolist() == [True, False]
    # With no room between the mapped houses the road itself is in doubt.
    houses = [shapely.box(80, 1, 120, 12), shapely.box(80, -12, 120, -1)]
    assert not fit_lines([[(0, 0), (200, 0)]], houses, [shapely.box(98, -2, 102, 1.5)]).false_added.any()


def test_a_dead_end_stops_before_the_building_it_runs_into():
    house = shapely.box(80, -6, 95, 6)
    result = fit_lines([[(0, 0), (90, 0)], [(0, 0), (0, 50)], [(0, 0), (0, -50)]], [house])
    end = result.net.xy[result.net.nodes[result.net.starts[1] - 1]]
    assert 72 < end[0] < 80 - 2.0


def test_a_lane_that_stops_soon_behind_a_house_ends_in_front_of_it():
    house = shapely.box(60, -6, 70, 6)
    result = fit_lines([[(0, 0), (90, 0)], [(0, 0), (0, 50)], [(0, 0), (0, -50)]], [house])
    assert 52 < result.net.xy[result.net.nodes[result.net.starts[1] - 1]][0] < 60 - 2.0
    # A long road goes on behind the house, since the house is more likely to be the mistake.
    result = fit_lines([[(0, 0), (160, 0)], [(0, 0), (0, 50)], [(0, 0), (0, -50)]], [house])
    assert result.net.xy[result.net.nodes[result.net.starts[1] - 1]][0] > 155


RIVER = shapely.box(-50, 0, 450, 40)


def leave_river(*lines, bridge=""):
    lines = np.array([shapely.LineString(line) for line in lines])
    details = gpd.GeoDataFrame({"highway": "residential", "subclass": "", "width_m": np.nan, "bridge": bridge, "covered": "", "tunnel": ""},
                               index=np.arange(len(lines)), geometry=lines, crs="EPSG:32651")
    net, found, source = out_of_water(build_network(lines), np.array(["local"] * len(lines)), details, np.array([RIVER]), CFG)
    assert len(found) == len(net.edges)
    return net, source


def test_a_road_drawn_along_in_a_river_moves_to_the_near_bank_with_its_side_street():
    net, source = leave_river([(0, -40), (30, 5), (200, 5), (370, 5), (400, -40)], [(200, 5), (200, -60)])
    assert source.tolist() == [0, 1]
    assert net.xy[:, 1].max() < -2.0
    assert net.xy[net.nodes[net.starts[1]]].tolist() == pytest.approx([200, -2.6], abs=0.6)


def test_a_road_far_out_in_a_river_is_cut_and_crossings_stay():
    net, source = leave_river([(0, -40), (30, 20), (370, 20), (400, -40)], [(150, -40), (150, 80)])
    assert source.tolist() == [0, 0, 1]
    ends = [net.xy[net.nodes[net.starts[r]:net.starts[r + 1]]] for r in range(3)]
    assert ends[0][:, 1].max() < -4 and ends[1][:, 1].max() < -4
    assert ends[2][:, 1].max() == 80
    assert leave_river([(0, 20), (400, 20)], bridge="0-1")[1].tolist() == [0]


def test_a_deck_has_one_width_that_its_approaches_grow_into():
    lines = [[(0, 0), (100, 0)], [(100, 0), (160, 0)], [(160, 0), (260, 0)]]
    net = build_network(np.array([shapely.LineString(line) for line in lines]))
    on_deck = net.road[net.edges] == 1
    details = details_for(net, bridge=on_deck, width_m=np.where(on_deck, 9.0, np.nan))
    half = lambda houses: (lambda r: [r.half[r.net.starts[k]:r.net.starts[k + 1]] for k in range(3)])(fit(net, details, np.array(houses, dtype=object), NOTHING, NOTHING, CFG))
    before, deck, after = half([])
    assert deck == pytest.approx(4.5) and before[0] == after[-1] == 2.25
    assert before[-1] == after[0] == pytest.approx(4.5) and np.abs(np.diff(before)).max() < 0.4
    # Houses at one end leave no room for that, so the whole deck is narrower and so are both approaches.
    before, deck, after = half([shapely.box(80, 3.5, 98, 9), shapely.box(80, -9, 98, -3.5)])
    assert np.ptp(deck) < 1e-6 and deck[0] < 4.0
    assert after.max() <= deck[0] + 1e-6


def test_types_and_bridges_come_from_the_line_at_the_same_place():
    details = gpd.GeoDataFrame({
        "highway": ["service", "tertiary"], "subclass": ["alley", ""], "width_m": [np.nan, 8.0], "bridge": ["", "0.5-1"], "covered": ["", ""], "tunnel": ["", ""],
    }, geometry=[shapely.LineString([(0, 0), (100, 0)]), shapely.LineString([(0, 30), (100, 30)])], crs="EPSG:32651")
    net = build_network(np.array([shapely.LineString([(0, 0.2), (100, 0.2)]), shapely.LineString([(0, 30), (100, 30)]), shapely.LineString([(0, 90), (9, 90)])]))
    found = match_details(net, np.array(["local", "minor", "major"]), details)
    road = net.road[net.edges]
    assert [found["highway"][road == r].unique().tolist() for r in range(3)] == [["service"], ["tertiary"], ["primary"]]
    assert found["bridge"][road == 1].mean() == pytest.approx(0.5, abs=0.05)
    half = typical_half(found, CFG["width_m"])
    assert [half[road == r][0] for r in range(3)] == [1.4, 4.0, 4.75]
    assert in_spans("0-0.4;0.9-1", 0.95) and not in_spans("0-0.4;0.9-1", 0.5) and not in_spans("", 0.5)


def test_pieces_split_where_the_width_or_a_bridge_changes():
    half = np.array([2.0, 2.0, 2.0, 1.5, 1.5, 1.5])
    assert pieces_of_equal_width(half, np.zeros(5)) == [(0, 2), (2, 3), (3, 5)]
    assert pieces_of_equal_width(np.full(6, 2.0), np.array([0, 0, 1, 1, 0])) == [(0, 2), (2, 4), (4, 5)]


def test_outputs_carry_the_widths(tmp_path):
    house = [shapely.box(95, 1.7, 105, 9), shapely.box(95, -9, 105, -1.7)]
    origin = np.array([200_000.0, 1_640_000.0])
    move = lambda shape: shapely.transform(shape, lambda c: c + origin)
    result = fit_lines([[tuple(origin), tuple(origin + [200, 0])], [tuple(origin), tuple(origin + [0, 60])]], [move(shape) for shape in house])
    roads = gpd.GeoDataFrame({"name": ["Main", ""], "road_class": ["local", "local"]}, geometry=[shapely.LineString([(0, 0), (1, 1)])] * 2, crs="EPSG:32651")
    write_browser_roads(result, roads, tmp_path / "roads.geojson", 0.15)
    first, second = json.loads((tmp_path / "roads.geojson").read_text())["features"]
    assert first["properties"]["width"] == 4.5 and min(first["properties"]["widths"]) == pytest.approx(2.8, abs=0.1)
    assert len(first["properties"]["widths"]) == len(first["geometry"]["coordinates"]) < 20
    assert second["properties"] == {"name": "", "road_class": "local", "width": 4.5}
    result.details.loc[(result.net.road[result.net.edges] == 0) & (np.arange(len(result.details)) >= 40), "bridge"] = True
    write_browser_roads(result, roads, tmp_path / "bridge.geojson", 0.15)
    crossing = json.loads((tmp_path / "bridge.geojson").read_text())["features"][0]
    (start, end), = crossing["properties"]["bridges"]
    assert end == len(crossing["geometry"]["coordinates"]) - 1
    assert crossing["geometry"]["coordinates"][start] == pytest.approx(first["geometry"]["coordinates"][0], abs=2e-3) and 0 < start < end
    result.details["bridge"] = False
    assert first["geometry"]["coordinates"][0] == second["geometry"]["coordinates"][0]
    pieces = fitted_frame(result, roads, 0.15)
    assert pieces["road"].tolist() == [0] * (len(pieces) - 1) + [1]
    assert pieces["half_width_m"].min() < 1.6 and pieces["half_width_m"].max() == 2.25
    assert {"name", "road_class", "highway", "subclass", "bridge", "covered"} <= set(pieces.columns)


def test_a_house_the_line_cuts_belongs_to_the_side_where_most_of_it_lies():
    net = build_network(np.array([shapely.LineString([(0, 0), (20, 0)])]))
    parts = choose_sides(lateral_parts(net, np.array([shapely.box(5, -1, 9, 6)]), 10), net.road[net.edges])
    assert set(parts["side"]) == {1}
    assert parts["gap"].min() == pytest.approx(-1)
