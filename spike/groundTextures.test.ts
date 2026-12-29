import { describe, expect, it } from 'vitest';
import { buildCanopyTexture, buildDetailTexture, tileCells, tileFbm } from './groundTextures';

describe('coded ground patterns', () => {
  it('repeats without a seam', () => {
    for (const t of [0.13, 0.5, 0.87]) {
      expect(tileFbm(0, t, 4, 5, 11)).toBeCloseTo(tileFbm(1, t, 4, 5, 11), 6);
      expect(tileFbm(t, 0, 4, 5, 11)).toBeCloseTo(tileFbm(t, 1, 4, 5, 11), 6);
      expect(tileCells(0, t * 8, 8, 5).f1).toBeCloseTo(tileCells(8, t * 8, 8, 5).f1, 6);
    }
  });

  it('is the same on every run', () => {
    expect(buildCanopyTexture(32)).toEqual(buildCanopyTexture(32));
    expect(buildDetailTexture(32)).toEqual(buildDetailTexture(32));
  });

  it('uses the full range, so the shader thresholds have something to cut', () => {
    const texels = buildDetailTexture(64);
    for (const channel of [0, 1, 3]) {
      const values = texels.filter((_, i) => i % 4 === channel);
      expect(Math.min(...values)).toBe(0);
      expect(Math.max(...values)).toBe(255);
    }
  });

  it('keeps crown slopes balanced, so forest does not lean one way', () => {
    const texels = buildCanopyTexture(128);
    let sum = 0;
    for (let i = 1; i < texels.length; i += 4) sum += texels[i] ?? 0;
    expect(sum / (128 * 128)).toBeCloseTo(127.5, -1);
  });
});
