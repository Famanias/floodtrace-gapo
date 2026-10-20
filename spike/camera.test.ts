import { describe, expect, it } from 'vitest';
import { clampAboveTerrain } from './camera';

describe('clampAboveTerrain', () => {
  it('raises cameras below the terrain', () => {
    expect(clampAboveTerrain([0, 5, 0], () => 20)).toEqual([0, 30, 0]);
    expect(clampAboveTerrain([0, 500, 0], () => 20)).toEqual([0, 500, 0]);
  });
});
