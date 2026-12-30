import { CALM_WIND } from '../plants/wind';

/** What the sky is doing, as the rest of the city describes it. */
export interface CloudWeather {
  /** 0 a fair day, 1 solid storm cloud. */
  overcast: number;
  rainMmPerHour: number;
  windKph: number;
  /** Direction the wind comes from, in degrees clockwise from north. */
  windFromDeg: number;
}

/** The clouds to draw for some weather. */
export interface CloudForm {
  /** Share of the sky with cloud in it, from 0 to 1. */
  cover: number;
  /** Heights in metres of the flat underside and of the highest tops. */
  baseM: number;
  topM: number;
  /** How quickly light is lost inside, per metre. */
  thickness: number;
  /** 0 for separate heaps of cloud, 1 for one closed sheet. */
  sheet: number;
  /** Torn shreds racing under the sheet in a strong wind, from 0 to 1. */
  shreds: number;
  /** Grey curtains of falling rain in the distance, from 0 to 1. */
  curtains: number;
  /** Thin ice cloud far above, from 0 to 1. A storm hides it. */
  veil: number;
}

export const FAIR_WEATHER: CloudWeather = { overcast: 0, rainMmPerHour: 0, ...CALM_WIND };

const HEAVY_RAIN_MM_PER_HOUR = 30;
/** Wind that starts to tear the cloud, and wind that tears it fully. The recorded storms reach 50 km/h, and a set-up typhoon far more. */
const TEARING_KPH = [12, 45] as const;
/** Clouds ride in faster wind than the one felt on the ground. */
const WIND_ALOFT = 1.6;

const mix = (from: number, to: number, share: number) => from + (to - from) * share;
const ramp = (low: number, high: number, value: number) => {
  const share = Math.min(1, Math.max(0, (value - low) / (high - low)));
  return share * share * (3 - 2 * share);
};

export function cloudForm({ overcast, rainMmPerHour, windKph }: CloudWeather): CloudForm {
  const rain = Math.min(1, rainMmPerHour / HEAVY_RAIN_MM_PER_HOUR);
  const sheet = ramp(0.2, 0.95, overcast);
  return {
    cover: mix(0.34, 1, ramp(0, 0.85, overcast)),
    baseM: mix(850, 520, sheet) - 120 * rain,
    topM: mix(2300, 4200, sheet),
    thickness: mix(0.032, 0.011, sheet),
    sheet,
    shreds: ramp(...TEARING_KPH, windKph) * ramp(0.3, 0.8, overcast),
    curtains: Math.sqrt(rain) * sheet,
    veil: 0.55 * (1 - ramp(0, 0.5, overcast)),
  };
}

/** How far the clouds move in a second, in scene metres: x to the east and z to the south. */
export function cloudDrift({ windKph, windFromDeg }: CloudWeather): [number, number] {
  const towards = (windFromDeg + 180) * Math.PI / 180;
  const speed = windKph / 3.6 * WIND_ALOFT;
  return [Math.sin(towards) * speed, -Math.cos(towards) * speed];
}

/** How different two skies look, where 1 is a change that nobody could miss. */
export function weatherChange(a: CloudWeather, b: CloudWeather): number {
  return Math.abs(a.overcast - b.overcast) + Math.abs(a.rainMmPerHour - b.rainMmPerHour) / 60 + Math.abs(a.windKph - b.windKph) / 100;
}
