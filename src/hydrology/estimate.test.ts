import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildingsInWords, chanceInWords, varyStorm } from '../city/flood/outlook';
import { parseTideConstants } from '../data/parse';
import { customStorm, type CustomRain } from './customStorm';
import { estimateFlood, floodOutlook, stormDemand, type EstimateModel } from './estimate';
import type { FloodRun } from './floodRun';
import { TYPHOON_PRESETS, typhoonStorm } from './typhoonStorm';

const read = (path: string) => JSON.parse(readFileSync(`public/data/${path}`, 'utf8')) as unknown;
const model = read('flood/estimate.json') as EstimateModel;
const tide = parseTideConstants(read('hydro/tide-constants.json'));
const rain: CustomRain = { totalMm: 300, hours: 24, ground: 'wet', surgeM: 0 };
const estimate = (change: Partial<CustomRain>) => estimateFlood(model, customStorm({ ...rain, ...change }, tide).storm);

describe('the quick flood estimate', () => {
  it('sees more demand in more rain and on wetter ground', () => {
    const river = (change: Partial<CustomRain>) => stormDemand(customStorm({ ...rain, ...change }, tide).storm).river;
    expect(river({ totalMm: 400 })).toBeGreaterThan(river({}));
    expect(river({ hours: 6 })).toBeGreaterThan(river({}));
    expect(river({ ground: 'dry' })).toBeLessThan(river({}));
    expect(river({ ground: 'soaked' })).toBeGreaterThan(river({}));
  });

  it('comes close to the full calculation for the typhoon presets, which it has not learned from', () => {
    for (const { id, settings } of TYPHOON_PRESETS) {
      const run = read(`flood/${id}.json`) as FloodRun;
      const guess = estimateFlood(model, typhoonStorm(settings, tide, { id, name: id }).storm);
      run.gauges.forEach(({ levelM }, index) => expect(Math.abs(guess.bridgesM[index] - Math.max(...levelM)), `${id} bridge ${index}`).toBeLessThan(0.4));
    }
  });

  it('floods more with more rain', () => {
    const totals = [50, 150, 300, 500, 800].map((totalMm) => estimate({ totalMm }).all);
    for (let index = 1; index < totals.length; index += 1) expect(totals[index]).toBeGreaterThan(totals[index - 1]);
  });

  it('gives chances between never and always, and a range around the estimate', () => {
    const outlook = floodOutlook(model, varyStorm({ kind: 'rain', settings: rain }, tide));
    for (const share of [...outlook.floods, ...outlook.spills]) { expect(share).toBeGreaterThanOrEqual(0); expect(share).toBeLessThanOrEqual(1 + 1e-9); }
    expect(outlook.range[0]).toBeLessThan(outlook.estimate.all);
    expect(outlook.range[1]).toBeGreaterThan(outlook.estimate.all);
    const drizzle = floodOutlook(model, varyStorm({ kind: 'rain', settings: { ...rain, totalMm: 20 } }, tide));
    expect(Math.max(...drizzle.spills)).toBe(0);
  });

  it('is told in plain words', () => {
    const estimated = { bridgesM: [], inWater: [], all: 543 };
    expect(buildingsInWords({ estimate: estimated, range: [310, 890], bridgeRanges: [], spills: [], floods: [] })).toBe('About 540 buildings in water, probably between 310 and 890');
    expect(buildingsInWords({ estimate: { ...estimated, all: 12 }, range: [0, 90], bridgeRanges: [], spills: [], floods: [] })).toBe('Few buildings in water, probably fewer than 90');
    expect([0.04, 0.62, 1].map(chanceInWords)).toEqual(['0 in 10', '6 in 10', 'almost certain']);
  });
});
