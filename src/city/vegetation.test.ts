import { describe, expect, it } from 'vitest';
import { farShare, validateVegetationAssets } from './vegetation';
import { pickQuality } from './quality';

describe('vegetation files', () => {
  it('rejects empty indexes and truncated binary records', () => {
    const tile = { tx: 0, tz: 0, start: 0, count: 1, minX: 0, minZ: 0, maxX: 1, maxZ: 1 };
    expect(() => validateVegetationAssets([], new Float32Array())).toThrow('empty');
    expect(() => validateVegetationAssets([tile], new Float32Array(5))).toThrow('does not match');
    expect(validateVegetationAssets([tile], new Float32Array(6)).tiles).toHaveLength(1);
  });
});

describe('far plants', () => {
  it('are all drawn nearby and thin out with distance', () => {
    expect(farShare(0, 2600)).toBe(1);
    expect(farShare(2600, 2600)).toBe(1);
    expect(farShare(10_400, 2600)).toBe(0.25);
  });
  it('never overlap: each version of a plant ends further out than the one before', () => {
    for (const id of ['full', 'light']) {
      const { nearM, midM, treesM } = pickQuality(id, { touch: false, shortSide: 1000 }).plants;
      expect(nearM).toBeLessThan(midM);
      expect(midM).toBeLessThan(treesM);
    }
  });
});
