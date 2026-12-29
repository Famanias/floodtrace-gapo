import { ORIGIN_LNGLAT } from './bounds';

export const OLONGAPO_UTC_OFFSET_HOURS = 8;

export type DayPhase =
  | 'Night'
  | 'Dawn'
  | 'Golden Hour'
  | 'Morning'
  | 'Midday'
  | 'Afternoon'
  | 'Sunset'
  | 'Blue Hour';

export interface LocalClock {
  hours: number;
  dayOfYear: number;
  formatted: string;
}

export interface SolarPosition {
  azimuthDeg: number;
  elevationDeg: number;
  /** Unit vector in Three.js scene frame (+X east, +Y up, -Z north). */
  direction: [number, number, number];
}

export interface AtmosphereLighting {
  phase: DayPhase;
  nightFactor: number;
  sunColor: string;
  sunIntensity: number;
  hemiSkyColor: string;
  hemiGroundColor: string;
  hemiIntensity: number;
  fogColor: string;
  fogDensity: number;
  skyTurbidity: number;
  skyRayleigh: number;
  skyMieCoefficient: number;
  skyMieDirectionalG: number;
  exposure: number;
  /** Scales the sky model's raw brightness, so that the midday sky is blue instead of clipped white. */
  skyGain: number;
  /** Share of the sky's brightness that lights the ground. */
  environmentIntensity: number;
  starOpacity: number;
  /** Light direction used by the primary shadow caster (sun by day, moon by night). */
  keyLightDirection: [number, number, number];
  keyLightColor: string;
  keyLightIntensity: number;
}

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function parseHex(hex: string): [number, number, number] {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function lerpHex(a: string, b: string, t: number): string {
  const k = clamp(t, 0, 1);
  const [ar, ag, ab] = parseHex(a);
  const [br, bg, bb] = parseHex(b);
  const r = Math.round(lerp(ar, br, k));
  const g = Math.round(lerp(ag, bg, k));
  const bl = Math.round(lerp(ab, bb, k));
  return `#${((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1)}`;
}

export function formatLocalHours(hours: number): string {
  const wrapped = ((hours % 24) + 24) % 24;
  const totalMinutes = Math.round(wrapped * 60) % (24 * 60);
  const hh = Math.floor(totalMinutes / 60);
  const mm = totalMinutes % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function getOlongapoLocalTime(now: Date = new Date()): LocalClock {
  const shifted = new Date(now.getTime() + OLONGAPO_UTC_OFFSET_HOURS * 3600_000);
  const hours = shifted.getUTCHours() + shifted.getUTCMinutes() / 60 + shifted.getUTCSeconds() / 3600;
  const startOfYear = Date.UTC(shifted.getUTCFullYear(), 0, 0);
  const dayOfYear = Math.max(
    1,
    Math.min(366, Math.floor((shifted.getTime() - startOfYear) / 86_400_000)),
  );
  return {
    hours,
    dayOfYear,
    formatted: formatLocalHours(hours),
  };
}

/**
 * NOAA approximate solar position for Olongapo City (14.8386°N, 120.2865°E, UTC+8).
 */
export function computeSolarPosition(
  localHours: number,
  dayOfYear = 205,
  latDeg: number = ORIGIN_LNGLAT[1],
  lonDeg: number = ORIGIN_LNGLAT[0],
  tzOffsetHours: number = OLONGAPO_UTC_OFFSET_HOURS,
): SolarPosition {
  const wrappedHours = ((localHours % 24) + 24) % 24;
  const gamma = (2 * Math.PI / 365) * (dayOfYear - 1 + (wrappedHours - 12) / 24);
  const eqTime =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));
  const decl =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);

  const tst = ((wrappedHours * 60 + eqTime + 4 * lonDeg - 60 * tzOffsetHours) % 1440 + 1440) % 1440;
  const haDeg = tst / 4 - 180;
  const ha = haDeg * DEG_TO_RAD;
  const lat = latDeg * DEG_TO_RAD;

  const cosZenith = clamp(
    Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(ha),
    -1,
    1,
  );
  const zenith = Math.acos(cosZenith);
  const elevationDeg = 90 - zenith * RAD_TO_DEG;

  const sinZenith = Math.max(1e-6, Math.sin(zenith));
  const cosAzimuth = clamp(
    (Math.sin(decl) - Math.sin(lat) * cosZenith) / (Math.cos(lat) * sinZenith),
    -1,
    1,
  );
  let azimuthDeg = Math.acos(cosAzimuth) * RAD_TO_DEG;
  if (haDeg > 0) azimuthDeg = 360 - azimuthDeg;

  const azRad = azimuthDeg * DEG_TO_RAD;
  const elRad = elevationDeg * DEG_TO_RAD;
  const direction: [number, number, number] = [
    Math.sin(azRad) * Math.cos(elRad),
    Math.sin(elRad),
    -Math.cos(azRad) * Math.cos(elRad),
  ];
  return { azimuthDeg, elevationDeg, direction };
}

export function classifyDayPhase(elevationDeg: number, localHours: number): DayPhase {
  const h = ((localHours % 24) + 24) % 24;
  const morning = h < 12.5;
  if (elevationDeg < -10) return 'Night';
  if (elevationDeg < -1) return morning ? 'Dawn' : 'Blue Hour';
  if (elevationDeg < 14) return morning ? 'Golden Hour' : 'Sunset';
  if (elevationDeg < 45) return morning ? 'Morning' : 'Afternoon';
  return 'Midday';
}

export function computeAtmosphereLighting(
  solar: SolarPosition,
  localHours: number,
): AtmosphereLighting {
  const el = solar.elevationDeg;
  const phase = classifyDayPhase(el, localHours);

  // Smooth transition weights from elevation
  const dayWeight = smoothstep(-2, 16, el);
  const highSunWeight = smoothstep(8, 42, el);
  const twilightBell = Math.sin(smoothstep(-10, 14, el) * Math.PI);
  const nightFactor = 1 - smoothstep(-8, 6, el);

  const sunColor = lerpHex('#ff7b3b', lerpHex('#ffd7a6', '#fff8ee', highSunWeight), smoothstep(-1, 22, el));
  const sunIntensity = lerp(0, lerp(2.2, 3.6, highSunWeight), smoothstep(-2.5, 10, el));

  // Soft moonlight from an elevated southwest-to-northeast tropical angle at night
  const moonAz = 215 * DEG_TO_RAD;
  const moonEl = 48 * DEG_TO_RAD;
  const moonDir: [number, number, number] = [
    Math.sin(moonAz) * Math.cos(moonEl),
    Math.sin(moonEl),
    -Math.cos(moonAz) * Math.cos(moonEl),
  ];
  const moonIntensity = 0.9 * nightFactor;
  const moonColor = '#93b7e8';

  const useSunAsKey = sunIntensity >= 0.08;
  const keyLightDirection = useSunAsKey ? solar.direction : moonDir;
  const keyLightColor = useSunAsKey ? sunColor : moonColor;
  const keyLightIntensity = useSunAsKey ? sunIntensity : moonIntensity;

  const hemiSkyDay = lerpHex('#ffb885', '#9ec5f0', highSunWeight);
  const hemiSkyColor = lerpHex('#182640', hemiSkyDay, dayWeight);
  const hemiGroundColor = lerpHex('#141920', lerpHex('#5c4f41', '#696857', highSunWeight), dayWeight);
  const hemiIntensity = lerp(0.85, lerp(0.32, 0.34, highSunWeight), dayWeight);

  const fogBaseDay = lerpHex('#d9b69a', '#b8cde0', highSunWeight);
  const fogTwilight = lerpHex('#2b334d', '#d88b68', smoothstep(-8, 2, el));
  const fogColor = lerpHex(lerpHex('#0c1322', fogBaseDay, dayWeight), fogTwilight, twilightBell * 0.55);
  const fogDensity = lerp(0.000018, 0.000011, highSunWeight) + twilightBell * 0.000008;

  const skyTurbidity = lerp(2.0, 7.5, twilightBell) + lerp(0.8, 0.0, highSunWeight);
  const skyRayleigh = lerp(0.35, lerp(2.8, 1.35, highSunWeight), smoothstep(-8, 8, el));
  const skyMieCoefficient = lerp(0.002, 0.009, twilightBell);
  const skyMieDirectionalG = lerp(0.76, 0.9, twilightBell);

  // The sky model is about 0.8 bright just after sunrise and 2.7 at noon. Hold it near one level instead;
  // unscaled, it lit the ground three times harder than the sun and washed out every colour.
  const rawSkyBrightness = 0.55 + 0.043 * Math.max(0, el);
  const skyGain = lerp(1, 0.58 / rawSkyBrightness, smoothstep(-2, 10, el));
  const environmentIntensity = lerp(0.5, 0.36, smoothstep(0, 14, el));

  const exposure = lerp(1.15, lerp(1.2, 1.0, highSunWeight), dayWeight);
  const starOpacity = smoothstep(-2, -12, el);

  return {
    phase,
    nightFactor,
    sunColor,
    sunIntensity,
    hemiSkyColor,
    hemiGroundColor,
    hemiIntensity,
    fogColor,
    fogDensity,
    skyTurbidity,
    skyRayleigh,
    skyMieCoefficient,
    skyMieDirectionalG,
    exposure,
    skyGain,
    environmentIntensity,
    starOpacity,
    keyLightDirection,
    keyLightColor,
    keyLightIntensity,
  };
}
