from __future__ import annotations

import json
import math
import os
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.transform import xy
from scipy.ndimage import distance_transform_edt

from .config import load_config, repo_path
from .grid import make_grid


D8_OFFSETS: dict[int, tuple[int, int]] = {
    1: (-1, 1), 2: (0, 1), 4: (1, 1), 8: (1, 0),
    16: (1, -1), 32: (0, -1), 64: (-1, -1), 128: (-1, 0),
}


@dataclass(frozen=True)
class DrainageRasters:
    conditioned: np.ndarray
    pointer: np.ndarray
    accum: np.ndarray
    streams: np.ndarray
    hand: np.ndarray


@dataclass(frozen=True)
class Outlet:
    row: int
    col: int
    area_km2: float


def _whitebox_tools():
    import importlib.util

    exe_name = "whitebox_tools.exe" if os.name == "nt" else "whitebox_tools"
    spec = importlib.util.find_spec("whitebox")
    if spec is None or not spec.submodule_search_locations:
        raise ImportError("whitebox package is not installed")
    package_dir = Path(next(iter(spec.submodule_search_locations))).resolve()
    candidates = [package_dir / "WBT", package_dir / "WhiteboxTools_win_amd64" / "WBT", package_dir]
    wbt_dir = next((candidate for candidate in candidates if (candidate / exe_name).is_file()), None)
    if wbt_dir is None:
        raise FileNotFoundError("no local WhiteboxTools executable")
    # Set this before constructing WhiteboxTools: its constructor otherwise
    # downloads the binary and example data as a side effect.
    os.environ["WBT_PATH"] = str(wbt_dir)
    import whitebox

    wbt = whitebox.WhiteboxTools()
    wbt.set_whitebox_dir(str(wbt_dir))
    if not (Path(wbt.exe_path) / wbt.exe_name).exists():
        raise FileNotFoundError(f"WhiteboxTools executable not found: {wbt.exe_path}")
    if wbt.set_verbose_mode(False) not in (None, 0):
        raise OSError("WhiteboxTools executable could not be started")
    return wbt


def _read_array(path: Path) -> tuple[np.ndarray, dict]:
    with rasterio.open(path) as src:
        arr = src.read(1)
        profile = src.profile.copy()
        nodata = src.nodata
    if nodata is not None:
        arr = np.where(arr == nodata, np.nan, arr)
    return arr, profile


def _write_raster(path: Path, arr: np.ndarray, profile: dict, *, dtype: str, nodata: float | int | None) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    p = profile.copy()
    p.update(driver="GTiff", count=1, dtype=dtype, nodata=nodata, compress="deflate")
    with rasterio.open(path, "w", **p) as dst:
        dst.write(np.asarray(arr, dtype=dtype), 1)


def _normalise_hand(hand: np.ndarray, conditioned: np.ndarray) -> np.ndarray:
    """Make HAND safe for consumers: sea is zero, undrained land is 999 m."""
    out = np.asarray(hand, dtype=np.float32).copy()
    land = np.isfinite(conditioned)
    out[~land] = 0.0
    out[land & ~np.isfinite(out)] = 999.0
    return out


def _fallback_route(height: np.ndarray, threshold: int) -> DrainageRasters:
    h = np.asarray(height, dtype=np.float32)
    valid = np.isfinite(h)
    pointer = np.zeros(h.shape, dtype=np.uint8)
    rows, cols = h.shape
    for r, c in zip(*np.where(valid)):
        best_code, best_slope = 0, 0.0
        for code, (dr, dc) in D8_OFFSETS.items():
            rr, cc = r + dr, c + dc
            if 0 <= rr < rows and 0 <= cc < cols and valid[rr, cc]:
                slope = (float(h[r, c]) - float(h[rr, cc])) / math.hypot(dr, dc)
                if slope > best_slope:
                    best_slope, best_code = slope, code
        pointer[r, c] = best_code
    indegree = np.zeros(h.shape, dtype=np.int32)
    for r, c in zip(*np.where(pointer != 0)):
        dr, dc = D8_OFFSETS[int(pointer[r, c])]
        rr, cc = r + dr, c + dc
        if 0 <= rr < rows and 0 <= cc < cols:
            indegree[rr, cc] += 1
    accum = np.where(valid, 1.0, np.nan).astype(np.float32)
    queue = [(int(r), int(c)) for r, c in zip(*np.where(valid & (indegree == 0)))]
    for r, c in queue:
        code = int(pointer[r, c])
        if not code:
            continue
        dr, dc = D8_OFFSETS[code]
        rr, cc = r + dr, c + dc
        if 0 <= rr < rows and 0 <= cc < cols and valid[rr, cc]:
            accum[rr, cc] += accum[r, c]
            indegree[rr, cc] -= 1
            if indegree[rr, cc] == 0:
                queue.append((rr, cc))
    streams = valid & (accum >= threshold)
    hand = np.full(h.shape, np.nan, dtype=np.float32)
    if streams.any():
        _, indices = distance_transform_edt(~streams, return_indices=True)
        sr, sc = indices
        hand[valid] = h[valid] - h[sr[valid], sc[valid]]
        hand[streams] = 0.0
    return DrainageRasters(h, pointer, accum, streams, hand)


def condition_and_route(height_tif: Path, work_dir: Path, stream_threshold_cells: int, breach_dist_cells: int) -> DrainageRasters:
    """Run Whitebox DEM conditioning, D8 routing, stream extraction and HAND."""
    height_tif, work_dir = Path(height_tif).resolve(), Path(work_dir).resolve()
    out_dir = work_dir / "drainage"
    out_dir.mkdir(parents=True, exist_ok=True)
    paths = {name: out_dir / f"{name}.tif" for name in ("conditioned", "pointer", "accum", "streams", "hand")}
    # Do not allow a successful status from a mocked or interrupted tool call
    # to make us read an output left by an earlier run.
    for path in paths.values():
        path.unlink(missing_ok=True)
    try:
        wbt = _whitebox_tools()
    except (ImportError, OSError, FileNotFoundError):
        height, _ = _read_array(height_tif)
        result = _fallback_route(height, int(stream_threshold_cells))
        result = DrainageRasters(result.conditioned, result.pointer, result.accum, result.streams, _normalise_hand(result.hand, result.conditioned))
        with rasterio.open(height_tif) as src:
            profile = src.profile.copy()
        _write_raster(paths["conditioned"], result.conditioned, profile, dtype="float32", nodata=-9999.0)
        _write_raster(paths["pointer"], result.pointer, profile, dtype="uint8", nodata=0)
        _write_raster(paths["accum"], np.nan_to_num(result.accum, nan=-9999.0), profile, dtype="float32", nodata=-9999.0)
        _write_raster(paths["streams"], result.streams.astype(np.uint8), profile, dtype="uint8", nodata=0)
        _write_raster(paths["hand"], result.hand, profile, dtype="float32", nodata=-9999.0)
        return result
    statuses = (
        wbt.breach_depressions_least_cost(str(height_tif), str(paths["conditioned"]), dist=int(breach_dist_cells), fill=True),
        wbt.d8_pointer(str(paths["conditioned"]), str(paths["pointer"]), esri_pntr=False),
        wbt.d8_flow_accumulation(str(paths["pointer"]), str(paths["accum"]), out_type="cells", pntr=True),
        wbt.extract_streams(str(paths["accum"]), str(paths["streams"]), threshold=int(stream_threshold_cells)),
        wbt.elevation_above_stream(str(paths["conditioned"]), str(paths["streams"]), str(paths["hand"])),
    )
    if any(status not in (None, 0) for status in statuses):
        raise RuntimeError(f"WhiteboxTools drainage operation failed: statuses={statuses}")
    missing = [str(path) for path in paths.values() if not path.is_file()]
    if missing:
        raise RuntimeError(f"WhiteboxTools drainage outputs missing: {missing}")
    conditioned, _ = _read_array(paths["conditioned"])
    pointer, _ = _read_array(paths["pointer"])
    accum, _ = _read_array(paths["accum"])
    streams, _ = _read_array(paths["streams"])
    hand, _ = _read_array(paths["hand"])
    pointer = np.nan_to_num(pointer, nan=0).astype(np.uint8)
    streams = np.nan_to_num(streams, nan=0).astype(bool)
    hand = _normalise_hand(hand, conditioned)
    return DrainageRasters(conditioned.astype(np.float32), pointer, accum.astype(np.float32), streams, hand)


def flow_direction_angle(pointer: np.ndarray) -> np.ndarray:
    p = np.asarray(pointer)
    out = np.zeros(p.shape, dtype=np.float32)
    for code, (dr, dc) in D8_OFFSETS.items():
        out[p == code] = math.atan2(-dr, dc)
    return out


def upstream_mask(pointer: np.ndarray, outlet: tuple[int, int]) -> np.ndarray:
    p = np.asarray(pointer)
    rows, cols = p.shape
    out = np.zeros(p.shape, dtype=bool)
    reverse: list[list[list[tuple[int, int]]]] = [[[] for _ in range(cols)] for _ in range(rows)]
    for r, c in zip(*np.where(p != 0)):
        off = D8_OFFSETS.get(int(p[r, c]))
        if off is None:
            continue
        rr, cc = r + off[0], c + off[1]
        if 0 <= rr < rows and 0 <= cc < cols:
            reverse[rr][cc].append((int(r), int(c)))
    r0, c0 = outlet
    if not (0 <= r0 < rows and 0 <= c0 < cols):
        return out
    stack = [(r0, c0)]
    out[r0, c0] = True
    while stack:
        r, c = stack.pop()
        for rr, cc in reverse[r][c]:
            if not out[rr, cc]:
                out[rr, cc] = True
                stack.append((rr, cc))
    return out


def coastal_outlets(pointer: np.ndarray, accum: np.ndarray, streams: np.ndarray, sea: np.ndarray, cell: float, top_n: int) -> list[Outlet]:
    p, a, s, water = np.asarray(pointer), np.asarray(accum, dtype=float), np.asarray(streams, dtype=bool), np.asarray(sea, dtype=bool)
    rows, cols = p.shape
    found: list[Outlet] = []
    for r, c in zip(*np.where(s)):
        code = int(p[r, c])
        coastal = code == 0
        if code:
            off = D8_OFFSETS.get(code)
            if off is None:
                coastal = True
            else:
                rr, cc = r + off[0], c + off[1]
                coastal = not (0 <= rr < rows and 0 <= cc < cols) or bool(water[rr, cc])
        if coastal:
            found.append(Outlet(int(r), int(c), float(a[r, c]) * float(cell) ** 2 / 1_000_000.0))
    found.sort(key=lambda x: (-x.area_km2, x.row, x.col))
    return found[:max(0, int(top_n))]


def tidal_weight(sea: np.ndarray, height: np.ndarray, cell: float, reach_m: float, max_elev_m: float) -> np.ndarray:
    sea_arr, h = np.asarray(sea, dtype=bool), np.asarray(height, dtype=float)
    out = np.zeros(sea_arr.shape, dtype=np.float32)
    out[sea_arr] = 1.0
    if reach_m <= 0 or not sea_arr.any():
        return out
    d = distance_transform_edt(~sea_arr, sampling=float(cell))
    eligible = (~sea_arr) & np.isfinite(h) & (h <= float(max_elev_m))
    out[eligible] = np.clip(1.0 - d[eligible] / float(reach_m), 0.0, 1.0).astype(np.float32)
    return out


def _local_stream_geojson(streams: np.ndarray, accum: np.ndarray, pointer: np.ndarray, profile: dict, output: Path) -> None:
    """Write directed raster-cell stream segments without external tools."""
    transform = profile["transform"]
    cell = abs(float(transform.a))
    to_ll = Transformer.from_crs(profile.get("crs") or "EPSG:32651", "EPSG:4326", always_xy=True)
    rows, cols = streams.shape
    features = []
    for r, c in zip(*np.where(streams)):
        x0, y0 = xy(transform, int(r), int(c), offset="center")
        code = int(pointer[r, c])
        off = D8_OFFSETS.get(code)
        if off is not None and 0 <= r + off[0] < rows and 0 <= c + off[1] < cols:
            x1, y1 = xy(transform, r + off[0], c + off[1], offset="center")
        elif off is not None:
            x1, y1 = x0 + off[1] * cell * 0.5, y0 + off[0] * cell * 0.5
        else:
            x1, y1 = x0 + cell * 0.5, y0
        lon0, lat0 = to_ll.transform(x0, y0)
        lon1, lat1 = to_ll.transform(x1, y1)
        features.append({"type": "Feature", "properties": {"accumKm2": float(accum[r, c]) * cell * cell / 1_000_000.0}, "geometry": {"type": "LineString", "coordinates": [[round(float(lon0), 6), round(float(lat0), 6)], [round(float(lon1), 6), round(float(lat1), 6)]]}})
    output.write_text(json.dumps({"type": "FeatureCollection", "features": features}, separators=(",", ":")) + "\n", encoding="utf-8")


def _stream_geojson(streams: np.ndarray, accum: np.ndarray, pointer: np.ndarray, profile: dict, output: Path, streams_path: Path | None = None, pointer_path: Path | None = None) -> None:
    """Vectorize streams with Whitebox, then publish rounded lon/lat GeoJSON.

    The directed raster-cell writer is used only when the local WBT executable
    is unavailable; vectorization failures from an available WBT are surfaced.
    """
    output.parent.mkdir(parents=True, exist_ok=True)
    transform = profile["transform"]
    cell = abs(float(transform.a))
    if streams_path is not None and pointer_path is not None:
        try:
            import geopandas as gpd
        except ImportError:
            _local_stream_geojson(streams, accum, pointer, profile, output)
            return
        shp = output.with_suffix(".shp")
        try:
            wbt = _whitebox_tools()
        except (ImportError, OSError, FileNotFoundError):
            _local_stream_geojson(streams, accum, pointer, profile, output)
            return
        status = wbt.raster_streams_to_vector(str(streams_path.resolve()), str(pointer_path.resolve()), str(shp.resolve()), esri_pntr=False)
        if status not in (None, 0):
            raise RuntimeError(f"WhiteboxTools stream vectorization failed: status={status}")
        if not shp.is_file():
            raise RuntimeError(f"WhiteboxTools stream vector output missing: {shp}")
        gdf = gpd.read_file(shp)
        if gdf.crs is None:
            gdf = gdf.set_crs(profile.get("crs") or "EPSG:32651")
        gdf = gdf.to_crs("EPSG:4326")
        features = []
        to_utm = Transformer.from_crs("EPSG:4326", profile.get("crs") or "EPSG:32651", always_xy=True)
        for geom in gdf.geometry:
            if geom is None or geom.is_empty or not hasattr(geom, "coords"):
                continue
            point = geom.representative_point()
            e, n = to_utm.transform(point.x, point.y)
            c = int(np.clip((e - transform.c) / transform.a, 0, streams.shape[1] - 1))
            r = int(np.clip((transform.f - n) / abs(transform.e), 0, streams.shape[0] - 1))
            coords = [[round(float(x), 6), round(float(y), 6)] for x, y in geom.coords]
            features.append({"type": "Feature", "properties": {"accumKm2": float(accum[r, c]) * cell * cell / 1_000_000.0}, "geometry": {"type": "LineString", "coordinates": coords}})
        output.write_text(json.dumps({"type": "FeatureCollection", "features": features}, separators=(",", ":")) + "\n", encoding="utf-8")
        return
    _local_stream_geojson(streams, accum, pointer, profile, output)


def drainage(cfg: dict | None = None) -> None:
    cfg = cfg or load_config()
    work, public, reports = (repo_path(cfg["paths"][key]) for key in ("work", "public_data", "reports"))
    height_tif = work / "terrain" / "height.tif"
    with rasterio.open(height_tif) as src:
        profile = src.profile.copy()
        height = src.read(1).astype(np.float32)
        if src.nodata is not None:
            height = np.where(height == src.nodata, np.nan, height)
    grid = make_grid(cfg["area"])
    sea = np.fromfile(public / "terrain" / "sea.u8", dtype=np.uint8).reshape((grid.height, grid.width)).astype(bool)
    dcfg = cfg["drainage"]
    threshold = int(round(float(dcfg["stream_threshold_km2"]) * 1_000_000 / grid.cell**2))
    result = condition_and_route(height_tif, work, threshold, int(dcfg["breach_max_dist_cells"]))
    out_dir = work / "drainage"
    _write_raster(out_dir / "conditioned.tif", np.nan_to_num(result.conditioned, nan=-9999), profile, dtype="float32", nodata=-9999)
    _write_raster(out_dir / "pointer.tif", result.pointer, profile, dtype="uint8", nodata=0)
    _write_raster(out_dir / "accum.tif", np.nan_to_num(result.accum, nan=-9999), profile, dtype="float32", nodata=-9999)
    _write_raster(out_dir / "streams.tif", result.streams.astype(np.uint8), profile, dtype="uint8", nodata=0)
    hand = np.asarray(result.hand, dtype=np.float32).copy()
    hand[sea] = 0.0
    hand[~sea & ~np.isfinite(hand)] = 999.0
    _write_raster(out_dir / "hand.tif", hand, profile, dtype="float32", nodata=-9999)
    _write_raster(out_dir / "flow_angle.tif", flow_direction_angle(result.pointer), profile, dtype="float32", nodata=0)
    _write_raster(out_dir / "tidal_weight.tif", tidal_weight(sea, height, grid.cell, float(dcfg["tidal_reach_m"]), float(dcfg["tidal_max_elev_m"])), profile, dtype="float32", nodata=0)
    _stream_geojson(result.streams, result.accum, result.pointer, profile, public / "hydro" / "streams.geojson", out_dir / "streams.tif", out_dir / "pointer.tif")
    outlets = coastal_outlets(result.pointer, result.accum, result.streams, sea, grid.cell, int(dcfg["outlets_report_top_n"]))
    to_ll = Transformer.from_crs(profile.get("crs") or grid.crs, "EPSG:4326", always_xy=True)
    report = []
    for rank, outlet in enumerate(outlets, 1):
        e, n = xy(profile["transform"], outlet.row, outlet.col, offset="center")
        lon, lat = to_ll.transform(e, n)
        report.append({"rank": rank, "lngLat": [round(float(lon), 6), round(float(lat), 6)], "areaKm2": outlet.area_km2, "row": outlet.row, "col": outlet.col})
    reports.mkdir(parents=True, exist_ok=True)
    (reports / "outlets.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"stream cells: {int(result.streams.sum())}")
    print("outlet areas km2:", [round(x.area_km2, 4) for x in outlets])


run_drainage = drainage


def pointer_from_flow_angle(flow_angle: np.ndarray, sea: np.ndarray) -> np.ndarray:
    """Invert flow_direction_angle on land. Every conditioned land cell drains, so angle 0 means east."""
    angle, water = np.asarray(flow_angle, dtype=float), np.asarray(sea, dtype=bool)
    out = np.zeros(angle.shape, dtype=np.uint8)
    for code, (dr, dc) in D8_OFFSETS.items():
        out[np.isclose(angle, math.atan2(-dr, dc), atol=1e-4) & ~water] = code
    return out


def accumulate(pointer: np.ndarray, sea: np.ndarray) -> np.ndarray:
    """Count the land cells that drain through each land cell, itself included."""
    p, water = np.asarray(pointer), np.asarray(sea, dtype=bool)
    rows, cols = p.shape
    receiver = np.full(p.size, -1, dtype=np.int64)
    r, c = np.indices(p.shape)
    for code, (dr, dc) in D8_OFFSETS.items():
        rr, cc = r + dr, c + dc
        ok = (p == code) & ~water & (rr >= 0) & (rr < rows) & (cc >= 0) & (cc < cols)
        ok[ok] = ~water[rr[ok], cc[ok]]
        receiver[ok.ravel()] = (rr[ok] * cols + cc[ok])
    indegree = np.bincount(receiver[receiver >= 0], minlength=p.size)
    accum = (~water).astype(np.float64).ravel()
    queue = list(np.flatnonzero((indegree == 0) & (accum > 0)))
    for cell in queue:
        target = receiver[cell]
        if target >= 0:
            accum[target] += accum[cell]
            indegree[target] -= 1
            if indegree[target] == 0:
                queue.append(int(target))
    return accum.reshape(p.shape)


def restore_drainage(cfg: dict | None = None) -> None:
    """Rebuild the working drainage rasters from the published hydro.f32.

    This lets the basins stage run again, for example after an outlet moves, without WhiteboxTools
    and without changing the published drainage.
    """
    cfg = cfg or load_config()
    work, public = (repo_path(cfg["paths"][key]) for key in ("work", "public_data"))
    grid = make_grid(cfg["area"])
    shape = (grid.height, grid.width)
    packed = np.fromfile(public / "hydro" / "hydro.f32", dtype="<f4").reshape((*shape, 4))
    sea = np.fromfile(public / "terrain" / "sea.u8", dtype=np.uint8).reshape(shape).astype(bool)
    pointer = pointer_from_flow_angle(packed[..., 3], sea)
    accum = accumulate(pointer, sea)
    threshold = int(round(float(cfg["drainage"]["stream_threshold_km2"]) * 1_000_000 / grid.cell**2))
    streams = (accum >= threshold) & ~sea
    profile = {"width": grid.width, "height": grid.height, "crs": grid.crs, "transform": grid.transform()}
    out_dir = work / "drainage"
    _write_raster(out_dir / "pointer.tif", pointer, profile, dtype="uint8", nodata=0)
    _write_raster(out_dir / "accum.tif", np.where(sea, -9999, accum), profile, dtype="float32", nodata=-9999)
    _write_raster(out_dir / "streams.tif", streams.astype(np.uint8), profile, dtype="uint8", nodata=0)
    _write_raster(out_dir / "hand.tif", packed[..., 0], profile, dtype="float32", nodata=-9999)
    _write_raster(out_dir / "tidal_weight.tif", packed[..., 2], profile, dtype="float32", nodata=None)
    _write_raster(out_dir / "flow_angle.tif", packed[..., 3], profile, dtype="float32", nodata=None)
    print(f"stream cells: {int(streams.sum())}")
