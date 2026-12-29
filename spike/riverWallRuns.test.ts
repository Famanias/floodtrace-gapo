import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseBankRuns, pressGround, toWallRun, wallHeightAt, wallOutlines, type BankRun } from './riverWallRuns';
import { wallFaceAt, wallStations } from './riverWalls';
import type { GridInfo } from '../src/geo/grid';
import type { CityHeader } from '../src/geo/ground';

// The water's edge runs east, with the land to the north (-z).
const bank: BankRun = { river: 'r', side: 'right', kind: 'slabs', sure: 'listed', points: [[0, 0, 1, 5, 2], [10, 0, 1, 5, 2], [20, 0, 1, 5, 2]] };

describe('river walls of the city', () => {
  it('puts the face just into the water at low water, on the land side', () => {
    const run = toWallRun(bank);
    const [at] = wallStations(run);
    expect(at.z).toBeLessThan(0);
    expect(at.z - wallFaceAt('slabs', 1, at.top, at.bed) * 1).toBeGreaterThan(0);
    expect(-at.z + wallFaceAt('slabs', 1, at.top, at.bed)).toBeCloseTo(-0.3);
    expect(wallOutlines([bank])).toHaveLength(2);
  });

  it('presses the ground down under a wall and leaves the rest alone', () => {
    const size = 17;
    const header = { size, cellSize: 3.75, west: 0, north: 0 } as CityHeader;
    const grid = { originE: 30, originN: -30 } as GridInfo;
    const flat = new Float32Array(size * size).fill(6);
    const pressed = pressGround(flat, header, grid, [bank]);
    // The sample at x 7.5, z 0 is at the foot of the wall.
    expect(pressed[8 * size + 10]).toBeLessThan(1.5);
    expect(pressed[0]).toBe(6);
    expect(flat[8 * size + 10]).toBe(6);
  });

  it('knows the height of each face', () => {
    expect(wallHeightAt('concrete', -0.2, 5, 0)).toBe(5);
    expect(wallHeightAt('stone', -0.93, 5, 0)).toBeCloseTo(4);
    expect(wallHeightAt('slabs', -3, 5, 0)).toBeCloseTo(2.5);
    for (const d of [-6, -5, -1]) expect(wallFaceAt('slabs', wallHeightAt('slabs', d, 5, 0), 5, 0)).toBeCloseTo(d, 1);
  });

  it('opens the guard wall where a road passes over', () => {
    expect(toWallRun({ ...bank, open: [[0.5, 1.2]] }).open).toEqual([[5, 12]]);
    expect(() => parseBankRuns({ runs: [{ ...bank, open: [[1, 3]] }] })).toThrow();
  });

  it('rejects broken files', () => {
    expect(() => parseBankRuns({})).toThrow();
    expect(() => parseBankRuns({ runs: [{ kind: 'slabs', points: [[0, 0, 1, 5]] }] })).toThrow();
  });

  it('reads the committed walls, which leave most banks as earth', () => {
    const runs = parseBankRuns(JSON.parse(readFileSync('public/data/terrain/river-walls.json', 'utf8')));
    let metres = 0;
    for (const { points } of runs) {
      for (const [, , level, top] of points) expect(top - level).toBeGreaterThan(1);
      for (let i = 1; i < points.length; i++) metres += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    }
    expect(metres).toBeGreaterThan(5000);
    expect(metres).toBeLessThan(15000);
  });
});
