import numpy as np
import shapely
from shapely.geometry import LineString, Point, box

from floodtrace_pipeline.grid import Grid
from floodtrace_pipeline.shore import (
    LAND, RIVER, SEA, apply_shore, corner_weights, drawn_heights, dry_points, encode_shore, low_water, water_kind,
)

SIZE = 40
GRID = Grid("EPSG:32651", 0.0, SIZE * 30.0, 30.0, SIZE, SIZE, SIZE * 15.0, SIZE * 15.0)
SEA_EDGE = 610.0  # the map has the sea west of this easting, the 30 m grid only west of 540
KNOWN = box(-200, -200, 1400, 1400)


def scene():
    ground = np.full((SIZE, SIZE), 2.0, dtype=np.float32)
    sea = np.zeros((SIZE, SIZE), bool)
    sea[:, :18] = True
    ground[sea] = -3.0
    return ground, sea


def drawn(river=None, houses=(), line=None):
    ground, sea = scene()
    kinds, shapes = ["ocean"], [box(-300, -300, SEA_EDGE, 1500)]
    if river is not None:
        kinds, shapes = kinds + ["river"], shapes + [river]
    houses = np.array(list(houses), dtype=object)
    water = low_water(kinds, shapes, [line] if line is not None else [], houses, ground, sea, GRID)
    dry = dry_points(houses, [], shapely.union_all(shapes), water.lines) if len(houses) else np.zeros((0, 2))
    return drawn_heights(ground, sea, GRID, water, dry, KNOWN, np.zeros_like(sea)), water


def heights_at(field, points):
    return corner_weights(*np.asarray(points, dtype=float).T, GRID) @ field.ravel()


def test_corner_weights_follow_the_drawn_triangles():
    field = np.zeros((SIZE, SIZE))
    field[1, 1] = 12.0
    e, n = GRID.cell_center(1, 1)
    assert np.allclose(heights_at(field, [(e, n), (e + 15, n - 15), (e + 25, n - 25), (e - 15, n)]), [12, 0, 0, 6])


def test_the_drawn_shore_lies_on_the_mapped_edge():
    out, _ = drawn()
    along = np.arange(200.0, 1000.0, 37.0)
    assert (heights_at(out, np.column_stack((np.full_like(along, SEA_EDGE - 6), along))) < 0).all()
    assert (heights_at(out, np.column_stack((np.full_like(along, SEA_EDGE + 6), along))) > 0).all()
    assert np.array_equal(out[:, 25:], scene()[0][:, 25:])


def test_houses_at_the_water_stand_on_dry_ground():
    house = box(SEA_EDGE + 1, 600, SEA_EDGE + 11, 612)
    out, _ = drawn(houses=[house])
    corners = shapely.get_coordinates(shapely.segmentize(house, 2.0))
    assert heights_at(out, corners).min() > 0.0


def test_a_narrow_river_reaches_the_sea_unless_houses_leave_no_room():
    line = LineString([(1000, 700), (SEA_EDGE - 20, 640)])
    river = line.buffer(8).intersection(box(SEA_EDGE, 0, 2000, 1200))
    middle = [(p.x, p.y) for p in (line.interpolate(d) for d in range(0, 380, 5))]
    out, water = drawn(river, line=line)
    assert heights_at(out, middle).max() < 0.0
    assert water_kind(out, water, GRID)[GRID.height - 1 - int(690 / 30), int(900 / 30)] == RIVER
    tight = [Point(*middle[k]).buffer(14).difference(line.buffer(9)) for k in range(5, 60, 4)]
    out, _ = drawn(river, houses=tight, line=line)
    assert heights_at(out, middle[:55]).min() > 0.0


def test_the_file_holds_only_changed_cells():
    before = np.arange(12, dtype=np.float32).reshape(3, 4)
    after = before.copy()
    after[1, 2], after[2, 0] = -0.5, 3.25
    data = encode_shore(before, after, np.where(after < 0, SEA, LAND))
    assert len(data) == 2 * 9 and data[-2:] == bytes([SEA, LAND])
    assert np.array_equal(apply_shore(before, data), after)
