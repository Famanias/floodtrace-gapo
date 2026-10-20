import { describe, expect, it } from 'vitest';
import type { TideConstants } from '../types/flood';
import { buildTideSeries, harmonicTide, hoursSinceEpoch } from './tide';

const single: TideConstants = {
  z0: 0.6,
  epoch: '2000-01-01T00:00:00Z',
  constituents: [{ name: 'test', speedDegPerHour: 30, amplitudeM: 0.5, phaseDeg: 0 }],
};

describe('tide functions', () => {
  it('evaluates a harmonic constituent in MSL-relative metres', () => {
    expect(harmonicTide(single, 0)).toBeCloseTo(0.5);
    expect(harmonicTide(single, 3)).toBeCloseTo(0, 10);
    expect(harmonicTide(single, 6)).toBeCloseTo(-0.5, 10);
  });

  it('preserves the M2 period', () => {
    const tc = { ...single, constituents: [{ name: 'M2', speedDegPerHour: 28.9841042, amplitudeM: 1, phaseDeg: 0 }] };
    expect(harmonicTide(tc, 0)).toBeCloseTo(harmonicTide(tc, 12.420601220444135), 9);
  });

  it('converts local times from the epoch', () => {
    expect(hoursSinceEpoch('2000-01-01T08:00+08:00')).toBe(0);
    expect(hoursSinceEpoch('2024-07-21T00:00+08:00')).toBe(215224);
  });

  it('uses marine data only when the entire series is present', () => {
    const times = ['2024-07-21T00:00+08:00', '2024-07-21T01:00+08:00'];
    expect(buildTideSeries(times, [0.1, 0.2], single).source).toBe('marine-api');
    expect(buildTideSeries(times, null, single)).toMatchObject({ source: 'harmonic', valuesMsl: expect.any(Array) });
    expect(buildTideSeries(times, [0.1], single).valuesMsl).toHaveLength(2);
  });
});
