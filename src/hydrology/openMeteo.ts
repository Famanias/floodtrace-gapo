import type { WeatherSeries } from '../types/flood';

export const FORECAST_ENDPOINT = 'https://api.open-meteo.com/v1/forecast';
export const MARINE_ENDPOINT = 'https://marine-api.open-meteo.com/v1/marine';

export class OpenMeteoParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OpenMeteoParseError';
  }
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) throw new OpenMeteoParseError(`${label} must be an object`);
  return value as Record<string, unknown>;
}

function localOffset(offsetSeconds: number): string {
  const sign = offsetSeconds >= 0 ? '+' : '-';
  const value = Math.abs(offsetSeconds);
  return `${sign}${String(Math.floor(value / 3600)).padStart(2, '0')}:${String(Math.floor((value % 3600) / 60)).padStart(2, '0')}`;
}

function formatApiTime(value: unknown, offsetSeconds: number): string {
  if (typeof value !== 'string') throw new OpenMeteoParseError('hourly.time must contain strings');
  const match = value.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::\d{2})?(?:[+-]\d{2}:\d{2})?$/);
  if (!match) throw new OpenMeteoParseError(`invalid hourly time ${value}`);
  return `${match[1]}${localOffset(offsetSeconds)}`;
}

function numericSeries(value: unknown, label: string, length: number): number[] {
  if (!Array.isArray(value) || value.length !== length || value.some((entry) => typeof entry !== 'number' || !Number.isFinite(entry))) {
    throw new OpenMeteoParseError(`${label} must contain ${length} finite numbers`);
  }
  return value as number[];
}

export function buildForecastUrl(lat = 14.8386, lon = 120.2865): string {
  const url = new URL(FORECAST_ENDPOINT);
  url.searchParams.set('latitude', String(lat));
  url.searchParams.set('longitude', String(lon));
  url.searchParams.set('hourly', 'precipitation,temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m');
  url.searchParams.set('forecast_days', '2');
  url.searchParams.set('timezone', 'Asia/Manila');
  return url.toString();
}

export function buildMarineUrl(lat = 14.8, lon = 120.24): string {
  const url = new URL(MARINE_ENDPOINT);
  url.searchParams.set('latitude', String(lat));
  url.searchParams.set('longitude', String(lon));
  url.searchParams.set('hourly', 'sea_level_height_msl');
  url.searchParams.set('forecast_days', '2');
  url.searchParams.set('cell_selection', 'sea');
  url.searchParams.set('timezone', 'Asia/Manila');
  return url.toString();
}

export function parseWeatherResponse(json: unknown, maxHours = 48): WeatherSeries {
  const root = object(json, 'weather response');
  if (typeof root.utc_offset_seconds !== 'number' || !Number.isFinite(root.utc_offset_seconds)) throw new OpenMeteoParseError('utc_offset_seconds must be finite');
  const hourly = object(root.hourly, 'hourly');
  if (!Array.isArray(hourly.time) || hourly.time.length < 1) throw new OpenMeteoParseError('hourly.time must be a non-empty array');
  const length = hourly.time.length;
  const limit = Math.min(length, maxHours);
  const time = hourly.time.slice(0, limit).map((value) => formatApiTime(value, root.utc_offset_seconds as number));
  const series = {
    rainfallMm: numericSeries(hourly.precipitation, 'precipitation', length).slice(0, limit),
    temperatureC: numericSeries(hourly.temperature_2m, 'temperature_2m', length).slice(0, limit),
    humidityPct: numericSeries(hourly.relative_humidity_2m, 'relative_humidity_2m', length).slice(0, limit),
    windKph: numericSeries(hourly.wind_speed_10m, 'wind_speed_10m', length).slice(0, limit),
    windDirDeg: numericSeries(hourly.wind_direction_10m, 'wind_direction_10m', length).slice(0, limit),
  };
  return { time, ...series };
}

export function parseMarineResponse(json: unknown, times: readonly string[], z0: number): number[] | null {
  try {
    const root = object(json, 'marine response');
    const hourly = object(root.hourly, 'hourly');
    if (!Array.isArray(hourly.time) || !Array.isArray(hourly.sea_level_height_msl) || hourly.time.length !== times.length || hourly.sea_level_height_msl.length !== times.length) return null;
    const offset = typeof root.utc_offset_seconds === 'number' ? root.utc_offset_seconds : 28800;
    const formattedTimes = hourly.time.map((value) => formatApiTime(value, offset));
    if (formattedTimes.some((time, index) => time !== times[index])) return null;
    if (hourly.sea_level_height_msl.some((value) => typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value - z0) > 3)) return null;
    return (hourly.sea_level_height_msl as number[]).map((value) => value - z0);
  } catch (error) {
    if (error instanceof OpenMeteoParseError) return null;
    throw error;
  }
}
