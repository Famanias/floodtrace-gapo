import geopandas as gpd
import numpy as np
import rasterio
from rasterio.transform import from_origin
from shapely.geometry import box

from floodtrace_pipeline.gapfill import COLUMNS, FIRST_ID, sample_presence, select_missing

CRS = "EPSG:32651"


def _candidates(shapes):
    return gpd.GeoDataFrame({"gers_id": [f"id-{i}" for i in range(len(shapes))], "source": "Test"}, geometry=shapes, crs=CRS)


def _known(*shapes):
    return gpd.GeoDataFrame({"osm_id": range(len(shapes))}, geometry=list(shapes), crs=CRS)


def test_select_missing_drops_unconfirmed_sea_and_mapped_footprints():
    shapes = [box(0, 0, 10, 10), box(20, 0, 30, 10), box(40, 0, 50, 10), box(60, 0, 70, 10)]
    out = select_missing(_candidates(shapes), _known(box(58, 0, 65, 10)), np.array([0.5, 0.1, 0.9, 0.9]),
                         np.array([4.26, 4.0, 4.0, 4.0]), np.array([True, True, False, True]), min_presence=0.2)
    assert list(out["gers_id"]) == ["id-0"]
    assert list(out.columns) == COLUMNS
    assert out["height_m"].iloc[0] == 4.3


def test_select_missing_gives_stable_32_bit_ids_and_a_minimum_height():
    shapes = [box(0, 0, 10, 10), box(20, 0, 30, 10)]
    frame = _candidates(shapes).iloc[::-1]
    out = select_missing(frame, _known(box(500, 0, 510, 10)), np.ones(2), np.array([1.0, 9.0]), np.ones(2, dtype=bool), 0.2)
    assert list(out["gers_id"]) == ["id-0", "id-1"]
    assert list(out["osm_id"]) == [FIRST_ID, FIRST_ID + 1]
    assert out["osm_id"].max() < 2**32
    assert list(out["height_m"]) == [9.0, 3.0]


def test_sample_presence_reads_presence_and_weighted_height(tmp_path):
    bands = np.zeros((3, 200, 200), dtype=np.float32)
    bands[1, 20:40, 20:40] = 6.0
    bands[2, 20:40, 20:40] = 0.8
    bands[:, 100:120, 100:120] = -99.0
    path = tmp_path / "tile.tif"
    with rasterio.open(path, "w", driver="GTiff", width=200, height=200, count=3, dtype="float32", crs=CRS,
                       transform=from_origin(1000, 2000, 0.5, 0.5)) as raster:
        raster.write(bands)
    building, empty, missing, outside = box(1011, 1981, 1019, 1989), box(1030, 1981, 1038, 1989), box(1051, 1941, 1059, 1949), box(0, 0, 10, 10)
    presence, height = sample_presence(np.array([building, empty, missing, outside]), [path])
    np.testing.assert_allclose(presence, [0.8, 0, 0, 0], atol=1e-6)
    np.testing.assert_allclose(height[0], 6.0, atol=1e-5)
