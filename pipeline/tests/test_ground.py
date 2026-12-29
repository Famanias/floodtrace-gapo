import numpy as np
import geopandas as gpd
import shapely
from shapely.geometry import LineString, box

from floodtrace_pipeline.channels import (
    Clearance, MIN_HALF_M, RoadClearance, edge_distance, fit_channels, ribbons, split_mapped, standing_in_water, yield_to_buildings,
)
from floodtrace_pipeline.ground import (
    BED_MASK, _read_layers, bare_ground, build_stations, carve, falling_levels, flow_accumulation, grade_roads, make_city_square,
    roads_along_water, settle_pond, upsample,
)
from floodtrace_pipeline.grid import Grid


def grid(n=40, cell=30.0):
    return Grid("EPSG:32651", 0.0, n * cell, cell, n, n, n * cell / 2, n * cell / 2)


def test_bare_ground_removes_roofs_on_flat_land_only():
    flat = np.full((40, 40), 5.0, dtype=np.float32)
    flat[20:22, 20:22] = 13.0
    out = bare_ground(flat, np.zeros((40, 40), bool), 30.0, 150.0)
    assert out[20, 20] < 6.0
    assert np.allclose(out[5, 5], 5.0, atol=0.05)

    ramp = np.tile(np.arange(40, dtype=np.float32) * 12.0, (40, 1))
    ramp[20, 20] += 8.0
    assert np.isclose(bare_ground(ramp, np.zeros((40, 40), bool), 30.0, 150.0)[20, 20], ramp[20, 20], atol=0.01)


def test_bare_ground_leaves_sea_untouched():
    h = np.full((20, 20), 4.0, dtype=np.float32)
    sea = np.zeros((20, 20), bool)
    sea[:, :6] = True
    h[sea] = -5.0
    out = bare_ground(h, sea, 30.0, 150.0)
    assert np.array_equal(out[sea], h[sea])
    assert out[~sea].min() > 3.5


def test_flow_accumulation_drains_everything_to_the_sea():
    h = np.tile(np.arange(12, dtype=np.float32), (12, 1))
    sea = np.zeros((12, 12), bool)
    sea[:, 0] = True
    h[5, 6] = -3.0  # a pit must fill and spill, not trap water
    accum = flow_accumulation(h, sea)
    assert accum[5, 1] >= 5
    edges = np.zeros_like(sea)
    edges[[0, -1], :] = edges[:, [0, -1]] = True
    assert accum[edges | sea].sum() == h.size


def test_falling_levels_never_rise_downstream():
    z = np.array([5.0, 6.0, 3.0, 4.0, 1.0, 7.0])
    edges = [(0, 1), (1, 2), (2, 3), (3, 4), (5, 2)]
    level = falling_levels(z, edges)
    assert all(level[b] <= level[a] + 1e-9 for a, b in edges)
    assert level[4] >= 1.0 and level.max() <= 7.0


def test_carve_cuts_bed_bank_and_mask():
    ground = np.full((1, 60), 5.0, dtype=np.float32)
    offset = np.linspace(20, -39, 60, dtype=np.float32)[None, :]
    ones = np.ones_like(ground)
    out, mask = carve(ground, offset, ones * 2.0, ones * 1.5, ones * 40.0, 0.8, 1.0)
    assert np.isclose(out[0, 0], 0.5, atol=0.01)
    assert mask[0, 0] == 255 and (mask[offset > 0] >= BED_MASK).all()
    assert out[0, -1] == 5.0 and mask[0, -1] == 0
    bank = (offset <= 0) & (out < 5.0)
    assert bank.any() and ((mask[bank] > 0) & (mask[bank] < BED_MASK)).all()
    assert (np.diff(out[0]) >= -1e-4).all()


def test_carve_puts_the_water_line_between_samples_where_the_outline_is():
    for edge in (0.4, 1.9, 3.3):
        offset = (edge - np.arange(-10, 11, dtype=np.float32) * 3.75)[None, :]
        ones = np.ones_like(offset)
        out, mask = carve(ones * 6, offset, ones * 2, ones, ones * 30, 0.8, 3.75)
        assert np.isclose(np.interp(2.0, out[0], -offset[0]), 0.0, atol=0.4)
        assert np.isclose(np.interp(-BED_MASK, -mask[0].astype(float), -offset[0]), 0.0, atol=0.4)


def test_carve_leaves_the_ground_under_buildings():
    offset = np.array([[3.0, -1.0, -5.0]], dtype=np.float32)
    ones = np.ones_like(offset)
    out, _ = carve(ones * 5, offset, ones * 2, ones, ones * 20, 0.8, 3.75, np.array([[False, True, True]]))
    assert out[0, 1] == 5.0 and out[0, 2] == 5.0 and out[0, 0] < 2.0


def test_city_square_samples_sit_on_cell_centres():
    g = grid()
    city = make_city_square(g, 0.0, 0.0, 16, 8)
    values = np.random.default_rng(1).random((40, 40)).astype(np.float32)
    fine = upsample(values, city, 1)
    assert fine.shape == (129, 129)
    assert np.allclose(fine[::8, ::8], values[city.row0:city.row0 + 17, city.col0:city.col0 + 17], atol=1e-5)
    assert g.cell_center(city.row0, city.col0) == (city.west, city.north)


def test_stations_reverse_climbing_lines_and_stay_below_the_land():
    g = grid()
    city = make_city_square(g, 0.0, 0.0, 16, 8)
    dem = np.tile(np.linspace(30, 5, 129, dtype=np.float32), (129, 1))
    e = city.west + np.array([20.0, 440.0])
    line = LineString([(e[1], city.north - 200), (e[0], city.north - 200)])  # drawn uphill
    ways = gpd.GeoDataFrame({"kind": ["river"], "geometry": [line]}, crs=g.crs)
    st = build_stations(ways, city, dem, dem, np.full_like(dem, 9.0), 4.7)
    order = np.argsort(st.e)
    assert (np.diff(st.level[order]) <= 1e-6).all()
    assert (st.flow_e > 0.99).all()
    assert np.isclose(st.width, 4.7 * 3).all()


def test_grade_roads_levels_across_and_fades_out():
    g = grid()
    city = make_city_square(g, 0.0, 0.0, 16, 8)
    side_slope = np.tile(np.linspace(0, 96, 129, dtype=np.float32)[:, None], (1, 129))  # falls north to south by 0.2
    north = city.north - 64 * city.step
    road = gpd.GeoDataFrame({"road_class": ["major"], "geometry": [LineString([(city.west, north), (city.west + 480, north)])]}, crs=g.crs)
    out = grade_roads(side_slope, road, city, {"major": 4.75}, 7.0)
    assert abs(out[65, 60] - out[63, 60]) < 0.3 * abs(side_slope[65, 60] - side_slope[63, 60])
    assert np.isclose(out[70, 60], side_slope[70, 60], atol=0.05)


def test_grade_roads_uses_the_width_of_the_road_itself():
    g = grid()
    city = make_city_square(g, 0.0, 0.0, 16, 8)
    side_slope = np.tile(np.linspace(0, 96, 129, dtype=np.float32)[:, None], (1, 129))
    north = city.north - 64 * city.step
    line = LineString([(city.west, north), (city.west + 480, north)])

    def drop(half):
        road = gpd.GeoDataFrame({"road_class": ["major"], "half_width_m": [half], "geometry": [line]}, crs=g.crs)
        out = grade_roads(side_slope, road, city, {"major": 4.75}, 3.0)
        return abs(out[67, 60] - out[61, 60])

    assert drop(11.0) < 0.3 * drop(2.0)
    assert drop(float("nan")) == drop(4.75)


def test_roads_along_water_uses_the_width_of_the_road_itself():
    g = grid()
    city = make_city_square(g, 0.0, 0.0, 16, 8)
    offset = np.full((129, 129), -20.0, dtype=np.float32)
    offset[60:69] = 3.0
    x, y = city.west, city.north - 64 * city.step
    along = LineString([(x, y), (x + 480, y)])
    across = LineString([(x + 240, y + 200), (x + 240, y - 200)])

    def strip(half):
        roads = gpd.GeoDataFrame({"road_class": ["local"] * 2, "half_width_m": half, "geometry": [along, across]}, crs=g.crs)
        return roads_along_water(offset, roads, city, {"local": 2.25})

    assert not strip([2.0, 9.0])[80, 60]  # the crossing road leaves the river alone
    assert strip([9.0, 2.0])[:, 20].sum() > strip([2.0, 2.0])[:, 20].sum()


def test_a_mapped_bridge_is_never_a_road_on_the_bank():
    g = grid()
    city = make_city_square(g, 0.0, 0.0, 16, 8)
    offset = np.full((129, 129), -20.0, dtype=np.float32)
    offset[60:69] = 3.0
    y = city.north - 64 * city.step
    line = LineString([(city.west, y), (city.west + 480, y)])
    roads = gpd.GeoDataFrame({"road_class": ["local"], "bridge": [True], "geometry": [line]}, crs=g.crs)
    assert not roads_along_water(offset, roads, city, {"local": 2.25}).any()
    assert roads_along_water(offset, roads.assign(bridge=False), city, {"local": 2.25}).any()


def test_fitted_roads_replace_the_raw_ones(tmp_path):
    g = grid()
    city = make_city_square(g, 0.0, 0.0, 16, 8)
    here = box(city.west + 10, city.north - 30, city.west + 20, city.north - 10)
    line = LineString([(city.west, city.north), (city.west + 100, city.north)])
    frames = {
        "waterways": {"kind": ["river"], "geometry": [line]}, "water_areas": {"kind": ["river"], "geometry": [here]},
        "roads": {"road_class": ["local"], "geometry": [line]}, "structures": {"kind": ["bridge"], "geometry": [here]},
        "buildings": {"osm_id": [1, 3], "kind": ["house", "roof"], "geometry": [here, here]},
        "buildings_ml": {"osm_id": [2], "kind": ["yes"], "geometry": [here]},
    }
    for name, data in frames.items():
        gpd.GeoDataFrame(data, crs=g.crs).to_file(tmp_path / f"{name}.gpkg")
    layers, everything = _read_layers(tmp_path, g, city)
    assert len(everything) == 2
    assert "half_width_m" not in layers.roads and len(layers.buildings) == 2 and len(layers.piers) == 0
    fitted = gpd.GeoDataFrame({"road_class": ["local"], "half_width_m": [1.5], "geometry": [line]}, crs=g.crs)
    fitted.to_file(tmp_path / "roads_fitted.gpkg")
    assert _read_layers(tmp_path, g, city)[0].roads["half_width_m"].tolist() == [1.5]


# --- channels ---------------------------------------------------------------------------------------

def straight(length=200.0, step=2.0):
    x = np.arange(0.0, length + 1, step)
    points = np.column_stack((x, np.zeros_like(x)))
    links = np.column_stack((np.arange(len(x) - 1), np.arange(1, len(x))))
    return points, links


def fit(points, links, houses, width=12.0, depth=None):
    depth = np.full(len(points), -500.0) if depth is None else depth
    return fit_channels(points, links, np.full(len(points), width), depth, Clearance(houses), RoadClearance([]))


def test_a_channel_moves_into_the_middle_of_the_gap_and_stays_narrower_than_it():
    points, links = straight()
    houses = [box(60, 1, 80, 20), box(60, -12, 80, -9)]  # a gap from -9 to 1, the line drawn close to one side
    out = fit(points, links, houses)
    middle = out.points[(points[:, 0] > 62) & (points[:, 0] < 78)]
    assert np.allclose(middle[:, 1], -4.0, atol=0.8)
    assert np.hypot(*(out.points - points).T).max() <= 5.0
    assert np.abs(np.diff(out.points[:, 1])).max() < 0.8
    channel = ribbons(out.points, out.half, links)
    assert all(channel.distance(h) > 0.5 for h in houses)
    assert np.isclose(out.half[0], 6.0)
    assert np.abs(np.diff(out.half)).max() < 0.6


def test_streams_that_meet_still_meet_after_the_shift():
    points, links = straight()
    side = np.column_stack((np.full(30, 100.0), np.arange(2.0, 61.0, 2.0)))
    all_points = np.concatenate((points, side))
    n = len(points)
    more = np.array([[50, n]] + [[n + i, n + i + 1] for i in range(len(side) - 1)])
    out = fit(all_points, np.concatenate((links, more)), [box(90, -6, 110, -1)], width=5.0)
    assert out.points[50, 1] > 0.5
    assert np.hypot(*(out.points[50] - out.points[n])) < 4.0
    assert ribbons(out.points, out.half, np.concatenate((links, more))).geom_type == "Polygon"


def test_a_line_that_slips_out_of_its_own_area_draws_no_second_channel():
    points, links = straight()
    depth = np.where((points[:, 0] > 80) & (points[:, 0] < 120), -6.0, 8.0)
    out = fit(points, links, [box(0, 300, 1, 301)], depth=depth)
    assert out.mapped.all() and (out.half == 0).all()


def test_a_blocked_stream_still_runs_through():
    points, links = straight()
    out = fit(points, links, [box(90, -20, 110, 20)])
    assert np.isclose(out.half.min(), MIN_HALF_M)


def test_mapped_areas_are_sorted_into_river_sea_and_ponds():
    kinds = ["ocean", "water", "river", "pond", "pond"]
    shapes = [box(0, 0, 100, 100), box(100, 0, 120, 20), box(300, 0, 320, 100), box(320, 40, 400, 45), box(500, 0, 510, 10)]
    out = split_mapped(kinds, shapes, box(0, 0, 600, 600))
    assert np.isclose(out.sea.area, 100 * 100 + 20 * 20)
    assert np.isclose(out.running.area, 20 * 100 + 80 * 5)
    assert len(out.still) == 1


def test_the_water_gives_way_to_houses_on_the_bank_but_not_to_those_on_stilts():
    river = box(0, 0, 200, 40)
    houses = np.array([box(20, 30, 30, 45), box(60, 10, 70, 20), box(100, 34, 110, 50), box(150, 100, 160, 110)], dtype=object)
    pier = np.array([box(104, 20, 106, 60)], dtype=object)
    real = standing_in_water(houses, river, pier)
    assert real.tolist() == [False, True, True, False]
    left = yield_to_buildings(river, houses[~real])
    assert left.distance(houses[0]) > 0.9
    assert left.contains(houses[1]) and left.area > 0.9 * river.area


def test_a_pond_on_a_hill_keeps_its_banks_beside_a_deep_river():
    city = make_city_square(grid(), 0.0, 0.0, 16, 8)
    land = np.full((city.size, city.size), 60.0, dtype=np.float32)
    x, y = city.west + 200.0, city.north - 200.0
    river = edge_distance(box(x + 60, y - 100, x + 70, y + 100), city)
    pond = box(x, y, x + 8, y + 8)
    level = np.full_like(land, 10.0)
    settle_pond(pond, land, level, river, city)
    still = edge_distance(pond, city)
    carved, _ = carve(land, np.maximum(still, river), level, np.full_like(land, 1.5), np.full_like(land, 8.0), 0.5, city.step)
    assert carved[still > -20.0].min() > 57.0
    assert (level[river > -20.0] == 10.0).all()


def test_edge_distance_is_exact_and_signed():
    city = make_city_square(grid(), 0.0, 0.0, 16, 8)
    shape = box(city.west + 100.3, city.north - 300, city.west + 200, city.north - 100)
    out = edge_distance(shape, city)
    row, col = 53, np.array([26, 27, 30])
    assert np.allclose(out[row, col], col * city.step - 100.3, atol=0.1)
    assert (out[0] < 0).all() and (edge_distance(shapely.Polygon(), city) < -1e5).all()
