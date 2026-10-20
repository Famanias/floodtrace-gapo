import { describe, expect, it } from 'vitest';
import {
  classifyAlarm, dischargeFromStage, dischargeM3s, incrementalRunoff, linearReservoir,
  scsCumulativeRunoff, stageFromDischarge,
} from './runoff';

describe('hydrology equations', () => {
  it('computes SCS cumulative and incremental runoff', () => {
    expect(scsCumulativeRunoff(50, 80)).toBeCloseTo(13.802480158730157, 6);
    expect(scsCumulativeRunoff(20, 80)).toBeCloseTo(0.7526836158192088, 6);
    expect(scsCumulativeRunoff(10, 80)).toBe(0);
    expect(scsCumulativeRunoff(100, 100)).toBe(100);
    expect(incrementalRunoff([10, 10, 30], 80)).toEqual([
      0, 0.7526836158192088, 13.049796542910949,
    ]);
  });

  it('routes runoff through a linear reservoir with mass balance', () => {
    expect(linearReservoir([10, 0, 0], 2)).toEqual([5, 2.5, 1.25]);
    expect(linearReservoir([10, ...Array(199).fill(0)], 2).reduce((sum, value) => sum + value, 0)).toBeCloseTo(10, 9);
    expect(() => linearReservoir([1], 0.5)).toThrow(RangeError);
  });

  it('converts discharge and stage in both directions', () => {
    expect(dischargeM3s(5, 30, 2)).toBe(43.666666666666664);
    const rating = { a: 10, b: 1.6, h0: 0 };
    expect(stageFromDischarge(43.666666666666664, rating)).toBeCloseTo(2.512428872324469, 12);
    expect(dischargeFromStage(stageFromDischarge(57.9, rating), rating)).toBeCloseTo(57.9, 12);
  });

  it('classifies thresholds with inclusive lower bounds', () => {
    const thresholds = { monitor: 1.8, alert: 2.6, critical: 3.5 };
    expect(classifyAlarm(1.79, thresholds)).toBe('normal');
    expect(classifyAlarm(1.8, thresholds)).toBe('monitor');
    expect(classifyAlarm(2.6, thresholds)).toBe('alert');
    expect(classifyAlarm(3.5, thresholds)).toBe('critical');
  });
});
