import { lngLatToScene } from '../src/geo/projection';
import type { Ground } from '../src/geo/ground';
import { fetchData } from '../src/data/fetchData';

export type RoadClass = 'major' | 'minor' | 'local';

export interface RoadFeature {
  geometry?: { type: string; coordinates: unknown };
  properties?: {
    road_class?: string;
    /** Greatest carriageway width in metres. */
    width?: number;
    /** Width at each point, where it varies along the road. */
    widths?: number[];
  };
}

export interface RoadLine {
  roadClass: RoadClass;
  /** The greatest half width of the carriageway, in metres. */
  halfWidth: number;
  /** Scene x/z pairs. */
  points: Array<[number, number]>;
  /** Half width at each point. Left out where it is `halfWidth` all along. */
  halfWidths?: number[];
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
const STATION_STEP_M = 3.75;
const MAX_STATION_GAP = 10;
const PRUNE_ERROR_M = 0.03;
const MAX_CROSS_SLOPE = 0.08;
const BANK_SEARCH_M = 45;
const BANK_REACH_M = 15;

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
    const { width, widths } = feature.properties ?? {};
    const coordinates = feature.geometry!.coordinates as Array<[number, number]>;
    const own = isWidth(width) ? width / 2 : HALF_WIDTH[roadClass];
    const varies = Array.isArray(widths) && widths.length === coordinates.length && widths.every(isWidth);
    const points: Array<[number, number]> = [];
    const halfWidths: number[] = [];
    coordinates.forEach((lngLat, i) => {
      const [x, , z] = lngLatToScene([lngLat[0], lngLat[1]]);
      const last = points[points.length - 1];
      if (last && Math.hypot(x - last[0], z - last[1]) <= 0.05) return;
      points.push([x, z]);
      halfWidths.push(varies ? widths[i] / 2 : own);
    });
    if (points.length < 2) continue;
    lines.push(varies ? { roadClass, halfWidth: Math.max(...halfWidths), points, halfWidths } : { roadClass, halfWidth: own, points });
  }
  return lines;
}

export async function loadRoadLines(): Promise<RoadLine[]> {
  const response = await fetchData('osm/roads.geojson');
  if (!response.ok) throw new Error(`roads GeoJSON ${response.status}`);
  const lines = toRoadLines(validateRoadGeoJson(await response.json()));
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

/** Points at most `step` metres apart, each with the half width there. */
function densify(line: RoadLine, step: number): Array<[x: number, z: number, w: number]> {
  const { points } = line;
  const out: Array<[number, number, number]> = [[...points[0], halfWidthAt(line, 0)]];
  for (let i = 0; i + 1 < points.length; i++) {
    const [ax, az] = points[i];
    const [bx, bz] = points[i + 1];
    const parts = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
    const [wa, wb] = [halfWidthAt(line, i), halfWidthAt(line, i + 1)];
    for (let k = 1; k <= parts; k++) out.push([ax + ((bx - ax) * k) / parts, az + ((bz - az) * k) / parts, wa + ((wb - wa) * k) / parts]);
  }
  return out;
}

/** Ground height of the first dry land found walking from a point; used when a road ends over water. */
function bankHeight(ground: Ground, x: number, z: number, dirX: number, dirZ: number): { height: number; distance: number } {
  for (let d = 0; d <= BANK_SEARCH_M; d += 3) {
    if (waterMask(ground, x + dirX * d, z + dirZ * d) < 1) return { height: ground.sample(x + dirX * d, z + dirZ * d), distance: d };
  }
  return { height: Math.max(ground.sample(x, z), 1.5), distance: 0 };
}

/** Channel mask that also counts the sea, which the river mask leaves out. */
function waterMask(ground: Ground, x: number, z: number): number {
  return ground.sample(x, z) < 0 ? 255 : ground.channelAt(x, z);
}

/** Lift the stretches that cross a river or the sea onto a straight deck between the two banks. */
function bridgeRivers(ground: Ground, stations: RoadStation[]): void {
  const bed = ground.city?.header.bedMask ?? 255;
  const mask = stations.map((p) => waterMask(ground, p.x, p.z));
  const last = stations.length - 1;
  for (let i = 0; i <= last; i++) {
    if (mask[i] < bed) continue;
    let to = i;
    while (to < last && mask[to] >= bed) to++;
    const next = to;
    // Reach from the water's edge up to the top of each bank, but not along a bank the road follows.
    let from = Math.max(0, i - 1);
    while (from > 0 && mask[from] >= 1 && stations[i].s - stations[from].s < BANK_REACH_M) from--;
    while (to < last && mask[to] >= 1 && stations[to].s - stations[next].s < BANK_REACH_M) to++;
    if (to > from) {
      const a = stations[from];
      const b = stations[to];
      const back = stations[from + 1];
      const ahead = stations[to - 1];
      const direction = (p: RoadStation, q: RoadStation): [number, number] => {
        const d = Math.hypot(q.x - p.x, q.z - p.z) || 1;
        return [(q.x - p.x) / d, (q.z - p.z) / d];
      };
      // Mapped bridges are often their own line that starts or stops short of dry land.
      const start = mask[from] < 1 ? { height: a.center, distance: 0 } : bankHeight(ground, a.x, a.z, ...direction(back, a));
      const finish = mask[to] < 1 ? { height: b.center, distance: 0 } : bankHeight(ground, b.x, b.z, ...direction(ahead, b));
      const s0 = a.s - start.distance;
      const length = b.s + finish.distance - s0;
      for (let k = from; k <= to; k++) {
        const p = stations[k];
        const deck = start.height + ((finish.height - start.height) * (p.s - s0)) / length;
        p.left = p.center = p.right = Math.max(deck, mask[k] < 1 ? p.center : -Infinity);
        p.bridge = true;
      }
    }
    i = next;
  }
}

/**
 * Cross-sections along a road that lie on the drawn ground and bridge the rivers. `breaks` are places that must get one,
 * and `error` is how many metres the result may stray from the ground.
 */
export function roadStations(line: RoadLine, ground: Ground, breaks: number[] = [], error = PRUNE_ERROR_M): RoadStation[] {
  const points = densify(line, STATION_STEP_M);
  let s = 0;
  const stations = points.map(([x, z, w], i): RoadStation => {
    const [px, pz] = points[Math.max(0, i - 1)];
    const [qx, qz] = points[Math.min(points.length - 1, i + 1)];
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
    const nx = tz * stretch;
    const nz = -tx * stretch;
    const ground0 = ground.sample(x, z);
    const left = ground.sample(x + nx * w, z + nz * w);
    const right = ground.sample(x - nx * w, z - nz * w);
    const center = Math.max(ground0, (left + right) / 2);
    // A road is not allowed to tilt like the hillside: hold the low edge up.
    const floor = center - MAX_CROSS_SLOPE * w;
    return { x, z, nx, nz, s, w, left: Math.max(left, floor), center, right: Math.max(right, floor), bridge: false };
  });
  bridgeRivers(ground, stations);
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
