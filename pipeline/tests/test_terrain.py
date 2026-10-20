import numpy as np, rasterio
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from floodtrace_pipeline.grid import Grid
from floodtrace_pipeline.fetch import fetch_cached
from floodtrace_pipeline.terrain import copernicus_tile_urls, worldcover_tile_urls, sea_mask, apply_bathymetry, reproject_to_grid
AREA=dict(west=120.22,south=14.78,east=120.38,north=14.92)
def test_copernicus_tile_urls(): assert copernicus_tile_urls(AREA)==['https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N14_00_E120_00_DEM/Copernicus_DSM_COG_10_N14_00_E120_00_DEM.tif']
def test_worldcover_tile_urls(): assert worldcover_tile_urls(AREA)==['https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N12E120_Map.tif']
def test_sea_mask_excludes_inland_depressions():
 h=np.full((5,5),10.0); h[:,0]=0; h[2,3]=0; m=sea_mask(h,.5); assert m[:,0].all() and not m[2,3] and m.sum()==5
def test_bathymetry_deepens_offshore():
 h=np.full((1,6),5.0); sea=np.zeros((1,6),bool); sea[0,:4]=True; out=apply_bathymetry(h,sea,30,2,.02,40); assert np.allclose(out[0],[-4.4,-3.8,-3.2,-2.6,5,5])
def test_reproject_fills_edge_nodata(tmp_path):
 src=tmp_path/'half.tif'
 with rasterio.open(src,'w',driver='GTiff',width=2,height=4,count=1,dtype='float32',crs='EPSG:32651',transform=from_origin(1000,5000,30,30),nodata=-9999) as ds: ds.write(np.arange(8,dtype='float32').reshape(1,4,2))
 grid=Grid('EPSG:32651',1000.,5000.,30.,4,4,1060.,4940.); out=reproject_to_grid([src],grid,Resampling.nearest); assert out.shape==(4,4) and np.isfinite(out).all() and (out!=-9999).all(); assert np.array_equal(out[:,3],out[:,1])
def test_fetch_cached_replaces_partial_file(tmp_path,monkeypatch):
 calls=[]
 class Resp:
  def __enter__(self): return self
  def __exit__(self,*exc): return False
  def raise_for_status(self): pass
  def iter_content(self,chunk_size): yield b'complete'
 monkeypatch.setattr('floodtrace_pipeline.fetch.requests.get',lambda url,**kw:calls.append(url) or Resp()); dest=tmp_path/'a.tif'; (tmp_path/'a.tif.part').write_bytes(b'trunc'); assert fetch_cached('https://x/a.tif',dest).read_bytes()==b'complete'; fetch_cached('https://x/a.tif',dest); assert calls==['https://x/a.tif'] and not (tmp_path/'a.tif.part').exists()
