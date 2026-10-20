from __future__ import annotations

from pathlib import Path
from typing import Mapping

import numpy as np
import rasterio

from .config import load_config, repo_path


def pack_hydro(
    hand: np.ndarray,
    basin: np.ndarray,
    tidal_weight: np.ndarray,
    flow_angle: np.ndarray,
    sea: np.ndarray,
) -> np.ndarray:
    """Pack the four runtime hydro channels into a row-major float32 RGBA array."""
    arrays = [np.asarray(value) for value in (hand, basin, tidal_weight, flow_angle, sea)]
    shape = arrays[0].shape
    if any(value.shape != shape for value in arrays[1:]):
        raise ValueError("hydro channels must have matching shapes")

    out = np.empty((*shape, 4), dtype=np.float32)
    out[..., 0] = np.where(np.isfinite(arrays[0]), arrays[0], 999.0)
    out[..., 1] = arrays[1]
    out[..., 2] = np.clip(np.nan_to_num(arrays[2], nan=0.0), 0.0, 1.0)
    out[..., 3] = np.nan_to_num(arrays[3], nan=0.0)

    sea_mask = arrays[4].astype(bool, copy=False)
    out[sea_mask] = (0.0, -2.0, 1.0, 0.0)
    return out


def _read_raster(path: Path, fill_value: float | int | None = None) -> np.ndarray:
    with rasterio.open(path) as src:
        values = src.read(1, masked=True)
        if np.ma.isMaskedArray(values):
            if fill_value is None:
                fill_value = np.nan if np.issubdtype(values.dtype, np.floating) else 0
            return values.filled(fill_value).astype(np.float32)
        return np.asarray(values, dtype=np.float32)


def hydro_pack(cfg: Mapping | None = None) -> None:
    cfg = cfg or load_config()
    public = repo_path(cfg["paths"]["public_data"])
    work = repo_path(cfg["paths"]["work"])
    terrain_dir = public / "terrain"
    drainage_dir = work / "drainage"
    hydro_dir = work / "hydro"
    out_dir = public / "hydro"
    out_dir.mkdir(parents=True, exist_ok=True)

    hand = _read_raster(drainage_dir / "hand.tif")
    tidal_weight = _read_raster(drainage_dir / "tidal_weight.tif")
    flow_angle = _read_raster(drainage_dir / "flow_angle.tif")
    basin = _read_raster(hydro_dir / "basin.tif", fill_value=-1).astype(np.int8)
    grid = np.fromfile(terrain_dir / "sea.u8", dtype=np.uint8)
    expected = hand.size
    if grid.size != expected:
        raise ValueError(f"sea raster has {grid.size} cells, expected {expected}")
    sea = grid.reshape(hand.shape).astype(bool)
    packed = pack_hydro(hand, basin, tidal_weight, flow_angle, sea)
    packed.tofile(out_dir / "hydro.f32")
    print(f"hydro-pack: {packed.shape[1]}×{packed.shape[0]} cells, {packed.nbytes} bytes")


run_hydro_pack = hydro_pack
