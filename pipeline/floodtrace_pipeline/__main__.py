from __future__ import annotations
import argparse
from .terrain import terrain
from .drainage import drainage, restore_drainage
from .osm import osm
from .ground import ground
from .river_walls import river_walls
from .basins import basins
from .building_heights import building_heights
from .buildings import buildings
from .gapfill import gapfill, gapfill_pack
from .placement import placement
from .landmarks import landmarks
from .map_details import map_details
from .fit_roads import fit_roads
from .vegetation import vegetation, vegetation_clear
from .pack import hydro_pack
from .barangays import barangays
from .labels import overlays
from .basemap2d import basemap
from .weather import event
from .storms import storms
from .exposure import building_count
from .grid import make_grid, write_grid_json
from .config import load_config, repo_path

def grid_stage():
 cfg=load_config(); p=repo_path(cfg['paths']['public_data']); p.mkdir(parents=True,exist_ok=True); write_grid_json(make_grid(cfg['area']),p/'grid.json')
STAGES={'grid':grid_stage,'terrain':terrain,'drainage':drainage,'osm':osm,'map-details':map_details,'fit-roads':fit_roads,'ground':ground,'river-walls':river_walls,'basins':basins,'building-heights':building_heights,'buildings':buildings,'gapfill':gapfill,'gapfill-pack':gapfill_pack,'landmarks':landmarks,'placement':placement,'vegetation':vegetation,'vegetation-clear':vegetation_clear,'hydro-pack':hydro_pack,'barangays':barangays,'overlays':overlays,'basemap':basemap,'building-count':building_count,'event':event,'storms':storms}
def main():
 # Not part of 'all', where the drainage stage writes the same files.
 extra={'restore-drainage':restore_drainage}
 ap=argparse.ArgumentParser(); ap.add_argument('stages',nargs='+',choices=[*STAGES,*extra,'all']); args=ap.parse_args(); names=list(STAGES) if 'all' in args.stages else args.stages
 for name in names: {**STAGES,**extra}[name]()
if __name__=='__main__': main()
