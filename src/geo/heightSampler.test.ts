import { describe, expect, it } from 'vitest';
import { createHeightSampler } from './heightSampler';

describe('createHeightSampler', () => {
  it('interpolates cell centres and clamps edges', () => {
    const grid = { crs: 'EPSG:32651', cellSize: 30, width: 2, height: 2, west: 0, north: 60, originE: 30, originN: 30 };
    const sample = createHeightSampler(grid, new Float32Array([0, 10, 20, 30]));
    expect(sample(0, 0)).toBeCloseTo(15);
    expect(sample(-15, -15)).toBe(0);
    expect(sample(-1000, -1000)).toBe(0);
    expect(sample(1000, 1000)).toBe(30);
  });
});
