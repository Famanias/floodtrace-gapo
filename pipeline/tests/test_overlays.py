import geopandas as gpd
import numpy as np
from shapely.geometry import LineString, Point, Polygon

from floodtrace_pipeline.grid import Grid
from floodtrace_pipeline.barangays import find_field, rasterize_barangays, select_olongapo
from floodtrace_pipeline.hazard import hazard_masks
from floodtrace_pipeline.labels import build_labels


def test_find_field_matches_both_naming_styles():
    assert find_field(["ADM3_EN", "ADM4_EN", "ADM4_PCODE"], r"adm3.*") == "ADM3_EN"
    assert find_field(["adm3_name", "adm4_name", "adm4_pcode"], r"adm3.*") == "adm3_name"


def test_select_olongapo_filters_by_city():
    frame = gpd.GeoDataFrame(
        {"ADM3_EN": ["Olongapo", "Subic"], "ADM4_EN": ["A", "B"], "ADM4_PCODE": ["1", "2"]},
        geometry=[Point(0, 0), Point(1, 1)],
        crs="EPSG:4326",
    )
    out = select_olongapo(frame)
    assert out["name"].tolist() == ["A"]
    assert out["pcode"].tolist() == ["1"]


def test_rasterize_barangays_indexes_by_sorted_name():
    grid = Grid("EPSG:32651", 0, 20, 10, 2, 2, 0, 0)
    frame = gpd.GeoDataFrame(
        {"name": ["B", "A"], "pcode": ["b", "a"]},
        geometry=[Polygon([(0, 0), (10, 0), (10, 20), (0, 20)]),
                  Polygon([(10, 0), (20, 0), (20, 20), (10, 20)])],
        crs="EPSG:32651",
    )
    out = rasterize_barangays(frame, grid)
    assert out.tolist() == [[1, 0], [1, 0]]


def test_hazard_masks_are_nested():
    hand = np.array([[0.5, 2.0, 3.0, 4.0]])
    basin = np.array([[0, 0, -1, -2]])
    masks = hazard_masks(hand, basin)
    assert np.all(masks["5-year"] <= masks["25-year"])
    assert np.all(masks["25-year"] <= masks["100-year"])
    assert not masks["100-year"][0, 2]
    assert not masks["100-year"][0, 3]


def test_labels_priorities_and_anchors():
    basins = [{"id": "test", "name": "Test River", "waterwayName": "Test River"}]
    waterways = gpd.GeoDataFrame(
        {"name": ["Test River"]},
        geometry=[LineString([(0, 0), (10, 0)])],
        crs="EPSG:4326",
    )
    barangays = gpd.GeoDataFrame(
        {"name": ["Alpha"]},
        geometry=[Polygon([(0, 0), (2, 0), (2, 2), (0, 2)])],
        crs="EPSG:4326",
    )
    places = gpd.GeoDataFrame(
        {"name": ["alpha", "Hill"], "kind": ["quarter", "suburb"], "ele": [None, None]},
        geometry=[Point(1, 1), Point(4, 4)],
        crs="EPSG:4326",
    )
    labels = build_labels(basins, waterways, barangays, places)
    assert any(item["kind"] == "river" and item["priority"] == 3 for item in labels)
    barangay = next(item for item in labels if item["kind"] == "barangay")
    assert Polygon([(0, 0), (2, 0), (2, 2), (0, 2)]).contains(Point(*barangay["lngLat"]))
    assert not any(item["name"].casefold() == "alpha" and item["kind"] == "place" for item in labels)
