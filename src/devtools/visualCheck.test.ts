import { describe, expect, it } from 'vitest';
import { summarizeFrameTimes } from './visualCheck';

describe('summarizeFrameTimes', () => {
  it('reports average fps and the 95th-percentile frame time', () => {
    const frames = [...Array(95).fill(1000 / 60), ...Array(5).fill(50)];
    const s = summarizeFrameTimes(frames);
    expect(s.frameMsP95).toBeCloseTo(1000 / 60, 6);
    expect(s.fpsP5).toBeCloseTo(60, 6);
    expect(s.fpsAvg).toBeCloseTo(1000 / ((95 * 1000 / 60 + 250) / 100), 6);
  });
  it('treats the slowest frame as P95 when fewer than 20 frames exist', () => {
    expect(summarizeFrameTimes([10, 20, 30]).frameMsP95).toBe(30);
  });
});
