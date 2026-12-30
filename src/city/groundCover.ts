import type { GridInfo } from '../geo/grid';

/** ESA WorldCover classes that occur in the study area. */
export const LANDCOVER = {
  tree: 10,
  shrub: 20,
  grass: 30,
  crop: 40,
  built: 50,
  bare: 60,
  water: 80,
  wetland: 90,
  mangrove: 95,
} as const;

export interface GroundMaps {
  width: number;
  height: number;
  /** R forest, G grass, B farmland, A built-up. */
  coverA: Uint8Array;
  /** R bare soil, G water, B wetland and mangrove, A beach sand. */
  coverB: Uint8Array;
  /** R relief (0 valley, 128 slope, 255 ridge), G dryness, B unused, A unused. */
  site: Uint8Array;
}

const BEACH_MAX_ELEVATION_M = 4;
const BEACH_MAX_SLOPE = 0.16;
/**
 * The harbour front, from the marina at the river mouth to the port, in scene metres. Its shore is quays, piers and
 * boulders with lawns behind them. Everywhere else, low land at the sea is a beach.
 */
export const HARBOUR = { minX: -1850, minZ: 600, maxX: 3200, maxZ: 5200 } as const;
const inHarbour = (x: number, z: number): boolean => x > HARBOUR.minX && x < HARBOUR.maxX && z > HARBOUR.minZ && z < HARBOUR.maxZ;
/** Mapped farmland with this share of houses around it is a lawn or an empty lot. */
const TOWN_SHARE = 0.18;
const TOWN_RADIUS_CELLS = 4;
const RELIEF_RADIUS_CELLS = 6;
const RELIEF_RANGE_M = 35;

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** Mean height in a square window, from a summed-area table. */
export function windowMean(values: Float32Array, width: number, height: number, radius: number): Float32Array {
  const stride = width + 1;
  const sums = new Float64Array(stride * (height + 1));
  for (let row = 0; row < height; row++) {
    let line = 0;
    for (let col = 0; col < width; col++) {
      line += values[row * width + col] ?? 0;
      sums[(row + 1) * stride + col + 1] = (sums[row * stride + col + 1] ?? 0) + line;
    }
  }
  const out = new Float32Array(width * height);
  for (let row = 0; row < height; row++) {
    const r0 = Math.max(0, row - radius);
    const r1 = Math.min(height, row + radius + 1);
    for (let col = 0; col < width; col++) {
      const c0 = Math.max(0, col - radius);
      const c1 = Math.min(width, col + radius + 1);
      const total =
        (sums[r1 * stride + c1] ?? 0) - (sums[r0 * stride + c1] ?? 0) - (sums[r1 * stride + c0] ?? 0) + (sums[r0 * stride + c0] ?? 0);
      out[row * width + col] = total / ((r1 - r0) * (c1 - c0));
    }
  }
  return out;
}

function touchesSea(sea: Uint8Array, width: number, height: number, row: number, col: number): boolean {
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      const r = row + dr;
      const c = col + dc;
      if (r >= 0 && r < height && c >= 0 && c < width && sea[r * width + c] === 1) return true;
    }
  }
  return false;
}

/**
 * Turn the measured land cover and heights into blend weights for the ground shader.
 * The data decides what goes where; how each surface looks is coded in the shader.
 */
export function buildGroundMaps(grid: GridInfo, heights: Float32Array, landcover?: Uint8Array, sea?: Uint8Array): GroundMaps {
  const { width, height, cellSize } = grid;
  const count = width * height;
  const coverA = new Uint8Array(count * 4);
  const coverB = new Uint8Array(count * 4);
  const site = new Uint8Array(count * 4);
  const mean = windowMean(heights, width, height, RELIEF_RADIUS_CELLS);
  const town = windowMean(Float32Array.from({ length: count }, (_, i) => (landcover?.[i] === LANDCOVER.built ? 1 : 0)), width, height, TOWN_RADIUS_CELLS);
  const at = (row: number, col: number) =>
    heights[Math.max(0, Math.min(height - 1, row)) * width + Math.max(0, Math.min(width - 1, col))] ?? 0;

  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const i = row * width + col;
      const elevation = heights[i] ?? 0;
      const slopeX = (at(row, col + 1) - at(row, col - 1)) / (2 * cellSize);
      const slopeZ = (at(row + 1, col) - at(row - 1, col)) / (2 * cellSize);
      const slope = Math.hypot(slopeX, slopeZ);

      const harbour = inHarbour(grid.west + (col + 0.5) * cellSize - grid.originE, grid.originN - (grid.north - (row + 0.5) * cellSize));

      let forest = 0;
      let grass = 0;
      let crop = 0;
      let built = 0;
      let bare = 0;
      let water = 0;
      let wetland = 0;
      switch (landcover?.[i]) {
        case LANDCOVER.tree: forest = 1; break;
        case LANDCOVER.shrub: forest = 0.45; grass = 0.55; break;
        case LANDCOVER.crop: harbour || (town[i] ?? 0) > TOWN_SHARE ? (grass = 1) : (crop = 1); break;
        case LANDCOVER.built: built = 1; break;
        case LANDCOVER.bare: bare = 1; break;
        case LANDCOVER.water: water = 1; break;
        case LANDCOVER.wetland:
        case LANDCOVER.mangrove: wetland = 1; break;
        default: grass = 1;
      }

      // Beaches: low, gentle land that touches the sea, except along the port.
      let sand = 0;
      const isSea = sea?.[i] === 1;
      if (sea && !isSea && !harbour && wetland === 0 && elevation < BEACH_MAX_ELEVATION_M && slope < BEACH_MAX_SLOPE) {
        if (touchesSea(sea, width, height, row, col)) sand = 0.75;
      }
      const rest = 1 - sand;
      coverA.set([forest, grass, crop, built].map((w) => Math.round(w * rest * 255)), i * 4);
      coverB.set([bare, water, wetland].map((w) => Math.round(w * rest * 255)).concat(Math.round(sand * 255)), i * 4);

      const relief = clamp01(0.5 + (elevation - (mean[i] ?? 0)) / (2 * RELIEF_RANGE_M));
      // Slopes that face south-west take the afternoon sun and dry out first. +x is east and +z is south.
      const facing = slope > 0 ? (slopeX - slopeZ) / (slope * Math.SQRT2) : 0;
      const dryness = clamp01(0.35 + (relief - 0.5) * 0.9 + facing * Math.min(1, slope * 2.5) * 0.3);
      site[i * 4] = Math.round(relief * 255);
      site[i * 4 + 1] = Math.round(dryness * 255);
      site[i * 4 + 3] = 255;
    }
  }
  return { width, height, coverA, coverB, site };
}
