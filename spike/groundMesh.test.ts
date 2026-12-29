import { describe, expect, it } from 'vitest';
import { createGround, parseCityHeader } from '../src/geo/ground';
import { baseTriangles, buildBaseGeometry, buildCityGeometries, openDitches, triangleErrors, visitTriangles } from './groundMesh';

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
  it('keeps narrow ditches open without tearing the mesh', () => {
    // A ditch one sample wide, running down the diagonal through land that rises beside it.
    const east = (i: number) => point(i)[0]! - point(i)[1]! - 1;
    const heights = Float32Array.from({ length: size * size }, (_, i) => Math.min(3, Math.abs(east(i)) * 2));
    const channel = Uint8Array.from(heights, (h) => (h < 3 ? 1 : 0));
    const flat = collect(heights, 0.1).flat();
    const before = flat.slice();
    openDitches(flat, heights, channel, size);
    expect(flat).not.toEqual(before);
    const sides = new Map<string, number>();
    let ridges = 0;
    let area = 0;
    for (let k = 0; k < flat.length; k += 3) {
      const t = flat.slice(k, k + 3) as [number, number, number];
      expect(up(t)).toBeGreaterThan(0);
      area += up(t);
      t.forEach((p, i) => {
        const q = t[(i + 1) % 3]!;
        if (heights[p]! > 1 && heights[q]! > 1 && Math.sign(east(p)) !== Math.sign(east(q))) ridges++;
        const key = `${Math.min(p, q)}-${Math.max(p, q)}`;
        sides.set(key, (sides.get(key) ?? 0) + 1);
      });
    }
    expect(area).toBe(2 * (size - 1) ** 2);
    expect(ridges).toBe(0);
    const inner = [...sides].filter(([key]) => {
      const [[ax, ay], [bx, by]] = key.split('-').map((i) => point(Number(i))) as [[number, number], [number, number]];
      return !((ax === bx && (ax === 0 || ax === size - 1)) || (ay === by && (ay === 0 || ay === size - 1)));
    });
    expect(inner.every(([, count]) => count === 2)).toBe(true);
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

describe('30 m mesh', () => {
  const n = 26;
  const grid = { crs: 'EPSG:32651', cellSize: 30, width: n, height: n, west: 0, north: 30 * n, originE: 0, originN: 0 };
  // Rough in one corner and even elsewhere, so that merged blocks and single cells meet.
  const heights = Float32Array.from({ length: n * n }, (_, i) => (i % n < 9 && i < 9 * n ? Math.sin(i * 1.7) * 20 : (i % n) * 2));
  const header = parseCityHeader({ size: 17, cellSize: 7.5, west: 0, north: 0, row0: 14, col0: 13, cells: 4, heightScale: 1, heightOffset: 0, bedMask: 200, waterVertices: 0 });
  const ground = { grid, heights, sample: () => 0, channelAt: () => 0, city: { header, heights: new Float32Array(17 * 17), channel: new Uint8Array(17 * 17) } };
  const at = (i: number): [number, number] => [Math.floor(i / n), i % n];

  it('covers the same ground with fewer triangles and no cracks', () => {
    const full = baseTriangles(ground, 0);
    const merged = baseTriangles(ground, 1);
    expect(full.length / 6).toBe(25 * 25 - 16);
    expect(merged.length).toBeLessThan(full.length * 0.6);
    const sides = new Map<string, number>();
    let area = 0;
    for (let k = 0; k < merged.length; k += 3) {
      const corners = merged.slice(k, k + 3);
      const [[ar, ac], [br, bc], [cr, cc]] = corners.map(at) as [[number, number], [number, number], [number, number]];
      const up = (br - ar) * (cc - ac) - (bc - ac) * (cr - ar);
      expect(up).toBeGreaterThan(0);
      area += up / 2;
      corners.forEach((p, i) => {
        const q = corners[(i + 1) % 3]!;
        const key = `${Math.min(p, q)}-${Math.max(p, q)}`;
        sides.set(key, (sides.get(key) ?? 0) + 1);
      });
    }
    expect(area).toBe(25 * 25 - 16);
    for (const [key, count] of sides) {
      if (count === 2) continue;
      const [[ar, ac], [br, bc]] = key.split('-').map(Number).map(at) as [[number, number], [number, number]];
      const outside = (ar === br && (ar === 0 || ar === n - 1)) || (ac === bc && (ac === 0 || ac === n - 1));
      const aroundHole = [ar, br].every((r) => r >= 14 && r <= 18) && [ac, bc].every((c) => c >= 13 && c <= 17) && Math.abs(ar - br) + Math.abs(ac - bc) === 1;
      expect(outside || aroundHole).toBe(true);
    }
  });
});
