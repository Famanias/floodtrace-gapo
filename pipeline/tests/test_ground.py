import numpy as np
import geopandas as gpd
from shapely.geometry import LineString

from floodtrace_pipeline.ground import (
    BED_MASK, bare_ground, build_stations, carve, falling_levels, flow_accumulation, grade_roads, make_city_square, upsample,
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
    out, mask = carve(ground, offset, ones * 2.0, ones * 1.5, ones * 40.0, 0.8)
    assert np.isclose(out[0, 0], 0.5, atol=0.01)
    assert mask[0, 0] == 255 and (mask[offset > 0] >= BED_MASK).all()
    assert out[0, -1] == 5.0 and mask[0, -1] == 0
    bank = (offset <= 0) & (out < 5.0)
    assert bank.any() and ((mask[bank] > 0) & (mask[bank] < BED_MASK)).all()
    assert (np.diff(out[0]) >= -1e-4).all()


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
