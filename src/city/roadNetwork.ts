import { lngLatToScene } from '../geo/projection';
import type { Ground } from '../geo/ground';
import { fetchData } from '../data/fetchData';
import type { RoadHeights } from './roadDecks';

export type RoadClass = 'major' | 'minor' | 'local';

export interface RoadFeature {
  geometry?: { type: string; coordinates: unknown };
  properties?: {
    name?: string;
    road_class?: string;
    /** Greatest carriageway width in metres. */
    width?: number;
    /** Width at each point, where it varies along the road. */
    widths?: number[];
    /** The mapped bridges, each from one point to another, counted from 0. */
    bridges?: number[][];
  };
}

export interface RoadLine {
  /** The street's name, where the map has one. */
  name?: string;
  roadClass: RoadClass;
  /** The greatest half width of the carriageway, in metres. */
  halfWidth: number;
  /** Scene x/z pairs. */
  points: Array<[number, number]>;
  /** Half width at each point. Left out where it is `halfWidth` all along. */
  halfWidths?: number[];
  /** The mapped bridges, as the numbers of their first and last points. */
  bridges?: Array<[from: number, to: number]>;
}

/** Half width of a road at one of its points. */
export const halfWidthAt = ({ halfWidth, halfWidths }: RoadLine, point: number): number => halfWidths?.[point] ?? halfWidth;

/** One cross-section of a road ribbon. Heights are the bare ground or bridge deck, before any lift. */
export interface RoadStation {
  x: number;
  z: number;
  /** Unit vector to the left edge, stretched on bends so the ribbon keeps its width. */
  nx: number;
  nz: number;
  /** Metres along the road. */
  s: number;
  /** Half width of the carriageway here. */
  w: number;
  left: number;
  center: number;
  right: number;
  bridge: boolean;
}

/** Half widths in metres for roads whose own width is not in the data. These are typical values. */
export const HALF_WIDTH: Record<RoadClass, number> = { major: 4.75, minor: 3.25, local: 2.25 };
export const STATION_STEP_M = 3.75;
const MAX_STATION_GAP = 10;
const PRUNE_ERROR_M = 0.03;
export const MAX_CROSS_SLOPE = 0.08;
/** Less than the lift of the lowest road over the ground. */
const BULGE_M = 0.1;
/** Ground that falls this much from one edge of a road to the other. */
const STEEP_M = 1;

function validCoordinate(value: unknown): value is [number, number] {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number' &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1])
  );
}

/** Reject empty or structurally malformed road GeoJSON before draping it. */
export function validateRoadGeoJson(raw: unknown): RoadFeature[] {
  if (typeof raw !== 'object' || raw === null || !Array.isArray((raw as { features?: unknown }).features)) {
    throw new Error('roads GeoJSON is malformed');
  }
  const features = (raw as { features: unknown[] }).features;
  if (features.length === 0) throw new Error('roads GeoJSON is empty');
  for (const [index, feature] of features.entries()) {
    if (typeof feature !== 'object' || feature === null) throw new Error(`road feature ${index} is malformed`);
    const geometry = (feature as RoadFeature).geometry;
    if (
      !geometry ||
      geometry.type !== 'LineString' ||
      !Array.isArray(geometry.coordinates) ||
      geometry.coordinates.length < 2 ||
      geometry.coordinates.some((point) => !validCoordinate(point))
    ) {
      throw new Error(`road feature ${index} has invalid LineString coordinates`);
    }
  }
  return features as RoadFeature[];
}

const isWidth = (value: unknown): value is number => typeof value === 'number' && value > 0 && value < 100;

export function toRoadLines(features: RoadFeature[]): RoadLine[] {
  const lines: RoadLine[] = [];
  for (const feature of features) {
    const raw = feature.properties?.road_class;
    const roadClass: RoadClass = raw === 'major' || raw === 'minor' ? raw : 'local';
    const { name, width, widths, bridges } = feature.properties ?? {};
    const coordinates = feature.geometry!.coordinates as Array<[number, number]>;
    const own = isWidth(width) ? width / 2 : HALF_WIDTH[roadClass];
    const varies = Array.isArray(widths) && widths.length === coordinates.length && widths.every(isWidth);
    const points: Array<[number, number]> = [];
    const halfWidths: number[] = [];
    const kept: number[] = [];
    coordinates.forEach((lngLat, i) => {
      const [x, , z] = lngLatToScene([lngLat[0], lngLat[1]]);
      const last = points[points.length - 1];
      if (last && Math.hypot(x - last[0], z - last[1]) <= 0.05) {
        kept.push(points.length - 1);
        return;
      }
      kept.push(points.push([x, z]) - 1);
      halfWidths.push(varies ? widths[i] / 2 : own);
    });
    if (points.length < 2) continue;
    const line: RoadLine = { roadClass, halfWidth: varies ? Math.max(...halfWidths) : own, points };
    if (varies) line.halfWidths = halfWidths;
    if (typeof name === 'string' && name) line.name = name;
    const spans = Array.isArray(bridges) ? bridges.filter(([from, to]) => kept[from] < kept[to]) : [];
    if (spans.length) line.bridges = spans.map(([from, to]) => [kept[from], kept[to]]);
    lines.push(line);
  }
  return lines;
}

/** Quays that a landmark model draws, as boxes in scene metres [x from, x to, z from, z to]. The map has a plain road there. */
export const QUAYS: ReadonlyArray<readonly [x0: number, x1: number, z0: number, z1: number]> = [
  // The port at the end of the road past the marina lighthouse.
  [-1650, -1580, 1953, 2015],
];

/** Whether a point lies on a quay or on the way onto one, which stays free of vehicles. */
export const nearQuay = (x: number, z: number, reach = 22): boolean =>
  QUAYS.some(([x0, x1, z0, z1]) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1)) < reach);

/** End every road at the edge of the quays it runs onto, and leave out what lies on them. */
export function endAtQuays(lines: RoadLine[], quays = QUAYS): RoadLine[] {
  const on = ([x, z]: readonly [number, number]) => quays.find(([x0, x1, z0, z1]) => x >= x0 && x <= x1 && z >= z0 && z <= z1);
  return lines.flatMap((line) => {
    const from = line.points.findIndex((point) => !on(point));
    if (from < 0) return [];
    const beyond = line.points.findIndex((point, i) => i > from && on(point));
    if (from === 0 && beyond < 0) return [line];
    if (from > 0 && on(line.points.at(-1)!)) {
      // Both ends lie on a quay: treat the two halves on their own.
      const part = (start: number, end?: number): RoadLine => ({ ...line, points: line.points.slice(start, end), halfWidths: line.halfWidths?.slice(start, end), bridges: undefined });
      return endAtQuays([part(0, from + 1), part(from)], quays);
    }
    if (from > 0) {
      // Turn the road round, so that it always runs onto the quay.
      const turned: RoadLine = { ...line, points: [...line.points].reverse() };
      if (line.halfWidths) turned.halfWidths = [...line.halfWidths].reverse();
      if (line.bridges) turned.bridges = line.bridges.map(([a, b]) => [line.points.length - 1 - b, line.points.length - 1 - a]);
      return endAtQuays([turned], quays);
    }
    const [[ax, az], [bx, bz]] = [line.points[beyond - 1], line.points[beyond]];
    const [x0, x1, z0, z1] = on([bx, bz])!;
    const share = (a: number, b: number, low: number, high: number) => (a < low ? (low - a) / (b - a) : a > high ? (a - high) / (a - b) : 0);
    const t = Math.max(share(ax, bx, x0, x1), share(az, bz, z0, z1));
    const cut: RoadLine = { ...line, points: [...line.points.slice(0, beyond), [ax + (bx - ax) * t, az + (bz - az) * t]] };
    if (line.halfWidths) cut.halfWidths = line.halfWidths.slice(0, beyond + 1);
    if (line.bridges) cut.bridges = line.bridges.filter(([, end]) => end < beyond);
    return t > 0 || beyond > 1 ? [cut] : [];
  });
}

export async function loadRoadLines(): Promise<RoadLine[]> {
  const response = await fetchData('osm/roads.geojson');
  if (!response.ok) throw new Error(`roads GeoJSON ${response.status}`);
  const lines = endAtQuays(toRoadLines(validateRoadGeoJson(await response.json())));
  if (lines.length === 0) throw new Error('roads GeoJSON contains no drawable segments');
  return lines;
}

interface Segment {
  line: number;
  roadClass: RoadClass;
  /** Half width at the start, and how much it grows per metre. */
  halfWidth: number;
  growth: number;
  ax: number;
  az: number;
  dx: number;
  dz: number;
  length: number;
}

/** How far from a road's edge distances are measured. */
const REACH_M = 12;

/** Finds road segments near a point through a coarse grid of buckets. */
export class RoadIndex {
  private readonly cell = 30;
  private readonly buckets = new Map<number, Segment[]>();

  constructor(lines: RoadLine[]) {
    lines.forEach((line, index) => {
      for (let i = 0; i + 1 < line.points.length; i++) {
        const [ax, az] = line.points[i];
        const [bx, bz] = line.points[i + 1];
        const length = Math.hypot(bx - ax, bz - az);
        const halfWidth = halfWidthAt(line, i);
        const growth = (halfWidthAt(line, i + 1) - halfWidth) / length;
        const segment = { line: index, roadClass: line.roadClass, halfWidth, growth, ax, az, dx: (bx - ax) / length, dz: (bz - az) / length, length };
        // Register every bucket within reach of the segment's bounding box.
        const pad = REACH_M + line.halfWidth;
        for (let c = this.key(Math.min(ax, bx) - pad); c <= this.key(Math.max(ax, bx) + pad); c++) {
          for (let r = this.key(Math.min(az, bz) - pad); r <= this.key(Math.max(az, bz) + pad); r++) {
            const id = c * 100_000 + r;
            const bucket = this.buckets.get(id);
            if (bucket) bucket.push(segment);
            else this.buckets.set(id, [segment]);
          }
        }
      }
    });
  }

  private key(value: number): number {
    return Math.floor(value / this.cell);
  }

  /** Metres from the nearest carriageway edge, negative on the road; Infinity when none is within 12 m. */
  edgeDistance(x: number, z: number, accept: (segment: Segment) => boolean = () => true): number {
    let best = Infinity;
    for (const segment of this.buckets.get(this.key(x) * 100_000 + this.key(z)) ?? []) {
      if (!accept(segment)) continue;
      const t = Math.max(0, Math.min(segment.length, (x - segment.ax) * segment.dx + (z - segment.az) * segment.dz));
      const d = Math.hypot(x - segment.ax - segment.dx * t, z - segment.az - segment.dz * t) - segment.halfWidth - segment.growth * t;
      if (d < best) best = d;
    }
    return best > REACH_M ? Infinity : best;
  }

  /** Like edgeDistance, but ignores the line itself and roads that run on in the same direction. */
  crossingDistance(x: number, z: number, line: number, dirX: number, dirZ: number): number {
    return this.edgeDistance(x, z, (segment) => segment.line !== line && Math.abs(segment.dx * dirX + segment.dz * dirZ) < 0.9);
  }
}

/** A point of a road that was divided up finely. */
interface DensePoint {
  x: number;
  z: number;
  /** Half width. */
  w: number;
  /** Which of the line's own points this is; 2.5 is halfway from point 2 to point 3. */
  at: number;
}

/** Points at most `step` metres apart, the line's own points among them. */
export function densify(line: RoadLine, step: number): DensePoint[] {
  const { points } = line;
  const out: DensePoint[] = [{ x: points[0][0], z: points[0][1], w: halfWidthAt(line, 0), at: 0 }];
  for (let i = 0; i + 1 < points.length; i++) {
    const [ax, az] = points[i];
    const [bx, bz] = points[i + 1];
    const parts = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
    const [wa, wb] = [halfWidthAt(line, i), halfWidthAt(line, i + 1)];
    for (let k = 1; k <= parts; k++) {
      const t = k / parts;
      out.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t, w: wa + (wb - wa) * t, at: i + t });
    }
  }
  return out;
}

/** The evenly spaced stations of a road, seen from above. */
export function crossSections(line: RoadLine): Array<Pick<RoadStation, 'x' | 'z' | 'nx' | 'nz' | 's' | 'w'>> {
  const points = densify(line, STATION_STEP_M);
  let s = 0;
  return points.map(({ x, z, w }, i) => {
    const { x: px, z: pz } = points[Math.max(0, i - 1)];
    const { x: qx, z: qz } = points[Math.min(points.length - 1, i + 1)];
    if (i > 0) s += Math.hypot(x - px, z - pz);
    // Mitre: the bisector of the two neighbouring segments, stretched to keep the width, but not into a spike.
    const inLength = Math.hypot(x - px, z - pz) || 1;
    const outLength = Math.hypot(qx - x, qz - z) || 1;
    const inX = i > 0 ? (x - px) / inLength : (qx - x) / outLength;
    const inZ = i > 0 ? (z - pz) / inLength : (qz - z) / outLength;
    const outX = i < points.length - 1 ? (qx - x) / outLength : inX;
    const outZ = i < points.length - 1 ? (qz - z) / outLength : inZ;
    let tx = inX + outX;
    let tz = inZ + outZ;
    const t = Math.hypot(tx, tz);
    if (t < 1e-3) [tx, tz] = [inX, inZ];
    else [tx, tz] = [tx / t, tz / t];
    const stretch = Math.min(1.6, 1 / Math.max(0.2, tx * inX + tz * inZ));
    return { x, z, nx: tz * stretch, nz: -tx * stretch, s, w };
  });
}

/** The highest that the triangles drawn between the samples of the city's ground can be here, whichever way each square is cut. */
function meshTop(ground: Ground, x: number, z: number): number {
  const header = ground.city?.header;
  if (!header) return ground.sample(x, z);
  const { cellSize } = header;
  const [x0, z0] = [header.west - ground.grid.originE, ground.grid.originN - header.north];
  const col = (x - x0) / cellSize;
  const row = (z - z0) / cellSize;
  const [fx, fz] = [col - Math.floor(col), row - Math.floor(row)];
  const corner = (right: number, down: number) => ground.sample(x + (right - fx) * cellSize, z + (down - fz) * cellSize);
  const [a, b, c, d] = [corner(0, 0), corner(1, 0), corner(0, 1), corner(1, 1)];
  const falling = fx > fz ? a + (b - a) * fx + (d - b) * fz : a + (c - a) * fz + (d - c) * fx;
  const rising = fx + fz < 1 ? a + (b - a) * fx + (c - a) * fz : d + (c - d) * (1 - fx) + (b - d) * (1 - fz);
  return Math.max(falling, rising);
}

/** The way to the left edge when a road's end is cut at a slant, square to `heading`. */
function turnedTo({ nx, nz }: { nx: number; nz: number }, [tx, tz]: [number, number]): { nx: number; nz: number } {
  const stretch = 1 / Math.max(0.5, tz * nx - tx * nz);
  return { nx: tz * stretch, nz: -tx * stretch };
}

/**
 * Cross-sections along a road that lie on the drawn ground, and on the heights that findRoadHeights gives for joints,
 * bridges and ramps. `breaks` are places that must get one, and `error` is how many metres the result may stray from the ground.
 */
export function roadStations(line: RoadLine, ground: Ground, heights?: RoadHeights, breaks: number[] = [], error = PRUNE_ERROR_M): RoadStation[] {
  const stations = crossSections(line).map((section, i): RoadStation => {
    const fixed = heights?.get(i);
    const p = fixed?.heading ? { ...section, ...turnedTo(section, fixed.heading) } : section;
    const { x, z, nx, nz, w } = p;
    const across = (offset: number) => ground.sample(x + nx * offset, z + nz * offset);
    const left = across(w);
    const right = across(-w);
    // Where a bank rises beside a deck, the edge of the deck goes up with it.
    if (fixed?.bridge) return { ...p, left: Math.max(left, fixed.y), center: fixed.y, right: Math.max(right, fixed.y), bridge: true };
    const steep = Math.abs(left - right) > STEEP_M;
    const top = (offset: number) => (steep ? meshTop(ground, x + nx * offset, z + nz * offset) : across(offset));
    const natural = Math.max(top(0), (left + right) / 2);
    const center = fixed?.y ?? natural;
    // The edges of a ramp rise with its middle.
    const raised = Math.max(0, center - natural);
    // A road is not allowed to tilt like the hillside: hold the low edge up.
    const floor = center - (fixed?.level ? 0 : MAX_CROSS_SLOPE * w);
    // On a steep bank the ground may bulge between the middle and an edge. The edge goes up until the road covers it.
    const cover = (offset: number) => 2 * (top(offset) - BULGE_M) - center;
    return { ...p, left: Math.max(left + raised, floor, cover(w / 2)), center, right: Math.max(right + raised, floor, cover(-w / 2)), bridge: false };
  });
  return withBreaks(prune(stations, error), breaks);
}

/** The cross-section at any distance along a road, between its stations. */
export function stationAt(stations: RoadStation[], s: number): RoadStation {
  const last = stations.length - 1;
  if (s <= stations[0].s) return stations[0];
  if (s >= stations[last].s) return stations[last];
  let k = 0;
  while (stations[k + 1].s < s) k++;
  const [a, b] = [stations[k], stations[k + 1]];
  return between(a, b, (s - a.s) / (b.s - a.s || 1));
}

/** The cross-section a share `t` of the way from one station to the next. */
export function between(a: RoadStation, b: RoadStation, t: number): RoadStation {
  const mix = (key: 's' | 'x' | 'z' | 'nx' | 'nz' | 'w' | 'left' | 'center' | 'right') => a[key] + (b[key] - a[key]) * t;
  // Keep the edges straight: a mitred end is wider than the straight piece it belongs to.
  return { x: mix('x'), z: mix('z'), nx: mix('nx'), nz: mix('nz'), s: mix('s'), w: mix('w'), left: mix('left'), center: mix('center'), right: mix('right'), bridge: a.bridge && b.bridge };
}

/** Add stations at the given distances, unless one is already there. */
function withBreaks(stations: RoadStation[], breaks: number[]): RoadStation[] {
  if (breaks.length === 0 || stations.length < 2) return stations;
  const last = stations[stations.length - 1].s;
  const out = [...stations];
  for (const s of [...breaks].sort((a, b) => a - b)) {
    if (s <= 0.04 || s >= last - 0.04 || out.some((p) => Math.abs(p.s - s) < 0.04)) continue;
    out.push(stationAt(stations, s));
  }
  return out.sort((a, b) => a.s - b.s);
}

/** Drop stations that a straight ribbon between their neighbours already passes through. */
function prune(stations: RoadStation[], error: number): RoadStation[] {
  if (stations.length <= 2) return stations;
  const out = [stations[0]];
  let from = 0;
  for (let to = 2; to < stations.length; to++) {
    const a = stations[from];
    const b = stations[to];
    let fits = to - from <= MAX_STATION_GAP && a.bridge === b.bridge;
    for (let k = from + 1; k < to && fits; k++) {
      const p = stations[k];
      const t = (p.s - a.s) / (b.s - a.s);
      const off = (key: 'x' | 'z' | 'w' | 'left' | 'center' | 'right') => Math.abs(a[key] + (b[key] - a[key]) * t - p[key]);
      fits = p.bridge === a.bridge && off('x') < 0.05 && off('z') < 0.05 && off('w') < 0.05 && Math.max(off('left'), off('center'), off('right')) < error;
    }
    if (!fits) {
      from = to - 1;
      out.push(stations[from]);
    }
  }
  out.push(stations[stations.length - 1]);
  return out;
}
