import type { FloodRun } from './floodRun';

/**
 * What a storm breaks besides the flood: trees blown over, power cut by the wind, and rain that can bring down slopes.
 * Every number here is a rough estimate from published tables. docs/data/hydrology.md says where each one comes from.
 */

/**
 * Gust at which half of the grown trees are down, and how much trees differ (the spread of its logarithm). Fitted to the
 * 20, 50 and 80 % steps of Canada's Enhanced Fujita table for trees: 150, 190 and 235 km/h.
 */
const TREES = { halfAtKph: 190, spread: 0.27 } as const;
/** That table asks for lower winds where the ground is soaked. This is half of the way to its lowest ones. */
const SOAKED_TREES = 0.88;
const SOAKED_FROM_MM = 100;
/**
 * Gust at which half of the city has lost its power. PAGASA expects some lines down at signal 2, power lost in many areas
 * at signal 3 and nearly everywhere at signal 4, which are gusts from about 87, 125 and 165 km/h.
 */
const POWER = { halfAtKph: 130, spread: 0.25 } as const;
/** Gusts over a city against the hourly average, for storms that only have averages. */
const GUST_PER_AVERAGE = 1.5;
/** The longest rain that the landslide threshold was made for. Shorter rain than a day counts as a day. */
const LONGEST_RAIN_H = 264;

/** Rain that started landslides around Baguio, in mm: 6.46 mm/h × hours^-0.28 (Nolasco-Javier and Kumar, 2018). */
export const landslideRainMm = (hours: number) => 6.46 * Math.max(24, hours) ** 0.72;

/** Share of a bell curve that lies below this many spreads (Abramowitz and Stegun 26.2.17, simplified). */
function below(spreads: number): number {
  const t = 1 / (1 + 0.33267 * Math.abs(spreads));
  const tail = Math.exp(-spreads * spreads / 2) / Math.sqrt(2 * Math.PI) * t * (0.4361836 + t * (-0.1201676 + t * 0.937298));
  return spreads > 0 ? 1 - tail : tail;
}
const shareAt = (gustKph: number, { halfAtKph, spread }: { halfAtKph: number; spread: number }, weaker = 1) => (
  gustKph <= 0 ? 0 : below(Math.log(gustKph / (halfAtKph * weaker)) / spread));

export const treesDownAt = (gustKph: number, soaked = false) => shareAt(gustKph, TREES, soaked ? SOAKED_TREES : 1);
export const powerLostAt = (gustKph: number) => shareAt(gustKph, POWER);

export interface DamageHour {
  /** Strongest gust so far. */
  gustKph: number;
  /** Share of the grown trees that are down, from 0 to 1. */
  treesDown: number;
  /** Share of the city whose power the wind has cut. */
  noPower: number;
  /** Rain up to now against the rain that starts landslides. From 1 on they are possible on steep slopes. */
  landslideRain: number;
}

export interface StormDamage {
  /** One for the start of each hour of the run, and one for its end. */
  hours: DamageHour[];
  /** Where the strongest wind comes from, so trees fall the other way. */
  windFromDeg: number;
}

export function stormDamage(run: Pick<FloodRun, 'rainfallMm' | 'earlierRainMm' | 'windKph' | 'windDirDeg' | 'strongestGustKph' | 'typhoon'>): StormDamage {
  const { typhoon, windKph } = run;
  // Average winds of a weather model are too weak in a typhoon. Where a station measured the strongest gust, reach that.
  const perAverage = run.strongestGustKph ? run.strongestGustKph / Math.max(...windKph) : GUST_PER_AVERAGE;
  const gusts = typhoon ? typhoon.hours.map(({ gustKph }) => gustKph) : [0, ...windKph.map((kph) => kph * perAverage)];
  const strongest = Math.min(run.windDirDeg.length - 1, gusts.indexOf(Math.max(...gusts)) - (typhoon ? 0 : 1));

  const earlier = run.earlierRainMm ?? [];
  const fallen = [0];
  for (const mm of [...earlier, ...run.rainfallMm]) fallen.push(fallen[fallen.length - 1] + mm);
  let gustKph = 0;
  let treesDown = 0;
  const hours = Array.from({ length: run.rainfallMm.length + 1 }, (_, hour) => {
    const now = earlier.length + hour;
    const rainOver = (span: number) => fallen[now] - fallen[Math.max(0, now - span)];
    gustKph = Math.max(gustKph, gusts[hour] ?? 0);
    // A fallen tree stays down, also when the ground dries again.
    treesDown = Math.max(treesDown, treesDownAt(gusts[hour] ?? 0, rainOver(24) >= SOAKED_FROM_MM));
    let landslideRain = 0;
    for (let span = 24; span <= Math.max(24, Math.min(LONGEST_RAIN_H, now)); span += 1) landslideRain = Math.max(landslideRain, rainOver(span) / landslideRainMm(span));
    return { gustKph, treesDown, noPower: powerLostAt(gustKph), landslideRain };
  });
  return { hours, windFromDeg: run.windDirDeg[Math.max(0, strongest)] ?? 0 };
}

/** The damage between two hours. */
export function damageAt(damage: StormDamage, hour: number): DamageHour {
  const at = Math.min(damage.hours.length - 1, Math.max(0, hour));
  const one = damage.hours[Math.floor(at)];
  const two = damage.hours[Math.ceil(at)];
  const mix = (key: keyof DamageHour) => one[key] + (two[key] - one[key]) * (at - Math.floor(at));
  return { gustKph: mix('gustKph'), treesDown: mix('treesDown'), noPower: mix('noPower'), landslideRain: mix('landslideRain') };
}

/** Turning points for the list of what happens, by hour of the run. */
export function damageMoments(damage: StormDamage): { hour: number; text: string }[] {
  const first = (reached: (hour: DamageHour) => boolean) => damage.hours.findIndex(reached);
  const slides = first(({ landslideRain }) => landslideRain >= 1);
  return [
    { hour: slides, text: slides === 0 ? 'Earlier rain already makes landslides possible on steep slopes' : 'Landslides become possible on steep slopes' },
    { hour: first(({ treesDown }) => treesDown >= 0.01), text: 'The wind starts to blow trees over' },
    { hour: first(({ noPower }) => noPower >= 0.1), text: 'Broken lines cut the power in parts of the city' },
    { hour: first(({ noPower }) => noPower >= 0.8), text: 'Most of the city has no power' },
  ].filter(({ hour }) => hour >= 0);
}
