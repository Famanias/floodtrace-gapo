import type { Ground } from '../../geo/ground';
import { LANDCOVER } from '../groundCover';
import type { RoadIndex } from '../roadNetwork';
import type { Obstacles } from './obstacles';

/** Trunks keep this far from the edge of a road, which leaves room for the pavement and the power poles. */
export const ROADSIDE_M = 2.5;
const SHORE_REACH_M = 55;
/** Larger roads have a kerb and a pavement this wide. */
const PAVEMENT_M = 1.65;

/** Answers what the mapped data says about a spot: its land cover, the sea, rivers, roads and buildings. */
export class Site {
  constructor(
    readonly ground: Ground,
    private readonly landcover?: Uint8Array,
    private readonly sea?: Uint8Array,
    private readonly roads?: RoadIndex,
    private readonly obstacles?: Obstacles,
  ) {}

  private cell(x: number, z: number): number {
    const { west, north, originE, originN, cellSize, width, height } = this.ground.grid;
    const col = Math.max(0, Math.min(width - 1, Math.floor((x + originE - west) / cellSize)));
    const row = Math.max(0, Math.min(height - 1, Math.floor((north - originN + z) / cellSize)));
    return row * width + col;
  }

  cover(x: number, z: number): number {
    return this.landcover?.[this.cell(x, z)] ?? LANDCOVER.grass;
  }

  isSea(x: number, z: number): boolean {
    return this.sea?.[this.cell(x, z)] === 1;
  }

  nearSea(x: number, z: number): boolean {
    for (let i = 0; i < 8; i++) {
      const angle = (i / 4) * Math.PI;
      if (this.isSea(x + Math.cos(angle) * SHORE_REACH_M, z + Math.sin(angle) * SHORE_REACH_M)) return true;
    }
    return false;
  }

  nearRiver(x: number, z: number, reach = 9): boolean {
    const { ground } = this;
    return ground.channelAt(x + reach, z) > 0 || ground.channelAt(x - reach, z) > 0 || ground.channelAt(x, z + reach) > 0 || ground.channelAt(x, z - reach) > 0;
  }

  /** 0 in a damp valley, 255 on a dry ridge. Plants take their colour from it, like the ground does. */
  dryness(x: number, z: number): number {
    const { ground } = this;
    const reach = 120;
    const around = (ground.sample(x + reach, z) + ground.sample(x - reach, z) + ground.sample(x, z + reach) + ground.sample(x, z - reach)) / 4;
    return Math.max(0, Math.min(255, Math.round(128 + (ground.sample(x, z) - around) * 3.2)));
  }

  /** Metres to the nearest road edge, Infinity beyond 12. */
  roadside(x: number, z: number): number {
    return this.roads?.edgeDistance(x, z) ?? Infinity;
  }

  /** Whether a carriageway or its pavement covers the spot. */
  paved(x: number, z: number): boolean {
    const { roads } = this;
    if (!roads) return false;
    return roads.edgeDistance(x, z, ({ roadClass }) => roadClass !== 'local') < PAVEMENT_M || roads.edgeDistance(x, z) < 0.05;
  }

  inBuilding(x: number, z: number): boolean {
    return this.obstacles?.blocked(x, z) ?? false;
  }

  /** No river, road or building stands in the way of a trunk. */
  free(x: number, z: number): boolean {
    return !this.inBuilding(x, z) && this.ground.channelAt(x, z) <= 0 && this.roadside(x, z) >= ROADSIDE_M;
  }

  /** Room for a wide crown: no wall within `radius` metres in any direction. */
  open(x: number, z: number, radius: number): boolean {
    for (let i = 0; i < 6; i++) {
      const angle = (i / 3) * Math.PI;
      if (this.inBuilding(x + Math.cos(angle) * radius, z + Math.sin(angle) * radius)) return false;
    }
    return true;
  }
}
