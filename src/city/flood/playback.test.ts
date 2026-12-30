import { describe, expect, it } from 'vitest';
import type { FloodRun } from '../../hydrology/floodRun';
import { buildingsInWater, clockAt, floodedBarangays, peakFrame, rainSoFar, valueAt, weatherAt } from './playback';

const run: FloodRun = {
  id: 'test', name: 'Test storm', start: '2026-08-28T22:00+08:00', frameMinutes: 30, frames: 5,
  rainfallMm: [0, 40], windKph: [10, 30], windDirDeg: [200, 220], tideM: [0, 0, 0, 0, 0], floodedKm2: [0, 0, 1, 2, 1], gauges: [],
  barangays: [
    { name: 'Low', floodCentre: [120.29, 14.84], buildings: 100, inWater: [0, 0, 10, 50, 20] },
    { name: 'Lower', floodCentre: [120.28, 14.83], buildings: 100, inWater: [0, 5, 20, 20, 0] },
  ],
  assumptions: [], sources: [],
};

describe('storm playback', () => {
  it('reads values between frames and holds the ends', () => {
    expect(valueAt([0, 10], 0.25)).toBe(2.5);
    expect(valueAt([1, 2], -3)).toBe(1);
    expect(valueAt([1, 2], 9)).toBe(2);
  });

  it('places hourly rain in the middle of its hour and clouds over before it', () => {
    expect(weatherAt(run, 3).rainMmPerHour).toBe(40);
    expect(weatherAt(run, 1).rainMmPerHour).toBe(0);
    expect(weatherAt(run, 1).overcast).toBe(1);
    expect(rainSoFar(run, 3)).toBe(20);
  });

  it('counts and ranks the buildings in water', () => {
    expect(buildingsInWater(run, 2.5)).toBe(50);
    expect(floodedBarangays(run, 2).map(({ name }) => name)).toEqual(['Lower', 'Low']);
    expect(peakFrame(run)).toBe(3);
  });

  it('shows local time across midnight', () => {
    expect(clockAt(run, 0)).toMatchObject({ day: 'Fri 28 Aug 2026', time: '22:00', hours: 22, dayOfYear: 240 });
    expect(clockAt(run, 4)).toMatchObject({ day: 'Sat 29 Aug 2026', time: '00:00', hours: 0, dayOfYear: 241 });
  });

  it('counts days instead of naming a date for a preset', () => {
    const preset = { ...run, preset: '47 mm in a day' };
    expect(clockAt(preset, 0)).toMatchObject({ day: 'Day 1', time: '22:00', dayOfYear: 240 });
    expect(clockAt(preset, 4)).toMatchObject({ day: 'Day 2', time: '00:00' });
  });
});
