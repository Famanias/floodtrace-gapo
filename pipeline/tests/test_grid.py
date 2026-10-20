from floodtrace_pipeline.config import load_config
from floodtrace_pipeline.grid import Grid, make_grid, lonlat_to_utm, utm_to_lonlat, write_grid_json
import json

def study_grid() -> Grid:
    return make_grid(load_config()["area"])

def test_grid_matches_study_area():
    g = study_grid()
    assert (g.west, g.north, g.cell, g.width, g.height) == (200670.0, 1654680.0, 30.0, 584, 746)

def test_origin_utm():
    e, n = lonlat_to_utm(120.2865, 14.8386)
    assert abs(e - 207965.31938) < 1e-3 and abs(n - 1642246.51774) < 1e-3

def test_scene_frame_axes():
    g = study_grid()
    assert g.to_scene(g.origin_e, g.origin_n) == (0.0, 0.0)
    assert g.to_scene(g.origin_e + 500.0, g.origin_n + 1000.0) == (500.0, -1000.0)

def test_cell_center_convention():
    g = study_grid()
    assert g.cell_center(0, 0) == (g.west + 15.0, g.north - 15.0)

def test_refined_grid_keeps_edges():
    r = study_grid().refined(3)
    assert (r.cell, r.width, r.height, r.west, r.north) == (10.0, 1752, 2238, 200670.0, 1654680.0)

def test_lonlat_roundtrip():
    lon, lat = utm_to_lonlat(*lonlat_to_utm(120.30, 14.85))
    assert abs(lon - 120.30) < 1e-9 and abs(lat - 14.85) < 1e-9

def test_grid_json_keys(tmp_path):
    write_grid_json(study_grid(), tmp_path / "grid.json")
    data = json.loads((tmp_path / "grid.json").read_text())
    assert set(data) == {"crs", "cellSize", "width", "height", "west", "north", "originE", "originN", "originLonLat", "boundsLonLat"}
    assert data["originLonLat"] == [120.2865, 14.8386]

