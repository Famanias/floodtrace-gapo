import { describe, expect, it } from 'vitest';
import type { GridInfo } from '../../geo/grid';
import { BLOCK_CELLS, blockOf, inCity, powerBlocks, poweredBlocks, shareWithoutPower, steepSlopes } from './damageMap';

const grid: GridInfo = { crs: 'EPSG:32651', cellSize: 30, width: 160, height: 160, west: 0, north: 0, originE: 0, originN: 0 };
const cellCount = grid.width * grid.height;
const everyCell = { cell: Int32Array.from({ length: cellCount }, (_, cell) => cell), ground: new Float32Array(cellCount), kind: new Uint8Array(cellCount) };
const dry = new Int16Array(cellCount);

describe('where the damage shows', () => {
  const buildings = new Uint8Array(cellCount).fill(2);
  const blocks = powerBlocks(grid, buildings);

  it('darkens as many buildings as the wind cuts off', () => {
    expect(blocks.columns * blocks.rows).toBe((160 / BLOCK_CELLS) ** 2);
    for (const share of [0, 0.2, 0.5, 0.9]) {
      expect(Math.abs(shareWithoutPower(blocks, poweredBlocks(blocks, share, grid, everyCell, dry, buildings)) - share)).toBeLessThan(0.02);
    }
    expect(shareWithoutPower(blocks, poweredBlocks(blocks, 1, grid, everyCell, dry, buildings))).toBe(1);
  });

  it('never gives power back as the wind grows', () => {
    const some = poweredBlocks(blocks, 0.3, grid, everyCell, dry, buildings);
    const more = poweredBlocks(blocks, 0.6, grid, everyCell, dry, buildings);
    expect(some.every((power, block) => power > 0 || more[block] === 0)).toBe(true);
  });

  it('switches a block off while a quarter of its buildings stand in water', () => {
    const depth = new Int16Array(cellCount);
    const powered = () => poweredBlocks(blocks, 0, grid, everyCell, depth, buildings);
    for (let row = 0; row < 8; row += 1) for (let column = 0; column < 2; column += 1) depth[row * grid.width + column] = 40;
    const block = blockOf(grid, 0);
    expect(powered()[block]).toBe(0);
    expect(powered().filter((power) => power === 0)).toHaveLength(1);
    depth[0] = 0;
    expect(powered()[block]).toBe(255);
  });

  it('marks steep ground only beside buildings', () => {
    const heights = Float32Array.from({ length: cellCount }, (_, cell) => (cell % grid.width) * 30 * Math.tan(30 * Math.PI / 180));
    const one = new Uint8Array(cellCount);
    one[50 * grid.width + 50] = 3;
    const slopes = steepSlopes(grid, heights, one);
    expect(slopes.mask.reduce((sum, value) => sum + value, 0)).toBe(9);
    expect(slopes.buildings).toBe(3);
    expect(steepSlopes(grid, heights, one, undefined, inCity(one, new Uint8Array(cellCount).fill(255)))).toEqual({ mask: slopes.mask, buildings: 0 });
    expect(steepSlopes(grid, heights.map((height) => height * 0.5), one).buildings).toBe(0);
    expect(steepSlopes(grid, heights, one, new Uint8Array(cellCount).fill(80)).buildings).toBe(0);
  });
});
