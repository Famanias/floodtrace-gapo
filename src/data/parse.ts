import { AssetFormatError } from './errors';
import type { GridInfo } from '../geo/grid';
import type {
  BasinGeometry, EventFile, HydroRaster, TideConstants, TideSource,
} from '../types/flood';

const TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}[+-]\d{2}:\d{2}$/;

const fail = (message: string): never => { throw new AssetFormatError(message); };
const object = (value: unknown, label: string): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? value as Record<string, unknown> : fail(`${label} must be an object`);
const finite = (value: unknown, label: string): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fail(`${label} must be finite`);
const finiteArray = (value: unknown, label: string, length?: number): number[] => {
  if (!Array.isArray(value) || (length !== undefined && value.length !== length)) {
    fail(`${label} must have length ${length ?? 'N'}`);
  }
  const entries = value as unknown[];
  return entries.map((entry, index) => finite(entry, `${label}[${index}]`));
};

export function parseBasins(json: unknown): BasinGeometry[] {
  if (!Array.isArray(json)) fail('basins must be an array');
  return (json as unknown[]).map((entry, index) => {
    const value = object(entry, `basin[${index}]`);
    const outlet = value.outletLngLat as unknown;
    if (!Array.isArray(outlet) || outlet.length !== 2) fail(`basin[${index}].outletLngLat must have two values`);
    const outletValues = outlet as unknown[];
    return {
      index: finite(value.index, `basin[${index}].index`),
      id: typeof value.id === 'string' ? value.id : fail(`basin[${index}].id must be a string`),
      name: typeof value.name === 'string' ? value.name : fail(`basin[${index}].name must be a string`),
      outletLngLat: [finite(outletValues[0], 'outletLngLat[0]'), finite(outletValues[1], 'outletLngLat[1]')],
      areaKm2: finite(value.areaKm2, `basin[${index}].areaKm2`),
      curveNumber: finite(value.curveNumber, `basin[${index}].curveNumber`),
      touchesEdge: typeof value.touchesEdge === 'boolean' ? value.touchesEdge : fail(`basin[${index}].touchesEdge must be boolean`),
    };
  });
}

function parseAuthoredEvents(value: unknown): EventFile['authoredEvents'] {
  if (!Array.isArray(value)) fail('authoredEvents must be an array');
  return (value as unknown[]).map((entry, index) => {
    const item = object(entry, `authoredEvents[${index}]`);
    if (typeof item.id !== 'string' || typeof item.label !== 'string' || typeof item.kind !== 'string') fail(`authoredEvents[${index}] has invalid fields`);
    return { id: item.id as string, t: finite(item.t, `authoredEvents[${index}].t`), kind: item.kind as EventFile['authoredEvents'][number]['kind'], label: item.label as string, ...(item.lngLat ? { lngLat: [finite((item.lngLat as number[])[0], 'lngLat[0]'), finite((item.lngLat as number[])[1], 'lngLat[1]')] as [number, number] } : {}) };
  });
}

export function parseEventFile(json: unknown): EventFile {
  const value = object(json, 'event');
  const hours = finite(value.hours, 'hours');
  if (!Number.isInteger(hours) || hours < 1) fail('hours must be a positive integer');
  const weatherValue = object(value.weather, 'weather');
  const time = weatherValue.time as unknown;
  if (!Array.isArray(time) || time.length !== hours || (time as unknown[]).some((entry: unknown) => typeof entry !== 'string' || !TIME_RE.test(entry))) fail('weather.time has invalid timestamps');
  const times = time as string[];
  const weather = {
    time: times,
    rainfallMm: finiteArray(weatherValue.rainfallMm, 'rainfallMm', hours),
    temperatureC: finiteArray(weatherValue.temperatureC, 'temperatureC', hours),
    humidityPct: finiteArray(weatherValue.humidityPct, 'humidityPct', hours),
    windKph: finiteArray(weatherValue.windKph, 'windKph', hours),
    windDirDeg: finiteArray(weatherValue.windDirDeg, 'windDirDeg', hours),
  };
  const tideValue = object(value.tide, 'tide');
  if (tideValue.source !== 'marine-api' && tideValue.source !== 'harmonic') fail('tide.source must be marine-api or harmonic');
  const tide = { source: tideValue.source as TideSource, valuesMsl: finiteArray(tideValue.valuesMsl, 'tide.valuesMsl', hours) };
  if (typeof value.id !== 'string' || typeof value.name !== 'string' || typeof value.location !== 'string' || typeof value.start !== 'string' || !TIME_RE.test(value.start)) fail('event identity fields are invalid');
  const sources = Array.isArray(value.sources) ? value.sources.map((entry) => {
    const source = object(entry, 'source');
    if (typeof source.name !== 'string' || typeof source.url !== 'string' || typeof source.retrieved !== 'string') fail('source fields are invalid');
    return { name: source.name as string, url: source.url as string, retrieved: source.retrieved as string };
  }) : fail('sources must be an array');
  return {
    id: value.id as string, name: value.name as string, location: value.location as string,
    utcOffsetSeconds: finite(value.utcOffsetSeconds, 'utcOffsetSeconds'),
    start: value.start as string, hours, weather, tide,
    authoredEvents: parseAuthoredEvents(value.authoredEvents ?? []), wetGround: value.wetGround !== false, sources,
  };
}

export function parseTideConstants(json: unknown): TideConstants {
  const value = object(json, 'tide constants');
  if (typeof value.epoch !== 'string') fail('tide constants epoch must be a string');
  if (!Array.isArray(value.constituents)) fail('tide constants constituents must be an array');
  const constituents = value.constituents as unknown[];
  return {
    z0: finite(value.z0, 'z0'),
    epoch: value.epoch as string,
    constituents: constituents.map((entry, index) => {
      const item = object(entry, `constituent[${index}]`);
      return {
        name: typeof item.name === 'string' ? item.name : fail('constituent name must be a string'),
        speedDegPerHour: finite(item.speedDegPerHour, 'constituent speed'),
        amplitudeM: finite(item.amplitudeM, 'constituent amplitude'),
        phaseDeg: finite(item.phaseDeg, 'constituent phase'),
      };
    }),
  };
}

function checkBytes(buf: ArrayBuffer, expected: number): void {
  if (buf.byteLength !== expected) fail(`expected ${expected} bytes, got ${buf.byteLength}`);
}

export function unpackHydroRaster(buf: ArrayBuffer, grid: GridInfo): HydroRaster {
  const count = grid.width * grid.height;
  checkBytes(buf, count * 4 * Float32Array.BYTES_PER_ELEMENT);
  const packed = new Float32Array(buf.slice(0));
  const hand = new Float32Array(count);
  const basin = new Int8Array(count);
  const tidalWeight = new Float32Array(count);
  const flowAngle = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    hand[i] = packed[i * 4];
    basin[i] = Math.round(packed[i * 4 + 1]);
    tidalWeight[i] = packed[i * 4 + 2];
    flowAngle[i] = packed[i * 4 + 3];
  }
  return { width: grid.width, height: grid.height, cellSize: grid.cellSize, hand, basin, tidalWeight, flowAngle, packed };
}

export function unpackBarangayRaster(buf: ArrayBuffer, grid: GridInfo): Uint8Array {
  checkBytes(buf, grid.width * grid.height);
  return new Uint8Array(buf.slice(0));
}

export function parseBarangayNames(geojson: unknown): string[] {
  const value = object(geojson, 'barangays');
  if (!Array.isArray(value.features)) fail('barangays.features must be an array');
  return (value.features as unknown[]).map((entry) => {
    const feature = object(entry, 'barangay feature');
    const props = object(feature.properties, 'barangay properties');
    return { index: finite(props.index, 'barangay.index'), name: typeof props.name === 'string' ? props.name : fail('barangay.name must be a string') };
  }).sort((a, b) => a.index - b.index).map((entry) => entry.name);
}
