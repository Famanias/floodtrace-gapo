import { describe, expect, it } from 'vitest';
import type { GridInfo } from '../../src/geo/grid';
import { CELL_LAND, CELL_RIVER, type FloodCells } from '../../src/hydrology/floodRun';
import { buildWaterMesh, flowVectors, waterLevels } from './surface';

const grid: GridInfo = { crs: 'EPSG:32651', cellSize: 30, width: 9, height: 9, west: 0, north: 270, originE: 0, originN: 270 };
/** Three cells in a row: a river, a low street and a higher street. */
const cells: FloodCells = {
  cell: Int32Array.of(39, 40, 41), ground: Float32Array.of(2, 1, 3), kind: Uint8Array.of(CELL_RIVER, CELL_LAND, CELL_LAND),
};
const heights = new Float32Array(81).fill(10);

describe('flood water surface', () => {
  const mesh = buildWaterMesh(cells, grid, heights);

  it('keeps the flood cells first and adds a margin around them', () => {
    expect(mesh.count).toBe(7 * 9);
    expect(Array.from(mesh.ground.slice(0, 4))).toEqual([2, 1, 3, 10]);
    expect(mesh.xz[0]).toBe(3.5 * 30);
    expect(mesh.indices.length / 3).toBe(2 * 6 * 8);
  });

  it('draws the river below its bank and hides the water on dry streets', () => {
    const level = waterLevels(mesh, cells, Int16Array.of(-150, 0, 0), 0);
    expect(level[0]).toBeCloseTo(0.5);
    expect(level[1]).toBeLessThanOrEqual(0.5);
    expect(level[2]).toBeLessThan(3);
  });

  it('runs a flood level into the next street without covering its ground', () => {
    const level = waterLevels(mesh, cells, Int16Array.of(20, 120, 0), 0);
    expect(level[1]).toBeCloseTo(2.2);
    expect(level[2]).toBeCloseTo(2.2);
    const flat: FloodCells = { ...cells, ground: Float32Array.of(2, 2.5, 3) };
    const street = buildWaterMesh(flat, grid, new Float32Array(81).fill(3));
    expect(waterLevels(street, flat, Int16Array.of(250, 350, 1), 0)[2]).toBeCloseTo(2.96);
  });

  it('leaves a thin sheet on a steep slope out of the flood', () => {
    const slope: FloodCells = { cell: Int32Array.of(39, 40, 41), ground: Float32Array.of(2, 5, 8), kind: Uint8Array.of(CELL_LAND, CELL_LAND, CELL_LAND) };
    const hillside = buildWaterMesh(slope, grid, heights);
    expect(waterLevels(hillside, slope, Int16Array.of(0, 12, 0), 0)[1]).toBeLessThan(5);
    expect(waterLevels(hillside, slope, Int16Array.of(0, 60, 0), 0)[1]).toBeCloseTo(5.6);
  });

  it('buries the unused water sheet deeper on a hillside than on flat ground', () => {
    const depthBelow = (step: number) => {
      const slope: FloodCells = { cell: Int32Array.of(39, 40, 41), ground: Float32Array.of(20, 20 + step, 20 + 2 * step), kind: Uint8Array.of(CELL_LAND, CELL_LAND, CELL_LAND) };
      const hillside = buildWaterMesh(slope, grid, new Float32Array(81).fill(20 + step));
      return 20 + step - waterLevels(hillside, slope, Int16Array.of(0, 0, 0), 0)[1];
    };
    expect(depthBelow(0)).toBeCloseTo(1);
    expect(depthBelow(8)).toBeGreaterThan(8);
  });

  it('points the current from high water to low water', () => {
    const frame = Int16Array.of(100, 150, 0);
    const flow = flowVectors(mesh, cells, waterLevels(mesh, cells, frame, 0), frame);
    expect(flow[0]).toBeGreaterThan(0);
    expect(flow[1]).toBe(0);
  });

  it('carries the current past a single cell that stands lower than everything around it', () => {
    const block: FloodCells = {
      cell: Int32Array.from({ length: 25 }, (_, i) => (2 + Math.floor(i / 5)) * 9 + 2 + (i % 5)),
      ground: Float32Array.from({ length: 25 }, (_, i) => 5 - 0.03 * (i % 5)), kind: new Uint8Array(25).fill(CELL_LAND),
    };
    const field = buildWaterMesh(block, grid, heights);
    const frame = new Int16Array(25).fill(60);
    const level = waterLevels(field, block, frame, 0);
    level[12] -= 0.9;
    const flow = flowVectors(field, block, level, frame);
    for (const beside of [11, 12, 13]) expect(flow[beside * 2]).toBeGreaterThan(0);
  });

  it('spreads thinning muddy water into the sea at tide level', () => {
    const seaMask = new Uint8Array(81);
    for (let row = 0; row < 9; row += 1) seaMask[row * 9] = 1;
    const coast = buildWaterMesh(cells, grid, heights, seaMask);
    const vertex = coast.sea.indexOf(1);
    expect(coast.strength[vertex]).toBeLessThan(1);
    expect(waterLevels(coast, cells, Int16Array.of(0, 0, 0), 0.4)[vertex]).toBeCloseTo(0.45);
  });
});
