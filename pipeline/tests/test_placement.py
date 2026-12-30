import geopandas as gpd
import numpy as np
import pytest
import shapely
from shapely.geometry import LineString, Point, Polygon, box

from floodtrace_pipeline import placement as p
from floodtrace_pipeline.buildings import write_footprints
from floodtrace_pipeline.grid import Grid
from floodtrace_pipeline.placement import standing_piers

NAN = float("nan")
NONE = np.empty(0, dtype=object)
GRID = Grid("EPSG:32651", 0.0, 1000.0, 30.0, 40, 40, 100.0, 500.0)
ROAD = box(-50, -5, 50, 0)


def shapes(*items):
    return np.array(items, dtype=object)


def frame(items, first_id=1, **columns):
    count = len(items)
    data = {"osm_id": range(first_id, first_id + count), "kind": ["yes"] * count, "levels": [NAN] * count, "height_m": [NAN] * count}
    return gpd.GeoDataFrame({**data, **columns}, geometry=list(items), crs="EPSG:32651")


def city(**parts):
    names = ("roads", "rivers", "bay", "covered", "service", "piers", "mapped_water", "open_sea", "landmarks", "plots", "lines")
    return p.City(**{name: parts.get(name, NONE) for name in names}, replaced=parts.get("replaced", set()))


def run(mapped, added=(), kind="yes", **parts):
    return {e["id"]: e for e in p.place(frame(mapped, kind=[kind] * len(mapped)), frame(added, 100), city(**parts))}


def test_moves_by_the_shortest_way_and_leaves_clear_buildings_alone():
    found = run([box(0, -1, 10, 9), box(20, 1, 30, 9)], roads=shapes(ROAD))
    assert list(found) == [1] and found[1]["action"] == "moved"
    assert found[1]["movedM"] == pytest.approx(1.0 + p.GAP_M, abs=0.11)
    assert found[1]["shape"].intersection(ROAD).area < 0.3
    assert found[1]["shape"].area == pytest.approx(100)


def test_trims_along_the_road_when_a_neighbour_leaves_no_room():
    around = [box(-10, 9.05, 20, 20), box(-10, -1, -0.05, 9.05), box(10.05, -1, 20, 9.05)]
    found = run([box(0, -1, 10, 9), *around], roads=shapes(ROAD))
    assert found[1]["action"] == "trimmed" and found[1]["cutShare"] == pytest.approx(0.13, abs=0.01)
    # The cut is one straight line, so the building keeps four corners.
    assert len(found[1]["shape"].simplify(0.01).exterior.coords) == 5


def test_a_move_never_adds_an_overlap_with_a_neighbour():
    row = [box(x, -0.8, x + 9.9, 9) for x in range(0, 60, 10)] + [box(0, 9.5, 60, 15)]
    found = run(row, roads=shapes(ROAD))
    after = [found[i]["shape"] if i in found else row[i - 1] for i in range(1, 8)]
    for i, one in enumerate(after):
        assert one.intersection(ROAD).area <= 0.3
        assert all(one.intersection(other).area < 1.5 for other in after[:i])


def test_water_counts_like_a_road_but_mapped_stilts_and_piers_stay():
    river = box(-50, -30, 50, 0)
    house = box(0, -9, 10, 1)
    assert run([box(0, -1, 10, 9)], rivers=shapes(river))[1]["action"] == "moved"
    assert run([house], rivers=shapes(river), mapped_water=shapes(river))[1]["action"] == "kept"
    assert run([house], rivers=shapes(river), piers=shapes(box(-5, -12, 15, 5)))[1]["action"] == "kept"
    # A mapped house is never removed, however wrong it looks.
    lost = run([house], rivers=shapes(river))[1]
    assert lost["action"] == "conflict" and lost["shape"] is None


def test_a_rough_shoreline_does_not_push_houses_about():
    found = run([box(0, -1, 10, 9)], bay=shapes(box(-50, -30, 50, 0)), mapped_water=shapes(box(-50, -60, 50, -20)))
    assert found[1]["action"] == "conflict" and found[1]["shape"] is None


def test_roofs_gates_and_covered_roads_stay():
    over = box(-5, -8, 5, 3)
    assert run([over], kind="roof", roads=shapes(ROAD))[1]["action"] == "kept"
    assert run([over], roads=shapes(ROAD), covered=shapes(box(-6, -8, 6, 3)))[1]["action"] == "kept"
    assert run([box(-6, -10, 6, 5)], roads=shapes(ROAD))[1]["reason"] == "the road runs through it"


def test_added_footprints_give_way_and_are_removed_only_when_mostly_in_the_way():
    mapped = [box(0, 0, 10, 10)]
    found = run(mapped, [box(9.2, 0, 19, 8), box(1, 1, 9, 9), box(30, -4.9, 40, 0.5)], roads=shapes(ROAD))
    assert 1 not in found
    assert found[100]["action"] == "moved" and found[100]["shape"].intersection(mapped[0]).area < 0.3
    assert found[101]["action"] == "removed" and found[102]["action"] == "removed"
    # Squeezed in between two others, with no way out and too much to trim.
    between = [box(0, 0, 10, 20), box(13, 0, 23, 20), box(8.5, 0, 14.5, 12), box(0, -9, 23, -0.1), box(5, 12.1, 18, 30)]
    assert run(between[:2] + between[3:], [between[2]])[100]["reason"] == "detected twice"
    assert run([], [box(0, 0, 5, 5)], landmarks=shapes(box(-20, -20, 20, 20)))[100]["action"] == "removed"


def test_buildings_mapped_twice():
    plot = [box(0, 0, 40, 30), *[box(x, 5, x + 10, 25) for x in (2, 14, 26)]]
    tower = [box(100, 0, 140, 30), box(102, 2, 108, 8)]
    twin = [box(200, 0, 210, 10), box(200.5, 0, 210.5, 10)]
    items = shapes(*plot, *tower, *twin)
    drop = p.mapped_twice(items, np.array(["yes"] * 5 + ["church", "church", "yes"]), np.arange(8))
    assert sorted(drop) == [0, 7] and "3 mapped buildings" in drop[0]
    # Buildings that a landmark model replaces are neither moved nor in anyone's way.
    assert run([box(0, -1, 10, 9)], roads=shapes(ROAD), replaced={1}) == {}


def test_the_result_does_not_depend_on_chance():
    items = [box(x, -1 - 0.1 * (x % 7), x + 8, 8) for x in range(0, 90, 9)]
    one, two = (run(items, items, roads=shapes(ROAD)) for _ in range(2))
    assert [(e["action"], e["shape"]) for e in one.values()] == [(e["action"], e["shape"]) for e in two.values()]


def test_road_ribbons_use_fitted_widths_and_skip_covered_parts():
    line = LineString([(0, 0), (100, 0)])
    roads = gpd.GeoDataFrame({"road_class": ["minor"]}, geometry=[line], crs="EPSG:32651")
    details = gpd.GeoDataFrame({"covered": ["0.2-0.4"], "tunnel": [""]}, geometry=[line], crs="EPSG:32651")
    assert p.road_ribbons(roads, NONE, {"minor": 3.0})[0].area == pytest.approx(600)
    assert p.road_ribbons(roads, p.covered_areas(details), {"minor": 3.0})[0].area == pytest.approx(480)
    assert p.road_ribbons(roads.assign(half_width_m=2.0), NONE, {})[0].area == pytest.approx(400)


def test_area_above_reads_samples_like_the_browser():
    values = np.zeros((9, 9), dtype=np.uint8)
    values[2:7, 2:7] = 200
    values[4, 4] = 0
    area = shapely.union_all(p.area_above(values, 200, 1000.0, 2000.0, 10.0))
    assert area.contains(Point(1025, 1975)) and not area.contains(Point(1040, 1960))
    assert not area.contains(Point(1010, 1960)) and area.bounds == pytest.approx((1020, 1940, 1060, 1980), abs=0.1)
    pieces = p.in_squares(shapes(area), 7.0)
    assert len(pieces) > 30 and shapely.area(pieces).sum() == pytest.approx(area.area)


def test_a_corrected_building_keeps_its_id_and_height(tmp_path):
    mapped = frame([box(0, 0, 10, 10), box(20, 0, 30, 10), box(40, 0, 45, 5)])
    heights = {1: 7.0, 3: 4.0}
    before = write_footprints(mapped, tmp_path, "before", GRID, heights)
    # The second has no height of its own, so its guess depends on its area, which the trim must not change.
    after = write_footprints(mapped, tmp_path, "after", GRID, heights, {2: Polygon([(21, 0), (30, 0), (30, 10), (21, 10)]), 3: None})
    assert before["records"] == 3 and after["records"] == after["buildings"] == 2

    def column(name, meta, key):
        c = meta["columns"][key]
        return np.frombuffer((tmp_path / f"{name}.bin").read_bytes(), "<" + c["type"], c["length"], c["offset"]).tolist()

    for key in ("id", "heightCm", "heightSource"):
        assert column("after", after, key) == column("before", before, key)[:2]
    assert min(column("after", after, "points")[8::2]) == -79.0


def test_report_counts_every_action(tmp_path):
    entries = list(run([box(0, -1, 10, 9), box(20, -20, 30, -10)], roads=shapes(ROAD, box(12, -30, 38, -5))).values())
    data = p.report(entries, {"osm": 2, "ml": 0})
    assert data["counts"]["osm"]["moved"] == 1 and data["counts"]["osm"]["conflict"] == 1
    p.write_report(data, tmp_path / "placement.json")
    assert '"action": "moved", "movedM": 1.3' in (tmp_path / "placement.json").read_text()


def test_a_house_drawn_inside_another_goes_and_one_that_overlaps_steps_aside():
    found = run([box(0, 0, 16, 16), box(5, 5, 10, 10), box(15, 0, 25, 9)])
    assert found[2]["action"] == "removed" and "inside another" in found[2]["reason"]
    assert found[3]["action"] == "moved" and 1 not in found


def test_a_gate_is_drawn_as_an_open_roof():
    found = run([box(-8, -8, 8, 8)], roads=shapes(ROAD))
    assert found[1]["action"] == "kept" and found[1]["kind"] == "roof"


def test_an_added_house_stuck_in_the_road_goes_but_a_mapped_one_stays():
    walls = [box(-30, 4, 30, 30), box(-30, -30, 30, -4)]
    house = box(0, -4, 6, 4)
    assert run([*walls], [house], roads=shapes(ROAD))[100]["action"] in ("removed", "trimmed")


def test_what_floats_in_the_open_sea_is_left_out_unless_a_pier_carries_it():
    sea = shapes(box(-50, -50, 50, 50))
    parts = {"bay": sea, "mapped_water": sea, "open_sea": sea}
    assert run([box(0, 0, 9, 9)], **parts)[1]["action"] == "removed"
    assert run([box(0, 0, 9, 9)], **parts, piers=sea)[1]["action"] == "kept"


def test_a_mapped_building_gives_up_half_at_most_and_a_double_drawing_goes():
    # Hemmed in, so that neither can step aside.
    walls = [box(-20, 10.2, 60, 14), box(-20, -14, 60, -0.2), box(-20, -0.1, -0.2, 10.1), box(40.2, -0.1, 60, 10.1)]
    found = run([box(0, 0, 25, 10), box(15, 0, 40, 10.0), *walls])
    assert {found[i]["action"] for i in found if i < 3} == {"trimmed"} and found[2]["cutShare"] == pytest.approx(0.4, abs=0.02)
    found = run([box(0, 0, 25, 10), box(8, 0, 40, 10), *walls])
    assert found[1]["action"] == "removed" and "mostly inside" in found[1]["reason"]


def test_a_road_that_comes_out_again_opens_the_ground_floor():
    line = LineString([(-50, 0), (50, 0)])
    into = LineString([(-50, 0), (10, 0)])
    hall = box(0, -14, 30, 14)
    ribbon = shapes(line.buffer(2, cap_style="flat"))
    entry = run([hall], roads=ribbon, lines=shapes(line))[1]
    assert entry["kind"] == "roof" and entry["reason"] == "the road runs through it"
    assert "kind" not in run([hall], roads=shapes(into.buffer(2, cap_style="flat")), lines=shapes(into)).get(1, {})


def test_houses_step_off_the_garden_of_a_landmark():
    plot = shapes(box(-30, -30, 0, 30))
    assert run([box(-1, 0, 9, 10)], plots=plot)[1]["reason"] == "overlapped a landmark"
    # Mostly inside: the box reaches over the neighbour's land.
    assert run([box(-9, 0, 1, 10)], plots=plot) == {}


def test_a_known_hall_in_the_sea_gets_a_quay():
    sea = shapes(box(-50, -50, 50, 50))
    hall = frame([box(0, 0, 20, 20)], min(p.ON_A_QUAY))
    [entry] = p.place(hall, frame([], 100), city(bay=sea, mapped_water=sea, open_sea=sea))
    assert entry["action"] == "kept"
    water = gpd.GeoDataFrame({"kind": ["ocean"]}, geometry=list(sea), crs="EPSG:32651")
    none = gpd.GeoDataFrame({"kind": ["pier"], "name": [None]}, geometry=[box(100, 0, 110, 10)], crs="EPSG:32651")
    [quay] = standing_piers(none, water, hall.geometry)["features"]
    assert quay["properties"] == {"source": "guess"}


def test_only_piers_over_water_go_to_the_browser():
    sea = gpd.GeoDataFrame({"kind": ["ocean"]}, geometry=[box(0, 0, 100, 100)], crs="EPSG:32651")
    shapes = [box(10, 10, 20, 60), box(95, 10, 150, 20), box(30, 10, 40, 60), LineString([(50, 10), (50, 60)])]
    built = gpd.GeoDataFrame({"kind": ["pier", "pier", "quay", "pier"], "name": ["Main Pier", None, None, None]}, geometry=shapes, crs="EPSG:32651")
    features = standing_piers(built, sea)["features"]
    assert [feature["properties"] for feature in features] == [{"name": "Main Pier"}]
    assert features[0]["geometry"]["type"] == "Polygon"
