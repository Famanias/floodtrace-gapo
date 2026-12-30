import { describe, expect, it } from 'vitest';
import type { Footprint } from './buildingData';
import { ringArea, type Vec2 } from './buildingMesh';
import { planBuilding } from './buildingPlan';
import { createSite } from './buildingSite';
import { terraces } from './buildingTerraces';

const block = (width: number, depth: number, extra: Partial<Footprint> = {}): Footprint => ({
  id: 7, kind: 'other', heightM: 7.5, heightSource: 'satellite-estimate',
  outer: Float32Array.from([0, 0, width, 0, width, -depth, 0, -depth]), holes: [], ...extra,
});
/** Climbs 8 m in 10 toward the north. */
const hill = (_x: number, z: number) => 50 - 0.8 * z;
const ringOf = ({ outer }: Footprint): Vec2[] => Array.from({ length: outer.length / 2 }, (_, i) => [outer[2 * i]!, outer[2 * i + 1]!]);
const site = createSite([block(30, 30)]);

describe('terraces', () => {
  it('leaves buildings on nearly level ground, over water, with courtyards and large halls whole', () => {
    const shape = block(30, 30);
    expect(terraces(shape, () => 5)).toEqual([shape]);
    expect(terraces(shape, hill, () => 255)).toEqual([shape]);
    const hall = block(60, 40);
    expect(terraces(hall, hill)).toEqual([hall]);
    const yard = block(30, 30, { holes: [Float32Array.from([5, -5, 5, -9, 9, -9, 9, -5])] });
    expect(terraces(yard, hill)).toEqual([yard]);
  });

  it('steps a large building down the hill and keeps its area, id and height', () => {
    const parts = terraces(block(30, 30), hill);
    expect(parts.length).toBeGreaterThan(3);
    expect(parts.reduce((sum, part) => sum + ringArea(ringOf(part)), 0)).toBeCloseTo(900, 1);
    for (const part of parts) {
      expect(part).toMatchObject({ id: 7, heightM: 7.5 });
      const { levels, rise } = planBuilding(part, hill, site);
      expect(levels.eave + 0.75 * rise - levels.floor).toBeLessThan(7.5 + 3);
    }
  });

  it('puts no door in a wall between two parts', () => {
    const whole = block(30, 30);
    for (const part of terraces(whole, hill)) {
      for (const wall of planBuilding(part, hill, site).walls.filter((w) => w.front)) {
        const [x, z] = [(wall.a[0] + wall.b[0]) / 2 + wall.out[0], (wall.a[1] + wall.b[1]) / 2 + wall.out[1]];
        expect(x > 0 && x < 30 && z < 0 && z > -30).toBe(false);
      }
    }
  });
});

describe('a small house on a hill', () => {
  it('has its front door at the height of the ground outside', () => {
    for (let id = 0; id < 60; id++) {
      const plan = planBuilding(block(8, 8, { id }), hill);
      const door = plan.walls.find((wall) => wall.front)!;
      const t = (door.doorBay + 0.5) / door.bays;
      const z = door.a[1] + (door.b[1] - door.a[1]) * t + door.out[1] * 0.5;
      expect(Math.abs(hill(0, z) - plan.levels.floor)).toBeLessThan(0.7);
    }
  });
});
