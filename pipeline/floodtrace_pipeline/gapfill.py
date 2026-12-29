"""Find buildings that OpenStreetMap is missing.

Candidates are the machine-detected footprints (Google Open Buildings and Microsoft) that Overture Maps
has already matched against OpenStreetMap. A candidate is kept only when Google's separate 2023
building-presence raster also sees a building there. The same raster gives its height.
"""
from __future__ import annotations

import json
import os
from collections import defaultdict
from pathlib import Path

import geopandas as gpd
import numpy as np
import rasterio
import shapely
from rasterio.features import rasterize
from rasterio.windows import Window, from_bounds

from .buildings import _coverage, _grid_from_json
from .config import load_config, repo_path
from .fetch import fetch_cached
from .grid import Grid

_BUCKET = "https://storage.googleapis.com/open-buildings-temporal-data/v1"
_OVERTURE_BUCKET = "overturemaps-us-west-2"
_BLOCK_M = 1000.0
# OpenStreetMap way ids are about 1.6 billion in 2026, so ids from here up cannot collide with them.
FIRST_ID = 3_000_000_000
COLUMNS = ["geometry", "osm_id", "kind", "levels", "height_m", "source", "gers_id", "presence"]


def _overture_filesystem():
    from pyarrow import fs

    options: dict = {"anonymous": True, "region": "us-west-2"}
    proxy = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
    if proxy:
        options["proxy_options"] = proxy
    bundle = os.environ.get("SSL_CERT_FILE") or os.environ.get("REQUESTS_CA_BUNDLE")
    if bundle:
        options["tls_ca_file_path"] = bundle
    return fs.S3FileSystem(**options)


def fetch_candidates(release: str, bbox: tuple[float, float, float, float], cache: Path) -> gpd.GeoDataFrame:
    """Download the footprints in *bbox* that did not come from OpenStreetMap (EPSG:4326)."""
    if cache.is_file():
        return gpd.read_file(cache)
    from concurrent.futures import ThreadPoolExecutor

    import pyarrow.parquet as pq
    from pyarrow import fs

    west, south, east, north = bbox
    s3 = _overture_filesystem()
    prefix = f"{_OVERTURE_BUCKET}/release/{release}/theme=buildings/type=building"
    paths = [info.path for info in s3.get_file_info(fs.FileSelector(prefix)) if info.path.endswith(".parquet")]

    def read(path: str) -> list[dict]:
        file = pq.ParquetFile(s3.open_input_file(path))
        meta = file.metadata
        column = {meta.schema.column(i).path: i for i in range(meta.num_columns)}
        groups = []
        for index in range(meta.num_row_groups):
            stats = {k: meta.row_group(index).column(column[f"bbox.{k}"]).statistics for k in ("xmin", "xmax", "ymin", "ymax")}
            if (stats["xmin"].min <= east and stats["xmax"].max >= west
                    and stats["ymin"].min <= north and stats["ymax"].max >= south):
                groups.append(index)
        if not groups:
            return []
        rows = []
        for row in file.read_row_groups(groups, columns=["id", "geometry", "sources", "bbox"]).to_pylist():
            box = row["bbox"]
            if box["xmin"] > east or box["xmax"] < west or box["ymin"] > north or box["ymax"] < south:
                continue
            dataset = row["sources"][0]["dataset"]
            if dataset != "OpenStreetMap":
                rows.append({"gers_id": row["id"], "source": dataset, "geometry": shapely.from_wkb(row["geometry"])})
        return rows

    with ThreadPoolExecutor(16) as pool:
        rows = [row for part in pool.map(read, paths) for row in part]
    if not rows:
        raise RuntimeError(f"Overture release {release} has no footprints here; check the release name")
    frame = gpd.GeoDataFrame(rows, geometry="geometry", crs="EPSG:4326").sort_values("gers_id").reset_index(drop=True)
    cache.parent.mkdir(parents=True, exist_ok=True)
    frame.to_file(cache, driver="GPKG", index=False)
    return frame


def fetch_presence_tiles(grid: Grid, manifest_name: str, cache: Path) -> list[Path]:
    """Download the 2023 presence and height rasters that cover the grid (about 860 MB in total)."""
    manifest = json.loads(fetch_cached(f"{_BUCKET}/manifests/{manifest_name}.json", cache / f"{manifest_name}.json").read_text())
    prefix = manifest["uriPrefix"].replace("gs://open-buildings-temporal-data/v1", _BUCKET)
    east = grid.west + grid.width * grid.cell
    south = grid.north - grid.height * grid.cell
    paths = []
    for source in manifest["tilesets"][0]["sources"]:
        affine, size = source["affineTransform"], source["dimensions"]
        left, top = affine["translateX"], affine["translateY"]
        right, bottom = left + size["width"] * affine["scaleX"], top + size["height"] * affine["scaleY"]
        if left < east and right > grid.west and bottom < grid.north and top > south:
            uri = source["uris"][0]
            paths.append(fetch_cached(prefix + uri, cache / uri.rsplit("/", 1)[-1]))
    return paths


def sample_presence(geometries: np.ndarray, rasters: list[Path]) -> tuple[np.ndarray, np.ndarray]:
    """Mean building presence (0 to 1) and presence-weighted height in metres under each footprint."""
    presence = np.zeros(len(geometries))
    height = np.full(len(geometries), np.nan)
    bounds = shapely.bounds(geometries)
    centre_x, centre_y = (bounds[:, 0] + bounds[:, 2]) / 2, (bounds[:, 1] + bounds[:, 3]) / 2
    for path in rasters:
        with rasterio.open(path) as raster:
            extent = raster.bounds
            inside = np.flatnonzero((centre_x >= extent.left) & (centre_x < extent.right)
                                    & (centre_y >= extent.bottom) & (centre_y < extent.top))
            blocks: dict[tuple[int, int], list[int]] = defaultdict(list)
            for index in inside:
                blocks[(int(centre_x[index] // _BLOCK_M), int(centre_y[index] // _BLOCK_M))].append(index)
            for members in blocks.values():
                area = bounds[members]
                window = from_bounds(area[:, 0].min(), area[:, 1].min(), area[:, 2].max(), area[:, 3].max(), raster.transform)
                window = window.round_offsets().round_lengths(op="ceil")
                window = Window(window.col_off, window.row_off, window.width + 1, window.height + 1)
                window = window.intersection(Window(0, 0, raster.width, raster.height))
                heights, seen = np.maximum(raster.read([2, 3], window=window), 0.0)
                labels = rasterize(((geometries[i], n + 1) for n, i in enumerate(members)), heights.shape,
                                   transform=raster.window_transform(window), dtype="int32", all_touched=True).ravel()
                size = len(members) + 1
                cells = np.bincount(labels, minlength=size)[1:]
                total = np.bincount(labels, seen.ravel(), minlength=size)[1:]
                weighted = np.bincount(labels, (heights * seen).ravel(), minlength=size)[1:]
                # Neighbouring tiles overlap slightly, so keep the better-covered reading.
                mean = total / np.maximum(cells, 1)
                chosen = np.asarray(members)
                better = mean > presence[chosen]
                presence[chosen[better]] = mean[better]
                height[chosen[better]] = (weighted / np.maximum(total, 1e-6))[better]
    return presence, height


def select_missing(candidates: gpd.GeoDataFrame, known: gpd.GeoDataFrame, presence: np.ndarray, height: np.ndarray,
                   on_land: np.ndarray, min_presence: float, max_overlap: float = 0.05) -> gpd.GeoDataFrame:
    """Keep candidates that a second model confirms, on land, and not already mapped."""
    shapes = candidates.geometry.values
    mapped = known.geometry.values
    covered = np.zeros(len(shapes))
    pairs = shapely.STRtree(mapped).query(shapes, predicate="intersects")
    np.add.at(covered, pairs[0], shapely.area(shapely.intersection(shapes[pairs[0]], mapped[pairs[1]])))
    keep = (presence >= min_presence) & on_land & (covered <= max_overlap * shapely.area(shapes))
    out = candidates.loc[keep].copy()
    out["presence"] = np.round(presence[keep], 2)
    out["height_m"] = np.round(np.clip(height[keep], 3.0, 120.0), 1)
    out["kind"] = "yes"
    out["levels"] = np.nan
    out = out.sort_values("gers_id").reset_index(drop=True)
    out["osm_id"] = np.arange(FIRST_ID, FIRST_ID + len(out), dtype=np.int64)
    return out[COLUMNS]


def _tile_rows(coverage: dict) -> dict[tuple[int, int], dict]:
    return {(row["tx"], row["tz"]): row for row in coverage["tiles"]}


def gapfill(cfg: dict | None = None) -> None:
    cfg = cfg or load_config()
    area, settings = cfg["area"], cfg["gapfill"]
    cache, work, public = (repo_path(cfg["paths"][key]) for key in ("cache", "work", "public_data"))
    grid = _grid_from_json(public / "grid.json")
    bbox = (area["west"], area["south"], area["east"], area["north"])
    release = settings["overture_release"]
    candidates = fetch_candidates(release, bbox, cache / f"overture-{release}-buildings.gpkg").to_crs(grid.crs)
    known = gpd.read_file(work / "osm" / "buildings.gpkg").to_crs(grid.crs)
    rasters = fetch_presence_tiles(grid, settings["presence_manifest"], cache / "open-buildings-temporal")
    presence, height = sample_presence(candidates.geometry.values, rasters)

    shape = (grid.height, grid.width)
    sea = np.fromfile(public / "terrain" / "sea.u8", dtype=np.uint8).reshape(shape)
    centres = candidates.geometry.centroid
    cols = np.clip(((centres.x - grid.west) / grid.cell).astype(int), 0, grid.width - 1)
    rows = np.clip(((grid.north - centres.y) / grid.cell).astype(int), 0, grid.height - 1)
    found = select_missing(candidates, known, presence, height, sea[rows, cols] == 0, settings["min_presence"])
    found.to_crs("EPSG:4326").to_file(work / "osm" / "buildings_ml.gpkg", driver="GPKG", layer="buildings_ml", index=False)

    landcover = np.fromfile(public / "terrain" / "landcover.u8", dtype=np.uint8).reshape(shape)
    before = _tile_rows(_coverage(landcover, grid, known))
    added = _tile_rows(_coverage(landcover, grid, found))
    counts: dict[tuple[int, int], int] = defaultdict(int)
    kept = found.geometry.centroid
    for x, z in zip(kept.x - grid.origin_e, grid.origin_n - kept.y):
        counts[(int(x // 1000), int(z // 1000))] += 1
    tiles = [{"tx": tx, "tz": tz, "added": counts[(tx, tz)],
              "osmFootprintKm2": before.get((tx, tz), {}).get("footprintKm2", 0.0),
              "addedFootprintKm2": added[(tx, tz)]["footprintKm2"]} for tx, tz in sorted(counts)]
    report = {
        "overtureRelease": release, "minPresence": settings["min_presence"],
        "candidates": len(candidates), "added": len(found),
        "addedBySource": {k: int(v) for k, v in found["source"].value_counts().items()},
        "tiles": tiles,
    }
    (repo_path(cfg["paths"]["reports"]) / "building-gaps.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"gapfill: kept {len(found)} of {len(candidates)} candidate buildings")
