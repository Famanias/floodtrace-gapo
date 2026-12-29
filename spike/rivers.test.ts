import { describe, expect, it } from 'vitest';
import { createGround, parseCityHeader } from '../src/geo/ground';
import { RoadIndex } from './roadNetwork';
import { buildRiverGeometries, createRivers } from './rivers';
import { settleTrees } from './settleTrees';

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
  it('is an empty group when the water file is missing', () => {
    expect(createRivers(ground).children).toHaveLength(0);
  });
});

describe('settleTrees', () => {
  it('moves trees to the drawn ground and clears rivers and roads', () => {
    const tree = (x: number, z: number) => [x, 99, z, 1, 0, 0];
    const tiles = [
      { tx: 0, tz: 0, start: 0, count: 2, minX: -30, minZ: -30, maxX: 30, maxZ: 30 },
      { tx: 1, tz: 0, start: 2, count: 2, minX: -30, minZ: -30, maxX: 60, maxZ: 60 },
    ];
    const roads = new RoadIndex([{ roadClass: 'local', halfWidth: 2, points: [[25, -30], [25, 30]] }]);
    const out = settleTrees(tiles, new Float32Array([...tree(0, 0), ...tree(-28, 5), ...tree(25.5, 0), ...tree(50, 50)]), ground, roads);
    expect(out.tiles.map((t) => [t.start, t.count])).toEqual([[0, 1], [1, 1]]);
    expect([out.instances[0], out.instances[1]]).toEqual([-28, 4]);
    expect([out.instances[6], out.instances[7]]).toEqual([50, 4]);
  });
});
