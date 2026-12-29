import { describe, expect, it } from 'vitest';
import { computeAtmosphereLighting, computeSolarPosition } from '../../src/geo/solar';
import { CLEAR_SKY, stormLighting } from './stormLight';

const lightAt = (hours: number) => computeAtmosphereLighting(computeSolarPosition(hours, 240), hours);

describe('storm light', () => {
  it('leaves clear weather alone', () => {
    const noon = lightAt(12);
    expect(stormLighting(noon, CLEAR_SKY)).toBe(noon);
  });

  it('softens the sun and thickens the air as rain sets in', () => {
    const noon = lightAt(12);
    const cloudy = stormLighting(noon, { overcast: 1, rainMmPerHour: 0 });
    const downpour = stormLighting(noon, { overcast: 1, rainMmPerHour: 40 });
    expect(cloudy.keyLightIntensity).toBeLessThan(noon.keyLightIntensity / 4);
    expect(cloudy.hemiIntensity).toBeGreaterThan(noon.hemiIntensity);
    expect(downpour.fogDensity).toBeGreaterThan(cloudy.fogDensity);
  });

  it('keeps enough light at night to see the water', () => {
    const night = lightAt(23);
    const storm = stormLighting(night, { overcast: 1, rainMmPerHour: 20 });
    expect(storm.keyLightIntensity).toBeGreaterThan(night.keyLightIntensity / 2);
    expect(storm.starOpacity).toBe(0);
  });
});
