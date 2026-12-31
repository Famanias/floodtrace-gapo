import { describe, expect, it } from 'vitest';
import type { FloodRun } from '../../hydrology/floodRun';
import { buildingsInWater, clockAt, damageInWords, floodedBarangays, peakFrame, rainSoFar, stormInWords, valueAt, weatherAt } from './playback';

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

  it('turns the wind the short way round between hours', () => {
    expect(weatherAt({ ...run, windDirDeg: [350, 10] }, 1).windFromDeg).toBeCloseTo(0);
  });

  it('opens the sky and stops the wind and rain in the eye of a typhoon', () => {
    const hour = (km: number) => ({ lngLat: [120.2709 - km / 107.6, 14.7918] as [number, number], windKph: 160, gustKph: 0, pressureHpa: 950, distanceKm: Math.abs(km) });
    const typhoon = { path: [], radiusKm: 40, monsoon: 'none' as const, moments: [], hours: [-800, -60, 0, 60].map(hour) };
    const storm = { ...run, frameMinutes: 60, rainfallMm: [0, 0, 0, 0], typhoon };
    const [far, before, eye] = [0, 1, 2].map((frame) => weatherAt(storm, frame));
    expect(far.overcast).toBeLessThan(before.overcast);
    expect(before.windKph).toBeGreaterThan(60);
    expect(before.rainMmPerHour).toBeGreaterThan(2);
    expect(eye.windKph).toBeLessThan(before.windKph / 2);
    expect(eye.rainMmPerHour).toBe(0);
    expect(eye.overcast).toBeLessThan(0.4);
    expect(stormInWords(typhoon, 2)).toBe('The eye is over the city. Around it the wind still blows at 160 km/h.');
  });

  it('says what is broken only once something is', () => {
    expect(damageInWords({ treesDown: 0.004, noPower: 0, nearSlides: 0 })).toEqual([]);
    expect(damageInWords({ treesDown: 0.21, noPower: 1, nearSlides: 2891 })).toEqual([
      '21% of trees down', 'All buildings without power', 'Landslides possible, 2,900 buildings near steep slopes',
    ]);
  });
});
