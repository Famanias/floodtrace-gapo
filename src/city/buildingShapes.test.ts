import { describe, expect, it } from 'vitest';
import type { BuildingKind, Footprint } from './buildingData';
import { MeshWriter, SURFACE, WALL_FLAG, ringArea, splitIntoQuads } from './buildingMesh';
import { addBuilding } from './buildingShapes';
import { chooseStyle, seeded } from './buildingStyle';

/** Outer rings run counterclockwise on a map, so z decreases to the north. */
const RECTANGLE = [0, 0, 12, 0, 12, -8, 0, -8];
const L_SHAPE = [0, 0, 20, 0, 20, -8, 8, -8, 8, -20, 0, -20];

function footprint(id: number, points: number[], extra: Partial<Footprint> = {}): Footprint {
  return { id, kind: 'house', heightM: 5, heightSource: 'satellite-estimate', outer: Float32Array.from(points), holes: [], ...extra };
}

function build(shape: Footprint, ground = (_x: number, _z: number) => 10) {
  const writer = new MeshWriter();
  addBuilding(writer, shape, ground);
  const geometry = writer.build();
  return {
    geometry,
    position: geometry.getAttribute('position'),
    normal: geometry.getAttribute('normal'),
    color: geometry.getAttribute('color'),
    info: geometry.getAttribute('info'),
  };
}

const pairs = (points: number[]) => Array.from({ length: points.length / 2 }, (_, i) => [points[i * 2]!, points[i * 2 + 1]!] as const);

describe('seeded', () => {
  it('repeats for the same id and spreads across the range', () => {
    expect(seeded(42, 1)).toBe(seeded(42, 1));
    const values = Array.from({ length: 2000 }, (_, i) => seeded(i, 6));
    expect(Math.min(...values)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...values)).toBeLessThan(1);
    expect(values.reduce((a, b) => a + b) / values.length).toBeCloseTo(0.5, 1);
  });
});

describe('chooseStyle', () => {
  it('uses several roof shapes for houses and a flat roof for towers', () => {
    const roofs = new Set(Array.from({ length: 200 }, (_, id) => chooseStyle(id, 'house', 80, 5).roof));
    expect(roofs).toEqual(new Set(['gable', 'hip', 'shed', 'flat']));
    for (let id = 0; id < 50; id++) expect(chooseStyle(id, 'other', 400, 25).roof).toBe('flat');
  });
  it('falls back to a flat roof when the shape cannot carry a pitched one', () => {
    for (let id = 0; id < 50; id++) expect(chooseStyle(id, 'house', 80, 5, false).roof).toBe('flat');
  });
});

describe('splitIntoQuads', () => {
  it('keeps the whole area when it cuts an L into wings', () => {
    const quads = splitIntoQuads(pairs(L_SHAPE))!;
    expect(quads).toHaveLength(2);
    expect(quads.reduce((sum, q) => sum + ringArea(q), 0)).toBeCloseTo(ringArea(pairs(L_SHAPE)), 3);
  });
  it('gives up on a triangle', () => {
    expect(splitIntoQuads(pairs([0, 0, 10, 0, 5, -8]))).toBeUndefined();
  });
});

describe('addBuilding', () => {
  const kinds: BuildingKind[] = ['other', 'house', 'commercial', 'industrial', 'school', 'church', 'canopy', 'tank', 'civic', 'apartments'];

  it('gives every roof exactly one color', () => {
    for (let id = 0; id < 300; id++) {
      const { color, info } = build(footprint(id, id % 2 ? RECTANGLE : L_SHAPE, { kind: kinds[id % kinds.length]! }));
      const colors = new Set<string>();
      for (let i = 0; i < info.count; i++) {
        if (info.getX(i) === SURFACE.metalRoof || info.getX(i) === SURFACE.concrete) colors.add(`${color.getX(i)},${color.getY(i)},${color.getZ(i)}`);
      }
      expect(colors.size).toBe(1);
    }
  });

  it('points every roof plane up and every normal to unit length', () => {
    for (let id = 0; id < 300; id++) {
      const { normal, info, position } = build(footprint(id, id % 2 ? RECTANGLE : L_SHAPE));
      for (let i = 0; i < info.count; i++) {
        expect(Number.isFinite(position.getX(i) + position.getY(i) + position.getZ(i))).toBe(true);
        expect(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i))).toBeCloseTo(1, 1);
        if (info.getX(i) === SURFACE.metalRoof) expect(normal.getY(i)).toBeGreaterThan(0.5);
      }
    }
  });

  it('points walls away from the building', () => {
    const { normal, info, position } = build(footprint(7, RECTANGLE));
    for (let i = 0; i < info.count; i++) {
      if (info.getX(i) < WALL_FLAG) continue;
      const outwards = (position.getX(i) - 6) * normal.getX(i) + (position.getZ(i) + 4) * normal.getZ(i);
      expect(outwards).toBeGreaterThan(0);
    }
  });

  it('starts below the lowest ground and keeps close to the given height', () => {
    const slope = (x: number) => 10 + x * 0.2;
    for (let id = 0; id < 100; id++) {
      const { geometry } = build(footprint(id, RECTANGLE, { heightM: 6 }), slope);
      geometry.computeBoundingBox();
      const { min, max } = geometry.boundingBox!;
      expect(min.y).toBeCloseTo(9.5, 3);
      // The ground floor is level with the door, between 10 and 12.4 m. Roofs, parapets and rooftop tanks may add up to 3 m.
      expect(max.y).toBeGreaterThan(16.5);
      expect(max.y).toBeLessThan(21.5);
    }
  });

  it('draws footprints with a courtyard', () => {
    const { geometry } = build(footprint(3, [0, 0, 20, 0, 20, -20, 0, -20], { holes: [Float32Array.from([5, -5, 5, -15, 15, -15, 15, -5])] }));
    expect(geometry.getIndex()!.count).toBeGreaterThan(60);
  });
});
