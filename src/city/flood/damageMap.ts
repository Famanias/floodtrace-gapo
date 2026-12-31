import type { GridInfo } from '../../geo/grid';
import { CELL_LAND, IN_WATER_M, type FloodCells } from '../../hydrology/floodRun';

/** Where in the city the storm's damage shows: which blocks go dark, and which steep slopes stand next to houses. */

/** Power fails block by block. A block is this many 30 m cells wide, 240 m. */
export const BLOCK_CELLS = 8;
/** Power companies switch off flooded areas. A block goes dark when this share of its buildings stands in water. */
const FLOODED_SHARE = 0.25;
/** Slopes at least this steep. The places that slid in August 2026 lie at or beside such slopes. */
export const STEEP_DEG = 25;
const WATER = 80;
/** Mark of the cells outside every barangay. */
const OUTSIDE = 255;

export interface PowerBlocks {
  columns: number;
  rows: number;
  /** Buildings of the city in each block. */
  buildings: Float64Array;
  /** A block loses its power when the wind has cut this share of the city. */
  failsAt: Float32Array;
}

const hash = (a: number, b: number) => {
  const value = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return value - Math.floor(value);
};
/** Noise that changes over about four blocks, because one broken line darkens several blocks side by side. */
function patchy(column: number, row: number): number {
  const [x, y] = [column / 4, row / 4];
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const [u, v] = [smooth(x - i), smooth(y - j)];
  const top = hash(i, j) * (1 - u) + hash(i + 1, j) * u;
  const bottom = hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u;
  return top * (1 - v) + bottom * v + 0.25 * hash(column + 50, row + 90);
}

/** The map reaches past the city limits. Only buildings inside them count toward the shares that the panel shows. */
export const inCity = (buildingCount: Uint8Array, barangays: Uint8Array) => buildingCount.map((count, cell) => (barangays[cell] === OUTSIDE ? 0 : count));

/** Which block fails first is made up. How many buildings are dark at a given wind is not. */
export function powerBlocks(grid: GridInfo, buildingCount: Uint8Array): PowerBlocks {
  const columns = Math.ceil(grid.width / BLOCK_CELLS);
  const rows = Math.ceil(grid.height / BLOCK_CELLS);
  const buildings = new Float64Array(columns * rows);
  buildingCount.forEach((count, cell) => { buildings[blockOf(grid, cell)] += count; });
  const total = buildings.reduce((sum, count) => sum + count, 0);
  const failsAt = new Float32Array(columns * rows);
  let before = 0;
  for (const block of Array.from(failsAt, (_, index) => index).sort((a, b) => patchy(a % columns, Math.floor(a / columns)) - patchy(b % columns, Math.floor(b / columns)))) {
    failsAt[block] = (before + buildings[block] / 2) / Math.max(1, total);
    before += buildings[block];
  }
  return { columns, rows, buildings, failsAt };
}

export const blockOf = (grid: GridInfo, cell: number) => (
  Math.floor(Math.floor(cell / grid.width) / BLOCK_CELLS) * Math.ceil(grid.width / BLOCK_CELLS) + Math.floor(cell % grid.width / BLOCK_CELLS));

/** 255 for each block with power and 0 for each without, from the wind's share and the water of one frame. */
export function poweredBlocks(blocks: PowerBlocks, noPower: number, grid: GridInfo, cells: FloodCells, depthCm: Int16Array, buildingCount: Uint8Array): Uint8Array {
  const inWater = new Float64Array(blocks.buildings.length);
  depthCm.forEach((depth, index) => {
    if (depth >= IN_WATER_M * 100 && cells.kind[index] === CELL_LAND) inWater[blockOf(grid, cells.cell[index])] += buildingCount[cells.cell[index]];
  });
  return Uint8Array.from(blocks.failsAt, (failsAt, block) => (
    failsAt < noPower || (inWater[block] > 0 && inWater[block] >= FLOODED_SHARE * blocks.buildings[block]) ? 0 : 255));
}

/** Share of the mapped buildings whose block is dark. */
export function shareWithoutPower(blocks: PowerBlocks, powered: Uint8Array): number {
  let [dark, all] = [0, 0];
  blocks.buildings.forEach((count, block) => { all += count; if (powered[block] === 0) dark += count; });
  return dark / Math.max(1, all);
}

export interface SteepSlopes {
  /** 1 for each 30 m cell that is steep and has a building in it or right beside it. */
  mask: Uint8Array;
  /** Buildings of the city on such a slope or right beside one. */
  buildings: number;
}

export function steepSlopes(grid: GridInfo, heights: Float32Array, buildingCount: Uint8Array, landcover?: Uint8Array, counted = buildingCount): SteepSlopes {
  const { width, height } = grid;
  const mask = new Uint8Array(width * height);
  const atLeast = Math.tan(STEEP_DEG * Math.PI / 180) * 2 * grid.cellSize;
  const around = (cell: number, visit: (other: number) => void) => {
    for (let row = -1; row <= 1; row += 1) for (let column = -1; column <= 1; column += 1) visit(cell + row * width + column);
  };
  for (let row = 2; row < height - 2; row += 1) {
    for (let column = 2; column < width - 2; column += 1) {
      const cell = row * width + column;
      const rise = Math.hypot(heights[cell + 1] - heights[cell - 1], heights[cell + width] - heights[cell - width]);
      if (rise < atLeast || landcover?.[cell] === WATER) continue;
      let near = 0;
      around(cell, (other) => { near += buildingCount[other]; });
      if (near > 0) mask[cell] = 1;
    }
  }
  const beside = new Uint8Array(mask.length);
  mask.forEach((steep, cell) => { if (steep) around(cell, (other) => { beside[other] = 1; }); });
  let buildings = 0;
  beside.forEach((near, cell) => { if (near) buildings += counted[cell]; });
  return { mask, buildings };
}
