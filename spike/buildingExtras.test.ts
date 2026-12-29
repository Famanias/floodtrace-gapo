import { describe, expect, it } from 'vitest';
import type { BuildingKind, Footprint } from './buildingData';
import { addExtras, planFence } from './buildingExtras';
import type { DetailTier } from './buildingFacades';
import { MeshWriter, insideRing } from './buildingMesh';
import { planBuilding, type Site } from './buildingPlan';

const SHAPES = [
  [0, 0, 12, 0, 12, -8, 0, -8],
  [0, 0, 9, 0, 9, -7, 0, -7],
  [0, 0, 20, 0, 20, -8, 8, -8, 8, -20, 0, -20],
  [0, 0, 11, 0, 11, -8, 9.4, -8, 9.4, -10, 0, -10],
  [0, 0, 5, 0, 5, -4, 0, -4],
  [0, 0, 60, 0, 60, -30, 0, -30],
];
const KINDS: BuildingKind[] = ['house', 'house', 'house', 'other', 'commercial', 'industrial', 'school', 'apartments', 'tank', 'canopy'];
const footprint = (id: number): Footprint => ({
  id, kind: KINDS[id % KINDS.length]!, heightM: 3 + (id % 7), heightSource: 'satellite-estimate',
  outer: Float32Array.from(SHAPES[id % SHAPES.length]!), holes: [],
});
const slope = (x: number, z: number) => 10 + 0.06 * x - 0.04 * z;
/** A road runs along the front, 6 m from the houses, and a neighbor stands close on the right. */
const ROAD_Z = 6;
function street(id: number, gap = 1.3): Site {
  const left = Math.max(...SHAPES[id % SHAPES.length]!) + gap;
  const neighbor = [[left, 4], [left + 10, 4], [left + 10, -9], [left, -9]] as const;
  return {
    roadDistance: (_x, z) => (ROAD_Z - z > 12 ? Infinity : ROAD_Z - z),
    occupied: (x, z) => insideRing([x, z], neighbor),
    water: () => 0,
  };
}

function build(id: number, tier: DetailTier, site = street(id)) {
  const plan = planBuilding(footprint(id), slope, site);
  const writer = new MeshWriter();
  addExtras(writer, plan, tier);
  return { plan, geometry: writer.build(), triangles: writer.indices / 3 };
}
const TIERS = ['mid', 'near'] as const;
const IDS = Array.from({ length: 360 }, (_, k) => 1000 + 37 * k);

describe('addExtras', () => {
  it('stays within the triangle budgets', () => {
    for (const [tier, average, largest] of [['mid', 350, 2000], ['near', 1500, 8000]] as const) {
      const counts = IDS.map((id) => build(id, tier).triangles);
      expect(counts.reduce((a, b) => a + b) / counts.length).toBeLessThan(average);
      expect(Math.max(...counts)).toBeLessThan(largest);
      expect(Math.max(...counts)).toBeGreaterThan(100);
    }
  });

  it('writes finite positions and normals of unit length', () => {
    for (const id of IDS) {
      for (const tier of TIERS) {
        const { geometry } = build(id, tier);
        const { position, normal } = geometry.attributes;
        for (let i = 0; i < (position?.count ?? 0); i++) {
          if (!Number.isFinite(position!.getX(i) + position!.getY(i) + position!.getZ(i))) throw new Error(`position in ${id}`);
          if (Math.abs(Math.hypot(normal!.getX(i), normal!.getY(i), normal!.getZ(i)) - 1) > 0.03) throw new Error(`normal in ${id}`);
        }
      }
    }
  });

  it('keeps everything on the ground off the road and out of the neighbor', () => {
    for (const id of IDS) {
      const site = street(id);
      for (const tier of TIERS) {
        const { position } = build(id, tier).geometry.attributes;
        for (let i = 0; i < position!.count; i++) {
          const [x, y, z] = [position!.getX(i), position!.getY(i), position!.getZ(i)];
          if (y > slope(x, z) + 2.4) continue;
          if (site.roadDistance(x, z) < 1.6) throw new Error(`${tier} of ${id} stands ${site.roadDistance(x, z)} m from the road`);
          if (site.occupied(x, z, id)) throw new Error(`${tier} of ${id} stands in the neighbor's house`);
        }
      }
    }
  });

  it('puts nothing on a river bank or in the water', () => {
    let fences = 0;
    for (const id of IDS) {
      // The bank begins 2 m in front of the house.
      const site: Site = { ...street(id), roadDistance: () => Infinity, water: (_x, z) => (z < 2 ? 0 : z < 4 ? 100 : 255) };
      for (const tier of TIERS) {
        const { plan, geometry } = build(id, tier, site);
        const { position } = geometry.attributes;
        for (let i = 0; i < position!.count; i++) {
          const [x, y, z] = [position!.getX(i), position!.getY(i), position!.getZ(i)];
          if (y < slope(x, z) + 2.4 && z > 2.6) throw new Error(`${tier} of ${id} stands ${z - 2} m down the bank`);
        }
        if (planFence(plan)) fences++;
      }
    }
    expect(fences).toBeGreaterThan(0);
  });

  it('draws the same thing every time', () => {
    for (const id of IDS.slice(0, 60)) {
      for (const tier of TIERS) {
        const [first, second] = [build(id, tier).geometry, build(id, tier).geometry];
        expect(second.getAttribute('position').array).toEqual(first.getAttribute('position').array);
        expect(second.getAttribute('color').array).toEqual(first.getAttribute('color').array);
      }
    }
  });
});

describe('planFence', () => {
  const plans = IDS.map((id) => planBuilding(footprint(id), slope, street(id, 3)));

  it('gives some houses a fence, with a gate in front of the door and room for a porch', () => {
    let fences = 0;
    for (const plan of plans) {
      const fence = planFence(plan);
      if (!fence) continue;
      fences++;
      expect(['house', 'industrial']).toContain(plan.style.wall);
      const wall = plan.walls.find((w) => w.front && w.doorBay < 30)!;
      const spot = (p: readonly [number, number]) => [
        (p[0] - wall.a[0]) * wall.along[0] + (p[1] - wall.a[1]) * wall.along[1],
        (p[0] - wall.a[0]) * wall.out[0] + (p[1] - wall.a[1]) * wall.out[1],
      ] as const;
      const door = (wall.doorBay + 0.5) * wall.bayM;
      const gates = fence.panels.filter((panel) => panel.gate);
      expect(gates.length).toBeGreaterThan(0);
      for (const gate of gates) expect(spot(gate.a)[1]).toBeGreaterThan(2.6);
      if (plan.style.wall === 'house') expect(Math.min(...gates.map((g) => Math.abs((spot(g.a)[0] + spot(g.b)[0]) / 2 - door)))).toBeLessThan(1.2);
      for (const { a, b } of fence.panels) {
        for (const t of [0.1, 0.5, 0.9]) expect(insideRing([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], plan.ring)).toBe(false);
      }
    }
    expect(fences).toBeGreaterThan(30);
    expect(fences).toBeLessThan(plans.length / 2);
  });

  it('leaves out the fence where a neighbor or a road is in the way', () => {
    const tight: Site = { ...street(0), roadDistance: (_x, z) => 3 - z };
    const crowded: Site = { ...street(0), occupied: (_x, z) => z > 2 };
    for (const id of IDS) {
      for (const site of [tight, crowded]) {
        const plan = planBuilding(footprint(id), slope, site);
        const front = plan.walls.find((wall) => wall.front);
        if (front && front.out[1] > 0.9) expect(planFence(plan)).toBeUndefined();
      }
    }
  });
});
