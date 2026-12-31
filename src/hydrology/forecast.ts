import type { TideConstants } from '../types/flood';
import type { CityStorm } from './cityFlood';
import { CUSTOM_ID } from './customStorm';
import { outlookAmong, stormDemand, type EstimateModel, type FloodOutlook } from './estimate';
import type { RunLabel } from './stormRun';
import { harmonicTide, hoursSinceEpoch } from './tide';

/**
 * The rain forecast for the next days, turned into the weather that the flood model reads.
 *
 * An ensemble forecast is the same forecast run many times from slightly different starts. Every run is a possible
 * future, so the share of runs that flood is the chance of a flood, as far as the forecast and this model know.
 */

export const FORECAST_DAYS = 5;
/** Rain of these days before today decides how wet the ground is. */
const DAYS_BEFORE = 5;
const DAY = 24;
/** The usual limit for soaked ground (SCS antecedent condition III): more rain than this in the five days before. */
const WET_FROM_MM = 53;
/** The full calculation covers the worst part of one run. More hours would take minutes longer and show little. */
const SHOWN_HOURS = 48;
const FEWEST_RUNS = 10;
/**
 * Rain measured in the city against the rain this weather model forecast for the day itself, in the floods of
 * 19 to 24 July 2024 (593 mm against 279) and 24 to 29 August 2026 (927 against 359). See docs/data/hydrology.md.
 */
export const RAIN_RAISED = 2.4;
/** The city's rivers rise in the hills to the north-east, so the forecast is read in the middle of their basin. */
const AT = { latitude: 14.86, longitude: 120.32 } as const;

export interface ForecastRun { rainfallMm: number[]; windKph: number[]; windDirDeg: number[] }
export interface Forecast {
  /** Midnight in Olongapo at the start of the first hour, which lies `DAYS_BEFORE` days before today. */
  start: string;
  runs: ForecastRun[];
}

export function forecastUrl(): string {
  const url = new URL('https://ensemble-api.open-meteo.com/v1/ensemble');
  const parameters = {
    ...AT, models: 'ecmwf_ifs025_ensemble', hourly: 'precipitation,wind_speed_10m,wind_direction_10m',
    // One day more, because the rain of an hour is listed under the hour after it.
    past_days: DAYS_BEFORE, forecast_days: FORECAST_DAYS + 1, timezone: 'Asia/Manila',
  };
  for (const [name, value] of Object.entries(parameters)) url.searchParams.set(name, String(value));
  return url.toString();
}

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Read the answer of the forecast service, and keep only the runs that cover every hour from today. */
export function parseForecast(json: unknown): Forecast {
  const { hourly } = (json ?? {}) as { hourly?: Record<string, unknown> };
  const time = hourly?.time;
  if (!hourly || !Array.isArray(time)) throw new Error('the forecast has no hours');
  const hours = (DAYS_BEFORE + FORECAST_DAYS) * DAY;
  if (time.length <= hours || typeof time[0] !== 'string' || !/^\d{4}-\d{2}-\d{2}T00:00$/.test(time[0])) throw new Error('the forecast does not cover the days asked for');
  const today = DAYS_BEFORE * DAY;
  const read = (name: string, from: number): number[] | undefined => {
    const values = hourly[name];
    if (!Array.isArray(values)) return undefined;
    const part: unknown[] = values.slice(from, from + hours);
    if (part.length < hours || !part.slice(today).every(isNumber)) return undefined;
    // The service only keeps about four days. Fill the gap before that with the average of the days it does have.
    const before = part.slice(0, today).filter(isNumber);
    const usual = sum(before) / Math.max(1, before.length);
    return part.map((value) => (isNumber(value) ? value : usual));
  };
  const runs = Object.keys(hourly).filter((name) => /^precipitation(_member\d+)?$/.test(name)).flatMap((name) => {
    const member = name.slice('precipitation'.length);
    const rain = read(name, 1);
    const windKph = read(`wind_speed_10m${member}`, 0);
    const windDirDeg = read(`wind_direction_10m${member}`, 0);
    // The service works out hourly rain by subtracting totals, which can leave a tiny negative amount.
    return rain && windKph && windDirDeg ? [{ rainfallMm: rain.map((mm) => Math.max(0, mm)), windKph, windDirDeg }] : [];
  });
  if (runs.length < FEWEST_RUNS) throw new Error('the forecast is incomplete');
  return { start: `${time[0]}+08:00`, runs };
}

/** The same forecast with more rain in every hour, for what it misses over the hills. */
export function raiseRain(forecast: Forecast, factor: number): Forecast {
  return { ...forecast, runs: forecast.runs.map((run) => ({ ...run, rainfallMm: run.rainfallMm.map((mm) => mm * factor) })) };
}

/** Part of one run, with the rain and the ground that came before it. Hours count from the start of the forecast. */
function stormFrom(forecast: Forecast, run: ForecastRun, from: number, hours: number, tide: TideConstants): CityStorm {
  const start = hoursSinceEpoch(forecast.start) + from;
  return {
    rainfallMm: run.rainfallMm.slice(from, from + hours),
    tideM: Array.from({ length: hours }, (_, hour) => harmonicTide(tide, start + hour)),
    wetGround: sum(run.rainfallMm.slice(Math.max(0, from - 5 * DAY), from)) > WET_FROM_MM,
    earlierRainMm: run.rainfallMm.slice(Math.max(0, from - DAY), from),
  };
}

const dateAt = (forecast: Forecast, hour: number) => new Date(Date.parse(forecast.start) + hour * 3_600_000);

/** The value that this share of the others stay under. */
export function quantile(values: readonly number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];
}

export interface DayOutlook extends FloodOutlook {
  date: Date;
  /** Rain that day in the middle run, and the amounts that 1 in 10 runs stay under and go over. */
  rainMm: number;
  rainRange: [number, number];
}

export function dayOutlooks(forecast: Forecast, model: EstimateModel, tide: TideConstants): DayOutlook[] {
  return Array.from({ length: FORECAST_DAYS }, (_, day) => {
    const from = (DAYS_BEFORE + day) * DAY;
    const storms = forecast.runs.map((run) => stormFrom(forecast, run, from, DAY, tide));
    const totals = storms.map(({ rainfallMm }) => sum(rainfallMm));
    return {
      ...outlookAmong(model, storms), date: dateAt(forecast, from),
      rainMm: quantile(totals, 0.5), rainRange: [quantile(totals, 0.1), quantile(totals, 0.9)],
    };
  });
}

/** Which run to calculate in full: the middle one, or one that only 1 in 10 runs outdo. */
export type RunChoice = 'middle' | 'wet';

const dayName = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Manila', weekday: 'short', day: 'numeric', month: 'short' });

/** The worst two days of one run, ready for the full calculation. */
export function forecastStorm(original: Forecast, choice: RunChoice, tide: TideConstants, factor = 1): { storm: CityStorm; label: RunLabel } {
  const forecast = raiseRain(original, factor);
  const today = DAYS_BEFORE * DAY;
  const ahead = FORECAST_DAYS * DAY;
  const ranked = forecast.runs.map((run) => {
    const { river, riverPeakHour } = stormDemand(stormFrom(forecast, run, today, ahead, tide));
    return { run, river, riverPeakHour, total: sum(run.rainfallMm.slice(today)) };
  }).sort((a, b) => a.river - b.river || a.total - b.total);
  const { run, river, riverPeakHour } = ranked[Math.floor(ranked.length * (choice === 'middle' ? 0.5 : 0.9))];
  // With no river to speak of, one part is as good as another, so start today.
  const lead = river > 0 ? Math.min(ahead - SHOWN_HOURS, Math.max(0, Math.round(riverPeakHour) - SHOWN_HOURS / 2)) : 0;
  const from = today + lead;
  const storm = stormFrom(forecast, run, from, SHOWN_HOURS, tide);
  const starts = dateAt(forecast, from);
  const kind = choice === 'middle' ? 'middle forecast' : 'wet forecast';
  return {
    storm,
    label: {
      id: CUSTOM_ID, name: `From ${dayName.format(starts)}, ${kind}`, start: starts.toISOString(),
      rainfallMm: run.rainfallMm.slice(from, from + SHOWN_HOURS), windKph: run.windKph.slice(from, from + SHOWN_HOURS), windDirDeg: run.windDirDeg.slice(from, from + SHOWN_HOURS),
      assumptions: [
        `The rain and wind are one of ${forecast.runs.length} runs of a weather forecast. ${choice === 'middle' ? 'It is the middle one: half of the runs bring more water.' : 'It is a wet one: only 1 in 10 runs brings more water.'}`,
        'These are the two days around the highest river in the next five.',
        factor === 1 ? 'The rain is as forecast. In the floods of July 2024 and August 2026 this forecast had less than half of the rain that was measured.'
          : `The rain is ${factor} times the forecast, because the forecast had less than half of the rain that was measured in the floods of July 2024 and August 2026.`,
        'The same amount falls everywhere in the city.',
        storm.wetGround ? 'The ground is wet, because of the rain in the five days before.' : 'The ground is not soaked, because little rain fell in the five days before.',
        'The sea follows the normal tide. Storm surge is not included.',
      ],
      sources: [{ name: 'ECMWF forecast through Open-Meteo.com', url: 'https://open-meteo.com/' }],
    },
  };
}
