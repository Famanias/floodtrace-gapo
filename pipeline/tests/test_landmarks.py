import numpy as np
from shapely import affinity
from shapely.geometry import MultiPolygon, box

from floodtrace_pipeline.grid import Grid
from floodtrace_pipeline.landmarks import outline_site

GRID = Grid("EPSG:32651", 0.0, 1000.0, 30.0, 10, 10, 100.0, 500.0)


def test_outline_site_undoes_the_turn_and_uses_scene_axes():
    turned = affinity.rotate(box(110, 520, 150, 540), 30, origin="centroid")
    site = outline_site("hall", MultiPolygon([turned]), 30.0, [7], GRID)
    # Scene x runs east and scene z runs south from the grid origin.
    assert (site["x"], site["z"]) == (30.0, -30.0)
    corners = np.array(site["outline"])
    np.testing.assert_allclose(np.abs(corners), np.tile([20, 10], (4, 1)), atol=0.02)
    # Counter-clockwise, which the 3D code relies on to face walls outwards.
    x, y = corners.T
    assert np.sum(x * np.roll(y, -1) - np.roll(x, -1) * y) > 0
    assert site["replacesOsmIds"] == [7]
