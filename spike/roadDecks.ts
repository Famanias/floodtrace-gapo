import type { Ground } from '../src/geo/ground';
import type { RoadLine } from './roadNetwork';
import { crossSections, densify, halfWidthAt, MAX_CROSS_SLOPE, STATION_STEP_M } from './roadNetwork';

/**
 * Gives the roads one height wherever they share a point, and carries them over water. A bridge is often mapped as
 * several lines, with a joint in mid-river, so decks are worked out on the whole network and not line by line.
 */

/** Height of a road at one of its evenly spaced stations, where that is not simply the ground. */
export interface FixedHeight {
  y: number;
  bridge: boolean;
  /** Whether the road may not tilt here, because another one leaves for a bridge. */
  level: boolean;
  /** Direction of the road where its line ends on a bridge and another carries on, so that their edges meet. */
  heading?: [x: number, z: number];
}

/** The fixed heights of one road by station number. */
export type RoadHeights = ReadonlyMap<number, FixedHeight>;

/** How far a deck reaches from the water's edge to find the top of the bank. */
const BANK_REACH_M = 15;
/** Ramps are this steep where they fit in the room there is, and otherwise the next steeper. */
const RAMP_GRADES = [0.06, 0.08, 0.11, 0.15, 0.2];
const RAMP_REACH_M = 45;
/** A deck that no road joins to the land lies level with the nearest bank this far around, or this high where there is none. */
const BANK_SEARCH_M = 45;
const ADRIFT_M = 1.5;

/** The stations of all roads. Roads that share a point share its node. */
interface Net {
  x: number[];
  z: number[];
  /** Neighbouring nodes and the distance to them, not counting the part that lies on another road. */
  links: Array<Array<[node: number, distance: number]>>;
  /** Node of each station of each line. */
  nodes: number[][];
  shared: Set<number>;
  mapped: Set<number>;
}

const cornerKey = (x: number, z: number) => `${Math.round(x * 10)},${Math.round(z * 10)}`;

/** For each point that roads share, their half widths there. */
function sharedPoints(lines: RoadLine[]): Map<string, Array<{ line: number; w: number }>> {
  const out = new Map<string, Array<{ line: number; w: number }>>();
  lines.forEach((line, id) => line.points.forEach(([x, z], i) => {
    const key = cornerKey(x, z);
    const entry = { line: id, w: halfWidthAt(line, i) };
    const known = out.get(key);
    if (known) known.push(entry);
    else out.set(key, [entry]);
  }));
  for (const [key, entries] of out) if (entries.length < 2) out.delete(key);
  return out;
}

/** The stretches of a road that lie on wider roads at its junctions. It has to stay as level as they are there. */
function onOtherRoads(line: RoadLine, id: number, shared: ReturnType<typeof sharedPoints>): Array<[from: number, to: number]> {
  const out: Array<[number, number]> = [];
  let s = 0;
  line.points.forEach(([x, z], i) => {
    if (i > 0) s += Math.hypot(x - line.points[i - 1][0], z - line.points[i - 1][1]);
    const own = halfWidthAt(line, i);
    const widest = Math.max(0, ...(shared.get(cornerKey(x, z)) ?? []).filter((other) => other.line !== id && other.w >= own).map((other) => other.w));
    if (widest > 0) out.push([s - widest, s + widest]);
  });
  return out;
}

function buildNet(lines: RoadLine[]): Net {
  const shared = sharedPoints(lines);
  const net: Net = { x: [], z: [], links: [], nodes: [], shared: new Set(), mapped: new Set() };
  const corners = new Map<string, number>();
  lines.forEach((line, id) => {
    const own: number[] = [];
    const covered = onOtherRoads(line, id, shared);
    let s = 0;
    const last = line.points.length - 1;
    for (const { x, z, at } of densify(line, STATION_STEP_M)) {
      const key = Number.isInteger(at) ? cornerKey(x, z) : undefined;
      let node = key === undefined ? undefined : corners.get(key);
      if (node === undefined) {
        node = net.x.push(x) - 1;
        net.z.push(z);
        net.links.push([]);
        if (key !== undefined) corners.set(key, node);
      } else {
        net.shared.add(node);
      }
      const before = own[own.length - 1];
      if (before !== undefined && before !== node) {
        const length = Math.hypot(x - net.x[before], z - net.z[before]);
        const hidden = Math.max(0, ...covered.map(([from, to]) => Math.min(to, s + length) - Math.max(from, s)));
        const distance = Math.max(0.05, length - hidden);
        s += length;
        net.links[before].push([node, distance]);
        net.links[node].push([before, distance]);
      }
      own.push(node);
      // A bridge stands on the land at its two ends, unless its line stops there and another carries on.
      const ends = at === 0 || at === last;
      if (line.bridges?.some(([from, to]) => (at > from && at < to) || (ends && at >= from && at <= to))) net.mapped.add(node);
    }
    net.nodes.push(own);
  });
  return net;
}

/** Channel mask that also counts the sea, which the river mask leaves out. */
function waterMask(ground: Ground, x: number, z: number): number {
  return ground.sample(x, z) < 0 ? 255 : ground.channelAt(x, z);
}

function nearestBank(ground: Ground, net: Net, nodes: number[]): number {
  for (let d = 3; d <= BANK_SEARCH_M; d += 3) {
    let highest = -Infinity;
    for (const node of nodes) {
      for (let k = 0; k < 12; k++) {
        const x = net.x[node] + Math.cos((k * Math.PI) / 6) * d;
        const z = net.z[node] + Math.sin((k * Math.PI) / 6) * d;
        if (waterMask(ground, x, z) < 1) highest = Math.max(highest, ground.sample(x, z));
      }
    }
    if (highest > -Infinity) return highest;
  }
  return ADRIFT_M;
}

/** Heights of the inner nodes of a deck: straight from bank to bank, and where decks meet, evenly between them. */
function spanBetween(net: Net, inner: number[], banks: Map<number, number>): Map<number, number> {
  const row = new Map(inner.map((node, i) => [node, i]));
  const n = inner.length;
  const a = new Float64Array(n * n);
  const b = new Float64Array(n);
  inner.forEach((node, i) => {
    for (const [other, distance] of net.links[node]) {
      const j = row.get(other);
      a[i * n + i] += 1 / distance;
      if (j !== undefined) a[i * n + j] -= 1 / distance;
      else b[i] += banks.get(other)! / distance;
    }
  });
  for (let i = 0; i < n; i++) {
    for (let k = i + 1; k < n; k++) {
      const f = a[k * n + i] / a[i * n + i];
      if (f === 0) continue;
      for (let j = i; j < n; j++) a[k * n + j] -= f * a[i * n + j];
      b[k] -= f * b[i];
    }
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let j = i + 1; j < n; j++) b[i] -= a[i * n + j] * b[j];
    b[i] /= a[i * n + i];
  }
  return new Map(inner.map((node, i) => [node, b[i]]));
}

/** Raise every height that lies further below its neighbour than the grade allows. Undefined when that would reach too far. */
function withRamps(net: Net, deck: Map<number, number>, heightOf: (node: number) => number, grade: number, reach: number): Map<number, number> | undefined {
  const out = new Map(deck);
  const away = new Map([...deck.keys()].map((node) => [node, 0]));
  const queue = [...deck.keys()];
  for (let i = 0; i < queue.length; i++) {
    const node = queue[i];
    for (const [other, distance] of net.links[node]) {
      const y = out.get(node)! - grade * distance;
      if (y <= (out.get(other) ?? heightOf(other)) + 0.01) continue;
      const far = deck.has(other) ? 0 : away.get(node)! + distance;
      if (far > reach) return undefined;
      out.set(other, y);
      away.set(other, far);
      queue.push(other);
    }
  }
  return out;
}

/** Unit vector halfway between the way a line arrives at its end and the way the next line leaves it. Undefined at junctions and sharp turns. */
function headingAtEnd(net: Net, own: number[], i: number): [number, number] | undefined {
  const [node, inner] = [own[i], own[i === 0 ? 1 : i - 1]];
  const others = net.links[node].filter(([other]) => other !== inner);
  if (others.length !== 1 || net.links[node].length !== 2) return undefined;
  const unit = (from: number, to: number): [number, number] => {
    const length = Math.hypot(net.x[to] - net.x[from], net.z[to] - net.z[from]) || 1;
    return [(net.x[to] - net.x[from]) / length, (net.z[to] - net.z[from]) / length];
  };
  const [inX, inZ] = unit(inner, node);
  const [outX, outZ] = unit(node, others[0][0]);
  const size = Math.hypot(inX + outX, inZ + outZ);
  if (size < 1.6) return undefined;
  const turn = i === 0 ? -1 : 1;
  return [((inX + outX) / size) * turn, ((inZ + outZ) / size) * turn];
}

function workOut(lines: RoadLine[], ground: Ground): RoadHeights[] {
  const net = buildNet(lines);
  const bed = ground.city?.header.bedMask ?? 255;
  const count = net.x.length;
  const mask = Float32Array.from({ length: count }, (_, i) => waterMask(ground, net.x[i], net.z[i]));
  const heights = new Map<number, number>();

  const deck = new Uint8Array(count);
  const queue: number[] = [];
  const reached = new Float32Array(count);
  for (let i = 0; i < count; i++) if (mask[i] >= bed || net.mapped.has(i)) queue.push(i);
  for (const i of queue) deck[i] = 1;
  // Reach from the water's edge up to the top of each bank, but not along a bank the road follows.
  for (let i = 0; i < queue.length; i++) {
    for (const [other, distance] of net.links[queue[i]]) {
      const far = reached[queue[i]] + distance;
      if (deck[other] || mask[other] < 1 || far >= BANK_REACH_M) continue;
      deck[other] = 1;
      reached[other] = far;
      queue.push(other);
    }
  }

  // A deck lies high enough for the banks on both sides of it.
  const clear = new Map<number, number>();
  net.nodes.forEach((own, id) => {
    if (!own.some((node) => deck[node])) return;
    const sections = crossSections(lines[id]);
    own.forEach((node, i) => {
      if (!deck[node] && !deck[own[i - 1]] && !deck[own[i + 1]]) return;
      const { x, z, nx, nz, w } = sections[i];
      const edge = Math.max(ground.sample(x + nx * w, z + nz * w), ground.sample(x - nx * w, z - nz * w));
      clear.set(node, Math.max(clear.get(node) ?? ground.sample(x, z), edge - MAX_CROSS_SLOPE * w));
    });
  });

  const heightOf = (node: number) => heights.get(node) ?? clear.get(node) ?? ground.sample(net.x[node], net.z[node]);
  const seen = new Uint8Array(count);
  for (let first = 0; first < count; first++) {
    if (!deck[first] || seen[first]) continue;
    const inner = [first];
    const banks = new Map<number, number>();
    seen[first] = 1;
    for (let i = 0; i < inner.length; i++) {
      for (const [other] of net.links[inner[i]]) {
        if (!deck[other]) banks.set(other, heightOf(other));
        else if (!seen[other]) {
          seen[other] = 1;
          inner.push(other);
        }
      }
    }
    const spans = banks.size ? spanBetween(net, inner, banks) : new Map(inner.map((node) => [node, nearestBank(ground, net, inner)]));
    for (const [node, y] of spans) spans.set(node, Math.max(y, heightOf(node)));
    const flat = new Map([...banks, ...spans]);
    let ramped: Map<number, number> | undefined;
    for (const grade of RAMP_GRADES) if ((ramped = withRamps(net, flat, heightOf, grade, RAMP_REACH_M))) break;
    for (const [node, y] of ramped ?? flat) heights.set(node, y);
  }

  return net.nodes.map((own) => {
    const out = new Map<number, FixedHeight>();
    own.forEach((node, i) => {
      if (!heights.has(node) && !net.shared.has(node)) return;
      const bridge = deck[node] === 1 || (i > 0 && deck[own[i - 1]] === 1) || (i + 1 < own.length && deck[own[i + 1]] === 1);
      const level = net.shared.has(node) || net.shared.has(own[i - 1]) || net.shared.has(own[i + 1]);
      const heading = bridge && (i === 0 || i === own.length - 1) ? headingAtEnd(net, own, i) : undefined;
      out.set(i, { y: heightOf(node), bridge, level: level && heights.has(node), heading });
    });
    return out;
  });
}

const known = new WeakMap<RoadLine[], { ground: Ground; heights: RoadHeights[] }>();

/** The fixed heights of every road, worked out once per network, since the roads and what stands on them must agree. */
export function findRoadHeights(lines: RoadLine[], ground: Ground): RoadHeights[] {
  const found = known.get(lines);
  if (found?.ground === ground) return found.heights;
  const heights = workOut(lines, ground);
  known.set(lines, { ground, heights });
  return heights;
}
