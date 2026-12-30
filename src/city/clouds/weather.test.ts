import { describe, expect, it } from 'vitest';
import { cloudDrift, cloudForm, FAIR_WEATHER, weatherChange } from './weather';

const TYPHOON = { overcast: 1, rainMmPerHour: 30, windKph: 50, windFromDeg: 230 };

describe('cloud weather', () => {
  it('leaves blue sky between the clouds of a fair day', () => {
    const fair = cloudForm(FAIR_WEATHER);
    expect(fair.cover).toBeLessThan(0.5);
    expect(fair.sheet).toBe(0);
    expect(fair.shreds).toBe(0);
    expect(fair.curtains).toBe(0);
  });

  it('closes, lowers and tears the cloud in a typhoon', () => {
    const fair = cloudForm(FAIR_WEATHER);
    const typhoon = cloudForm(TYPHOON);
    expect(typhoon.cover).toBe(1);
    expect(typhoon.sheet).toBe(1);
    expect(typhoon.baseM).toBeLessThan(fair.baseM);
    expect(typhoon.topM).toBeGreaterThan(fair.topM);
    expect(typhoon.shreds).toBe(1);
    expect(typhoon.veil).toBe(0);
  });

  it('keeps a windless downpour whole', () => {
    expect(cloudForm({ ...TYPHOON, windKph: 5 }).shreds).toBe(0);
  });

  it('moves clouds the way the wind blows, faster in a storm', () => {
    const [east, south] = cloudDrift({ ...FAIR_WEATHER, windFromDeg: 270 });
    expect(east).toBeGreaterThan(0);
    expect(south).toBeCloseTo(0);
    expect(Math.hypot(...cloudDrift(TYPHOON))).toBeGreaterThan(3 * Math.hypot(...cloudDrift(FAIR_WEATHER)));
  });

  it('notices when the weather turns', () => {
    expect(weatherChange(FAIR_WEATHER, { ...FAIR_WEATHER })).toBe(0);
    expect(weatherChange(FAIR_WEATHER, TYPHOON)).toBeGreaterThan(1);
  });
});
