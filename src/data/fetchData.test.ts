import { describe, expect, it } from 'vitest';
import { packHeights, unpackHeights } from './fetchData';

describe('packed heights', () => {
  it('returns every value unchanged, including jumps and the extremes', () => {
    const width = 5;
    const steps = Uint16Array.from({ length: 35 }, (_, i) => [0, 65535, 3000 + i, 2999, 40000][(i * 7) % 5]!);
    expect(unpackHeights(packHeights(steps, width), width)).toEqual(steps);
  });

  it('turns an even slope into zeros, which compress well', () => {
    const width = 8;
    const slope = Uint16Array.from({ length: 64 }, (_, i) => 1000 + 3 * (i % width) + 5 * Math.floor(i / width));
    const packed = packHeights(slope, width);
    const inner = [...packed.subarray(0, 64)].filter((_, i) => i % width > 0 && i >= width);
    expect(inner.every((value) => value === 0)).toBe(true);
  });
});
