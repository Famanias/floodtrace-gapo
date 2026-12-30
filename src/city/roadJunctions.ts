import type { RoadClass, RoadLine } from './roadNetwork';
import { halfWidthAt } from './roadNetwork';

/**
 * Works out where roads meet: how far each road's own edges stop short of the junction, the rounded corners between
 * neighbouring roads, and where lane paint has to give way.
 */

const RANK: Record<RoadClass, number> = { local: 0, minor: 1, major: 2 };
const CORNER_RADIUS_M: Record<RoadClass, number> = { local: 2.4, minor: 4.5, major: 5.5 };
/** Roads that run on within this angle of straight count as one road. */
const STRAIGHT = (150 * Math.PI) / 180;
const NARROWEST_CORNER = (28 * Math.PI) / 180;
const WIDEST_CORNER = (152 * Math.PI) / 180;
const MIN_RADIUS_M = 0.5;
/** A crossing with its stop line and arrows needs this much road behind it. */
const CROSSING_ROOM_M = 24;
const LARGEST_ROUNDABOUT_M = 260;
/** Shorter roads than this that touch a roundabout are its slip roads. */
const SLIP_ROAD_M = 32;
const ROUNDABOUT_RADIUS_M = { min: 6, max: 45 };
/** How far a roundabout's points may stray from a true circle. */
const ROUNDABOUT_ERROR_M = 2.5;

interface Arm {
  line: number;
  /** Metres along the line where it meets the node. */
  s: number;
  /** 1 when the line runs away from the node as `s` grows, else -1. */
  away: 1 | -1;
  ux: number;
  uz: number;
  angle: number;
  halfWidth: number;
  roadClass: RoadClass;
  /** Metres to the next junction or the end of the line. */
  reach: number;
}

/** One end of a corner, where the arc touches a road's edge. */
export interface CornerFoot {
  line: number;
  s: number;
  /** 1 for the road's left edge, -1 for its right. */
  side: 1 | -1;
}

/** The rounded corner between two neighbouring roads. */
export interface Corner {
  from: CornerFoot;
  to: CornerFoot;
  /** Where the straight edges would have met. */
  tip: [number, number];
  centre: [number, number];
  radius: number;
  /** Points along the arc, from one foot to the other. */
  arc: Array<[number, number]>;
}

export interface JunctionMouth {
  s: number;
  /** Metres from `s` to where the junction starts, on the side of smaller and of larger `s`. */
  before: number;
  after: number;
  /** Whether a zebra crossing is painted on each side. */
  crossBefore: boolean;
  crossAfter: boolean;
}

/** What one road needs to know about the junctions along it. */
export interface LineJunctions {
  mouths: JunctionMouth[];
  /** Stretches of each edge that lie inside a junction. */
  shut: Array<{ side: 1 | -1; from: number; to: number }>;
  /** Lines that carry on where this one ends. */
  partners: Set<number>;
  /** Whether the start and the end need a rounded cap, and whether anything else is there. */
  start: { cap: boolean; dead: boolean };
  end: { cap: boolean; dead: boolean };
  /** Roundabouts and the short slips into them: too tight for lane paint. */
  unmarked: boolean;
}

export interface Junctions {
  lines: LineJunctions[];
  corners: Corner[];
}

function cumulative(line: RoadLine): number[] {
  const s = [0];
  for (let i = 1; i < line.points.length; i++) {
    s.push(s[i - 1] + Math.hypot(line.points[i][0] - line.points[i - 1][0], line.points[i][1] - line.points[i - 1][1]));
  }
  return s;
}

export const nodeKey = ([x, z]: [number, number]) => `${Math.round(x * 10)},${Math.round(z * 10)}`;

/** Direction from a point towards where the line is some metres on, so that a tiny first piece cannot mislead. */
function heading(line: RoadLine, s: number[], i: number, step: 1 | -1): [number, number] {
  const [x, z] = line.points[i];
  let k = i + step;
  while (k + step >= 0 && k + step < line.points.length && Math.abs(s[k] - s[i]) < 5) k += step;
  const [dx, dz] = [line.points[k][0] - x, line.points[k][1] - z];
  const length = Math.hypot(dx, dz) || 1;
  return [dx / length, dz / length];
}

/** Angle between two arms, from 0 to a half turn. */
function between(a: Arm, b: Arm): number {
  return Math.acos(Math.max(-1, Math.min(1, a.ux * b.ux + a.uz * b.uz)));
}

/** Every place where lines share a point, with the arms leaving it. */
function collectNodes(lines: RoadLine[], roundabouts: boolean[]): Map<string, { x: number; z: number; arms: Arm[] }> {
  const nodes = new Map<string, { x: number; z: number; arms: Arm[] }>();
  const lengths = lines.map(cumulative);
  lines.forEach((line, id) => {
    const last = line.points.length - 1;
    const closed = roundabouts[id] && nodeKey(line.points[0]) === nodeKey(line.points[last]);
    line.points.forEach((point, i) => {
      if (i === last && closed) return;
      const key = nodeKey(point);
      let node = nodes.get(key);
      if (!node) nodes.set(key, (node = { x: point[0], z: point[1], arms: [] }));
      for (const away of [-1, 1] as const) {
        const ring = closed && i === 0 && away < 0;
        if (!ring && (i + away < 0 || i + away > last)) continue;
        const at = ring ? last : i;
        const [ux, uz] = heading(line, lengths[id], at, away);
        const halfWidth = halfWidthAt(line, at);
        const { roadClass } = line;
        node.arms.push({ line: id, s: lengths[id][at], away, ux, uz, angle: Math.atan2(uz, ux), halfWidth, roadClass, reach: Infinity });
      }
    });
  });
  for (const [key, node] of nodes) if (node.arms.length === 2 && node.arms[0].line === node.arms[1].line) nodes.delete(key);

  // How far each arm runs before the next node.
  const stops: number[][] = lines.map((_, id) => [0, lengths[id][lengths[id].length - 1]]);
  for (const node of nodes.values()) if (node.arms.length > 2) for (const arm of node.arms) stops[arm.line].push(arm.s);
  for (const node of nodes.values()) {
    for (const arm of node.arms) {
      for (const s of stops[arm.line]) {
        const run = (s - arm.s) * arm.away;
        if (run > 0.01 && run < arm.reach) arm.reach = run;
      }
    }
  }
  return nodes;
}

/** Whether a building stands at a point. */
export type Occupied = (x: number, z: number) => boolean;

/** The arc that joins edge `a` to edge `b`, going clockwise seen from above from arm `a` to arm `b`. It is tighter where a building stands. */
function roundCorner(x: number, z: number, a: Arm, b: Arm, angle: number, occupied?: Occupied): { corner: Corner; atA: number; atB: number } | undefined {
  const sin = Math.sin(angle);
  const tipA = (b.halfWidth + a.halfWidth * Math.cos(angle)) / sin;
  const tipB = (a.halfWidth + b.halfWidth * Math.cos(angle)) / sin;
  const smaller = RANK[a.roadClass] < RANK[b.roadClass] ? a.roadClass : b.roadClass;
  const half = Math.tan(angle / 2);
  const room = Math.min(0.45 * a.reach - tipA, 0.45 * b.reach - tipB);
  // Unit normals of each arm that point towards the other.
  const [ax, az] = [-a.uz, a.ux];
  const [bx, bz] = [b.uz, -b.ux];
  const steps = Math.max(3, Math.ceil((Math.PI - angle) / 0.32));
  const sweep = Math.PI - angle;
  for (let tangent = Math.min(CORNER_RADIUS_M[smaller] / half, room, 9); tangent * half >= MIN_RADIUS_M; tangent *= 0.75) {
    const radius = tangent * half;
    const atA = tipA + tangent;
    const atB = tipB + tangent;
    const centre: [number, number] = [x + a.ux * atA + ax * (a.halfWidth + radius), z + a.uz * atA + az * (a.halfWidth + radius)];
    const onArc = (k: number, r: number): [number, number] => {
      const t = k / steps;
      // Turn from -normal(a) to -normal(b).
      const p = Math.sin((1 - t) * sweep) / Math.sin(sweep);
      const q = Math.sin(t * sweep) / Math.sin(sweep);
      return [centre[0] - (ax * p + bx * q) * r, centre[1] - (az * p + bz * q) * r];
    };
    const marks = Array.from({ length: steps + 1 }, (_, k) => k);
    if (occupied && marks.some((k) => occupied(...onArc(k, radius - 0.2)))) continue;
    const arc = marks.map((k) => onArc(k, radius));
    return {
      atA,
      atB,
      corner: {
        from: { line: a.line, s: a.s + a.away * atA, side: a.away > 0 ? -1 : 1 },
        to: { line: b.line, s: b.s + b.away * atB, side: b.away },
        tip: [x + a.ux * tipA + ax * a.halfWidth, z + a.uz * tipA + az * a.halfWidth],
        centre,
        radius,
        arc,
      },
    };
  }
  return undefined;
}

interface Circle {
  x: number;
  z: number;
  radius: number;
}

/** The circle through three points; undefined when they lie in a line. */
function circleThrough([ax, az]: [number, number], [bx, bz]: [number, number], [cx, cz]: [number, number]): Circle | undefined {
  const d = 2 * (ax * (bz - cz) + bx * (cz - az) + cx * (az - bz));
  if (Math.abs(d) < 1e-3) return undefined;
  const [a, b, c] = [ax * ax + az * az, bx * bx + bz * bz, cx * cx + cz * cz];
  const x = (a * (bz - cz) + b * (cz - az) + c * (az - bz)) / d;
  const z = (a * (cx - bx) + b * (ax - cx) + c * (bx - ax)) / d;
  return { x, z, radius: Math.hypot(ax - x, az - z) };
}

/** Marks the lines that form a roundabout, whether it is mapped as one closed line or as several arcs. */
export function findRoundabouts(lines: RoadLine[]): boolean[] {
  const marked = lines.map((line) => {
    const { points } = line;
    const closed = line.roadClass !== 'local' && points.length > 4 && nodeKey(points[0]) === nodeKey(points[points.length - 1]);
    return closed && polylineLength(points) < LARGEST_ROUNDABOUT_M;
  });
  const arcs = lines.flatMap((line, id) => {
    const { points } = line;
    if (marked[id] || line.roadClass === 'local' || points.length < 3 || polylineLength(points) > LARGEST_ROUNDABOUT_M) return [];
    const circle = circleThrough(points[0], points[points.length >> 1], points[points.length - 1]);
    if (!circle || circle.radius < ROUNDABOUT_RADIUS_M.min || circle.radius > ROUNDABOUT_RADIUS_M.max) return [];
    return [{ circle, points }];
  });
  const onCircle = ({ x, z, radius }: Circle, points: Array<[number, number]>) =>
    points.every(([px, pz]) => Math.abs(Math.hypot(px - x, pz - z) - radius) < ROUNDABOUT_ERROR_M);
  for (const { circle, points } of arcs) {
    if (!onCircle(circle, points)) continue;
    const members: number[] = [];
    let length = 0;
    lines.forEach((line, id) => {
      const [px, pz] = line.points[0];
      if (Math.abs(px - circle.x) > 60 || Math.abs(pz - circle.z) > 60 || !onCircle(circle, line.points)) return;
      members.push(id);
      length += polylineLength(line.points);
    });
    // A bend is only part of a circle.
    if (length > 0.8 * 2 * Math.PI * circle.radius) for (const id of members) marked[id] = true;
  }
  return marked;
}

function polylineLength(points: Array<[number, number]>): number {
  return points.slice(1).reduce((sum, [x, z], i) => sum + Math.hypot(x - points[i][0], z - points[i][1]), 0);
}

const found = new WeakMap<RoadLine[], { occupied?: Occupied; junctions: Junctions }>();

/**
 * Every junction of a road network. Worked out once per network and set of buildings, since roads and street furniture
 * both need it. Corners are drawn tighter where a building stands.
 */
export function findJunctions(lines: RoadLine[], occupied?: Occupied): Junctions {
  const known = found.get(lines);
  if (known && known.occupied === occupied) return known.junctions;
  const junctions = workOutJunctions(lines, occupied);
  found.set(lines, { occupied, junctions });
  return junctions;
}

function workOutJunctions(lines: RoadLine[], occupied?: Occupied): Junctions {
  const roundabouts = findRoundabouts(lines);
  const onRing = new Set(lines.flatMap((line, id) => (roundabouts[id] ? line.points.map(nodeKey) : [])));
  const slips = lines.map(({ points, roadClass }) =>
    roadClass !== 'local' && polylineLength(points) < SLIP_ROAD_M && points.some((p) => onRing.has(nodeKey(p))));
  const result: LineJunctions[] = lines.map((_, id) => ({
    mouths: [], shut: [], partners: new Set(), unmarked: roundabouts[id] || slips[id],
    start: { cap: true, dead: true }, end: { cap: true, dead: true },
  }));
  const corners: Corner[] = [];

  for (const { x, z, arms } of collectNodes(lines, roundabouts).values()) {
    if (arms.length < 2) continue;
    arms.sort((a, b) => a.angle - b.angle);
    // How far along each arm the junction reaches.
    const mouth = new Map<Arm, number>(arms.map((arm) => [arm, 0]));
    arms.forEach((a, i) => {
      const b = arms[(i + 1) % arms.length];
      const turn = (b.angle - a.angle + 4 * Math.PI) % (2 * Math.PI) || 2 * Math.PI;
      if (turn < NARROWEST_CORNER || turn > WIDEST_CORNER) return;
      const rounded = roundCorner(x, z, a, b, turn, occupied);
      const sideA = a.away > 0 ? -1 : 1;
      const atA = rounded?.atA ?? Math.min(a.reach, Math.max(0, (b.halfWidth + a.halfWidth * Math.cos(turn)) / Math.sin(turn)));
      const atB = rounded?.atB ?? Math.min(b.reach, Math.max(0, (a.halfWidth + b.halfWidth * Math.cos(turn)) / Math.sin(turn)));
      if (rounded) corners.push(rounded.corner);
      for (const [arm, at, side] of [[a, atA, sideA], [b, atB, b.away]] as const) {
        result[arm.line].shut.push({ side, from: Math.min(arm.s, arm.s + arm.away * at), to: Math.max(arm.s, arm.s + arm.away * at) });
        mouth.set(arm, Math.max(mouth.get(arm)!, at));
      }
    });

    for (const arm of arms) {
      const others = arms.filter((other) => other !== arm);
      // The straightest road onwards, if there is one.
      const onward = others.reduce((best, other) => (between(arm, other) > between(arm, best) ? other : best));
      const straight = between(arm, onward) > STRAIGHT && (onward.line === arm.line || RANK[onward.roadClass] === RANK[arm.roadClass]);
      const info = result[arm.line];
      if (onward.line !== arm.line && between(arm, onward) > STRAIGHT) info.partners.add(onward.line);
      const isEnd = !others.some((other) => other.line === arm.line);
      if (isEnd) {
        // A road that ends against one running past needs no cap: its square end is hidden under the other.
        const joins = others.some((a) => a.halfWidth >= arm.halfWidth && others.some((b) => between(a, b) > STRAIGHT));
        info[arm.away > 0 ? 'start' : 'end'] = { cap: !joins && (!straight || between(arm, onward) < (166 * Math.PI) / 180), dead: false };
      }

      if (arms.length < 3 || info.unmarked) continue;
      const side = others.filter((other) => !(straight && other === onward));
      const equals = side.filter((other) => RANK[other.roadClass] >= RANK[arm.roadClass]).length;
      const main = side.filter((other) => RANK[other.roadClass] >= RANK.minor).length;
      // Through traffic on the bigger road keeps its lane paint past a side street.
      if (straight && equals === 0 && main < 2) continue;
      const reach = Math.min(Math.max(mouth.get(arm)!, 1), arm.reach);
      const crossing = arm.roadClass !== 'local' && main > 0 && arm.reach - reach > CROSSING_ROOM_M;
      let entry = info.mouths.find((m) => Math.abs(m.s - arm.s) < 0.01);
      if (!entry) info.mouths.push((entry = { s: arm.s, before: 0, after: 0, crossBefore: false, crossAfter: false }));
      if (arm.away > 0) [entry.after, entry.crossAfter] = [reach, crossing];
      else [entry.before, entry.crossBefore] = [reach, crossing];
    }
  }
  for (const info of result) info.mouths.sort((a, b) => a.s - b.s);
  return { lines: result, corners };
}

export interface RoadPlace {
  /** Metres back from the junction's mouth, negative inside it, 1000 when none matters. */
  stop: number;
  cross: number;
  ahead: number;
}

const FREE: RoadPlace = { stop: 1000, cross: 0, ahead: 1 };

/** Where a point along a road stands relative to the nearest junction mouth. */
export function placeAt({ mouths, unmarked }: LineJunctions, s: number): RoadPlace {
  if (unmarked) return { stop: -1, cross: 0, ahead: 1 };
  let best = FREE;
  for (const m of mouths) {
    const later = s >= m.s;
    const stop = later ? s - m.s - m.after : m.s - s - m.before;
    if (stop < best.stop) best = { stop, cross: Number(later ? m.crossAfter : m.crossBefore), ahead: later ? -1 : 1 };
  }
  return best;
}

/** Positions along a road where the mesh needs a cross-section, so that values between them stay straight lines. */
export function breaksAlong({ mouths, shut }: LineJunctions): number[] {
  const out: number[] = [];
  mouths.forEach((m, i) => {
    out.push(m.s - 0.05, m.s + 0.05);
    const next = mouths[i + 1];
    if (!next) return;
    const middle = (m.s + m.after + next.s - next.before) / 2;
    out.push(middle - 0.4, middle + 0.4);
  });
  for (const { side, from, to } of shut) {
    // Where the next gap on this side starts, the edge stays shut and needs no change.
    const shutAt = (s: number) => shut.some((gap) => gap.side === side && s > gap.from && s < gap.to);
    if (!shutAt(from - 0.2)) out.push(from - 0.4, from);
    if (!shutAt(to + 0.2)) out.push(to, to + 0.4);
  }
  return out;
}

/** 1 where the edge on this side is a real edge, 0 inside a junction. */
export function edgeOpen({ shut }: LineJunctions, side: number, s: number): number {
  return shut.some((gap) => gap.side === side && s > gap.from - 0.01 && s < gap.to + 0.01) ? 0 : 1;
}
