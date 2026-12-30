import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { keyMoments, type FloodRun } from './floodRun';

const load = async (id: string) => JSON.parse(await readFile(`public/data/flood/${id}.json`, 'utf8')) as FloodRun;
const rainOf = (run: FloodRun) => run.rainfallMm.reduce((sum, rain) => sum + rain, 0);

describe('quick presets', () => {
  it('keeps every river low in light rain', async () => {
    const run = await load('light-rain');
    expect(run.preset).toBe('47 mm in a day');
    expect(rainOf(run)).toBeCloseTo(47, 1);
    for (const gauge of run.gauges) expect(Math.max(...gauge.levelM), gauge.name).toBeLessThan(2.5);
    expect(keyMoments(run).map(({ text }) => text)).toEqual([expect.stringContaining('Rivers stay low')]);
  });

  it('spills the rivers in heavy monsoon rain and lets them fall afterwards', async () => {
    const run = await load('heavy-monsoon');
    expect(run.preset).toBe('569.5 mm in two days');
    expect(rainOf(run)).toBeCloseTo(569.5, 0);
    for (const gauge of run.gauges) {
      expect(Math.max(...gauge.levelM), gauge.name).toBeGreaterThan(4);
      expect(gauge.levelM.at(-1), gauge.name).toBeLessThan(3);
    }
  });
});
