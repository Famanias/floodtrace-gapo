import { describe, expect, it } from 'vitest';
import {
  computeAtmosphereLighting,
  computeSolarPosition,
  formatLocalHours,
  getOlongapoLocalTime,
} from './solar';

describe('Olongapo solar & time-of-day lighting', () => {
  it('places the sun in the east at morning, high at midday, and west at sunset', () => {
    const morning = computeSolarPosition(7.0, 205);
    const noon = computeSolarPosition(12.0, 205);
    const sunset = computeSolarPosition(17.5, 205);
    const midnight = computeSolarPosition(0.0, 205);

    expect(morning.elevationDeg).toBeGreaterThan(10);
    expect(morning.direction[0]).toBeGreaterThan(0.5); // +X is east
    expect(noon.elevationDeg).toBeGreaterThan(75);
    expect(sunset.elevationDeg).toBeGreaterThan(0);
    expect(sunset.direction[0]).toBeLessThan(-0.5); // -X is west
    expect(midnight.elevationDeg).toBeLessThan(-40);
  });

  it('transitions lighting cleanly from midday to night', () => {
    const noonSolar = computeSolarPosition(12.0, 205);
    const noon = computeAtmosphereLighting(noonSolar, 12.0);
    expect(noon.phase).toBe('Midday');
    expect(noon.nightFactor).toBe(0);
    expect(noon.sunIntensity).toBeGreaterThan(2.5);
    expect(noon.starOpacity).toBe(0);

    const nightSolar = computeSolarPosition(22.0, 205);
    const night = computeAtmosphereLighting(nightSolar, 22.0);
    expect(night.phase).toBe('Night');
    expect(night.nightFactor).toBe(1);
    expect(night.sunIntensity).toBe(0);
    expect(night.starOpacity).toBe(1);
    expect(night.keyLightIntensity).toBeGreaterThan(0.3); // moonlight
  });

  it('converts UTC timestamps to Olongapo Asia/Manila (UTC+8) local time', () => {
    const clock = getOlongapoLocalTime(new Date('2026-07-24T08:30:00Z'));
    expect(clock.hours).toBeCloseTo(16.5, 4);
    expect(clock.formatted).toBe('16:30');
    expect(formatLocalHours(24.25)).toBe('00:15');
  });
});
