import { describe, expect, it } from 'vitest';
import { createGround, parseCityHeader } from '../src/geo/ground';
import { buildRiverGeometries, createRivers } from './rivers';

const grid = { crs: 'EPSG:32651', cellSize: 30, width: 5, height: 5, west: 0, north: 150, originE: 75, originN: 75 };
const size = 9;
const header = parseCityHeader({ size, cellSize: 7.5, west: 45, north: 105, row0: 1, col0: 1, cells: 2, heightScale: 1, heightOffset: 0, bedMask: 200, waterVertices: 0 });
const heights = new Float32Array(size * size).fill(4);
const channel = new Uint8Array(size * size);
const water: number[] = [];
for (let row = 0; row < size; row++) {
  for (let col = 1; col < 8; col++) {
    if (col >= 3 && col <= 5) {
      heights[row * size + col] = 0;
      channel[row * size + col] = 255;
    }
    water.push(col, row, 1, 1, 0, 1, 0);
  }
}
const ground = createGround(grid, new Float32Array(25).fill(4), { header, heights, channel });

describe('river surface', () => {
  it('covers the channel, faces up, and leaves out squares under the banks', () => {
    const [geometry] = buildRiverGeometries(ground, new Float32Array(water));
    expect(geometry.index!.count / 6).toBe(4 * (size - 1));
    const p = geometry.getAttribute('position');
    const [a, b, c] = [0, 1, 2].map((i) => geometry.index!.getX(i));
    const ny = (p.getZ(b) - p.getZ(a)) * (p.getX(c) - p.getX(a)) - (p.getX(b) - p.getX(a)) * (p.getZ(c) - p.getZ(a));
    expect(ny).toBeGreaterThan(0);
    expect(Math.max(...geometry.getAttribute('aDepth').array)).toBe(1);
  });
  it('does not cut a diagonal ditch from bank to bank', () => {
    const low = heights.map((_, i) => (Math.floor(i / size) === i % size ? 0 : 4));
    const all = Array.from({ length: size * size }, (_, i) => [i % size, Math.floor(i / size), 1, 1, 0, 1, 0]).flat();
    const [geometry] = buildRiverGeometries(createGround(grid, new Float32Array(25).fill(4), { header, heights: low, channel }), new Float32Array(all));
    const depth = geometry.getAttribute('aDepth');
    const index = geometry.index!;
    let along = 0;
    for (let k = 0; k < index.count; k += 3) if ([0, 1, 2].filter((i) => depth.getX(index.getX(k + i)) > 0).length === 2) along++;
    expect(along).toBe(2 * (size - 1));
  });
  it('runs on past the edge of the square', () => {
    const vertices = [-1, 0].flatMap((col) => [3, 4].flatMap((row) => [col, row, 0.1, 0, 0, 1, 0]));
    const low = createGround(grid, new Float32Array(25).fill(-1), { header, heights: new Float32Array(size * size).fill(-2), channel });
    const [geometry] = buildRiverGeometries(low, new Float32Array(vertices));
    expect(geometry.index!.count).toBe(6);
    const x = Array.from({ length: 4 }, (_, i) => geometry.getAttribute('position').getX(i));
    expect(Math.min(...x)).toBe(header.west - grid.originE - header.cellSize);
    expect([...geometry.getAttribute('aDepth').array].map((d) => Math.round(d * 10) / 10).sort()).toEqual([1.1, 1.1, 2.1, 2.1]);
  });
  it('is an empty group when the water file is missing', () => {
    expect(createRivers(ground).children).toHaveLength(0);
  });
});
