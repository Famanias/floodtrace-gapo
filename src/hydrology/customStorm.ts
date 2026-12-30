import type { TideConstants } from '../types/flood';
import type { CityStorm } from './cityFlood';
import type { RunLabel } from './stormRun';
import { harmonicTide, hoursSinceEpoch } from './tide';

/** Rain that a person sets by hand, turned into the hourly weather that the flood model reads. */

export type GroundState = 'dry' | 'wet' | 'soaked';
export interface CustomRain {
  totalMm: number;
  hours: number;
  ground: GroundState;
  /** Added to the tide for the whole storm. */
  surgeM: number;
}

export const CUSTOM_ID = 'custom';
export const RAIN_LIMITS = { minMm: 10, maxMm: 800, minHours: 1, maxHours: 48 } as const;
/** The wettest hour allowed. The heaviest one in the saved storms is 77 mm. */
const MAX_MM_PER_HOUR = 150;
/** Long enough after the rain to see the rivers fall again. */
const HOURS_AFTER = 12;
/** What "soaked" stands for: this much rain, spread over the day before. */
export const SOAKED_BY_MM = 100;
/** The tide of the August 2026 flood. Only the tide and the sun use this date. */
const START = '2026-08-28T00:00+08:00';
/** An ordinary monsoon wind, from the sea. It moves the clouds and the rain in the picture, not the flood. */
const WIND_KPH = 20;
const WIND_FROM_DEG = 235;

/** Rain that starts gently, is heaviest in the middle and eases off, as one amount per hour. */
export function spreadRain(totalMm: number, hours: number): number[] {
  const weights = Array.from({ length: hours }, (_, hour) => 0.35 + Math.sin(Math.PI * (hour + 0.5) / hours) ** 2);
  const sum = weights.reduce((total, weight) => total + weight, 0);
  return weights.map((weight) => totalMm * weight / sum);
}

/** The most rain that may fall in this many hours, in steps of 10 mm. */
export function mostRainMm(hours: number): number {
  return Math.min(RAIN_LIMITS.maxMm, Math.floor(MAX_MM_PER_HOUR / Math.max(...spreadRain(1, hours)) / 10 + 1e-9) * 10);
}

/** Keep numbers typed by hand inside what the model was made for. */
export function limitRain({ totalMm, hours, ground, surgeM }: CustomRain): CustomRain {
  const within = (value: number, low: number, high: number) => (Number.isFinite(value) ? Math.min(high, Math.max(low, Math.round(value))) : low);
  const span = within(hours, RAIN_LIMITS.minHours, RAIN_LIMITS.maxHours);
  return { totalMm: within(totalMm, RAIN_LIMITS.minMm, mostRainMm(span)), hours: span, ground, surgeM };
}

export function customStorm(settings: CustomRain, tide: TideConstants): { storm: CityStorm; label: RunLabel } {
  const { totalMm, hours, ground, surgeM } = limitRain(settings);
  const rainfallMm = [...spreadRain(totalMm, hours), ...Array<number>(HOURS_AFTER).fill(0)];
  const start = hoursSinceEpoch(START);
  const amount = `${totalMm} mm in ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  return {
    storm: {
      rainfallMm,
      tideM: rainfallMm.map((_, hour) => harmonicTide(tide, start + hour) + surgeM),
      wetGround: ground !== 'dry',
      ...(ground === 'soaked' && { earlierRainMm: Array<number>(24).fill(SOAKED_BY_MM / 24) }),
    },
    label: {
      id: CUSTOM_ID, name: `Your rain: ${amount}`, preset: amount, start: START, rainfallMm,
      windKph: rainfallMm.map(() => WIND_KPH), windDirDeg: rainfallMm.map(() => WIND_FROM_DEG),
      assumptions: [
        'You set this rain. It is imagined, not a forecast and not a storm that happened.',
        'The rain is heaviest in the middle of the hours you chose, and the same amount falls everywhere in the city.',
        ground === 'soaked' ? `The ground is soaked, as if ${SOAKED_BY_MM} mm fell the day before.`
          : ground === 'wet' ? 'The ground is wet, as it usually is in the monsoon months.'
            : 'The ground is dry, so the hills take up more of the first rain.',
        surgeM > 0 ? `The sea stands ${surgeM} m above the normal tide for the whole storm.` : 'The sea follows the normal tide of 28 August 2026.',
      ],
      sources: [],
    },
  };
}
