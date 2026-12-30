import type { TideConstants } from '../types/flood';
import type { CityStorm } from './cityFlood';
import { SOAKED_BY_MM, type GroundState } from './customStorm';
import type { RunLabel } from './stormRun';
import { harmonicTide, hoursSinceEpoch } from './tide';
import { centreAt, isSeaWind, weatherAt, type Monsoon, type TrackPoint, type Typhoon, type TyphoonWeather } from './typhoon';

/** A typhoon that a person sets up, turned into the hourly weather that the flood model reads. */

export type LngLat = [number, number];
export interface StormTrack { id: string; name: string; path: LngLat[] }
export interface TyphoonSettings {
  path: LngLat[];
  /** Strongest sustained wind near the centre before the storm reaches land. */
  windKph: number;
  travelKph: number;
  radiusKm: number;
  monsoon: Monsoon;
  ground: GroundState;
  /** Added to the tide and to the storm's own rise of the sea. */
  surgeM: number;
}

export const TYPHOON_LIMITS = { windKph: [45, 250], travelKph: [10, 35], radiusKm: [20, 80] } as const;
export const CITY: LngLat = [120.2709, 14.7918];

/** Ready-made tracks. All but the first follow the general line of a real storm, from the JMA best tracks. */
export const TRACKS: readonly StormTrack[] = [
  { id: 'over', name: 'Straight over the city', path: [[135, 12.6], [129.2, 12.8], [124.7, 13], [121.9, 14.1], [120.27, 14.79], [118.6, 15.5], [115.6, 16.4]] },
  { id: 'south', name: 'Just south, like Rosing', path: [[135, 12.6], [129, 13.3], [126, 14.3], [123.2, 14.1], [120.2, 14.4], [118, 14.5], [114.9, 15.2]] },
  { id: 'north', name: 'To the north, like Pedring', path: [[135, 14.8], [129.2, 14.5], [126, 15.1], [122.9, 16.2], [120.2, 16.5], [117.9, 17.2], [114.6, 18.2]] },
  { id: 'far', name: 'Far northeast, like Carina', path: [[131.3, 14.1], [126.2, 16.3], [125.5, 17.2], [125.1, 19.5], [123.4, 23.1], [121.6, 24.1], [119.2, 25.4]] },
];

/** Part of the storm that is worth calculating, in hours before and after its closest moment. */
const HOURS_BEFORE = 36;
const HOURS_AFTER = 24;
/** Earlier rain that only wets the ground and fills the hillsides. */
const HOURS_EARLIER = 24;
/** The tide and the sun of the August 2026 flood. */
const START = '2026-08-28T00:00+08:00';

/** Luzon in a few strokes. Good enough to tell when the centre is over land. */
const LUZON: readonly LngLat[] = [
  [120.6, 18.5], [122.2, 18.5], [122.3, 17.2], [121.6, 16], [121.6, 14.8], [122.6, 14.2], [123.9, 13.8], [124.1, 12.6], [123.3, 13],
  [122.4, 13.5], [121.2, 13.6], [120.6, 13.9], [120.6, 14.4], [120.1, 14.8], [119.8, 16.1], [120.3, 16.2], [120.4, 17.5],
];
/**
 * Over land the wind falls towards 43 km/h, by this share of what is left each hour. The form is Kaplan and DeMaria's
 * (1995). The rate is fitted to how Rosing, Pedring, Santi and Glenda weakened while they crossed Luzon.
 */
const LAND_DECAY_PER_HOUR = 0.027;
const LAND_FLOOR_KPH = 43;

/** The sea off the bay and the bay itself, as length over depth. An estimate from the chart: 30 km of 50 m and 14 km of 25 m. */
const SEA_LENGTH_OVER_DEPTH = 1160;
const BAY_OPENS_DEG = 200;

const STEP_HOURS = 1;
const kmBetween = (a: readonly [number, number], b: readonly [number, number]) => (
  Math.hypot((b[0] - a[0]) * 111.32 * Math.cos((a[1] + b[1]) * Math.PI / 360), (b[1] - a[1]) * 110.57));

export function isOverLuzon([lng, lat]: readonly [number, number]): boolean {
  let inside = false;
  for (let i = 0, j = LUZON.length - 1; i < LUZON.length; j = i, i += 1) {
    const [a, b] = [LUZON[i], LUZON[j]];
    if ((a[1] > lat) !== (b[1] > lat) && lng < (b[0] - a[0]) * (lat - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** Walk the path hour by hour at the travel speed, weakening over land. */
export function followPath({ path, windKph, travelKph, radiusKm }: Pick<TyphoonSettings, 'path' | 'windKph' | 'travelKph' | 'radiusKm'>): Typhoon {
  const reached = [0];
  for (let index = 1; index < path.length; index += 1) reached.push(reached[index - 1] + Math.max(1, kmBetween(path[index - 1], path[index])));
  const total = reached[reached.length - 1];
  const track: TrackPoint[] = [];
  let wind = windKph;
  for (let hour = 0; ; hour += STEP_HOURS) {
    const km = Math.min(total, hour * travelKph);
    const next = Math.max(1, reached.findIndex((at) => at >= km));
    const share = (km - reached[next - 1]) / (reached[next] - reached[next - 1]);
    const [from, to] = [path[next - 1], path[next]];
    const lngLat: LngLat = [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share];
    if (isOverLuzon(lngLat) && wind > LAND_FLOOR_KPH) wind = LAND_FLOOR_KPH + (wind - LAND_FLOOR_KPH) * Math.exp(-LAND_DECAY_PER_HOUR * STEP_HOURS);
    track.push({ hour, lngLat, windKph: wind });
    if (km >= total) break;
  }
  if (track.length < 2) track.push({ ...track[0], hour: 1 });
  return { track, radiusKm };
}

/** How far low pressure and wind into the bay lift the sea. Waves are left out. */
export function seaRise(pressureHpa: number, windKph: number, windFromDeg: number): number {
  const lift = Math.max(0, 1008 - pressureHpa) * 0.01;
  const speed = windKph / 3.6;
  const drag = Math.min(0.0025, (0.75 + 0.067 * speed) / 1000); // Garratt (1977), levelling off in very strong wind
  const into = Math.cos((windFromDeg - BAY_OPENS_DEG) * Math.PI / 180);
  return lift + 1.15 * drag * speed * speed * into * SEA_LENGTH_OVER_DEPTH / (1025 * 9.81);
}

/** Rain comes in bands, not evenly. Averages one over each 6 hours. */
const band = (hour: number) => 1 + 0.6 * Math.sin(Math.PI * hour / 3);

/** What the city feels at an hour of the run. The flood model gets hourly averages of this, and the 3D view shows it as it is. */
export function cityWeather(typhoon: Typhoon, monsoon: Monsoon, hour: number, runStart = 0): TyphoonWeather {
  const weather = weatherAt(typhoon, runStart + hour, CITY, monsoon);
  return { ...weather, rainMmPerHour: weather.rainMmPerHour * band(hour) };
}

const COMPASS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'] as const;
const compass = (degrees: number) => COMPASS[Math.round(degrees / 45) % 8];

/** The closest pass, and the eye when it crosses the city. */
function stormMoments(at: (hour: number) => TyphoonWeather, hours: number): { hour: number; text: string }[] {
  const steps = Array.from({ length: hours * 2 + 1 }, (_, step) => ({ hour: step / 2, ...at(step / 2) }));
  const closest = steps.reduce((best, now) => (now.distanceKm < best.distanceKm ? now : best));
  const inside = steps.filter(({ eye }) => eye > 0.5);
  if (inside.length === 0) return [{ hour: closest.hour, text: `The storm passes closest, ${Math.round(closest.distanceKm)} km away` }];
  const last = inside[inside.length - 1].hour;
  const after = steps.filter(({ hour }) => hour > last && hour <= last + 3).reduce((best, now) => (now.windKph > best.windKph ? now : best), inside[0]);
  return [
    { hour: inside[0].hour, text: 'The eye reaches the city. Wind and rain stop for a while' },
    { hour: Math.min(hours, last + 0.5), text: `The eye has passed. Strong wind returns from the ${compass(after.windFromDeg)}` },
  ];
}

const within = (value: number, [low, high]: readonly [number, number]) => (Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : low);

export function limitTyphoon(settings: TyphoonSettings): TyphoonSettings {
  return {
    ...settings,
    windKph: within(settings.windKph, TYPHOON_LIMITS.windKph),
    travelKph: within(settings.travelKph, TYPHOON_LIMITS.travelKph),
    radiusKm: within(settings.radiusKm, TYPHOON_LIMITS.radiusKm),
  };
}

export function typhoonStorm(chosen: TyphoonSettings, tide: TideConstants, label: Pick<RunLabel, 'id' | 'name' | 'preset'>): { storm: CityStorm; label: RunLabel } {
  const settings = limitTyphoon(chosen);
  const { ground, surgeM, monsoon } = settings;
  const typhoon = followPath(settings);
  const lastHour = typhoon.track[typhoon.track.length - 1].hour;
  let closest = 0;
  for (const { hour, lngLat } of typhoon.track) if (kmBetween(lngLat, CITY) < kmBetween(centreAt(typhoon, closest).lngLat, CITY)) closest = hour;
  const from = Math.max(0, closest - HOURS_BEFORE);
  const hours = Math.max(HOURS_BEFORE, Math.min(lastHour, closest + HOURS_AFTER) - from);
  const at = (hour: number) => cityWeather(typhoon, monsoon, hour, from);
  const during = Array.from({ length: hours }, (_, hour) => at(hour + 0.5));
  // Ten-minute steps, so that a narrow eyewall is not missed between two hours.
  const rainfallMm = during.map((_, hour) => [1, 3, 5, 7, 9, 11].reduce((sum, part) => sum + at(hour + part / 12).rainMmPerHour / 6, 0));
  const earlier = Array.from({ length: HOURS_EARLIER }, (_, hour) => (
    (from - HOURS_EARLIER + hour < 0 ? 0 : weatherAt(typhoon, from - HOURS_EARLIER + hour + 0.5, CITY, monsoon).rainMmPerHour) + (ground === 'soaked' ? SOAKED_BY_MM / HOURS_EARLIER : 0)));
  const start = hoursSinceEpoch(START);
  const quarters = Array.from({ length: hours * 4 }, (_, quarter) => at(quarter / 4));
  const peak = quarters.reduce((best, weather) => (weather.gustKph > best.gustKph ? weather : best));
  const nearest = quarters.reduce((best, weather) => (weather.distanceKm < best.distanceKm ? weather : best));
  return {
    storm: {
      rainfallMm,
      tideM: during.map(({ pressureHpa, windKph, windFromDeg }, hour) => (
        harmonicTide(tide, start + hour) + seaRise(pressureHpa, windKph, windFromDeg) + surgeM)),
      wetGround: ground !== 'dry',
      earlierRainMm: earlier,
    },
    label: {
      ...label, start: START, rainfallMm: rainfallMm.map((mm) => Number(mm.toFixed(2))),
      windKph: during.map(({ windKph }) => Number(windKph.toFixed(1))), windDirDeg: during.map(({ windFromDeg }) => Number(windFromDeg.toFixed(1))),
      typhoon: {
        path: settings.path,
        radiusKm: settings.radiusKm,
        monsoon,
        moments: stormMoments(at, hours),
        hours: Array.from({ length: hours + 1 }, (_, hour) => {
          const { lngLat, windKph } = centreAt(typhoon, from + hour);
          const { gustKph, pressureHpa, distanceKm } = at(hour);
          return {
            lngLat: [Number(lngLat[0].toFixed(3)), Number(lngLat[1].toFixed(3))] as LngLat,
            windKph: Math.round(windKph), gustKph: Math.round(gustKph), pressureHpa: Math.round(pressureHpa), distanceKm: Math.round(distanceKm),
          };
        }),
      },
      assumptions: [
        'This storm is imagined. It is not a forecast and not a storm that happened.',
        `At its closest the centre is ${Math.round(nearest.distanceKm)} km from the city. The strongest gusts there reach about ${Math.round(peak.gustKph)} km/h, with wind ${isSeaWind(peak.windFromDeg) ? 'from the sea' : 'from the land'}.`,
        'Wind and rain come from published formulas, checked against four real typhoons at the Cubi Point station. Rain can easily be half too high or too low.',
        monsoon === 'none' ? 'There is no southwest monsoon.' : `The southwest monsoon is ${monsoon}${monsoon === 'strong' ? ', as in August 2026' : ''}, and blows for the whole storm.`,
        'The rise of the sea is a rough estimate, because no measured storm surge was found for the city.',
      ],
      sources: [],
    },
  };
}

export interface TyphoonPreset { id: string; name: string; preset: string; settings: TyphoonSettings }
const pathOf = (id: string) => TRACKS.find((track) => track.id === id)?.path ?? [];
export const TYPHOON_PRESETS: readonly TyphoonPreset[] = [
  { id: 'tropical-storm', name: 'Tropical storm', preset: '80 km/h, passing north', settings: { path: pathOf('north'), windKph: 80, travelKph: 22, radiusKm: 45, monsoon: 'normal', ground: 'wet', surgeM: 0 } },
  { id: 'typhoon', name: 'Typhoon', preset: '155 km/h, passing south', settings: { path: pathOf('south'), windKph: 155, travelKph: 24, radiusKm: 35, monsoon: 'normal', ground: 'wet', surgeM: 0 } },
  { id: 'super-typhoon', name: 'Super typhoon', preset: '215 km/h, over the city', settings: { path: pathOf('over'), windKph: 215, travelKph: 22, radiusKm: 30, monsoon: 'normal', ground: 'wet', surgeM: 0 } },
];
