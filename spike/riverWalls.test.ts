import { describe, expect, it } from 'vitest';
import { STONE_LEAN, splitStations, stationAt, sweepProfile, wallFaceAt, wallSection, wallStations } from './riverWalls';

// Walking east, the land is to the north (-z).
const run = { line: [[0, 0], [10, 0], [20, 0]] as [number, number][], top: (x: number) => 4 + x / 10, bed: 0 };

describe('river walls', () => {
  it('puts the land on the left and takes the heights at each station', () => {
    const stations = wallStations(run);
    expect(stations).toHaveLength(11);
    for (const at of stations) {
      expect(at.nx).toBeCloseTo(0);
      expect(at.nz).toBeCloseTo(-1);
    }
    expect(stations[10]).toMatchObject({ x: 20, s: 20, top: 6, bed: 0 });
    expect(stationAt(stations, 5)).toMatchObject({ x: 5, top: 4.5 });
  });

  it('sweeps faces that meet the given levels', () => {
    const stations = wallStations(run);
    const geometry = sweepProfile(stations, ({ top, bed }) => [[-(top - bed) * STONE_LEAN, bed], [0, top]], 4);
    geometry.computeBoundingBox();
    const box = geometry.boundingBox!;
    expect(box.min.y).toBe(0);
    expect(box.max.y).toBe(6);
    // The river is to the south, and the slope reaches out to it.
    expect(box.max.z).toBeCloseTo(6 * STONE_LEAN);
    expect(geometry.index!.count / 6).toBe(10);
  });

  it('ignores repeated points and lines too short to build on', () => {
    expect(wallStations({ ...run, line: [[0, 0], [0, 0], [4, 0]] }).every((s) => Number.isFinite(s.nx))).toBe(true);
    expect(wallStations({ ...run, line: [[0, 0]] })).toEqual([]);
  });

  it('steps the slabs out at the ledge', () => {
    const above = wallFaceAt('slabs', 2.01, 4, 0);
    const below = wallFaceAt('slabs', 1.99, 4, 0);
    expect(wallFaceAt('slabs', 4, 4, 0)).toBeCloseTo(0);
    expect(above - below).toBeGreaterThan(1.4);
  });

  it('draws sections that reach from below the bed to the top', () => {
    for (const kind of ['slabs', 'stone', 'concrete'] as const) {
      const ys = wallSection(kind, 4, 0).map((p) => p[1]);
      expect(Math.min(...ys)).toBeLessThan(0);
      expect(Math.max(...ys)).toBeGreaterThanOrEqual(4);
    }
  });

  it('leaves openings in the guard wall', () => {
    const stations = wallStations({ line: [[0, 0], [20, 0]], top: 5, bed: 0 });
    const ends = (parts: { s: number }[][]) => parts.map((p) => [p[0].s, p[p.length - 1].s]);
    const cut = splitStations(stations, [[15, 30], [5, 8]]);
    expect(ends(cut.closed)).toEqual([[0, 5], [8, 15]]);
    expect(ends(cut.open)).toEqual([[5, 8], [15, 20]]);
    expect(splitStations(stations).closed).toEqual([stations]);
  });
});
