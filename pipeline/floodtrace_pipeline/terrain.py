from __future__ import annotations
import math
from pathlib import Path
from typing import Mapping
import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.warp import reproject, transform_bounds
from rasterio.windows import from_bounds
from scipy.ndimage import distance_transform_edt, label
from .config import load_config, repo_path
from .fetch import fetch_cached
from .grid import Grid, make_grid, write_grid_json

def copernicus_tile_urls(area: Mapping[str, float]) -> list[str]:
    urls=[]
    for lat in range(math.floor(area['south']), math.ceil(area['north'])):
      for lon in range(math.floor(area['west']), math.ceil(area['east'])):
        stem=f'Copernicus_DSM_COG_10_N{lat:02d}_00_E{lon:03d}_00_DEM'; urls.append(f'https://copernicus-dem-30m.s3.amazonaws.com/{stem}/{stem}.tif')
    return urls

def worldcover_tile_urls(area: Mapping[str, float]) -> list[str]:
    lon0=math.floor(area['west']/3)*3; lon1=math.ceil(area['east']/3)*3-3
    lat0=math.floor(area['south']/3)*3; lat1=math.ceil(area['north']/3)*3-3
    urls=[]
    for lat in range(lat0,lat1+1,3):
      for lon in range(lon0,lon1+1,3):
        name=f'ESA_WorldCover_10m_2021_v200_N{lat:02d}E{lon:03d}_Map.tif'; urls.append(f'https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/{name}')
    return urls

def _cached_paths(cfg, urls, subdir):
    root=repo_path(cfg['paths']['cache'])/subdir
    return [fetch_cached(u, root/Path(u).name) for u in urls]

def worldcover_paths(cfg): return _cached_paths(cfg, worldcover_tile_urls(cfg['area']), 'worldcover')
def _dem_paths(cfg): return _cached_paths(cfg, copernicus_tile_urls(cfg['area']), 'dem')

def reproject_to_grid(srcs: list[Path], grid: Grid, resampling: Resampling) -> np.ndarray:
    out=np.full((grid.height,grid.width),np.nan,dtype=np.float32)
    for path in srcs:
      with rasterio.open(path) as src:
        west, south = grid.west, grid.north - grid.height * grid.cell
        east, north = grid.west + grid.width * grid.cell, grid.north
        sb = transform_bounds(grid.crs, src.crs, west, south, east, north, densify_pts=21)
        window = from_bounds(*sb, transform=src.transform).round_offsets().round_lengths()
        window = window.intersection(__import__('rasterio').windows.Window(0, 0, src.width, src.height))
        data=src.read(1, window=window); nodata=src.nodata
        if np.ma.isMaskedArray(data): data=data.filled(np.nan)
        temp=np.full(out.shape,np.nan,dtype=np.float32)
        reproject(data,temp,src_transform=src.window_transform(window),src_crs=src.crs,src_nodata=nodata,dst_transform=grid.transform(),dst_crs=grid.crs,dst_nodata=np.nan,resampling=resampling)
        valid=np.isfinite(temp)
        if nodata is not None: valid &= temp != nodata
        take=np.isnan(out)&valid; out[take]=temp[take]
    invalid=~np.isfinite(out); valid=~invalid
    if invalid.any() and valid.any():
      _, idx=distance_transform_edt(invalid,return_distances=True,return_indices=True); out[invalid]=out[tuple(idx[:,invalid])]
    elif invalid.any(): out.fill(0)
    return out.astype(np.float32,copy=False)

def sea_mask(height: np.ndarray, sea_level_max_m: float) -> np.ndarray:
    cand=np.asarray(height)<=sea_level_max_m
    comp,n=label(cand,structure=np.array([[0,1,0],[1,1,1],[0,1,0]],dtype=np.uint8))
    if not n:return np.zeros_like(cand,dtype=bool)
    border=np.unique(np.r_[comp[0],comp[-1],comp[:,0],comp[:,-1]]); return np.isin(comp,border[border!=0])

def apply_bathymetry(height,sea,cell,min_depth_m,slope,max_depth_m):
    out=np.asarray(height,dtype=np.float32).copy()
    if np.any(sea):
      d=distance_transform_edt(np.asarray(sea,dtype=bool),sampling=cell); out[sea]=-np.minimum(min_depth_m+slope*d,max_depth_m)[sea]
    return out

def terrain(cfg: Mapping|None=None):
    cfg=cfg or load_config(); grid=make_grid(cfg['area']); public=repo_path(cfg['paths']['public_data']); work=repo_path(cfg['paths']['work']); td=public/'terrain'; td.mkdir(parents=True,exist_ok=True); work.mkdir(parents=True,exist_ok=True); write_grid_json(grid,public/'grid.json')
    h=reproject_to_grid(_dem_paths(cfg),grid,Resampling.bilinear); sea=sea_mask(h,float(cfg['terrain']['sea_level_max_m'])); h=apply_bathymetry(h,sea,grid.cell,float(cfg['terrain']['sea_min_depth_m']),float(cfg['terrain']['sea_depth_slope']),float(cfg['terrain']['sea_max_depth_m'])); lc=reproject_to_grid(worldcover_paths(cfg),grid,Resampling.mode)
    h.astype(np.float32).tofile(td/'height.f32'); np.rint(lc).clip(0,255).astype(np.uint8).tofile(td/'landcover.u8'); sea.astype(np.uint8).tofile(td/'sea.u8')
    tif=work/'terrain'/'height.tif'; tif.parent.mkdir(parents=True,exist_ok=True)
    with rasterio.open(tif,'w',driver='GTiff',width=grid.width,height=grid.height,count=1,dtype='float32',crs=grid.crs,transform=grid.transform(),nodata=-9999.0,compress='deflate') as dst: dst.write(np.where(sea,-9999.0,h).astype(np.float32),1)
run_terrain=terrain
