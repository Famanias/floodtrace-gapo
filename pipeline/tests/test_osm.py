import json
import math
from pathlib import Path
import geopandas as gpd
from shapely.geometry import Point, Polygon, LineString
from floodtrace_pipeline.osm import normalize_buildings, normalize_roads, normalize_places, write_geojson

def test_normalize_buildings_parses_levels_and_height():
    gdf = gpd.GeoDataFrame({"building":["yes","yes","yes"],"building:levels":["3","abc","2"],"height":["12 m",None,"bad"]}, geometry=[Polygon([(0,0),(1,0),(1,1),(0,1)]), Polygon([(1,0),(2,0),(2,1),(1,1)]), Point(0,0)], crs="EPSG:4326")
    out = normalize_buildings(gdf)
    assert list(out.levels[:2]) == [3.0, math.nan] or (out.levels.iloc[0] == 3 and math.isnan(out.levels.iloc[1]))
    assert out.height_m.iloc[0] == 12.0 and len(out) == 2

def test_normalize_roads_classes():
    gdf = gpd.GeoDataFrame({"highway":["primary","tertiary","service","footway"]}, geometry=[LineString([(0,0),(1,0)])]*4, crs="EPSG:4326")
    out = normalize_roads(gdf)
    assert list(out.road_class) == ["major","minor","local"]

def test_normalize_places_uses_representative_points():
    gdf = gpd.GeoDataFrame({"place":["town",None],"natural":[None,"peak"],"name":["A","B"],"ele":[None,"123 m"]}, geometry=[Polygon([(0,0),(2,0),(2,2),(0,2)]), Point(3,3)], crs="EPSG:4326")
    out = normalize_places(gdf)
    assert out.geometry.iloc[0].geom_type == "Point" and out.kind.iloc[1] == "peak" and out.ele.iloc[1] == 123

def test_write_geojson_rounds_to_6_decimals(tmp_path):
    gdf = gpd.GeoDataFrame({"name":["x"]}, geometry=[Point(1.123456789,2.987654321)], crs="EPSG:4326")
    path = tmp_path / "x.geojson"; write_geojson(gdf, path)
    data = json.loads(path.read_text()); assert data["features"][0]["geometry"]["coordinates"] == [1.123457,2.987654]


def test_normalize_places_handles_pandas_na_tags():
    import pandas as pd
    gdf = gpd.GeoDataFrame({'place': [pd.NA], 'natural': ['peak'], 'name': [pd.NA], 'ele': [pd.NA]}, geometry=[Point(3, 3)], crs='EPSG:4326')
    out = normalize_places(gdf)
    assert len(out) == 1 and out.kind.iloc[0] == 'peak' and out.name.iloc[0] == ''

