import { describe, expect, it } from 'vitest';
import { AssetFormatError } from './errors';
import {
  parseBarangayNames,
  parseEventFile,
  unpackBarangayRaster,
  unpackHydroRaster,
} from './parse';

const grid = { crs: 'EPSG:32651', cellSize: 30, width: 2, height: 3, west: 0, north: 90, originE: 0, originN: 0 };

function eventFixture(hours = 3) {
  const times = Array.from({ length: hours }, (_, index) => `2024-07-21T0${index}:00+08:00`);
  return {
    id: 'test',
    name: 'Test',
    location: 'Olongapo',
    utcOffsetSeconds: 28800,
    start: times[0],
    hours,
    weather: {
      time: times,
      rainfallMm: Array.from({ length: hours }, () => 1),
      temperatureC: Array.from({ length: hours }, () => 25),
      humidityPct: Array.from({ length: hours }, () => 80),
      windKph: Array.from({ length: hours }, () => 2),
      windDirDeg: Array.from({ length: hours }, () => 90),
    },
    tide: { source: 'harmonic', valuesMsl: Array.from({ length: hours }, () => 0) },
    authoredEvents: [],
    sources: [],
  };
}

describe('asset parsers', () => {
  it('rejects stale hydro binary lengths with the expected byte count', () => {
    expect(() => unpackHydroRaster(new ArrayBuffer(80), grid)).toThrow(/expected 96 bytes, got 80/);
  });

  it('splits packed hydro channels into typed arrays', () => {
    const packed = new Float32Array([1, 0, 0.2, 0.4, 2, -1, 0.3, 0.5, 3, -2, 0.4, 0.6, 4, 1, 0.5, 0.7, 5, 0, 0.6, 0.8, 6, 2, 0.7, 0.9]);
    const raster = unpackHydroRaster(packed.buffer, grid);
    expect(raster.hand).toEqual(new Float32Array([1, 2, 3, 4, 5, 6]));
    expect(raster.basin).toEqual(new Int8Array([0, -1, -2, 1, 0, 2]));
    expect(raster.packed).toEqual(packed);
  });

  it('rejects null values and short event arrays', () => {
    const badNull = eventFixture();
    (badNull.weather.rainfallMm as unknown[])[1] = null;
    expect(() => parseEventFile(badNull)).toThrow(AssetFormatError);
    const badShort = eventFixture();
    badShort.weather.windKph = [1, 2];
    expect(() => parseEventFile(badShort)).toThrow(AssetFormatError);
  });

  it('parses a valid event fixture', () => {
    expect(parseEventFile(eventFixture()).hours).toBe(3);
  });

  it('orders barangay names by their index property', () => {
    const names = parseBarangayNames({
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: { index: 1, name: 'B' }, geometry: null },
        { type: 'Feature', properties: { index: 0, name: 'A' }, geometry: null },
      ],
    });
    expect(names).toEqual(['A', 'B']);
  });

  it('rejects malformed event timestamps and barangay collections', () => {
    const badEvent = eventFixture();
    badEvent.start = 'not-a-time';
    expect(() => parseEventFile(badEvent)).toThrow(AssetFormatError);
    expect(() => parseBarangayNames({ type: 'FeatureCollection' })).toThrow(AssetFormatError);
  });

  it('rejects stale barangay binary lengths', () => {
    expect(() => unpackBarangayRaster(new ArrayBuffer(5), grid)).toThrow(/expected 6 bytes, got 5/);
  });
});
