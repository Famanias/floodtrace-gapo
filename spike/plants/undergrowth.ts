import { LANDCOVER } from '../groundCover';
import { PlantList } from '../settleTrees';
import { GROUND_PLANT, type GroundPlant, type PlantKind } from './models';
import { placeRandom } from './random';
import type { Site } from './site';

const STEP_M = 1.5;

/** Chance of each small plant on a spot of 1.5 by 1.5 metres. */
function chances(cover: number): Partial<Record<GroundPlant, number>> {
  switch (cover) {
    case LANDCOVER.tree: return { [GROUND_PLANT.taro]: 0.34, [GROUND_PLANT.grass]: 0.3, [GROUND_PLANT.cogon]: 0.05 };
    case LANDCOVER.shrub: return { [GROUND_PLANT.cogon]: 0.34, [GROUND_PLANT.grass]: 0.4, [GROUND_PLANT.taro]: 0.06 };
    case LANDCOVER.grass: return { [GROUND_PLANT.grass]: 0.66, [GROUND_PLANT.cogon]: 0.14 };
    case LANDCOVER.crop: return { [GROUND_PLANT.grass]: 0.45, [GROUND_PLANT.taro]: 0.14 };
    case LANDCOVER.built: return { [GROUND_PLANT.grass]: 0.12, [GROUND_PLANT.taro]: 0.025 };
    case LANDCOVER.bare: return { [GROUND_PLANT.grass]: 0.05 };
    default: return {};
  }
}

const RIVERBANK: Partial<Record<GroundPlant, number>> = { [GROUND_PLANT.grass]: 0.45, [GROUND_PLANT.cogon]: 0.22, [GROUND_PLANT.taro]: 0.14 };

/** Grass, cogon and undergrowth in one square of ground. None of it grows in the water. */
export function growGroundPlants(site: Site, minX: number, minZ: number, size: number): PlantList {
  const bed = site.ground.city?.header.bedMask ?? Infinity;
  const list = new PlantList();
  for (let gx = 0; gx < size / STEP_M; gx++) {
    for (let gz = 0; gz < size / STEP_M; gz++) {
      const x0 = minX + gx * STEP_M;
      const z0 = minZ + gz * STEP_M;
      const x = x0 + placeRandom(x0, z0, 70) * STEP_M;
      const z = z0 + placeRandom(x0, z0, 71) * STEP_M;
      const y = site.ground.sample(x, z);
      if (y < 0.5) continue;
      // Grass gathers in clumps and leaves other spots bare.
      const clump = placeRandom(Math.floor(x / 7) * 7, Math.floor(z / 7) * 7, 72);
      let random = placeRandom(x0, z0, 73) / (0.45 + clump * 1.1);
      const channel = site.ground.channelAt(x, z);
      if (channel >= bed) continue;
      const riverside = channel > 0;
      if (riverside && y < 1) continue;
      for (const [kind, share] of Object.entries(riverside ? RIVERBANK : chances(site.cover(x, z)))) {
        random -= share;
        if (random >= 0) continue;
        if (site.roadside(x, z) > 0.4 && !site.inBuilding(x, z)) {
          list.add(x, y, z, 0.7 + placeRandom(x0, z0, 74) * 0.65, placeRandom(x0, z0, 75), Number(kind) as PlantKind);
        }
        break;
      }
    }
  }
  return list;
}
