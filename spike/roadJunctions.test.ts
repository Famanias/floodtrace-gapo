import { describe, expect, it } from 'vitest';
import { breaksAlong, edgeOpen, findJunctions, placeAt } from './roadJunctions';
import type { RoadLine } from './roadNetwork';
import { HALF_WIDTH } from './roadNetwork';

const road = (roadClass: RoadLine['roadClass'], ...points: Array<[number, number]>): RoadLine => ({ roadClass, halfWidth: HALF_WIDTH[roadClass], points });

/** Metres from a point to the nearest carriageway edge of a set of straight lines. */
function gap(lines: RoadLine[], x: number, z: number): number {
  return Math.min(...lines.flatMap((line) => line.points.slice(1).map((b, i) => {
    const a = line.points[i];
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz)));
    return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t) - line.halfWidth;
  })));
}

describe('road junctions', () => {
  const tee = [road('major', [-100, 0], [0, 0], [100, 0]), road('minor', [0, 0], [10, 90])];
  const cross = [road('major', [-100, 0], [0, 0], [100, 0]), road('major', [0, -100], [0, 0], [0, 100])];

  it('rounds both corners of a side road, touching each road at its edge', () => {
    const { corners } = findJunctions(tee);
    expect(corners).toHaveLength(2);
    for (const corner of corners) {
      for (const [x, z] of [corner.arc[0], corner.arc.at(-1)!]) expect(gap(tee, x, z)).toBeCloseTo(0, 1);
      for (const [x, z] of corner.arc.slice(1, -1)) expect(gap(tee, x, z)).toBeGreaterThan(0);
      // The feet name the same places as the arc's ends.
      for (const [foot, at] of [[corner.from, corner.arc[0]], [corner.to, corner.arc.at(-1)!]] as const) {
        const line = tee[foot.line];
        const [a, b] = [line.points[0], line.points.at(-1)!];
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const [tx, tz] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
        expect(a[0] + tx * foot.s + tz * line.halfWidth * foot.side).toBeCloseTo(at[0], 3);
        expect(a[1] + tz * foot.s - tx * line.halfWidth * foot.side).toBeCloseTo(at[1], 3);
      }
    }
  });

  it('keeps the bigger road painted past a side road, and stops the side road at a crossing', () => {
    const { lines } = findJunctions(tee);
    expect(placeAt(lines[0], 100).stop).toBe(1000);
    expect(placeAt(lines[1], 0).stop).toBeLessThan(-HALF_WIDTH.major);
    expect(placeAt(lines[1], 40)).toMatchObject({ cross: 1, ahead: -1 });
    expect(placeAt(lines[1], 40).stop).toBeGreaterThan(20);
  });

  it('gives all four arms of a big crossroads a mouth and a crossing', () => {
    const { lines, corners } = findJunctions(cross);
    expect(corners).toHaveLength(4);
    for (const info of lines) {
      expect(placeAt(info, 60)).toMatchObject({ cross: 1, ahead: 1 });
      expect(placeAt(info, 140)).toMatchObject({ cross: 1, ahead: -1 });
      expect(placeAt(info, 100).stop).toBeLessThan(0);
    }
  });

  it('shuts only the edge a side road opens on', () => {
    const { lines } = findJunctions(tee);
    // The side road leaves towards +z, which is the right of a road running towards +x.
    expect(edgeOpen(lines[0], -1, 103)).toBe(0);
    expect(edgeOpen(lines[0], 1, 103)).toBe(1);
    expect(edgeOpen(lines[0], -1, 130)).toBe(1);
  });

  it('treats a road split into two lines as one', () => {
    const { lines, corners } = findJunctions([road('minor', [-50, 0], [0, 0]), road('minor', [0, 0], [50, 1])]);
    expect(corners).toHaveLength(0);
    expect(lines[0].partners.has(1)).toBe(true);
    expect(lines[0].end).toEqual({ cap: false, dead: false });
    expect(lines[0].start).toEqual({ cap: true, dead: true });
    expect(breaksAlong(lines[0])).toHaveLength(0);
  });

  it('paints no lanes or crossings on a roundabout, only on the roads into it', () => {
    const ring = Array.from({ length: 13 }, (_, i): [number, number] => [15 * Math.cos((i * Math.PI) / 6), 15 * Math.sin((i * Math.PI) / 6)]);
    const { lines } = findJunctions([road('major', ...ring), road('major', [15, 0], [120, 0]), road('major', ring[6], [-120, 0])]);
    expect(lines[0].unmarked).toBe(true);
    expect(placeAt(lines[0], 20).stop).toBeLessThan(0);
    expect(placeAt(lines[1], 50)).toMatchObject({ cross: 1, ahead: -1 });
  });

  it('draws a corner tighter, or not at all, where a building stands on it', () => {
    const radii = (from: number) => findJunctions(tee, (x, z) => x > 3.25 + from && z > 4.75 + from).corners.map((c) => c.radius);
    const [free] = findJunctions(tee).corners.map((c) => c.radius);
    expect(Math.min(...radii(1))).toBeLessThan(free);
    expect(radii(1)).toHaveLength(2);
    expect(radii(0)).toHaveLength(1);
  });

  it('measures each arm by its width at the junction', () => {
    const narrowing: RoadLine = { roadClass: 'minor', halfWidth: 3.25, points: [[0, 0], [0, 40], [0, 90]], halfWidths: [2, 2, 3.25] };
    const { corners } = findJunctions([tee[0], narrowing]);
    for (const { tip } of corners) expect(Math.abs(tip[0])).toBeCloseTo(2);
  });
});
