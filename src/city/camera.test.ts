import { describe, expect, it } from 'vitest';
import { clampAboveTerrain, groundShift } from './camera';

describe('clampAboveTerrain', () => {
  it('raises cameras below the terrain', () => {
    expect(clampAboveTerrain([0, 5, 0], () => 20)).toEqual([0, 22.5, 0]);
    expect(clampAboveTerrain([0, 500, 0], () => 20)).toEqual([0, 500, 0]);
  });
});

describe('groundShift', () => {
  it('follows the slope and keeps the height above it', () => {
    expect(groundShift(8, 6, 5)).toBe(1);
    expect(groundShift(8, 4, 5)).toBe(-1);
  });
  it('raises a buried target step by step, and leaves others alone', () => {
    expect(groundShift(0, 10, Number.NaN)).toBeCloseTo(2);
    expect(groundShift(12, 10, Number.NaN)).toBe(0);
    expect(groundShift(0, Number.NaN, 10)).toBe(0);
  });
});
