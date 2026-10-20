import { describe, expect, it } from 'vitest';
import { cellStage, effectiveLevel, floodDepth } from './depth';

describe('flood depth', () => {
  it('applies tidal backwater above the reference level', () => {
    expect(effectiveLevel(2, 0.5, 1, 0.6)).toBe(2.2);
    expect(effectiveLevel(2, 0.5, 0.4, 0.6)).toBe(2);
  });

  it('clamps depth at dry cells', () => {
    expect(floodDepth(2.2, 1.5)).toBeCloseTo(0.7);
    expect(floodDepth(2.2, 3)).toBe(0);
  });

  it('maps special basin indexes to sea and background stages', () => {
    expect(cellStage(-2, [1])).toBeNull();
    expect(cellStage(-1, [1])).toBe(0);
    expect(cellStage(0, [1.5])).toBe(1.5);
  });
});
