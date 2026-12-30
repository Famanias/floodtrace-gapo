import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import type { FloodRun } from './floodRun';

/** The saved runs against the bridge readings of the Olongapo disaster office. Raise the bar when the model improves. */
async function errors(id: string): Promise<number[]> {
  const run = JSON.parse(await readFile(`public/data/flood/${id}.json`, 'utf8')) as FloodRun;
  return run.gauges.flatMap(({ levelM, reported = [] }) => reported.map(({ frame, levelM: real }) => {
    const before = Math.floor(frame);
    const model = levelM[before] + (levelM[Math.min(before + 1, levelM.length - 1)] - levelM[before]) * (frame - before);
    return Math.abs(model - real);
  }));
}
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

describe('August 2026 bridge readings', () => {
  it('follows the flood of 28 and 29 August through the night', async () => {
    const off = await errors('monsoon-2026-08-28');
    expect(off).toHaveLength(18);
    expect(mean(off)).toBeLessThan(0.45);
    expect(off.filter((error) => error <= 0.5).length).toBeGreaterThanOrEqual(13);
  });

  it('follows the flood of 17 August', async () => {
    const off = await errors('monsoon-2026-08-17');
    expect(off).toHaveLength(9);
    expect(mean(off)).toBeLessThan(0.45);
  });
});
