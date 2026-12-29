import type { Ground } from '../../src/geo/ground';
import { fetchData } from '../../src/data/fetchData';
import { loadFootprints } from '../buildingData';
import { BUILDING_SETS } from '../buildings';
import { siteToScene, validateLandmarkSites } from '../landmarks';
import type { RoadIndex } from '../roadNetwork';
import { Obstacles } from './obstacles';
import { Site } from './site';

/** Room around landmarks that are not mapped as buildings, such as the lighthouse and the Ulo ng Apo roundabout. */
const LANDMARK_CLEAR_M = 14;

/** Everything that decides where plants may stand. A missing file only means that its obstacles are not avoided. */
export async function loadSite(ground: Ground, landcover: Uint8Array | undefined, sea: Uint8Array | undefined, roads: RoadIndex): Promise<Site> {
  const { grid } = ground;
  const obstacles = new Obstacles(grid.west - grid.originE, grid.originN - grid.north, grid.width * grid.cellSize, grid.height * grid.cellSize);
  const buildings = BUILDING_SETS.map(async (name) => {
    for (const { outer } of await loadFootprints(name)) obstacles.cover(outer);
  });
  const landmarks = async () => {
    const response = await fetchData('landmarks.json');
    if (!response.ok) throw new Error(`landmarks ${response.status}`);
    for (const site of validateLandmarkSites(await response.json())) {
      if (site.outline.length > 0) obstacles.cover(site.outline.flatMap((point) => siteToScene(site, point)), 3);
      else obstacles.coverCircle(site.x, site.z, LANDMARK_CLEAR_M);
    }
  };
  for (const result of await Promise.allSettled([...buildings, landmarks()])) {
    if (result.status === 'rejected') console.warn('plants cannot avoid some buildings', result.reason);
  }
  return new Site(ground, landcover, sea, roads, obstacles);
}
