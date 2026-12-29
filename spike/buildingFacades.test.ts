import { describe, expect, it } from 'vitest';
import { BUILDING_KINDS, type Footprint } from './buildingData';
import { addFacade, type DetailTier } from './buildingFacades';
import { MeshWriter, SURFACE, insideRing, onRing, type Vec2 } from './buildingMesh';
import { OPEN_SITE, planBuilding, type BuildingPlan, type Site } from './buildingPlan';
import { SIGN_COUNT } from './buildingSigns';
import { seeded } from './buildingStyle';

const TIERS: DetailTier[] = ['mid', 'near'];

/** A plain or L-shaped building of a believable size, with its south wall on z = 0. */
function footprint(id: number, kind: Footprint['kind'], large = false): Footprint {
  const w = (large ? 40 : 6) + (large ? 60 : 9) * seeded(id, 900);
  const d = (large ? 20 : 6) + (large ? 30 : 6) * seeded(id, 901);
  const plain = [0, 0, w, 0, w, -d, 0, -d];
  const bent = [0, 0, w, 0, w, -d, w / 2, -d, w / 2, -d * 1.7, 0, -d * 1.7];
  return {
    id, kind, heightM: 3 + (large ? 12 : 6) * seeded(id, 902), heightSource: 'satellite-estimate',
    outer: Float32Array.from(seeded(id, 903) < 0.7 ? plain : bent), holes: [],
  };
}

function draw(plan: BuildingPlan, tier: DetailTier) {
  const out = new MeshWriter();
  addFacade(out, plan, tier);
  const geometry = out.build();
  return { triangles: out.indices / 3, position: geometry.getAttribute('position'), normal: geometry.getAttribute('normal'), info: geometry.getAttribute('info') };
}

const slope = (x: number, z: number) => 10 + 0.12 * x - 0.08 * z;
const average = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

describe('addFacade', () => {
  it.each([...BUILDING_KINDS])('stays within the triangle budget for %s', (kind) => {
    for (const large of [false, true]) {
      const plans = Array.from({ length: 100 }, (_, id) => planBuilding(footprint(id, kind, large), slope));
      const [mid, near] = TIERS.map((tier) => plans.map((plan) => draw(plan, tier).triangles)) as [number[], number[]];
      expect(Math.max(...mid)).toBeLessThan(1700);
      expect(Math.max(...near)).toBeLessThan(8000);
      if (kind !== 'house' || large) continue;
      // On open ground every part fits. Between real neighbors the average is about 40% lower.
      expect(average(mid)).toBeLessThan(450);
      expect(average(near)).toBeLessThan(1900);
      expect(average(near)).toBeGreaterThan(300);
    }
  });

  it('writes finite positions, unit normals and known signs', () => {
    for (let id = 0; id < 240; id++) {
      const plan = planBuilding(footprint(id, BUILDING_KINDS[id % BUILDING_KINDS.length]!, id % 7 === 0), slope);
      for (const tier of TIERS) {
        const { position, normal, info } = draw(plan, tier);
        let bad = 0;
        for (let i = 0; i < position.count; i++) {
          if (!Number.isFinite(position.getX(i) + position.getY(i) + position.getZ(i))) bad++;
          if (Math.abs(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i)) - 1) > 0.02) bad++;
          if (info.getX(i) === SURFACE.sign && info.getW(i) >= SIGN_COUNT) bad++;
        }
        expect(bad).toBe(0);
      }
    }
  });

  it('keeps the pavement and the road free', () => {
    for (let id = 0; id < 400; id++) {
      const edge = 0.3 + 5 * seeded(id, 910);
      const site: Site = { ...OPEN_SITE, roadDistance: (_x, z) => edge - z };
      const kind = BUILDING_KINDS[id % BUILDING_KINDS.length]!;
      const plan = planBuilding(footprint(id, id % 2 ? 'house' : kind), () => 0, site);
      for (const tier of TIERS) {
        const { position } = draw(plan, tier);
        for (let i = 0; i < position.count; i++) {
          const z = position.getZ(i);
          // Casings and other parts that lie on the wall belong to the wall.
          if (z < 0.36) continue;
          const least = position.getY(i) < 2.4 ? 1.6 : 0.4;
          if (edge - z < least) expect.fail(`${tier} ${plan.style.wall} ${id}: ${(edge - z).toFixed(2)} m from the road at height ${position.getY(i).toFixed(2)}`);
        }
      }
    }
  });

  it('keeps porches, steps and stairs off river banks', () => {
    const site: Site = { ...OPEN_SITE, water: (_x, z) => (z < 0.5 ? 0 : 150) };
    for (let id = 0; id < 200; id++) {
      const plan = planBuilding(footprint(id, id % 3 ? 'house' : 'commercial'), () => 0, site);
      for (const tier of TIERS) {
        const { position } = draw(plan, tier);
        for (let i = 0; i < position.count; i++) {
          if (position.getY(i) < 0.3 && position.getZ(i) > 0.75) expect.fail(`${tier} ${id} stands ${position.getZ(i)} m out on the bank`);
        }
      }
    }
  });

  it('does not reach into a neighbor', () => {
    const neighbor: Vec2[] = [[-20, 1.2], [40, 1.2], [40, 9], [-20, 9]].map(([x, z]): Vec2 => [x!, z!]).reverse();
    const site: Site = { ...OPEN_SITE, occupied: (x, z) => insideRing([x, z], neighbor) };
    for (let id = 0; id < 200; id++) {
      const plan = planBuilding(footprint(id, id % 3 ? 'house' : 'commercial'), () => 0, site);
      for (const tier of TIERS) {
        const { position } = draw(plan, tier);
        let reach = 0;
        for (let i = 0; i < position.count; i++) reach = Math.max(reach, position.getZ(i));
        expect(reach).toBeLessThan(1.2);
      }
    }
  });

  it('carries porches and balconies down to sloping ground', () => {
    // Feet of posts, slabs and steps end in the ground, but not far below it.
    let standing = 0;
    for (let id = 0; id < 120; id++) {
      const plan = planBuilding(footprint(id, 'house'), slope);
      const { position } = draw(plan, 'mid');
      for (let i = 0; i < position.count; i++) {
        const p: Vec2 = [position.getX(i), position.getZ(i)];
        if (insideRing(p, plan.ring) || onRing(p, plan.ring)) continue;
        const above = position.getY(i) - slope(...p);
        expect(above).toBeGreaterThan(-3);
        if (above < 0) standing++;
      }
    }
    expect(standing).toBeGreaterThan(500);
  });

  it('draws the same parts every time, and different ones on different houses', () => {
    const seen = new Set<number>();
    for (let id = 0; id < 40; id++) {
      const shape = { ...footprint(1, 'house'), id };
      const twice = [0, 1].map(() => draw(planBuilding(shape, slope), 'near'));
      expect(twice[0]!.position.array).toEqual(twice[1]!.position.array);
      seen.add(twice[0]!.triangles);
    }
    expect(seen.size).toBeGreaterThan(30);
  });

  it('leaves tanks and open roofs alone', () => {
    for (const kind of ['tank', 'canopy'] as const) {
      const plan = planBuilding(footprint(5, kind), slope);
      for (const tier of TIERS) expect(draw(plan, tier).triangles).toBe(0);
    }
  });
});
