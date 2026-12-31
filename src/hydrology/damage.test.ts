import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { damageAt, damageMoments, landslideRainMm, powerLostAt, stormDamage, treesDownAt } from './damage';
import type { FloodRun } from './floodRun';

const saved = (id: string) => JSON.parse(readFileSync(`public/data/flood/${id}.json`, 'utf8')) as FloodRun;
const calm = (hours: number) => ({ windKph: Array<number>(hours).fill(5), windDirDeg: Array<number>(hours).fill(200) });
/** Rain against the landslide threshold at a local time. */
const rainAt = (id: string, time: string) => {
  const run = saved(id);
  return damageAt(stormDamage(run), (Date.parse(`${time}+08:00`) - Date.parse(run.start)) / 3_600_000).landslideRain;
};

describe('storm damage', () => {
  it('blows over about as many trees as the Enhanced Fujita table says, and more on soaked ground', () => {
    for (const [gust, share] of [[150, 0.2], [190, 0.5], [235, 0.8]]) expect(Math.abs(treesDownAt(gust) - share)).toBeLessThan(0.03);
    expect(treesDownAt(115)).toBeLessThan(0.05);
    expect(treesDownAt(150, true)).toBeGreaterThan(treesDownAt(150));
    expect([treesDownAt(0), treesDownAt(-1)]).toEqual([0, 0]);
  });

  it('cuts the power the way PAGASA describes its wind signals', () => {
    expect(powerLostAt(60)).toBeLessThan(0.01);
    expect(powerLostAt(87)).toBeLessThan(0.1);
    expect(powerLostAt(125)).toBeGreaterThan(0.3);
    expect(powerLostAt(125)).toBeLessThan(0.6);
    expect(powerLostAt(165)).toBeGreaterThan(0.8);
  });

  it('needs more rain for a landslide the longer it falls, and never less than a day of it', () => {
    expect(landslideRainMm(24)).toBeCloseTo(64, 0);
    expect(landslideRainMm(2)).toBe(landslideRainMm(24));
    expect(landslideRainMm(72)).toBeCloseTo(140, 0);
  });

  it('has landslides possible when the ones of August 2026 happened, and never in light rain', () => {
    // A retaining wall fell around 11:00 on the 17th, and soil came down in Kalaklan at about 13:30 on the 28th.
    expect(rainAt('monsoon-2026-08-17', '2026-08-17T11:00')).toBeGreaterThan(1);
    expect(rainAt('monsoon-2026-08-28', '2026-08-28T13:30')).toBeGreaterThan(1);
    expect(Math.max(...stormDamage(saved('light-rain')).hours.map(({ landslideRain }) => landslideRain))).toBeLessThan(0.9);
  });

  it('counts the rain that fell before the run starts', () => {
    const run = { rainfallMm: [30, 0], ...calm(2) };
    expect(stormDamage(run).hours[1].landslideRain).toBeLessThan(1);
    expect(stormDamage({ ...run, earlierRainMm: [20, 20] }).hours[1].landslideRain).toBeGreaterThan(1);
  });

  it('keeps broken things broken when the wind drops, and reaches a measured gust', () => {
    const run = { rainfallMm: [0, 0, 0], windKph: [20, 60, 10], windDirDeg: [100, 250, 80] };
    const damage = stormDamage({ ...run, strongestGustKph: 160 });
    expect(damage.hours.map(({ gustKph }) => Math.round(gustKph))).toEqual([0, 53, 160, 160]);
    expect(damage.hours[3].treesDown).toBe(damage.hours[2].treesDown);
    expect(damage.windFromDeg).toBe(250);
    expect(damageAt(damage, 1.5).gustKph).toBeCloseTo((160 / 3 + 160) / 2);
    expect(damageAt(damage, 99)).toEqual(damage.hours[3]);
  });

  it('lists nothing for light rain and everything for a super typhoon', () => {
    expect(damageMoments(stormDamage(saved('light-rain')))).toEqual([]);
    expect(damageMoments(stormDamage(saved('super-typhoon')))).toHaveLength(4);
  });
});
