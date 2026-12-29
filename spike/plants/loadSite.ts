import type { Ground } from '../../src/geo/ground';
import { loadFootprints } from '../buildingData';
import { BUILDING_SETS } from '../buildings';
import { landmarkGrounds, loadLandmarkSites } from '../landmarks';
import { loadBankRuns, wallOutlines } from '../riverWallRuns';
import type { RoadIndex } from '../roadNetwork';
import { Obstacles } from './obstacles';
import { Site } from './site';

/** Everything that decides where plants may stand. A missing file only means that its obstacles are not avoided. */
export async function loadSite(ground: Ground, landcover: Uint8Array | undefined, sea: Uint8Array | undefined, roads: RoadIndex): Promise<Site> {
  const { grid } = ground;
  const obstacles = new Obstacles(grid.west - grid.originE, grid.originN - grid.north, grid.width * grid.cellSize, grid.height * grid.cellSize);
  const buildings = BUILDING_SETS.map(async (name) => {
    for (const { outer } of await loadFootprints(name)) obstacles.cover(outer);
  });
  // Landmarks bring their own gardens, paths and parking, so nothing else may grow there.
  const landmarks = async () => {
    for (const site of await loadLandmarkSites()) for (const { outline, clear } of landmarkGrounds(site)) obstacles.cover(outline, clear);
  };
  const walls = async () => {
    for (const strip of wallOutlines(await loadBankRuns())) obstacles.cover(strip, 0.5);
  };
  for (const result of await Promise.allSettled([...buildings, landmarks(), walls()])) {
    if (result.status === 'rejected') console.warn('plants cannot avoid some buildings or walls', result.reason);
  }
  return new Site(ground, landcover, sea, roads, obstacles);
}
