import type { LineJunctions } from '../roadJunctions';
import { findRoundabouts, nodeKey } from '../roadJunctions';
import type { RoadClass, RoadLine } from '../roadNetwork';
import { crossSections, halfWidthAt } from '../roadNetwork';

/**
 * Turns the mapped roads into lanes that vehicles can follow: one lane per direction, joined at junctions by curved
 * paths. Only streets from which a driver can always go on are kept, so nobody has to turn round in a dead end.
 */

/** What may use a lane, from the widest vehicles to the narrowest. A lane open to one is open to all that follow. */
export const FLEETS = ['wide', 'car', 'bike'] as const;
export type Fleet = (typeof FLEETS)[number];
/** Least half width of a street on which two such vehicles can pass each other. */
const PASSABLE_M: Record<Fleet, number> = { wide: 2.4, car: 2.05, bike: 1.35 };
/** Cruising speed in m/s. The last one is for alleys where only motorbikes can pass each other. */
const SPEED: Record<RoadClass | 'alley', number> = { major: 12.5, minor: 9.5, local: 6, alley: 4.5 };
/** Two junctions closer together than this work as one. */
const SAME_JUNCTION_M = 9;
/** Turns sharper than this are left out, because they would need a U-turn. */
const SHARPEST_TURN = (140 * Math.PI) / 180;
const STRAIGHT_ON = (30 * Math.PI) / 180;
/** The halves of a divided road run side by side, no further apart than this. */
const MEDIAN_M = 12;
const DIVIDED_SHARE = 0.5;
const SAMPLE_M = 2.5;
/** The same for turns, which bend more. */
const TURN_SAMPLE_M = 1.2;
/** How far a vehicle swings out when it turns round in the street. */
const ROUND_REACH_M = 3;
/** Sideways pull that drivers accept in bends, and how hard they brake for one, in m/s². */
const CORNERING = 2.2;
const BRAKING = 1.7;
const SLOWEST = 2.2;
/** Vehicles whose paths come closer than this cannot pass at the same time. */
const APART_M = { car: 2.5, bike: 1 };
/** Whoever waits stays this far from the paths of the others, and goes back up to so many metres for that. */
const WAITING_CLEAR_M = 2.1;
const FARTHEST_BACK_M = 9;
/** Room for a zebra crossing between the stop line and the junction. */
const CROSSING_M = 4.6;
/** Beyond this half width there are two lanes each way; see roadMaterial.ts. */
const FOUR_LANES_M = 6.2;

/** A stretch of one mapped road, from one distance along it to another. Backwards when `from` is larger. */
export interface Stretch {
  line: number;
  from: number;
  to: number;
}

/** A path that vehicles follow: a lane, or a turn across a junction. */
export interface Path {
  id: number;
  length: number;
  /** Scene x and z at evenly spaced points. */
  xz: Float32Array;
  /** Highest speed at each of those points, bends included. */
  limit: Float32Array;
  /** Which fleets may drive here: the number of the widest one. */
  widest: number;
}

export interface Lane extends Path {
  turn: false;
  stretches: Stretch[];
  /** For each point, which stretch it belongs to and how far along that road it is. */
  places: { stretch: Uint16Array; s: Float32Array };
  roadClass: RoadClass;
  halfWidth: number;
  /** Metres that fast and slow vehicles keep to either side of the path, where there is room for two abreast. */
  spread: number;
  /** Only motorbikes can pass each other here. */
  alley: boolean;
  ring: boolean;
  /** Junction at the end, and the turns that leave from there. */
  node: number;
  turns: number[];
  /** The turn back into the other direction, which nobody takes unless water blocks the way. -1 on one-way roads. */
  round: number;
  /** Metres from the end where vehicles wait for a free junction. */
  stopBefore: number;
  /** The lane of the other direction. -1 on one-way roads. */
  back: number;
}

export interface Turn extends Path {
  turn: true;
  node: number;
  from: number;
  to: number;
  /** Change of direction in radians, 0 to pi. */
  angle: number;
  /** Turns that cannot be driven at the same time as this one. */
  conflicts: Set<number>;
}

export interface TrafficNetwork {
  /** Lanes and turns by id. Lanes come first. */
  paths: Array<Lane | Turn>;
  lanes: Lane[];
  /** Turns that end in each lane. */
  arrivals: number[][];
  nodes: number;
}

interface Edge {
  a: number;
  b: number;
  stretches: Stretch[];
  length: number;
  halfWidth: number;
  roadClass: RoadClass;
  /** 1 when only driven from a to b, -1 from b to a, 0 both ways. */
  oneWay: -1 | 0 | 1;
  ring: boolean;
}

type Section = ReturnType<typeof crossSections>[number];

/** Finds the cross-section at a distance along a road. */
class Centreline {
  private readonly sections: Section[];
  constructor(line: RoadLine) {
    this.sections = crossSections(line);
  }

  at(s: number): Section {
    const { sections } = this;
    let low = 0;
    let high = sections.length - 1;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (sections[middle].s <= s) low = middle;
      else high = middle;
    }
    const [a, b] = [sections[low], sections[high]];
    const t = Math.max(0, Math.min(1, (s - a.s) / (b.s - a.s || 1)));
    const mix = (key: keyof Section) => a[key] + (b[key] - a[key]) * t;
    return { x: mix('x'), z: mix('z'), nx: mix('nx'), nz: mix('nz'), s, w: mix('w') };
  }
}

function lengthsAlong({ points }: RoadLine): number[] {
  const s = [0];
  for (let i = 1; i < points.length; i++) s.push(s[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  return s;
}

/** Twice the signed area on the map, positive when the points run anticlockwise seen from above. */
function turningSense(points: Array<[number, number]>, [cx, cz]: [number, number]): number {
  let sum = 0;
  for (let i = 0; i + 1 < points.length; i++) sum -= (points[i][0] - cx) * (points[i + 1][1] - cz) - (points[i + 1][0] - cx) * (points[i][1] - cz);
  return sum;
}

/**
 * Which way each road is driven. The map data has no one-way signs, so this only finds what the shapes give away:
 * roundabouts, and the halves of a divided road, where drivers keep the other half on their left.
 */
export function findOneWays(lines: RoadLine[]): Array<-1 | 0 | 1> {
  const rings = findRoundabouts(lines);
  const cell = 40;
  interface Piece { line: number; ax: number; az: number; dx: number; dz: number; length: number; w: number }
  const buckets = new Map<number, Piece[]>();
  const key = (x: number, z: number) => Math.floor(x / cell) * 100_000 + Math.floor(z / cell);
  const pieces: Piece[] = [];
  lines.forEach((line, id) => {
    if (line.roadClass === 'local') return;
    for (let i = 0; i + 1 < line.points.length; i++) {
      const [ax, az] = line.points[i];
      const [bx, bz] = line.points[i + 1];
      const length = Math.hypot(bx - ax, bz - az);
      if (length < 0.5) continue;
      const piece = { line: id, ax, az, dx: (bx - ax) / length, dz: (bz - az) / length, length, w: halfWidthAt(line, i) };
      pieces.push(piece);
      const seen = new Set<number>();
      for (let d = 0; d <= length + 10; d += 10) {
        const [x, z] = [ax + piece.dx * Math.min(d, length), az + piece.dz * Math.min(d, length)];
        for (const [ox, oz] of [[0, 0], [25, 0], [-25, 0], [0, 25], [0, -25], [18, 18], [-18, 18], [18, -18], [-18, -18]]) seen.add(key(x + ox, z + oz));
      }
      for (const k of seen) {
        const bucket = buckets.get(k);
        if (bucket) bucket.push(piece);
        else buckets.set(k, [piece]);
      }
    }
  });
  const beside = lines.map(() => ({ total: 0, left: 0, right: 0 }));
  for (const p of pieces) {
    const count = Math.max(1, Math.round(p.length / 10));
    for (let k = 0; k < count; k++) {
      const d = ((k + 0.5) / count) * p.length;
      const [x, z] = [p.ax + p.dx * d, p.az + p.dz * d];
      const tally = beside[p.line];
      tally.total++;
      for (const q of buckets.get(key(x, z)) ?? []) {
        if (q.line === p.line || lines[q.line].roadClass !== lines[p.line].roadClass || Math.abs(p.dx * q.dx + p.dz * q.dz) < 0.95) continue;
        const along = (x - q.ax) * q.dx + (z - q.az) * q.dz;
        if (along < 0 || along > q.length) continue;
        // Left of a driver who heads along +x is -z.
        const left = -(p.dx * (q.az + q.dz * along - z) - p.dz * (q.ax + q.dx * along - x));
        const gap = Math.abs(left) - p.w - q.w;
        if (gap < -2 || gap > MEDIAN_M) continue;
        if (left > 0) tally.left++;
        else tally.right++;
        break;
      }
    }
  }
  return lines.map(({ points }, id) => {
    if (rings[id]) {
      // Arcs of one roundabout share a middle, found as the centre of the circle through three of their points.
      const [a, b, c] = [points[0], points[points.length >> 1], points[points.length - 1]];
      const closed = nodeKey(a) === nodeKey(c);
      const centre: [number, number] = closed ? points.reduce(([x, z], p) => [x + p[0] / points.length, z + p[1] / points.length], [0, 0]) : [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2];
      return turningSense(closed ? points : [a, b, c], centre) >= 0 ? 1 : -1;
    }
    const { total, left, right } = beside[id];
    if (left + right < DIVIDED_SHARE * total || total === 0) return 0;
    return left > 2 * right ? 1 : right > 2 * left ? -1 : 0;
  });
}

/** Cut the roads where they meet, and drop whatever leads nowhere. */
function collectEdges(lines: RoadLine[], usable: (line: number) => boolean): { edges: Edge[]; nodes: number } {
  const rings = findRoundabouts(lines);
  const oneWays = findOneWays(lines);
  const uses = new Map<string, number>();
  lines.forEach(({ points }, id) => {
    if (!usable(id)) return;
    points.forEach((p, i) => {
      const end = i === 0 || i === points.length - 1;
      uses.set(nodeKey(p), (uses.get(nodeKey(p)) ?? 0) + (end ? 2 : 1));
    });
  });
  const ids = new Map<string, number>();
  const nodeOf = (p: [number, number]) => {
    const key = nodeKey(p);
    let id = ids.get(key);
    if (id === undefined) ids.set(key, (id = ids.size));
    return id;
  };
  let edges: Edge[] = [];
  lines.forEach((line, id) => {
    if (!usable(id)) return;
    const s = lengthsAlong(line);
    let from = 0;
    let halfWidth = halfWidthAt(line, 0);
    for (let i = 1; i < line.points.length; i++) {
      halfWidth = Math.min(halfWidth, halfWidthAt(line, i));
      if (uses.get(nodeKey(line.points[i]))! < 2) continue;
      const [a, b] = [nodeOf(line.points[from]), nodeOf(line.points[i])];
      if (a !== b && halfWidth >= PASSABLE_M.bike) {
        edges.push({ a, b, stretches: [{ line: id, from: s[from], to: s[i] }], length: s[i] - s[from], halfWidth, roadClass: line.roadClass, oneWay: oneWays[id], ring: rings[id] });
      }
      from = i;
      halfWidth = halfWidthAt(line, i);
    }
  });
  edges = withoutDeadEnds(edges);

  // Join what runs on at places where only two roads are left.
  const at = new Map<number, Edge[]>();
  const link = (e: Edge) => { for (const n of [e.a, e.b]) { const list = at.get(n); if (list) list.push(e); else at.set(n, [e]); } };
  const unlink = (e: Edge) => { for (const n of [e.a, e.b]) at.set(n, at.get(n)!.filter((other) => other !== e)); };
  edges.forEach(link);
  const alive = new Set(edges);
  for (const node of [...at.keys()]) {
    const list = at.get(node)!;
    if (list.length !== 2 || list[0] === list[1]) continue;
    const [p, q] = [turned(list[0], node, false), turned(list[1], node, true)];
    const fleet = (e: Edge) => FLEETS.findIndex((f) => e.halfWidth >= PASSABLE_M[f]);
    if (p.a === q.b || p.oneWay !== q.oneWay || p.ring !== q.ring || fleet(p) !== fleet(q)) continue;
    const joined: Edge = {
      a: p.a, b: q.b, stretches: [...p.stretches, ...q.stretches], length: p.length + q.length, halfWidth: Math.min(p.halfWidth, q.halfWidth),
      roadClass: p.length > q.length ? p.roadClass : q.roadClass, oneWay: p.oneWay, ring: p.ring,
    };
    for (const old of list) { unlink(old); alive.delete(old); }
    link(joined);
    alive.add(joined);
  }

  // Merge junctions that lie next to each other.
  const root = Array.from({ length: ids.size }, (_, i) => i);
  const find = (n: number): number => (root[n] === n ? n : (root[n] = find(root[n])));
  for (const e of alive) if (e.length < SAME_JUNCTION_M && !e.ring) root[find(e.a)] = find(e.b);
  const kept = [...alive].filter((e) => e.length >= SAME_JUNCTION_M || e.ring);
  for (const e of kept) [e.a, e.b] = [find(e.a), find(e.b)];
  return { edges: withoutDeadEnds(kept), nodes: ids.size };
}

/** The same edge, made to end (or start) at a node. */
function turned(e: Edge, node: number, start: boolean): Edge {
  if ((start ? e.a : e.b) === node) return e;
  return { ...e, a: e.b, b: e.a, stretches: e.stretches.map(({ line, from, to }) => ({ line, from: to, to: from })).reverse(), oneWay: (e.oneWay ? -e.oneWay : 0) as Edge['oneWay'] };
}

function withoutDeadEnds(edges: Edge[]): Edge[] {
  for (;;) {
    const degree = new Map<number, number>();
    for (const { a, b } of edges) for (const n of [a, b]) degree.set(n, (degree.get(n) ?? 0) + 1);
    const kept = edges.filter(({ a, b }) => degree.get(a)! > 1 && degree.get(b)! > 1);
    if (kept.length === edges.length) return kept;
    edges = kept;
  }
}

interface Arm { edge: Edge; atStart: boolean; ux: number; uz: number; setback: number }

/** Smooth a row of points, leaving its ends in place, and space them evenly. */
function evenly(points: Array<{ x: number; z: number; s: number; stretch: number }>, smooth: number, spacing: number): { xz: Float32Array; s: Float32Array; stretch: Uint16Array; length: number } {
  for (let pass = 0; pass < smooth; pass++) {
    const before = points.map(({ x, z }) => [x, z]);
    for (let i = 1; i + 1 < points.length; i++) {
      points[i].x = (before[i - 1][0] + 2 * before[i][0] + before[i + 1][0]) / 4;
      points[i].z = (before[i - 1][1] + 2 * before[i][1] + before[i + 1][1]) / 4;
    }
  }
  const along = [0];
  for (let i = 1; i < points.length; i++) along.push(along[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z));
  const length = along[along.length - 1];
  const count = Math.max(1, Math.round(length / spacing)) + 1;
  const out = { xz: new Float32Array(count * 2), s: new Float32Array(count), stretch: new Uint16Array(count), length };
  let k = 0;
  for (let i = 0; i < count; i++) {
    const d = (length * i) / (count - 1);
    while (k + 2 < along.length && along[k + 1] < d) k++;
    const [a, b] = [points[k], points[Math.min(k + 1, points.length - 1)]];
    const t = Math.min(1, (d - along[k]) / (along[Math.min(k + 1, along.length - 1)] - along[k] || 1));
    out.xz[i * 2] = a.x + (b.x - a.x) * t;
    out.xz[i * 2 + 1] = a.z + (b.z - a.z) * t;
    const near = t < 0.5 ? a : b;
    out.s[i] = a.stretch === b.stretch ? a.s + (b.s - a.s) * t : near.s;
    out.stretch[i] = near.stretch;
  }
  return out;
}

/** The speed for each point: slower in bends, and slowing down in time for them. */
function speeds(xz: Float32Array, length: number, cruise: number): Float32Array {
  const count = xz.length / 2;
  const step = length / Math.max(1, count - 1);
  const out = new Float32Array(count).fill(cruise);
  for (let i = 1; i + 1 < count; i++) {
    const [ax, az] = [xz[i * 2] - xz[i * 2 - 2], xz[i * 2 + 1] - xz[i * 2 - 1]];
    const [bx, bz] = [xz[i * 2 + 2] - xz[i * 2], xz[i * 2 + 3] - xz[i * 2 + 1]];
    const bend = Math.abs(Math.atan2(ax * bz - az * bx, ax * bx + az * bz));
    if (bend > 0.01) out[i] = Math.min(cruise, Math.max(SLOWEST, Math.sqrt((CORNERING * step) / bend)));
  }
  for (let i = count - 2; i >= 0; i--) out[i] = Math.min(out[i], Math.sqrt(out[i + 1] ** 2 + 2 * BRAKING * step));
  return out;
}

/** A smooth curve that leaves one point in one direction and arrives at another in another. */
function curve(p: number[], t: number[], q: number[], u: number[], least = 0): Array<{ x: number; z: number; s: number; stretch: number }> {
  const chord = Math.hypot(q[0] - p[0], q[1] - p[1]);
  const angle = Math.acos(Math.max(-1, Math.min(1, t[0] * u[0] + t[1] * u[1])));
  const reach = Math.max(least, angle < 0.05 ? chord / 3 : Math.min(chord * 0.75, ((4 / 3) * Math.tan(angle / 4) * chord) / (2 * Math.sin(angle / 2))));
  const count = Math.max(least > 0 ? 16 : 4, Math.ceil(chord));
  return Array.from({ length: count + 1 }, (_, i) => {
    const k = i / count;
    const [a, b, c, d] = [(1 - k) ** 3, 3 * k * (1 - k) ** 2, 3 * k * k * (1 - k), k ** 3];
    const at = (n: 0 | 1) => a * p[n] + b * (p[n] + t[n] * reach) + c * (q[n] - u[n] * reach) + d * q[n];
    return { x: at(0), z: at(1), s: 0, stretch: 0 };
  });
}

/** Direction of a path at its start or its end. */
export function headingOf({ xz }: Path, atEnd: boolean): [number, number] {
  const i = atEnd ? xz.length - 4 : 0;
  const [dx, dz] = [xz[i + 2] - xz[i], xz[i + 3] - xz[i + 1]];
  const length = Math.hypot(dx, dz) || 1;
  return [dx / length, dz / length];
}

/** Distance from a point to a path. */
function distanceTo(x: number, z: number, { xz: q }: Path): number {
  let best = Infinity;
  for (let k = 0; k + 3 < q.length; k += 2) {
    const [dx, dz] = [q[k + 2] - q[k], q[k + 3] - q[k + 1]];
    const [px, pz] = [x - q[k], z - q[k + 1]];
    // Far beyond reach of this piece, so skip the exact sum.
    if (px * px + pz * pz > 400 + dx * dx + dz * dz) continue;
    const t = Math.max(0, Math.min(1, (px * dx + pz * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, (px - dx * t) ** 2 + (pz - dz * t) ** 2);
  }
  return Math.sqrt(best);
}

/** Whether two paths come closer than this anywhere. */
function meet(a: Path, b: Path, apart: number): boolean {
  for (let i = 0; i < a.xz.length; i += 2) if (distanceTo(a.xz[i], a.xz[i + 1], b) < apart) return true;
  return false;
}

/** `junctions` tells where zebra crossings are; `usable` leaves out roads that are not drawn. */
export function buildTrafficNetwork(lines: RoadLine[], junctions?: LineJunctions[], usable: (line: number) => boolean = () => true): TrafficNetwork {
  const { edges, nodes } = collectEdges(lines, usable);
  const centres = new Map<number, Centreline>();
  const centre = (line: number) => {
    let found = centres.get(line);
    if (!found) centres.set(line, (found = new Centreline(lines[line])));
    return found;
  };
  /** The road at a distance along an edge, and the direction of travel from a to b. */
  const along = (e: Edge, d: number) => {
    let index = 0;
    let rest = d;
    while (index + 1 < e.stretches.length && rest > Math.abs(e.stretches[index].to - e.stretches[index].from)) {
      rest -= Math.abs(e.stretches[index].to - e.stretches[index].from);
      index++;
    }
    const { line, from, to } = e.stretches[index];
    const forward = Math.sign(to - from);
    const s = from + forward * rest;
    return { index, s, forward, p: centre(line).at(s) };
  };

  // How far each road stops short of its junctions.
  const arms = new Map<number, Arm[]>();
  const armOf = new Map<Edge, [Arm, Arm]>();
  for (const edge of edges) {
    const pair = [true, false].map((atStart): Arm => {
      const [here, there] = (atStart ? [0, 6] : [edge.length, edge.length - 6]).map((d) => along(edge, Math.max(0, Math.min(edge.length, d))).p);
      const length = Math.hypot(there.x - here.x, there.z - here.z) || 1;
      const arm = { edge, atStart, ux: (there.x - here.x) / length, uz: (there.z - here.z) / length, setback: 1 };
      const list = arms.get(atStart ? edge.a : edge.b);
      if (list) list.push(arm);
      else arms.set(atStart ? edge.a : edge.b, [arm]);
      return arm;
    }) as [Arm, Arm];
    armOf.set(edge, pair);
  }
  for (const list of arms.values()) {
    for (const arm of list) {
      for (const other of list) {
        const angle = Math.acos(Math.max(-1, Math.min(1, arm.ux * other.ux + arm.uz * other.uz)));
        if (other === arm || angle > Math.PI - STRAIGHT_ON || angle < 0.2) continue;
        const [w, wo] = [arm.edge.halfWidth, other.edge.halfWidth];
        arm.setback = Math.max(arm.setback, (wo + w * Math.cos(angle)) / Math.sin(angle) + Math.min(3, wo));
      }
      arm.setback = Math.min(arm.setback, 14, arm.edge.length * 0.4);
    }
  }

  const paths: Array<Lane | Turn> = [];
  const lanes: Lane[] = [];
  const out = new Map<number, Lane[]>();
  const into = new Map<number, Lane[]>();
  const push = (map: Map<number, Lane[]>, node: number, lane: Lane) => { const list = map.get(node); if (list) list.push(lane); else map.set(node, [lane]); };
  for (const edge of edges) {
    const [first, last] = armOf.get(edge)!;
    const made: Lane[] = [];
    for (const way of [1, -1] as const) {
      if (edge.oneWay === -way) continue;
      const [from, to] = [first.setback, edge.length - last.setback];
      const count = Math.max(2, Math.ceil((to - from) / SAMPLE_M));
      const points = Array.from({ length: count + 1 }, (_, i) => {
        const { index, s, forward, p } = along(edge, from + ((to - from) * i) / count);
        // Keep right: that is the road's right edge when driving along it, and its left edge when driving back.
        const across = edge.oneWay ? 0 : (-way * forward * p.w) / 2;
        const scale = Math.max(1, Math.hypot(p.nx, p.nz));
        return { x: p.x + (p.nx / scale) * across, z: p.z + (p.nz / scale) * across, s, stretch: index };
      });
      if (way < 0) points.reverse();
      const { xz, s, stretch, length } = evenly(points, 3, SAMPLE_M);
      const alley = edge.halfWidth < PASSABLE_M.car;
      const stretches = way > 0 ? edge.stretches : edge.stretches.map(({ line, from: a, to: b }) => ({ line, from: b, to: a })).reverse();
      if (way < 0) for (let i = 0; i < stretch.length; i++) stretch[i] = edge.stretches.length - 1 - stretch[i];
      const lane: Lane = {
        turn: false, id: paths.length, length, xz, limit: speeds(xz, length, SPEED[alley ? 'alley' : edge.roadClass] * (edge.ring ? 0.65 : 1)),
        widest: FLEETS.findIndex((fleet) => edge.halfWidth >= PASSABLE_M[fleet]),
        stretches, places: { stretch, s }, roadClass: edge.roadClass, halfWidth: edge.halfWidth,
        spread: edge.oneWay && !edge.ring ? Math.max(0, edge.halfWidth / 2 - 0.4) : edge.halfWidth > FOUR_LANES_M ? edge.halfWidth / 4 : 0,
        alley, ring: edge.ring, node: way > 0 ? edge.b : edge.a, turns: [], round: -1, stopBefore: 0, back: -1,
      };
      const { line, to: end } = lane.stretches[lane.stretches.length - 1];
      const zebra = junctions?.[line].mouths.some((m) => Math.abs(m.s - end) < 1 && (lane.stretches[lane.stretches.length - 1].from < end ? m.crossBefore : m.crossAfter));
      if (zebra && length > 20) lane.stopBefore = CROSSING_M;
      paths.push(lane);
      lanes.push(lane);
      made.push(lane);
      push(out, way > 0 ? edge.a : edge.b, lane);
      push(into, lane.node, lane);
    }
    if (made.length === 2) [made[0].back, made[1].back] = [made[1].id, made[0].id];
  }

  const arrivals: number[][] = lanes.map(() => []);
  for (const [node, incoming] of into) {
    const here: Turn[] = [];
    for (const from of incoming) {
      for (const to of out.get(node) ?? []) {
        const round = to.id === from.back;
        const [t, u] = [headingOf(from, true), headingOf(to, false)];
        const angle = Math.acos(Math.max(-1, Math.min(1, t[0] * u[0] + t[1] * u[1])));
        if (angle > SHARPEST_TURN && !round) continue;
        const { xz, length } = evenly(curve([...from.xz.slice(-2)], t, [...to.xz.slice(0, 2)], u, round ? ROUND_REACH_M : 0), 0, TURN_SAMPLE_M);
        const cruise = Math.min(from.limit[from.limit.length - 1], to.limit[0]);
        here.push({ turn: true, id: paths.length, length: Math.max(length, 0.5), xz, limit: turnSpeeds(xz, length, cruise, angle), widest: Math.max(from.widest, to.widest), node, from: from.id, to: to.id, angle, conflicts: new Set() });
        paths.push(here[here.length - 1]);
      }
    }
    for (const a of here) {
      for (const b of here) {
        if (b.id <= a.id || a.from === b.from) continue;
        // The two directions of one road pass each other.
        if (lanes[a.from].back === b.to && lanes[b.from].back === a.to) continue;
        const narrow = [a, b].some((turn) => lanes[turn.from].alley || lanes[turn.to].alley);
        if (a.to !== b.to && !meet(a, b, narrow ? APART_M.bike : APART_M.car)) continue;
        a.conflicts.add(b.id);
        b.conflicts.add(a.id);
      }
    }
    // Where roads meet at a narrow angle, wait farther back.
    for (const lane of incoming) {
      const others: Path[] = [
        ...here.filter(({ from, to }) => from !== lane.id && to !== lane.back && lanes[from].back !== to), ...incoming.filter((other) => other !== lane && !other.alley),
        ...(out.get(node) ?? []).filter((other) => other.id !== lane.back && !other.alley),
      ];
      if (lane.alley) continue;
      const count = lane.xz.length / 2;
      const step = lane.length / (count - 1);
      for (let i = count - 1; i > 0 && (count - 1 - i) * step <= Math.min(FARTHEST_BACK_M, lane.length * 0.5); i--) {
        const [x, z] = [lane.xz[i * 2], lane.xz[i * 2 + 1]];
        lane.stopBefore = Math.max(lane.stopBefore, (count - 1 - i) * step);
        if (others.every((other) => distanceTo(x, z, other) > WAITING_CLEAR_M)) break;
      }
    }
    for (const turn of here) {
      if (lanes[turn.from].back === turn.to) {
        lanes[turn.from].round = turn.id;
        continue;
      }
      lanes[turn.from].turns.push(turn.id);
      arrivals[turn.to].push(turn.id);
    }
  }
  return { paths, lanes, arrivals, nodes };
}

/** One speed for a whole turn, so that nobody speeds up halfway round. */
function turnSpeeds(xz: Float32Array, length: number, cruise: number, angle: number): Float32Array {
  const radius = angle > 0.05 ? length / angle : Infinity;
  const speed = Math.min(cruise, Math.max(SLOWEST, Math.sqrt(CORNERING * radius)));
  return new Float32Array(xz.length / 2).fill(speed);
}

/** The lanes among which each fleet can go from any one to any other. */
export function reachable({ paths, lanes, arrivals }: TrafficNetwork): Uint8Array[] {
  return FLEETS.map((_, fleet) => {
    const open = (id: number) => paths[id].widest <= fleet;
    const spread = (start: number, next: (lane: number) => number[]) => {
      const seen = new Uint8Array(lanes.length);
      const queue = [start];
      seen[start] = 1;
      for (let i = 0; i < queue.length; i++) {
        for (const id of next(queue[i])) if (!seen[id] && open(id)) { seen[id] = 1; queue.push(id); }
      }
      return seen;
    };
    const ahead = (lane: number) => lanes[lane].turns.filter(open).map((turn) => (paths[turn] as Turn).to);
    const behind = (lane: number) => arrivals[lane].filter(open).map((turn) => (paths[turn] as Turn).from);
    let best: Uint8Array = new Uint8Array(lanes.length);
    let most = 0;
    // Start from the longest lanes, which are nearly always part of the largest group.
    const untried = new Set(lanes.filter(({ id }) => open(id)).sort((a, b) => b.length - a.length).map(({ id }) => id));
    for (const id of untried) {
      if (untried.size <= most) break;
      const [there, back] = [spread(id, ahead), spread(id, behind)];
      let count = 0;
      for (let i = 0; i < there.length; i++) {
        there[i] &= back[i];
        if (there[i]) { count++; untried.delete(i); }
      }
      untried.delete(id);
      // One lane by itself is no way round.
      if (count > Math.max(1, most)) [best, most] = [there, count];
    }
    return best;
  });
}

/**
 * The lanes from which a fleet can always come back while others are closed: those in a group of at least this many
 * metres in which every lane leads to every other, also by turning round. A driver who left them would end up waiting at the water's edge.
 */
export function roundTrips({ paths, lanes }: TrafficNetwork, fleet: number, open: (lane: number) => boolean, leastM: number): Uint8Array {
  const out = new Uint8Array(lanes.length);
  // Tarjan's strongly connected components, with a stack of its own because the streets go thousands of lanes deep.
  const order = new Int32Array(lanes.length);
  const low = new Int32Array(lanes.length);
  const upNext = new Int32Array(lanes.length);
  const waiting = new Uint8Array(lanes.length);
  const group: number[] = [];
  let count = 0;
  const visit = (lane: number) => {
    order[lane] = low[lane] = ++count;
    waiting[lane] = 1;
    group.push(lane);
  };
  for (const { id: start } of lanes) {
    if (order[start] || !open(start)) continue;
    const trail = [start];
    visit(start);
    while (trail.length > 0) {
      const lane = trail[trail.length - 1];
      const { turns, round } = lanes[lane];
      if (upNext[lane] < turns.length + (round < 0 ? 0 : 1)) {
        const { to, widest } = paths[turns[upNext[lane]++] ?? round] as Turn;
        if (widest > fleet || !open(to)) continue;
        if (!order[to]) {
          visit(to);
          trail.push(to);
        } else if (waiting[to]) low[lane] = Math.min(low[lane], order[to]);
        continue;
      }
      trail.pop();
      if (trail.length > 0) low[trail[trail.length - 1]] = Math.min(low[trail[trail.length - 1]], low[lane]);
      if (low[lane] !== order[lane]) continue;
      const members = group.splice(group.lastIndexOf(lane));
      const enough = members.reduce((sum, id) => sum + lanes[id].length, 0) >= leastM;
      for (const id of members) {
        waiting[id] = 0;
        out[id] = Number(enough);
      }
    }
  }
  return out;
}
