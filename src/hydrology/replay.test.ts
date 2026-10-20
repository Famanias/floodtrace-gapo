import { describe, expect, it } from 'vitest';
import { calibrateRating } from './replay';
import { stageFromDischarge } from './runoff';

describe('replay calibration', () => {
  it('solves the rating coefficient for a target stage', () => {
    const rating = calibrateRating(57.942243128418966, 3, { a: 10, b: 1.6, h0: 0 });
    expect(rating.a).toBeCloseTo(9.990823726840514, 12);
    expect(stageFromDischarge(57.942243128418966, rating)).toBeCloseTo(3, 12);
  });
});
