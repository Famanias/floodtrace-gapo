import { LANDCOVER } from '../groundCover';
import { PLANT, type PlantKind } from './models';
import type { Site } from './site';

/** What the pipeline's scatter calls the three groups it places. */
export const SCATTERED = { broadleaf: 0, palm: 1, shrub: 2 } as const;

/** Coconuts and other lowland trees give way to mountain forest above this height. */
const LOWLAND_M = 90;

type Mix = ReadonlyArray<readonly [PlantKind, number]>;

function pick(mix: Mix, random: number): PlantKind {
  let left = random * mix.reduce((sum, [, share]) => sum + share, 0);
  for (const [kind, share] of mix) {
    left -= share;
    if (left < 0) return kind;
  }
  return mix[mix.length - 1]![0];
}

const FOREST_LOW: Mix = [[PLANT.forestPatch, 74], [PLANT.forestPatchTall, 8], [PLANT.rainTree, 6], [PLANT.mango, 6], [PLANT.bamboo, 6]];
const FOREST_HIGH: Mix = [[PLANT.forestPatch, 70], [PLANT.forestPatchTall, 26], [PLANT.bamboo, 4]];
const GRASSLAND: Mix = [[PLANT.shrub, 42], [PLANT.canopyOpen, 22], [PLANT.canopyRound, 16], [PLANT.rainTree, 8], [PLANT.mango, 7], [PLANT.bamboo, 5]];
const FARM: Mix = [[PLANT.coconut, 34], [PLANT.mango, 26], [PLANT.banana, 26], [PLANT.bamboo, 8], [PLANT.shrub, 6]];
const BEACH: Mix = [[PLANT.coconut, 68], [PLANT.talisay, 24], [PLANT.shrub, 8]];
const RIVERSIDE: Mix = [[PLANT.bamboo, 24], [PLANT.banana, 24], [PLANT.rainTree, 20], [PLANT.shrub, 14], [PLANT.canopyRound, 9], [PLANT.coconut, 9]];
/** Yards with room for a wide crown, and the tight gaps between houses. */
const YARD_WIDE: Mix = [[PLANT.mango, 26], [PLANT.rainTree, 22], [PLANT.talisay, 12], [PLANT.canopyRound, 14], [PLANT.coconut, 18], [PLANT.flameTree, 5], [PLANT.banana, 3]];
const YARD_TIGHT: Mix = [[PLANT.banana, 28], [PLANT.shrub, 26], [PLANT.coconut, 22], [PLANT.bougainvillea, 14], [PLANT.canopyOpen, 10]];

/**
 * Which plant grows at a spot. The land cover data has already decided that something grows here; this picks a kind that
 * suits the height, the shore, the rivers, and the room between buildings.
 */
export function choosePlant(site: Site, x: number, z: number, scattered: number, random: number): PlantKind {
  const cover = site.cover(x, z);
  const height = site.ground.sample(x, z);
  if (cover === LANDCOVER.mangrove || cover === LANDCOVER.wetland) return PLANT.mangrovePatch;
  if (height < 5 && site.nearSea(x, z)) return pick(BEACH, random);
  switch (cover) {
    case LANDCOVER.tree:
      if (scattered === SCATTERED.palm && height < LOWLAND_M && random < 0.45) return PLANT.coconut;
      return pick(height < LOWLAND_M ? FOREST_LOW : FOREST_HIGH, random);
    case LANDCOVER.shrub:
      return PLANT.shrub;
    case LANDCOVER.crop:
      return pick(FARM, random);
    case LANDCOVER.built:
    case LANDCOVER.bare:
      if (site.nearRiver(x, z)) return pick(RIVERSIDE, random);
      return pick(site.open(x, z, 5) ? YARD_WIDE : YARD_TIGHT, random);
    default:
      if (site.nearRiver(x, z)) return pick(RIVERSIDE, random);
      return pick(GRASSLAND, random);
  }
}
