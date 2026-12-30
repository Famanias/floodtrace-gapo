import { describe, expect, it } from 'vitest';
import { aoRadiusForDistance, shadowExtentForDistance } from './tuning';

describe('look development distance tuning', () => {
  it('clamps ambient occlusion radius to the scene scale', () => {
    expect(aoRadiusForDistance(300)).toBe(3);
    expect(aoRadiusForDistance(2000)).toBe(20);
    expect(aoRadiusForDistance(9000)).toBe(60);
  });

  it('clamps directional shadow extent to the scene scale', () => {
    expect(shadowExtentForDistance(100)).toBe(400);
    expect(shadowExtentForDistance(2000)).toBe(2400);
    expect(shadowExtentForDistance(9000)).toBe(8000);
  });
});