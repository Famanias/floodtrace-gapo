import { describe, expect, it } from 'vitest';
import { createSpeciesGeometries, validateVegetationAssets, visibleCountForDistance } from './vegetation';

describe('vegetation LOD', () => {
  it('keeps all, half, and fifth by distance', () => {
    expect(visibleCountForDistance(1000, 1000)).toBe(1000);
    expect(visibleCountForDistance(1000, 4000)).toBe(500);
    expect(visibleCountForDistance(1000, 9000)).toBe(200);
  });
  it('keeps each procedural species within its triangle budget', () => {
    const geometry = createSpeciesGeometries();
    expect((geometry[0].index?.count ?? geometry[0].getAttribute('position').count) / 3).toBeLessThanOrEqual(40);
    expect((geometry[1].index?.count ?? geometry[1].getAttribute('position').count) / 3).toBeLessThanOrEqual(60);
    expect((geometry[2].index?.count ?? geometry[2].getAttribute('position').count) / 3).toBeLessThanOrEqual(20);
  });
  it('rejects empty indexes and truncated binary records', () => {
    const tile = { tx: 0, tz: 0, start: 0, count: 1, minX: 0, minZ: 0, maxX: 1, maxZ: 1 };
    expect(() => validateVegetationAssets([], new Float32Array())).toThrow('empty');
    expect(() => validateVegetationAssets([tile], new Float32Array(5))).toThrow('does not match');
    expect(validateVegetationAssets([tile], new Float32Array(6)).tiles).toHaveLength(1);
  });
});
