import type { DamageNow } from './damageView';
import type { FloodRun, TyphoonPath } from '../../hydrology/floodRun';

import { cityWeather } from '../../hydrology/typhoonStorm';

/** Pure lookups into a flood run at a fractional frame number. */

const MINUTE_MS = 60_000;
/** Storm cloud thickens from this rain rate to full cover. */
const FULL_OVERCAST_MM_PER_HOUR = 8;

export interface StormWeather {
  rainMmPerHour: number;
  windKph: number;
  /** Direction the wind comes from, in degrees clockwise from north. */
  windFromDeg: number;
  /** 0 clear sky, 1 solid cloud. */
  overcast: number;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Linear lookup that holds the first and last value outside the list. */
export function valueAt(values: readonly number[], position: number): number {
  const at = clamp(position, 0, values.length - 1);
  const index = Math.floor(at);
  const next = Math.min(values.length - 1, index + 1);
  return values[index] + (values[next] - values[index]) * (at - index);
}

/** Compass directions turn the short way round, so 350 and 10 degrees meet at north. */
function directionAt(degrees: readonly number[], position: number): number {
  const at = clamp(position, 0, degrees.length - 1);
  const from = degrees[Math.floor(at)];
  const turn = ((degrees[Math.min(degrees.length - 1, Math.floor(at) + 1)] - from + 540) % 360) - 180;
  return (from + turn * (at - Math.floor(at)) + 360) % 360;
}

/** Storm cloud reaches the city from this far away, and closes the sky at the second distance. */
const CLOUD_REACH_KM = [700, 250] as const;

/** The weather of a moving typhoon changes within the hour, most of all in its eye, so it is worked out again here. */
function typhoonWeather({ hours, radiusKm, monsoon }: TyphoonPath, hour: number): StormWeather & { eye: number } {
  const track = hours.map(({ lngLat, windKph }, at) => ({ hour: at, lngLat, windKph }));
  const { distanceKm, windKph, windFromDeg, rainMmPerHour, eye } = cityWeather({ track, radiusKm }, monsoon, clamp(hour, 0, hours.length - 1));
  const near = clamp((CLOUD_REACH_KM[0] - distanceKm) / (CLOUD_REACH_KM[0] - CLOUD_REACH_KM[1]), 0, 1);
  return { rainMmPerHour, windKph, windFromDeg, overcast: 0.35 + 0.65 * near, eye };
}

export function weatherAt(run: FloodRun, frame: number): StormWeather {
  const hour = frame * run.frameMinutes / 60;
  // Each hourly rain total belongs to the middle of its hour.
  const rainMmPerHour = valueAt(run.rainfallMm, hour - 0.5);
  let recent = 0;
  for (let back = -3; back <= 3; back += 1) recent = Math.max(recent, valueAt(run.rainfallMm, hour - 0.5 + back) * (1 - Math.abs(back) / 5));
  const overcast = clamp(0.35 + 0.65 * recent / FULL_OVERCAST_MM_PER_HOUR, 0, 1);
  if (run.typhoon) {
    const { eye, ...weather } = typhoonWeather(run.typhoon, hour);
    // Inside the eye the sky opens, with the ring of cloud still all around.
    return { ...weather, overcast: Math.max(weather.overcast, overcast) * (1 - 0.75 * eye) };
  }
  return {
    rainMmPerHour,
    windKph: valueAt(run.windKph, hour),
    windFromDeg: directionAt(run.windDirDeg, hour),
    overcast,
  };
}

/** Rain in the words that PAGASA uses for each hourly amount. */
export function rainInWords(mmPerHour: number): string {
  if (mmPerHour < 0.5) return 'No rain';
  if (mmPerHour < 2.5) return 'Light rain';
  if (mmPerHour < 7.5) return 'Moderate rain';
  if (mmPerHour < 15) return 'Heavy rain';
  return mmPerHour < 30 ? 'Intense rain' : 'Torrential rain';
}

export function rainSoFar(run: FloodRun, frame: number): number {
  const hour = frame * run.frameMinutes / 60;
  return run.rainfallMm.reduce((sum, rain, index) => sum + rain * clamp(hour - index, 0, 1), 0);
}

export function buildingsInWater(run: FloodRun, frame: number): number {
  return Math.round(run.barangays.reduce((sum, barangay) => sum + valueAt(barangay.inWater, frame), 0));
}

export interface BarangayCount { name: string; inWater: number; buildings: number; floodCentre: [number, number] | null }

/** Barangays with buildings in water at this moment, most affected first. */
export function floodedBarangays(run: FloodRun, frame: number): BarangayCount[] {
  return run.barangays
    .map((barangay) => ({
      name: barangay.name, buildings: barangay.buildings, floodCentre: barangay.floodCentre, inWater: Math.round(valueAt(barangay.inWater, frame)),
    }))
    .filter((barangay) => barangay.inWater > 0)
    .sort((a, b) => b.inWater - a.inWater);
}

/** The storm's damage at this moment, in a few words each. Empty while nothing is broken. */
export function damageInWords({ treesDown, noPower, nearSlides }: DamageNow): string[] {
  const percent = (share: number) => `${Math.max(1, Math.round(share * 100))}%`;
  const words: string[] = [];
  if (treesDown >= 0.005) words.push(`${percent(treesDown)} of trees down`);
  if (noPower >= 0.005) words.push(noPower >= 0.995 ? 'All buildings without power' : `${percent(noPower)} of buildings without power`);
  if (nearSlides > 0) words.push(`Landslides possible, ${(Math.round(nearSlides / 100) * 100).toLocaleString('en-US')} buildings near steep slopes`);
  return words;
}

export function peakFrame(run: FloodRun): number {
  let best = 0;
  for (let frame = 1; frame < run.frames; frame += 1) if (buildingsInWater(run, frame) > buildingsInWater(run, best)) best = frame;
  return best;
}

export function dateAt(run: FloodRun, frame: number): Date {
  return new Date(Date.parse(run.start) + frame * run.frameMinutes * MINUTE_MS);
}

const partsFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Manila', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** Days since 1970 in Olongapo. */
const dayOf = (date: Date) => Math.floor((date.getTime() + 8 * 60 * MINUTE_MS) / (24 * 60 * MINUTE_MS));

export interface LocalClock { day: string; time: string; hours: number; dayOfYear: number }

/** The moment as a person in Olongapo would read it. */
export function clockAt(run: FloodRun, frame: number): LocalClock {
  const date = dateAt(run, frame);
  const parts = Object.fromEntries(partsFormat.formatToParts(date).map(({ type, value }) => [type, value]));
  const local = new Date(date.getTime() + 8 * 60 * MINUTE_MS);
  return {
    day: run.preset === undefined ? `${parts.weekday} ${parts.day} ${parts.month} ${parts.year}` : `Day ${dayOf(date) - dayOf(dateAt(run, 0)) + 1}`,
    time: `${parts.hour}:${parts.minute}`,
    hours: local.getUTCHours() + local.getUTCMinutes() / 60,
    dayOfYear: Math.floor((local.getTime() - Date.UTC(local.getUTCFullYear(), 0, 1)) / (24 * 60 * MINUTE_MS)) + 1,
  };
}

/** Where a typhoon is and how it feels in the city, at an hour of its run. */
export function stormInWords({ hours, radiusKm, monsoon }: TyphoonPath, hour: number): string {
  const now = clamp(hour, 0, hours.length - 1);
  const track = hours.map(({ lngLat, windKph }, at) => ({ hour: at, lngLat, windKph }));
  const city = cityWeather({ track, radiusKm }, monsoon, now);
  const [distanceKm, windKph, gustKph] = [city.distanceKm, valueAt(hours.map((at) => at.windKph), now), city.gustKph].map(Math.round);
  if (city.eye > 0.5) return `The eye is over the city. Around it the wind still blows at ${windKph} km/h.`;
  const where = distanceKm < 15 ? 'The centre is over the city' : `The centre is ${distanceKm} km away`;
  return `${where}, with ${windKph} km/h wind near it. Gusts in the city reach ${gustKph} km/h.`;
}
