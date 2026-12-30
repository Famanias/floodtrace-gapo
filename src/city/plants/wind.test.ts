import { describe, expect, it } from 'vitest';
import { CALM_WIND, PlantWind, windVelocity } from './wind';

describe('windVelocity', () => {
  it('blows away from the direction the wind comes from', () => {
    const west = windVelocity({ windKph: 36, windFromDeg: 270 });
    expect(west.x).toBeCloseTo(10); // towards the east
    expect(west.y).toBeCloseTo(0);
    const north = windVelocity({ windKph: 36, windFromDeg: 0 });
    expect(north.x).toBeCloseTo(0);
    expect(north.y).toBeCloseTo(10); // towards the south
  });
});

describe('PlantWind', () => {
  const storm = { windKph: 50, windFromDeg: 245 };

  it('starts with a light breeze', () => {
    expect(new PlantWind().velocity.length() * 3.6).toBeCloseTo(CALM_WIND.windKph);
  });

  it('eases into a storm and settles at its speed', () => {
    const wind = new PlantWind();
    wind.set(storm);
    wind.update(0);
    expect(wind.velocity.length() * 3.6).toBeCloseTo(10);
    let last = wind.velocity.length();
    for (let t = 0.1; t < 20; t += 0.1) {
      wind.update(t);
      expect(wind.velocity.length()).toBeGreaterThanOrEqual(last);
      last = wind.velocity.length();
    }
    expect(last * 3.6).toBeCloseTo(50, 0);
  });

  it('takes up the wind at once for still pictures', () => {
    const wind = new PlantWind();
    wind.set(storm, true);
    expect(wind.velocity.length() * 3.6).toBeCloseTo(50);
  });

  it('carries gusts downwind at the speed of the wind, without leaping after a pause', () => {
    const wind = new PlantWind();
    wind.set({ windKph: 36, windFromDeg: 270 }, true);
    for (let i = 0; i <= 10; i++) wind.update(100 + i * 0.1);
    expect(wind.travelled.x).toBeCloseTo(10);
    wind.update(5000);
    expect(wind.travelled.x).toBeLessThan(13);
  });
});
