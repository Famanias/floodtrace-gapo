import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildingsRange, dayInWords, likelyBarangays } from '../city/flood/forecastForm';
import { parseTideConstants } from '../data/parse';
import type { EstimateModel } from './estimate';
import { dayOutlooks, forecastStorm, forecastUrl, parseForecast, quantile } from './forecast';

const read = (path: string) => JSON.parse(readFileSync(`public/data/${path}`, 'utf8')) as unknown;
const model = read('flood/estimate.json') as EstimateModel;
const tide = parseTideConstants(read('hydro/tide-constants.json'));

/** An answer in the shape of the forecast service: 5 days before today, today, and 5 after. `rain` is the rain of each hour. */
function answer(rain: (hour: number, run: number) => number, runs = 20) {
  const start = Date.UTC(2026, 7, 23);
  const hours = 11 * 24;
  const hourly: Record<string, unknown[]> = { time: Array.from({ length: hours }, (_, hour) => new Date(start + hour * 3_600_000).toISOString().slice(0, 16)) };
  for (let run = 0; run < runs; run += 1) {
    const member = run === 0 ? '' : `_member${String(run).padStart(2, '0')}`;
    // The service lists the rain of an hour under the hour after it.
    hourly[`precipitation${member}`] = Array.from({ length: hours }, (_, hour) => (hour === 0 ? 0 : rain(hour - 1, run)));
    hourly[`wind_speed_10m${member}`] = Array<number>(hours).fill(20 + run);
    hourly[`wind_direction_10m${member}`] = Array<number>(hours).fill(235);
  }
  return { utc_offset_seconds: 28800, hourly };
}
const TODAY = 5 * 24;
/** Heavy rain on the third day, and heavier in every next run. */
const storm = (hour: number, run: number) => (hour >= TODAY + 54 && hour < TODAY + 66 ? 5 + run * 2 : 0);

describe('the forecast of the next days', () => {
  it('asks only for the city and the weather', () => {
    const url = new URL(forecastUrl());
    expect([...url.searchParams.keys()].sort()).toEqual(['forecast_days', 'hourly', 'latitude', 'longitude', 'models', 'past_days', 'timezone']);
  });

  it('puts the rain in the hour in which it fell', () => {
    const { start, runs } = parseForecast(answer((hour) => (hour === 7 ? 12 : 0)));
    expect(start).toBe('2026-08-23T00:00+08:00');
    expect(runs).toHaveLength(20);
    expect(runs[3].rainfallMm.indexOf(12)).toBe(7);
    expect(runs[3].rainfallMm).toHaveLength(240);
  });

  it('leaves out runs with gaps, and refuses an answer with too few', () => {
    const gaps = answer(() => 1);
    gaps.hourly.precipitation_member04[150] = null;
    expect(parseForecast(gaps).runs).toHaveLength(19);
    // The service has dropped the oldest hours of the days before today.
    const old = answer(() => 2);
    for (const values of Object.values(old.hourly).slice(1)) values.fill(null, 0, 32);
    expect(parseForecast(old).runs).toHaveLength(20);
    expect(parseForecast(old).runs[2].rainfallMm.every((mm) => mm === 2)).toBe(true);
    const last = answer(() => 1);
    // An empty last hour lies after the days that are shown.
    last.hourly.precipitation_member04[263] = null;
    expect(parseForecast(last).runs).toHaveLength(20);
    expect(parseForecast(answer(() => -0.01)).runs[0].rainfallMm[5]).toBe(0);
    expect(() => parseForecast(answer(() => 1, 5))).toThrow('incomplete');
    expect(() => parseForecast({ error: true, reason: 'busy' })).toThrow('no hours');
    expect(() => parseForecast({ hourly: { time: ['2026-08-23T00:00'] } })).toThrow('does not cover');
  });

  it('expects no flood from a dry forecast', () => {
    const days = dayOutlooks(parseForecast(answer(() => 0)), model, tide);
    expect(days).toHaveLength(5);
    for (const day of days) expect(Math.max(...day.spills, ...day.floods)).toBe(0);
    expect(dayInWords(days[0], 0)).toEqual(['Today', '0 mm', expect.stringMatching(/^1\.\d( to 1\.\d)? m$/), '0 in 10', 'Almost none']);
    expect(likelyBarangays(days, model.barangays.map(({ name }) => name))).toBe('No barangay is likely to flood in the next 5 days.');
  });

  it('shows the flood on the day of the rain', () => {
    const days = dayOutlooks(parseForecast(answer(storm)), model, tide);
    const chances = days.map(({ spills }) => Math.max(...spills));
    expect(chances.indexOf(Math.max(...chances))).toBe(2);
    expect(chances[2]).toBeGreaterThan(0.2);
    expect(chances[0]).toBe(0);
    expect(days[2].rainRange).toEqual([108, 492]);
    expect(dayInWords(days[2], 2)[0]).toMatch(/^Sun,? 30 Aug$/);
    expect(days[2].bridgeRanges[0][0]).toBeLessThan(days[2].bridgeRanges[0][1]);
    expect(likelyBarangays(days, model.barangays.map(({ name }) => name))).toContain('Santa Rita');
  });

  it('calculates two days around the worst of the middle or a wet run', () => {
    const forecast = parseForecast(answer(storm));
    const [middle, wet] = (['middle', 'wet'] as const).map((choice) => forecastStorm(forecast, choice, tide));
    const total = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0);
    expect(total(forecastStorm(forecast, 'middle', tide, 2).storm.rainfallMm)).toBe(2 * total(middle.storm.rainfallMm));
    expect(total(middle.storm.rainfallMm)).toBe(12 * 25);
    expect(total(wet.storm.rainfallMm)).toBe(12 * 41);
    for (const { storm: weather, label } of [middle, wet]) {
      expect([weather.rainfallMm, weather.tideM, label.windKph, label.windDirDeg].map(({ length }) => length)).toEqual([48, 48, 48, 48]);
      const first = weather.rainfallMm.findIndex((mm) => mm > 0);
      expect(Date.parse(label.start) + first * 3_600_000).toBe(Date.parse('2026-08-30T06:00+08:00'));
    }
    expect(middle.label.name).toMatch(/^From \w+,? \d+ Aug, middle forecast$/);
  });

  it('counts the ground as wet after days of rain', () => {
    const ground = (before: number) => forecastStorm(parseForecast(answer((hour) => (hour < TODAY ? before / TODAY : 0))), 'middle', tide).storm;
    expect(ground(100).wetGround).toBe(true);
    expect(ground(30).wetGround).toBe(false);
    expect(ground(100).earlierRainMm).toHaveLength(24);
  });

  it('is told in plain words', () => {
    expect(quantile([3, 1, 2], 0.5)).toBe(2);
    expect([[0, 5], [3, 140], [40, 1260], [100, 104]].map((range) => buildingsRange(range as [number, number]))).toEqual(['Almost none', 'Up to 140', '40 to 1,300', '100']);
  });
});
