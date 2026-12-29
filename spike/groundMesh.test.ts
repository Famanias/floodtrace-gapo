import { describe, expect, it } from 'vitest';
import { createGround, parseCityHeader } from '../src/geo/ground';
import { buildBaseGeometry, buildCityGeometries, triangleErrors, visitTriangles } from './groundMesh';

const size = 17;
const bumpy = Float32Array.from({ length: size * size }, (_, i) => Math.sin(i * 0.7) * 3 + (i % 5));

function collect(heights: Float32Array, maxError: number, maxSpan = 64) {
  const out: Array<[number, number, number]> = [];
  visitTriangles(triangleErrors(heights, size, maxSpan), size, maxError, (a, b, c) => out.push([a, b, c]));
  return out;
}
const point = (i: number) => [i % size, Math.floor(i / size)];
/** Twice the signed area seen from above; positive means the face points up (+Y). */
const up = ([a, b, c]: [number, number, number]) => {
  const [ax, az] = point(a), [bx, bz] = point(b), [cx, cz] = point(c);
  return (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
};

describe('adaptive city mesh', () => {
  it('covers the square exactly once with upward faces', () => {
    for (const maxError of [0, 1, 4, 1e9]) {
      const triangles = collect(bumpy, maxError);
      expect(triangles.every((t) => up(t) > 0)).toBe(true);
      expect(triangles.reduce((sum, t) => sum + up(t), 0)).toBe(2 * (size - 1) ** 2);
    }
  });
  it('has no cracks: every inner side is shared by exactly two triangles', () => {
    const sides = new Map<string, number>();
    for (const [a, b, c] of collect(bumpy, 2)) {
      for (const [p, q] of [[a, b], [b, c], [c, a]]) {
        const key = `${Math.min(p, q)}-${Math.max(p, q)}`;
        sides.set(key, (sides.get(key) ?? 0) + 1);
      }
    }
    const border = (i: number, j: number) => {
      const [ax, az] = point(i), [bx, bz] = point(j);
      return (ax === bx && (ax === 0 || ax === size - 1)) || (az === bz && (az === 0 || az === size - 1));
    };
    for (const [key, count] of sides) {
      const [i, j] = key.split('-').map(Number);
      expect(count).toBe(border(i, j) ? 1 : 2);
    }
  });
  it('merges flat ground but honours the longest allowed side', () => {
    const flat = new Float32Array(size * size);
    expect(collect(flat, 0.1)).toHaveLength(2);
    expect(collect(flat, 0.1, 8).length).toBeGreaterThanOrEqual(8);
  });
  it('fills the hole in the 30 m mesh and meets its edge', () => {
    const grid = { crs: 'EPSG:32651', cellSize: 30, width: 6, height: 6, west: 0, north: 180, originE: 90, originN: 90 };
    const heights = Float32Array.from({ length: 36 }, (_, i) => i);
    const header = parseCityHeader({ size, cellSize: 7.5, west: 45, north: 135, row0: 1, col0: 1, cells: 4, heightScale: 1, heightOffset: 0, bedMask: 200, waterVertices: 0 });
    const ground = createGround(grid, heights, { header, heights: new Float32Array(size * size).fill(100), channel: new Uint8Array(size * size) });
    expect(buildBaseGeometry(ground).index!.count / 6).toBe(25 - 16);
    const top = new Map<string, number>();
    for (const geometry of buildCityGeometries(ground)) {
      const p = geometry.getAttribute('position');
      for (let i = 0; i < p.count; i++) {
        const key = `${p.getX(i)},${p.getZ(i)}`;
        top.set(key, Math.max(top.get(key) ?? -Infinity, p.getY(i)));
      }
    }
    expect(top.get('-45,-45')).toBeCloseTo(heights[7]);
    expect(top.get('75,75')).toBeCloseTo(heights[35]);
    expect(top.get('15,15')).toBeCloseTo(100);
  });
});
