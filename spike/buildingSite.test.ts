import { describe, expect, it } from 'vitest';
import type { Footprint } from './buildingData';
import { planBuilding } from './buildingPlan';
import { createSite } from './buildingSite';

const rectangle = (id: number, x: number, z: number, width: number, depth: number, extra: Partial<Footprint> = {}): Footprint => ({
  id, kind: 'house', heightM: 5, heightSource: 'satellite-estimate',
  outer: Float32Array.from([x, z, x + width, z, x + width, z - depth, x, z - depth]), holes: [], ...extra,
});

describe('createSite', () => {
  it('finds the building that covers a point, but not the one that asks', () => {
    // The triangle covers only half of its bounding box.
    const triangle = rectangle(3, 0, 0, 1, 1, { outer: Float32Array.from([100, 0, 120, 0, 100, -20]) });
    const site = createSite([rectangle(1, 0, 0, 10, 8), rectangle(2, -4000, 2500, 90, 70), triangle]);
    expect(site.occupied(5, -4, 9)).toBe(true);
    expect(site.occupied(5, -4, 1)).toBe(false);
    expect(site.occupied(5, 4, 9)).toBe(false);
    for (const x of [-3999, -3950, -3911]) expect(site.occupied(x, 2460, 9)).toBe(true);
    expect(site.occupied(104, -4, 9)).toBe(true);
    expect(site.occupied(116, -16, 9)).toBe(false);
  });

  it('leaves courtyards free', () => {
    const courtyard = Float32Array.from([10, -10, 10, -20, 20, -20, 20, -10]);
    const site = createSite([rectangle(1, 0, 0, 30, 30, { holes: [courtyard] })]);
    expect(site.occupied(5, -15, 9)).toBe(true);
    expect(site.occupied(15, -15, 9)).toBe(false);
  });

  it('answers the same as a plain search over all buildings', () => {
    const footprints = Array.from({ length: 400 }, (_, i) => rectangle(i, (i % 20) * 13 - 130, Math.floor(i / 20) * 11 - 110, 5 + (i % 9), 4 + (i % 7)));
    const site = createSite(footprints);
    for (let k = 0; k < 5000; k++) {
      const x = ((k * 37) % 3000) / 10 - 149.97;
      const z = ((k * 91) % 2600) / 10 - 129.97;
      const covered = footprints.some(({ id, outer }) => id !== 7 && x > outer[0]! && x < outer[2]! && z < outer[1]! && z > outer[5]!);
      expect(site.occupied(x, z, 7)).toBe(covered);
    }
  });

  it('passes on the distance to the road, or none without roads', () => {
    expect(createSite([], { edgeDistance: (x, z) => x + z }).roadDistance(2, 3)).toBe(5);
    expect(createSite([]).roadDistance(2, 3)).toBe(Infinity);
  });
});

describe('a row of houses along a street', () => {
  // The street runs from west to east, south of the houses.
  const houses = Array.from({ length: 5 }, (_, i) => rectangle(i + 1, i * 8, 0, 8, 12));
  const site = createSite(houses, { edgeDistance: (_x, z) => (Math.abs(z - 5) < 14 ? Math.abs(z - 5) - 2 : Infinity) });
  const plans = houses.map((house) => planBuilding(house, () => 0, site));

  it('turns every front door to the street', () => {
    for (const plan of plans) {
      const fronts = plan.walls.filter((wall) => wall.front);
      expect(fronts).toHaveLength(1);
      expect(fronts[0]!.out[1]).toBeCloseTo(1);
      expect(fronts[0]!.doorBay).toBeLessThan(fronts[0]!.bays);
    }
  });

  it('closes the walls that stand against a neighbor', () => {
    const blind = plans.map((plan) => plan.walls.filter((wall) => wall.blind).length);
    expect(blind).toEqual([1, 2, 2, 2, 1]);
  });
});
