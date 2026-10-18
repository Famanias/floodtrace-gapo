from __future__ import annotations

import json
import math
from pathlib import Path

import geopandas as gpd
import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.transform import xy
from shapely.geometry import LineString, MultiLineString, Point
from shapely import line_merge
from shapely.ops import unary_union

from .config import load_config, repo_path
from .drainage import D8_OFFSETS, upstream_mask
from .grid import make_grid

CN_BY_CLASS = {
    10: 70,
    20: 74,
    30: 79,
    40: 81,
    50: 92,
    60: 86,
    80: 98,
    90: 85,
    95: 80,
    100: 70,
}
_DEFAULT_CN = 79


def snap_pour_point(
    endpoints_rc: list[tuple[int, int]],
    streams: np.ndarray,
    accum: np.ndarray,
    radius_cells: int,
) -> tuple[int, int]:
    """Return the stream cell with greatest accumulation near any endpoint."""
    stream_arr = np.asarray(streams, dtype=bool)
    accum_arr = np.asarray(accum, dtype=float)
    if stream_arr.shape != accum_arr.shape:
        raise ValueError("streams and accum must have the same shape")
    if radius_cells < 0:
        raise ValueError("radius_cells must be non-negative")
    candidates: list[tuple[float, int, int]] = []
    rows, cols = stream_arr.shape
    for r0, c0 in endpoints_rc:
        r_start, r_stop = max(0, int(r0) - radius_cells), min(rows, int(r0) + radius_cells + 1)
        c_start, c_stop = max(0, int(c0) - radius_cells), min(cols, int(c0) + radius_cells + 1)
        if r_start >= r_stop or c_start >= c_stop:
            continue
        for r, c in zip(*np.where(stream_arr[r_start:r_stop, c_start:c_stop])):
            rr, cc = int(r + r_start), int(c + c_start)
            value = float(accum_arr[rr, cc])
            if math.isfinite(value):
                candidates.append((value, rr, cc))
    if not candidates:
        raise ValueError("no stream cell found within endpoint search windows")
    # max() is stable for equal values, retaining row-major endpoint/window order.
    return max(candidates, key=lambda item: item[0])[1:]


def basin_index_raster(
    pointer: np.ndarray,
    pour_points: list[tuple[int, int]],
    sea: np.ndarray,
) -> np.ndarray:
    """Assign each cell to the first pour point reached downstream."""
    p = np.asarray(pointer)
    sea_arr = np.asarray(sea, dtype=bool)
    if p.ndim != 2 or sea_arr.shape != p.shape:
        raise ValueError("pointer and sea must be two-dimensional arrays with matching shapes")
    rows, cols = p.shape
    out = np.full((rows, cols), -1, dtype=np.int8)
    out[sea_arr] = -2
    resolved = sea_arr.copy()
    marked: dict[tuple[int, int], int] = {}
    for index, point in enumerate(pour_points):
        r, c = int(point[0]), int(point[1])
        if 0 <= r < rows and 0 <= c < cols:
            marked.setdefault((r, c), index)

    for start_r, start_c in zip(*np.where(~sea_arr & (out < 0))):
        start = (int(start_r), int(start_c))
        if resolved[start]:
            continue
        path: list[tuple[int, int]] = []
        path_set: set[tuple[int, int]] = set()
        current = start
        terminal: int | None = None
        while True:
            r, c = current
            if sea_arr[r, c]:
                terminal = -1
                break
            if current in marked:
                terminal = marked[current]
                break
            if resolved[r, c]:
                terminal = int(out[r, c])
                break
            if current in path_set:
                terminal = -1
                break
            path.append(current)
            path_set.add(current)
            code = int(p[r, c]) if np.isfinite(p[r, c]) else 0
            offset = D8_OFFSETS.get(code)
            if offset is None:
                terminal = -1
                break
            rr, cc = r + offset[0], c + offset[1]
            if not (0 <= rr < rows and 0 <= cc < cols):
                terminal = -1
                break
            current = (rr, cc)
        if terminal is not None and terminal >= 0:
            for r, c in path:
                out[r, c] = terminal
                resolved[r, c] = True
            # A marked pour point is included in the basin, even if this walk
            # reached it before it was visited by the outer scan.
            if current in marked and not sea_arr[current]:
                out[current] = terminal
                resolved[current] = True
        else:
            for r, c in path:
                out[r, c] = -1
                resolved[r, c] = True
    return out


def contributing_area_km2(accum: np.ndarray, rc: tuple[int, int], cell: float) -> float:
    """Convert a flow accumulation cell count to square kilometres."""
    value = float(np.asarray(accum)[int(rc[0]), int(rc[1])])
    return value * float(cell) ** 2 / 1_000_000.0


def curve_number(landcover: np.ndarray, mask: np.ndarray) -> float:
    """Return the cell-area-weighted SCS curve number for a mask."""
    lc = np.asarray(landcover)
    selected = np.asarray(mask, dtype=bool)
    if lc.shape != selected.shape:
        raise ValueError("landcover and mask must have matching shapes")
    values = lc[selected]
    if values.size == 0:
        return float(_DEFAULT_CN)
    numbers = np.fromiter((CN_BY_CLASS.get(int(value), _DEFAULT_CN) for value in values), dtype=float, count=values.size)
    return float(numbers.mean())


def _read_raster(path: Path) -> tuple[np.ndarray, dict]:
    with rasterio.open(path) as src:
        arr = src.read(1)
        profile = src.profile.copy()
        nodata = src.nodata
    if nodata is not None:
        arr = np.where(arr == nodata, np.nan, arr)
    return arr, profile


def _write_raster(path: Path, arr: np.ndarray, profile: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    out_profile = profile.copy()
    out_profile.update(driver="GTiff", count=1, dtype="int8", nodata=-1, compress="deflate")
    with rasterio.open(path, "w", **out_profile) as dst:
        dst.write(np.asarray(arr, dtype=np.int8), 1)


def _to_grid_rc(lon: float, lat: float, profile: dict, shape: tuple[int, int], *, clip: bool = False) -> tuple[int, int]:
    transformer = Transformer.from_crs("EPSG:4326", profile.get("crs") or "EPSG:32651", always_xy=True)
    east, north = transformer.transform(float(lon), float(lat))
    transform = profile["transform"]
    col = int(math.floor((east - transform.c) / transform.a))
    row = int(math.floor((transform.f - north) / abs(transform.e)))
    if clip:
        row = int(np.clip(row, 0, shape[0] - 1))
        col = int(np.clip(col, 0, shape[1] - 1))
    return row, col


def _line_endpoints(geometry) -> list[tuple[float, float]]:
    if geometry is None or geometry.is_empty:
        return []
    if isinstance(geometry, LineString):
        coords = list(geometry.coords)
        return [tuple(coords[0][:2]), tuple(coords[-1][:2])] if len(coords) >= 2 else []
    if isinstance(geometry, MultiLineString):
        points: list[tuple[float, float]] = []
        for line in geometry.geoms:
            points.extend(_line_endpoints(line))
        return points
    return []


def _merged_waterway_endpoints(waterways: gpd.GeoDataFrame, name: str) -> list[tuple[float, float]]:
    if "name" not in waterways.columns:
        return []
    matches = waterways[waterways["name"].fillna("").astype(str) == str(name)]
    geoms = [geom for geom in matches.geometry if geom is not None and not geom.is_empty]
    if not geoms:
        return []
    merged = line_merge(unary_union(geoms))
    return _line_endpoints(merged)


def _nearest_waterway_name(point_lonlat: list[float], waterways: gpd.GeoDataFrame, crs: str) -> str | None:
    if waterways.empty or "name" not in waterways.columns:
        return None
    named = waterways[waterways["name"].fillna("").astype(str).str.strip() != ""].copy()
    if named.empty:
        return None
    transformer = Transformer.from_crs("EPSG:4326", crs or "EPSG:32651", always_xy=True)
    east, north = transformer.transform(float(point_lonlat[0]), float(point_lonlat[1]))
    point = Point(east, north)
    projected = named.to_crs(crs or "EPSG:32651")
    distances = projected.geometry.distance(point)
    nearest = distances.idxmin()
    distance = float(distances.loc[nearest])
    return str(projected.loc[nearest, "name"]) if distance <= 500.0 else None


def _load_configured_pour_points(cfg: dict, waterways: gpd.GeoDataFrame, streams: np.ndarray, accum: np.ndarray, profile: dict) -> tuple[list[dict], list[tuple[int, int]]]:
    basins_cfg = list(cfg.get("basins", []))[:4]
    if not basins_cfg:
        raise RuntimeError("at least one [[basins]] entry is required")
    shape = streams.shape
    specs: list[dict] = []
    pour_points: list[tuple[int, int]] = []
    used_points: set[tuple[int, int]] = set()
    to_ll = Transformer.from_crs(profile.get("crs") or "EPSG:32651", "EPSG:4326", always_xy=True)
    for index, spec in enumerate(basins_cfg):
        item = dict(spec)
        if "outlet_lonlat" in item:
            lonlat = [float(item["outlet_lonlat"][0]), float(item["outlet_lonlat"][1])]
            configured_point = _to_grid_rc(lonlat[0], lonlat[1], profile, shape, clip=True)
            try:
                # Explicit outlets are anchors, not arbitrary cells: snap to
                # the nearest high-accumulation stream cell so every named
                # basin has a real drainage pour point.
                point = snap_pour_point([configured_point], streams, accum, radius_cells=5)
            except ValueError as error:
                raise RuntimeError(f"configured outlet for {item.get('id', index)!r} is not near a stream") from error
        else:
            waterway_name = item.get("waterway_name")
            endpoints = _merged_waterway_endpoints(waterways, str(waterway_name))
            endpoint_rc = [_to_grid_rc(lon, lat, profile, shape) for lon, lat in endpoints]
            if not endpoint_rc:
                raise RuntimeError(f"no OSM geometry found for waterway {waterway_name!r}")
            point = snap_pour_point(endpoint_rc, streams, accum, radius_cells=5)
        if point in used_points:
            raise RuntimeError(f"basin {item.get('id', index)!r} resolves to duplicate pour point {point}")
        used_points.add(point)
        x, y = xy(profile["transform"], point[0], point[1], offset="center")
        lon, lat = to_ll.transform(x, y)
        lonlat = [round(float(lon), 6), round(float(lat), 6)]
        item["index"] = index
        item["outlet_rc"] = point
        item["outlet_lonlat_resolved"] = lonlat
        specs.append(item)
        pour_points.append(point)
    return specs, pour_points


def basins(cfg: dict | None = None) -> None:
    cfg = cfg or load_config()
    grid = make_grid(cfg["area"])
    work = repo_path(cfg["paths"]["work"])
    public = repo_path(cfg["paths"]["public_data"])
    reports = repo_path(cfg["paths"]["reports"])
    drainage_dir = work / "drainage"
    pointer, profile = _read_raster(drainage_dir / "pointer.tif")
    accum, _ = _read_raster(drainage_dir / "accum.tif")
    streams, _ = _read_raster(drainage_dir / "streams.tif")
    pointer = np.nan_to_num(pointer, nan=0).astype(np.uint8)
    accum = np.nan_to_num(accum, nan=0.0).astype(float)
    streams = np.nan_to_num(streams, nan=0).astype(bool)
    shape = pointer.shape
    sea = np.fromfile(public / "terrain" / "sea.u8", dtype=np.uint8).reshape(shape).astype(bool)
    landcover = np.fromfile(public / "terrain" / "landcover.u8", dtype=np.uint8).reshape(shape)
    waterways_path = work / "osm" / "waterways.gpkg"
    waterways = gpd.read_file(waterways_path) if waterways_path.is_file() else gpd.GeoDataFrame(columns=["name", "geometry"], geometry="geometry", crs="EPSG:4326")
    specs, pour_points = _load_configured_pour_points(cfg, waterways, streams, accum, profile)
    index_raster = basin_index_raster(pointer, pour_points, sea)

    basins_json: list[dict] = []
    for spec, point in zip(specs, pour_points):
        index = int(spec["index"])
        upstream = upstream_mask(pointer, point)
        upstream_land = upstream & ~sea
        region_cells = int(np.count_nonzero(index_raster == index))
        if not np.any(upstream_land) or region_cells <= 0:
            raise RuntimeError(
                f"basin {spec.get('id', index)!r} has no non-sea cells "
                f"(pour point {point}, raster cells {region_cells})"
            )
        area = contributing_area_km2(accum, point, grid.cell)
        cn = curve_number(landcover, upstream_land)
        touches_edge = bool(upstream_land[0].any() or upstream_land[-1].any() or upstream_land[:, 0].any() or upstream_land[:, -1].any())
        basins_json.append({
            "index": index,
            "id": str(spec["id"]),
            "name": str(spec["name"]),
            "outletLngLat": spec["outlet_lonlat_resolved"],
            "areaKm2": round(float(area), 4),
            "curveNumber": round(float(cn), 2),
            "touchesEdge": touches_edge,
        })
        print(f"{spec['id']}: area {area:.4f} km2, CN {cn:.2f}, touchesEdge={touches_edge}")

    _write_raster(work / "hydro" / "basin.tif", index_raster, profile)
    hydro_public = public / "hydro"
    hydro_public.mkdir(parents=True, exist_ok=True)
    (hydro_public / "basins.json").write_text(json.dumps(basins_json, indent=2) + "\n", encoding="utf-8")

    outlet_path = reports / "outlets.json"
    if outlet_path.is_file():
        try:
            outlet_rows = json.loads(outlet_path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            outlet_rows = []
        for row in outlet_rows:
            point = row.get("lngLat")
            row["name"] = _nearest_waterway_name(point, waterways, profile.get("crs") or grid.crs) if isinstance(point, list) and len(point) >= 2 else None
        outlet_path.write_text(json.dumps(outlet_rows, indent=2) + "\n", encoding="utf-8")


run_basins = basins


