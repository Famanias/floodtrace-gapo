"""Find buildings that OpenStreetMap is missing.

Candidates are the machine-detected footprints (Google Open Buildings and Microsoft) that Overture Maps
has already matched against OpenStreetMap. A candidate is kept only when Google's separate 2023
building-presence raster also sees a building there. Its height is an estimate from the same raster.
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

from .building_heights import PRESENCE_BAND, read_heights, sample_heights, write_heights
from .buildings import _coverage, _grid_from_json, read_placement, write_footprints
from .config import load_config, repo_path
from .fetch import fetch_cached

_OVERTURE_BUCKET = "overturemaps-us-west-2"
_BLOCK_M = 1000.0
# OpenStreetMap way ids are about 1.6 billion in 2026, so ids from here up cannot collide with them.
FIRST_ID = 3_000_000_000
NAME = "buildings_ml"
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


def overture_rows(release: str, theme: str, kind: str, bbox: tuple[float, float, float, float],
                  columns: list[str] | None = None) -> list[dict]:
    """Every row of one Overture type whose bounding box touches *bbox*, with its geometry decoded."""
    from concurrent.futures import ThreadPoolExecutor

    import pyarrow.parquet as pq
    from pyarrow import fs

    west, south, east, north = bbox
    s3 = _overture_filesystem()
    prefix = f"{_OVERTURE_BUCKET}/release/{release}/theme={theme}/type={kind}"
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
        for row in file.read_row_groups(groups, columns=columns).to_pylist():
            box = row["bbox"]
            if box["xmin"] > east or box["xmax"] < west or box["ymin"] > north or box["ymax"] < south:
                continue
            rows.append({**row, "geometry": shapely.from_wkb(row["geometry"])})
        return rows

    with ThreadPoolExecutor(16) as pool:
        return [row for part in pool.map(read, paths) for row in part]


def fetch_candidates(release: str, bbox: tuple[float, float, float, float], cache: Path) -> gpd.GeoDataFrame:
    """Download the footprints in *bbox* that did not come from OpenStreetMap (EPSG:4326)."""
    if cache.is_file():
        return gpd.read_file(cache)
    rows = [{"gers_id": row["id"], "source": row["sources"][0]["dataset"], "geometry": row["geometry"]}
            for row in overture_rows(release, "buildings", "building", bbox, ["id", "geometry", "sources", "bbox"])]
    rows = [row for row in rows if row["source"] != "OpenStreetMap"]
    if not rows:
        raise RuntimeError(f"Overture release {release} has no footprints here; check the release name")
    frame = gpd.GeoDataFrame(rows, geometry="geometry", crs="EPSG:4326").sort_values("gers_id").reset_index(drop=True)
    cache.parent.mkdir(parents=True, exist_ok=True)
    frame.to_file(cache, driver="GPKG", index=False)
    return frame


def sample_presence(geometries: np.ndarray, rasters: list[Path]) -> np.ndarray:
    """Mean building presence, 0 to 1, under each footprint."""
    presence = np.zeros(len(geometries))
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
                seen = np.maximum(raster.read(PRESENCE_BAND, window=window), 0.0)
                labels = rasterize(((geometries[i], n + 1) for n, i in enumerate(members)), seen.shape,
                                   transform=raster.window_transform(window), dtype="int32", all_touched=True).ravel()
                size = len(members) + 1
                cells = np.bincount(labels, minlength=size)[1:]
                mean = np.bincount(labels, seen.ravel(), minlength=size)[1:] / np.maximum(cells, 1)
                # Neighbouring rasters overlap slightly, so keep the better-covered reading.
                presence[members] = np.maximum(presence[members], mean)
    return presence


def select_missing(candidates: gpd.GeoDataFrame, known: gpd.GeoDataFrame, presence: np.ndarray,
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
    out["height_m"] = np.nan  # Nothing is mapped or measured; estimates are kept in a separate file.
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
    source = cfg["building_heights"]
    rasters = [fetch_cached(f"{source['base_url']}/{tile}", cache / "open-buildings-temporal" / tile) for tile in source["tiles"]]
    presence = sample_presence(candidates.geometry.values, rasters)

    shape = (grid.height, grid.width)
    sea = np.fromfile(public / "terrain" / "sea.u8", dtype=np.uint8).reshape(shape)
    centres = candidates.geometry.centroid
    cols = np.clip(((centres.x - grid.west) / grid.cell).astype(int), 0, grid.width - 1)
    rows = np.clip(((grid.north - centres.y) / grid.cell).astype(int), 0, grid.height - 1)
    found = select_missing(candidates, known, presence, sea[rows, cols] == 0, settings["min_presence"])
    found.to_crs("EPSG:4326").to_file(work / "osm" / f"{NAME}.gpkg", driver="GPKG", layer=NAME, index=False)
    write_heights(NAME, found, sample_heights(found, [str(path) for path in rasters]))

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
    gapfill_pack(cfg)


def gapfill_pack(cfg: dict | None = None) -> None:
    """Pack the committed result for the browser. Needs no network access."""
    cfg = cfg or load_config()
    public = repo_path(cfg["paths"]["public_data"])
    grid = _grid_from_json(public / "grid.json")
    work = repo_path(cfg["paths"]["work"])
    found = gpd.read_file(work / "osm" / f"{NAME}.gpkg").to_crs(grid.crs)
    meta = write_footprints(found, public / "buildings", "ml", grid, read_heights(NAME), read_placement(work))
    print(f"gapfill-pack: {meta['buildings']} buildings, {meta['byteLength']} bytes, heights {meta['heightSources']}")
