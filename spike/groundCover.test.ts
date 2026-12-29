import { describe, expect, it } from 'vitest';
import type { GridInfo } from '../src/geo/grid';
import { buildGroundMaps, LANDCOVER, windowMean } from './groundCover';

const SIZE = 9;
// The grid starts at scene x = 0, on the port side of the beach front limit.
const grid: GridInfo = { crs: 'EPSG:32651', cellSize: 30, width: SIZE, height: SIZE, west: 0, north: 0, originE: 0, originN: 0 };
const cells = SIZE * SIZE;
const middle = 4 * SIZE + 4;

function weights(maps: ReturnType<typeof buildGroundMaps>, i: number): number[] {
  return [...maps.coverA.subarray(i * 4, i * 4 + 4), ...maps.coverB.subarray(i * 4, i * 4 + 4)];
}

/** Flat land at 1 m with sea in the first three columns. */
function coast(cover: number) {
  const sea = new Uint8Array(cells);
  const heights = new Float32Array(cells).fill(1);
  const landcover = new Uint8Array(cells).fill(cover);
  for (let row = 0; row < SIZE; row++) {
    for (let col = 0; col < 3; col++) {
      sea[row * SIZE + col] = 1;
      landcover[row * SIZE + col] = LANDCOVER.water;
    }
  }
  return { sea, heights, landcover };
}

describe('ground cover weights', () => {
  it.each(Object.entries(LANDCOVER))('gives %s cells a full set of weights', (_name, code) => {
    const maps = buildGroundMaps(grid, new Float32Array(cells).fill(50), new Uint8Array(cells).fill(code));
    const sum = weights(maps, middle).reduce((a, b) => a + b, 0);
    expect(Math.abs(sum - 255)).toBeLessThanOrEqual(2);
  });

  it('falls back to grass without land cover data', () => {
    expect(weights(buildGroundMaps(grid, new Float32Array(cells)), middle)[1]).toBe(255);
  });

  it('puts sand only on low land beside the sea', () => {
    const { sea, heights, landcover } = coast(LANDCOVER.tree);
    const sandAt = (col: number, maps = buildGroundMaps(grid, heights, landcover, sea)) => maps.coverB[(4 * SIZE + col) * 4 + 3] ?? 0;
    expect(sandAt(3)).toBeGreaterThan(150);
    expect(sandAt(5)).toBe(0);
    expect(sandAt(1)).toBe(0);
    const high = buildGroundMaps(grid, new Float32Array(cells).fill(20), landcover, sea);
    expect(sandAt(3, high)).toBe(0);
  });

  it('keeps the port quays paved but gives the Barretto shore a beach', () => {
    const { sea, heights, landcover } = coast(LANDCOVER.built);
    const shore = (4 * SIZE + 3) * 4 + 3;
    expect(buildGroundMaps(grid, heights, landcover, sea).coverB[shore]).toBe(0);
    expect(buildGroundMaps({ ...grid, originE: 2000 }, heights, landcover, sea).coverB[shore]).toBeGreaterThan(150);
  });

  it('marks ridges as higher and drier than valleys', () => {
    const ridge = Float32Array.from({ length: cells }, (_, i) => 60 - Math.abs((i % SIZE) - 4) * 15);
    const valley = ridge.map((h) => 60 - h);
    const top = buildGroundMaps(grid, ridge).site;
    const bottom = buildGroundMaps(grid, valley).site;
    expect(top[middle * 4]).toBeGreaterThan(bottom[middle * 4] ?? 0);
    expect(top[middle * 4 + 1]).toBeGreaterThan(bottom[middle * 4 + 1] ?? 0);
  });

  it('averages a window correctly at the edges', () => {
    const mean = windowMean(new Float32Array([1, 2, 3, 4]), 2, 2, 1);
    expect([...mean]).toEqual([2.5, 2.5, 2.5, 2.5]);
  });
});
