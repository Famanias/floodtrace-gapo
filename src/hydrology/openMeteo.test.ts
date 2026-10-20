import { describe, expect, it } from 'vitest';
import { OpenMeteoParseError, parseMarineResponse, parseWeatherResponse } from './openMeteo';

function weatherFixture(hours = 3) {
  return {
    utc_offset_seconds: 28800,
    hourly: {
      time: Array.from({ length: hours }, (_, index) => `2024-07-21T${String(index).padStart(2, '0')}:00`),
      precipitation: Array.from({ length: hours }, () => 1),
      temperature_2m: Array.from({ length: hours }, () => 25),
      relative_humidity_2m: Array.from({ length: hours }, () => 80),
      wind_speed_10m: Array.from({ length: hours }, () => 10),
      wind_direction_10m: Array.from({ length: hours }, () => 90),
    },
  };
}

describe('Open-Meteo parsers', () => {
  it('parses and formats a valid weather response', () => {
    const parsed = parseWeatherResponse(weatherFixture());
    expect(parsed.time[0]).toBe('2024-07-21T00:00+08:00');
    expect(parsed.rainfallMm).toHaveLength(3);
  });

  it('rejects malformed weather responses', () => {
    const mismatch = weatherFixture();
    mismatch.hourly.wind_speed_10m = [1, 2];
    expect(() => parseWeatherResponse(mismatch)).toThrow(OpenMeteoParseError);
    const withNull = weatherFixture();
    (withNull.hourly.precipitation as unknown[])[1] = null;
    expect(() => parseWeatherResponse(withNull)).toThrow(OpenMeteoParseError);
    expect(() => parseWeatherResponse(null)).toThrow(OpenMeteoParseError);
  });

  it('clamps long weather responses to 48 hours', () => {
    expect(parseWeatherResponse(weatherFixture(60)).time).toHaveLength(48);
  });

  it('validates marine alignment, gaps, and outliers', () => {
    const times = ['2024-07-21T00:00+08:00', '2024-07-21T01:00+08:00'];
    const valid = { utc_offset_seconds: 28800, hourly: { time: ['2024-07-21T00:00', '2024-07-21T01:00'], sea_level_height_msl: [0.7, 0.5] } };
    expect(parseMarineResponse(valid, times, 0.6)).toEqual([expect.closeTo(0.1), expect.closeTo(-0.1)]);
    expect(parseMarineResponse({ ...valid, hourly: { ...valid.hourly, time: ['2024-07-21T00:00', '2024-07-21T02:00'] } }, times, 0.6)).toBeNull();
    expect(parseMarineResponse({ ...valid, hourly: { ...valid.hourly, sea_level_height_msl: [0.7, null] } }, times, 0.6)).toBeNull();
    expect(parseMarineResponse({ ...valid, hourly: { ...valid.hourly, sea_level_height_msl: [5, 0.5] } }, times, 0.6)).toBeNull();
  });
});
