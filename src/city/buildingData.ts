/** Reader for the packed footprints that pipeline/floodtrace_pipeline/buildings.py writes. */
import { fetchData } from '../data/fetchData';

export const BUILDING_KINDS = [
  'other', 'house', 'commercial', 'industrial', 'school', 'church', 'canopy', 'tank', 'civic', 'apartments',
] as const;
export type BuildingKind = (typeof BUILDING_KINDS)[number];

/** Mapped heights come first. The last two are estimates and must never be shown as surveyed. */
export const HEIGHT_SOURCES = ['osm-height', 'osm-levels', 'satellite-estimate', 'neighbor-guess'] as const;
export type HeightSource = (typeof HEIGHT_SOURCES)[number];

/** One footprint. Points are scene meters, x to the east and z to the south. */
export interface Footprint {
  id: number;
  kind: BuildingKind;
  heightM: number;
  heightSource: HeightSource;
  /** Flat [x0, z0, x1, z1, ...]. The outer ring runs counterclockwise on a map with north up. */
  outer: Float32Array;
  holes: Float32Array[];
  /** Set on a part of a building that steps down a hill: the outline and area of all of it. */
  whole?: { outer: Float32Array; areaM2: number };
}

const COLUMN_TYPES = { f4: Float32Array, u4: Uint32Array, u2: Uint16Array, u1: Uint8Array } as const;
type ColumnType = keyof typeof COLUMN_TYPES;
type Columns = {
  points: Float32Array;
  id: Uint32Array;
  heightCm: Uint16Array;
  ringLength: Uint16Array;
  ringCount: Uint16Array;
  kind: Uint8Array;
  heightSource: Uint8Array;
};
const EXPECTED: Record<keyof Columns, ColumnType> = {
  points: 'f4', id: 'u4', heightCm: 'u2', ringLength: 'u2', ringCount: 'u2', kind: 'u1', heightSource: 'u1',
};

function fail(message: string): never {
  throw new Error(`building footprints: ${message}`);
}

function sameList(actual: unknown, expected: readonly string[]): boolean {
  return Array.isArray(actual) && actual.length === expected.length && expected.every((name, i) => actual[i] === name);
}

function readColumns(meta: Record<string, unknown>, buffer: ArrayBuffer): Columns {
  const layout = meta.columns as Record<string, { offset?: unknown; type?: unknown; length?: unknown } | undefined> | undefined;
  if (typeof layout !== 'object' || layout === null) fail('metadata has no columns');
  const columns: Record<string, unknown> = {};
  for (const [name, type] of Object.entries(EXPECTED)) {
    const column = layout[name];
    const View = COLUMN_TYPES[type];
    if (!column || column.type !== type) fail(`column ${name} is missing or has the wrong type`);
    const { offset, length } = column;
    if (!Number.isInteger(offset) || !Number.isInteger(length) || (offset as number) < 0 || (length as number) < 0) {
      fail(`column ${name} has an invalid range`);
    }
    if ((offset as number) + (length as number) * View.BYTES_PER_ELEMENT > buffer.byteLength) fail(`column ${name} is cut off`);
    columns[name] = new View(buffer, offset as number, length as number);
  }
  return columns as Columns;
}

/** Check the metadata against the binary and return every footprint. */
export function parseFootprints(rawMeta: unknown, buffer: ArrayBuffer): Footprint[] {
  if (typeof rawMeta !== 'object' || rawMeta === null) fail('metadata is malformed');
  const meta = rawMeta as Record<string, unknown>;
  if (meta.version !== 1) fail(`unsupported version ${String(meta.version)}`);
  if (meta.byteLength !== buffer.byteLength) fail(`expected ${String(meta.byteLength)} bytes, got ${buffer.byteLength}`);
  if (!sameList(meta.kinds, BUILDING_KINDS)) fail('building kinds do not match this version of the viewer');
  if (!sameList(Object.keys((meta.heightSources as object | undefined) ?? {}), HEIGHT_SOURCES)) {
    fail('height sources do not match this version of the viewer');
  }
  const c = readColumns(meta, buffer);
  const count = c.id.length;
  for (const name of ['heightCm', 'ringCount', 'kind', 'heightSource'] as const) {
    if (c[name].length !== count) fail(`column ${name} has ${c[name].length} rows, expected ${count}`);
  }

  const footprints: Footprint[] = [];
  let ring = 0;
  let point = 0;
  const takeRing = (): Float32Array => {
    const length = c.ringLength[ring++];
    if (length === undefined || length < 3) fail('a ring has fewer than 3 points');
    const values = c.points.subarray(point, (point += length * 2));
    if (values.length !== length * 2) fail('the points are cut off');
    return values;
  };
  for (let i = 0; i < count; i++) {
    const kind = BUILDING_KINDS[c.kind[i]!];
    const heightSource = HEIGHT_SOURCES[c.heightSource[i]!];
    const rings = c.ringCount[i]!;
    if (!kind || !heightSource || rings < 1) fail(`record ${i} is malformed`);
    const outer = takeRing();
    const holes: Float32Array[] = [];
    for (let k = 1; k < rings; k++) holes.push(takeRing());
    footprints.push({ id: c.id[i]!, kind, heightM: c.heightCm[i]! / 100, heightSource, outer, holes });
  }
  if (ring !== c.ringLength.length || point !== c.points.length) fail('rings and points do not match the records');
  return footprints;
}

const recent = new Map<string, WeakRef<Promise<Footprint[]>>>();

/** Load one packed set, such as "osm". The buildings and the trees both need it, so a set still in use is shared. */
export function loadFootprints(name: string): Promise<Footprint[]> {
  const shared = recent.get(name)?.deref();
  if (shared) return shared;
  const request = fetchFootprints(name);
  recent.set(name, new WeakRef(request));
  request.catch(() => recent.delete(name));
  return request;
}

async function fetchFootprints(name: string): Promise<Footprint[]> {
  const [metaResponse, binResponse] = await Promise.all([
    fetchData(`buildings/${name}.json`),
    fetchData(`buildings/${name}.bin`),
  ]);
  if (!metaResponse.ok) fail(`${name}.json returned ${metaResponse.status}`);
  if (!binResponse.ok) fail(`${name}.bin returned ${binResponse.status}`);
  return parseFootprints(await metaResponse.json(), await binResponse.arrayBuffer());
}
