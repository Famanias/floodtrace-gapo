import { describe, expect, it } from 'vitest';
import { LEAF_CELL, paintLeafAtlas } from './leafAtlas';
import { COMPANIONS, FIRST_PATCH, GROUND_PLANT, PLANT, PLANT_KINDS, writeGroundPlant, writePlant, type PlantKind } from './models';

const single = Object.entries(PLANT).filter(([, kind]) => kind < FIRST_PATCH);

describe('plant models', () => {
  it.each(single)('%s stays within its triangle budget and stands on the ground', (_, kind) => {
    const near = writePlant(kind, 'near');
    const mid = writePlant(kind, 'mid');
    expect(near.triangles).toBeLessThanOrEqual(760);
    expect(mid.triangles).toBeLessThanOrEqual(180);
    expect(mid.triangles).toBeLessThan(near.triangles);
    const geometry = near.build();
    geometry.computeBoundingBox();
    expect(geometry.boundingBox!.min.y).toBeLessThan(0.15);
    for (const name of ['position', 'normal', 'uv', 'color', 'flex']) {
      expect(Array.from(geometry.getAttribute(name).array).every(Number.isFinite), name).toBe(true);
    }
  });
  it('looks the same from far as from near: both versions have about the same size', () => {
    for (const [name, kind] of single) {
      const near = writePlant(kind, 'near').extent();
      const mid = writePlant(kind, 'mid').extent();
      expect(mid.top / near.top, name).toBeGreaterThan(0.85);
      expect(mid.top / near.top, name).toBeLessThan(1.2);
    }
  });
  it('gives every kind one picture column and patches several trees', () => {
    expect(new Set(Object.values(PLANT)).size).toBe(PLANT_KINDS);
    for (let kind = FIRST_PATCH; kind < PLANT_KINDS; kind++) {
      expect(COMPANIONS[kind]!.length).toBeGreaterThan(3);
      expect(writePlant(kind as PlantKind, 'near').extent().radius).toBeGreaterThan(6);
    }
  });
  it('keeps grass cheap', () => {
    for (const kind of Object.values(GROUND_PLANT)) expect(writeGroundPlant(kind).triangles).toBeLessThanOrEqual(6);
  });
});

describe('leaf pictures', () => {
  it('fill each used cell in part, keep its rim clear, and leave no gaps in bark', () => {
    const cell = 64;
    const { data, size } = paintLeafAtlas(cell);
    for (const [name, index] of Object.entries(LEAF_CELL)) {
      let cover = 0;
      let rim = 0;
      for (let row = 0; row < cell; row++) {
        for (let col = 0; col < cell; col++) {
          const alpha = data[((Math.floor(index / 4) * cell + row) * size + (index % 4) * cell + col) * 4 + 3]!;
          cover += alpha / 255 / cell ** 2;
          if (row === 0 || col === 0 || row === cell - 1 || col === cell - 1) rim += alpha;
        }
      }
      if (index === LEAF_CELL.bark) expect(cover).toBeCloseTo(1);
      else {
        expect(cover, name).toBeGreaterThan(0.12);
        expect(cover, name).toBeLessThan(0.85);
        expect(rim, name).toBe(0);
      }
    }
  });
});
