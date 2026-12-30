import { describe, expect, it } from 'vitest';
import { customStorm, limitRain, mostRainMm, spreadRain, type CustomRain } from './customStorm';

const tide = { z0: 0, epoch: '2000-01-01T00:00:00Z', constituents: [] };
const rain: CustomRain = { totalMm: 300, hours: 24, ground: 'wet', surgeM: 0 };

describe('rain set by hand', () => {
  it('keeps the total and puts the heaviest hours in the middle', () => {
    for (const hours of [1, 2, 7, 48]) expect(spreadRain(300, hours).reduce((sum, mm) => sum + mm, 0)).toBeCloseTo(300, 6);
    const day = spreadRain(300, 24);
    expect(Math.max(...day)).toBe(Math.max(day[11], day[12]));
    expect(day[0]).toBeLessThan(day[11] / 2);
  });

  it('stays inside the range the model was made for', () => {
    expect(limitRain({ ...rain, totalMm: 9999, hours: 0 })).toMatchObject({ totalMm: 150, hours: 1 });
    expect(mostRainMm(24)).toBe(800);
    for (const hours of [1, 2, 3, 6]) expect(Math.max(...spreadRain(mostRainMm(hours), hours))).toBeLessThanOrEqual(150 + 1e-6);
    expect(limitRain({ ...rain, totalMm: Number.NaN })).toMatchObject({ totalMm: 10 });
  });

  it('goes on after the rain, so that the rivers can fall', () => {
    const { storm, label } = customStorm(rain, tide);
    expect(storm.rainfallMm).toHaveLength(36);
    expect(storm.tideM).toHaveLength(36);
    expect(storm.rainfallMm.slice(24).every((mm) => mm === 0)).toBe(true);
    expect(label.preset).toBe('300 mm in 24 hours');
  });

  it('turns the ground and sea settings into weather', () => {
    expect(customStorm({ ...rain, ground: 'dry' }, tide).storm).toMatchObject({ wetGround: false });
    expect(customStorm({ ...rain, ground: 'soaked' }, tide).storm.earlierRainMm?.reduce((sum, mm) => sum + mm, 0)).toBeCloseTo(100);
    expect(customStorm({ ...rain, surgeM: 2.5 }, tide).storm.tideM[5]).toBe(2.5);
  });
});
