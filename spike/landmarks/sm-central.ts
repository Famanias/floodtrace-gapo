import * as THREE from 'three';
import { glassWall, wallBox, wallPoint } from './facades';
import { circle, FOUNDATION_M, hash, insetRing, rect, type ModelBuilder, type Point, type Surface, type Vec } from './kit';
import { HEIGHTS, OSM, type LandmarkModel } from './model';
import { car, jeepney, palm } from './props';

const NEUTRALS = ['#f0ede5', '#f0ede5', '#e2ddd1', '#c9c2b4', '#a8a297', '#857a6c', '#5b5854'];
const DARKS = ['#66625c', '#7b746a', '#99917f', '#c4bca9', '#54514d'];
const BACKING = '#46443f';
const TRIM = '#f4f2ec';
const BRONZE = '#5a4a3b';
const BLUE = '#1c55c9';
const WARM = '#ffe2b0';
const GREENS = ['#436a2c', '#4f7733', '#3d6229', '#5b8339', '#4a7031'];
const TILES = ['#d9cdb4', '#b9694a', '#e9e3d4', '#58606a', '#c79a56', '#4f7d7c'];

/** Heights of the slab over the arcade, of the ceiling over the restaurant row, and of the roofs. */
const ARCADE = 6.2;
const TERRACE = 11;
const DECK = 19.2;
const NORTH = 26;
const MIDDLE = 28.8;
const SOUTH = 25.4;
const WING = 28.2;
/** Depth of the arcades. They lie inside the footprint, because the streets run right beside it. */
const RECESS = 3.6;

const pick = <T>(list: readonly T[], value: number): T => list[Math.floor(value * list.length) % list.length]!;
const distance = (a: Point, b: Point): number => Math.hypot(b[0] - a[0], b[1] - a[1]);
const mix = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const along = (a: Point, b: Point, metres: number): Point => mix(a, b, metres / distance(a, b));
/** Outward direction of the wall from a to b. */
const outward = (a: Point, b: Point): Point => [(b[1] - a[1]) / distance(a, b), -(b[0] - a[0]) / distance(a, b)];

/** Move each edge of a ring inwards by its own distance. Edge i runs from corner i to the next one. */
function insetEdges(ring: readonly Point[], by: (edge: number) => number): Point[] {
  return ring.map((p, i): Point => {
    const last = (i + ring.length - 1) % ring.length;
    const [m, n] = [outward(ring[last]!, p), outward(p, ring[(i + 1) % ring.length]!)];
    const [d, e] = [by(last), by(i)];
    const cross = m[0] * n[1] - m[1] * n[0];
    if (Math.abs(cross) < 0.05) return [p[0] - n[0] * e, p[1] - n[1] * e];
    return [p[0] + (-d * n[1] + e * m[1]) / cross, p[1] + (d * n[0] - e * m[0]) / cross];
  });
}

function contains(ring: readonly Point[], [u, v]: Point): boolean {
  let odd = false;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    if (a[1] > v !== b[1] > v && u < ((b[0] - a[0]) * (v - a[1])) / (b[1] - a[1]) + a[0]) odd = !odd;
  });
  return odd;
}

/** Part of the building between two heights, with a roof behind a parapet and a pale coping. */
function volume(m: ModelBuilder, ring: readonly Point[], y0: number, y1: number, wall: string, roof: string): void {
  const inner = insetRing(ring, 0.5);
  const lip = insetRing(ring, -0.7);
  const back = [...inner].reverse();
  m.loft('wall', wall, ring, y0, ring, y1);
  m.cap('wall', '#cbc7bd', ring, y0, false);
  m.cap('deck', roof, inner, y1 - 1.1);
  m.loft('wall', '#d8d5cc', back, y1 - 1.1, back, y1);
  m.loft('panel', TRIM, lip, y1 - 0.45, lip, y1 + 0.1);
  ring.forEach((a, i) => {
    const n = (i + 1) % ring.length;
    m.quad('panel', TRIM, [...lip[i]!, y1 + 0.1], [...lip[n]!, y1 + 0.1], [...inner[n]!, y1 + 0.1], [...inner[i]!, y1 + 0.1]);
    m.quad('panel', '#b9b5ab', [...a, y1 - 0.45], [...ring[n]!, y1 - 0.45], [...lip[n]!, y1 - 0.45], [...lip[i]!, y1 - 0.45]);
  });
}

/** Part of a wall that the cladding leaves free, in metres along it and in rows from the bottom. */
interface Gap { from: number; to: number; low: number; high: number }

/** Modular cladding: boxes of different widths and depths with dark joints between them, paler towards the top, and a few windows. */
function cladding(m: ModelBuilder, a: Point, b: Point, y0: number, y1: number, colors: readonly string[] = NEUTRALS, gaps: readonly Gap[] = [], row = 3.1): void {
  const at = wallPoint(a, b);
  const length = distance(a, b);
  const rows = Math.max(1, Math.round((y1 - y0) / row));
  for (let k = 0; k < rows; k += 1) {
    const [low, high] = [y0 + ((y1 - y0) * k) / rows + 0.07, y0 + ((y1 - y0) * (k + 1)) / rows - 0.07];
    const cuts = gaps.filter((gap) => k >= gap.low && k < gap.high).sort((p, q) => p.from - q.from);
    let s = 0;
    for (const end of [...cuts, { from: length, to: length }]) {
      for (let i = 0; s < end.from - 0.4; i += 1) {
        const dice = hash(a[0] + k * 7.3 + i * 1.9, b[1] + s * 0.37);
        let width = pick([2.1, 3.2, 4.2, 4.2, 6.4], dice) * (m.detailed ? 1 : 3);
        if (end.from - s - width < 1.8) width = end.from - s;
        const tone = hash(b[0] + i * 3.7 + k, a[1] + k * 2.9 + s);
        const depth = 0.16 + 0.75 * hash(i + b[0], k * 1.7 + a[1]);
        const [l, r] = [s + 0.07, s + width - 0.07];
        if (m.detailed && tone > 0.83 && width < 5) {
          // Window with a hood and a sill.
          m.glass('litGlass', '#2b4450', at(l, low, 0.14), at(r, low, 0.14), at(r, high, 0.14), at(l, high, 0.14));
          wallBox(m, a, b, l, r, high - 0.12, high, 0.95, BRONZE, 'panel');
          wallBox(m, a, b, l, r, low, low + 0.12, 0.45, BRONZE, 'panel');
        } else {
          wallBox(m, a, b, l, r, low, high, depth, colors[Math.floor(THREE.MathUtils.clamp(0.82 * (1 - k / rows) + 0.75 * (tone - 0.43), 0, 0.99) * colors.length)]!, 'panel');
        }
        s += width;
      }
      s = end.to;
    }
  }
}

/** Climbing plants on a frame: an uneven sheet of leaves in several greens. */
function greenWall(m: ModelBuilder, a: Point, b: Point, s0: number, s1: number, y0: number, y1: number): void {
  const at = wallPoint(a, b);
  const cell = m.detailed ? 1.2 : 3.2;
  const [columns, rows] = [Math.max(2, Math.round((s1 - s0) / cell)), Math.max(2, Math.round((y1 - y0) / cell))];
  wallBox(m, a, b, s0, s1, y0, y1, 0.3, '#2f4a24', 'grass');
  const point = (i: number, k: number): Vec => {
    const edge = i === 0 || k === 0 || i === columns || k === rows;
    const [du, dy] = edge ? [0, 0] : [hash(i * 3.3, k + s0) - 0.5, hash(k * 4.1, i + s1) - 0.5];
    return at(s0 + ((s1 - s0) * (i + du * 0.9)) / columns, y0 + ((y1 - y0) * (k + dy * 0.9)) / rows, edge ? 0.34 : 0.42 + 0.42 * hash(i * 1.7 + s0, k * 2.3 + a[1]));
  };
  for (const y of [y0 + 1, (y0 + y1) / 2 + 2]) m.light(...(at((s0 + s1) / 2, 0, 3).slice(0, 2) as Point), y, 11, 0.75);
  for (let i = 0; i < columns; i += 1) {
    for (let k = 0; k < rows; k += 1) {
      // Swathes of one plant run across the wall in slow curves.
      const swathe = 0.5 + 0.5 * Math.sin(i * 0.55 + Math.sin(k * 0.6) * 1.5 + a[0]) * 0.8 + 0.12 * hash(i, k);
      m.quad('leaf', pick(GREENS, swathe * 0.95), point(i, k), point(i + 1, k), point(i + 1, k + 1), point(i, k + 1));
    }
  }
}

/** Dense low planting along a line. Without y it stands on the ground. */
function shrubs(m: ModelBuilder, a: Point, b: Point, width: number, height: number, y?: number): void {
  const count = Math.max(1, Math.round(distance(a, b) / (m.detailed ? 1.4 : 4.5)));
  const n = outward(a, b);
  const at = (i: number, [side, up]: readonly [number, number]): Vec => {
    const p = mix(a, b, i / count);
    const end = i === 0 || i === count ? 0.6 : 1;
    const swell = 0.75 + 0.5 * hash(p[0] * 1.3 + side * 5, p[1] * 1.1 + up);
    return [p[0] + n[0] * side * width * swell, p[1] + n[1] * side * width * swell, (y ?? m.ground(...p)) + up * height * swell * end];
  };
  const section = [[0.42, 0], [0.55, 0.62], [0, 1], [-0.55, 0.62], [-0.42, 0]] as const;
  for (let i = 0; i < count; i += 1) {
    for (let k = 0; k < 4; k += 1) {
      const [p, q] = [section[k]!, section[k + 1]!];
      m.quad('leaf', pick(GREENS, hash(i + a[0], k * 0.3 + b[1])), at(i, p), at(i + 1, p), at(i + 1, q), at(i, q));
    }
  }
}

/** Long planter box with shrubs along the wall a to b, out metres in front of it. */
function planter(m: ModelBuilder, a: Point, b: Point, s0: number, s1: number, out: number, y?: number, height = 0.7): void {
  const at = wallPoint(a, b);
  const point = (s: number, o: number): Point => at(s, 0, o).slice(0, 2) as Point;
  const base = y ?? Math.min(m.ground(...point(s0, out)), m.ground(...point(s1, out)));
  const top = y ?? Math.max(m.ground(...point(s0, out)), m.ground(...point(s1, out)));
  const ring = [point(s0, out + 0.6), point(s1, out + 0.6), point(s1, out - 0.6), point(s0, out - 0.6)];
  m.block(ring, base - (y === undefined ? 0.4 : 0), top + height, '#dcd7cb', '#4a3f30', 'concrete');
  shrubs(m, point(s0 + 0.2, out), point(s1 - 0.2, out), 1.05, 0.95, top + height);
}

/** Letters S and M as solid signs, 1 high. */
const LETTER_M: Point[] = [[0, 0], [0.21, 0], [0.21, 0.6], [0.4, 0.14], [0.54, 0.14], [0.73, 0.6], [0.73, 0], [0.94, 0], [0.94, 1], [0.7, 1], [0.47, 0.44], [0.24, 1], [0, 1]];
const LETTER_S: Point[] = (() => {
  // The stroke follows two arcs; its two sides make the outline.
  const sides: [Point[], Point[]] = [[], []];
  const stroke = (cy: number, from: number, to: number, turn: number) => {
    for (let i = 0; i <= 9; i += 1) {
      const angle = ((from + ((to - from) * i) / 9) * Math.PI) / 180;
      for (const s of [0, 1] as const) {
        const grow = 1 + (s ? turn : -turn) * 0.36;
        sides[s].push([0.36 + Math.cos(angle) * 0.26 * grow, cy + Math.sin(angle) * 0.225 * grow]);
      }
    }
  };
  stroke(0.7, 15, 262, 1);
  stroke(0.3, 82, -165, -1);
  return [...sides[0], ...[...sides[1]].reverse()];
})();

/** The big blue SM. Its feet are at y, its middle at s along the wall. */
function bigSm(m: ModelBuilder, a: Point, b: Point, s: number, y: number, height: number, out: number): void {
  const at = wallPoint(a, b);
  for (const [letter, shift] of [[LETTER_S, -0.88], [LETTER_M, -0.06]] as const) {
    const point = ([x, h]: Point, o: number): Vec => at(s + (x + shift) * height, y + h * height, o);
    const flat = letter.map(([x, h]) => new THREE.Vector2(x, h));
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(flat, []) as Array<[number, number, number]>) {
      const [p, q, r] = [letter[i]!, letter[j]!, letter[k]!];
      const ccw = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]) > 0;
      m.tri('lamp', BLUE, point(p, out), point(ccw ? q : r, out), point(ccw ? r : q, out));
    }
    const area = letter.reduce((sum, p, i) => sum + p[0] * letter[(i + 1) % letter.length]![1] - letter[(i + 1) % letter.length]![0] * p[1], 0);
    letter.forEach((p, i) => {
      const q = letter[(i + 1) % letter.length]!;
      const [c, d] = area > 0 ? [p, q] : [q, p];
      m.quad('paint', '#143d92', point(c, out), point(c, out - 0.45), point(d, out - 0.45), point(d, out));
    });
  }
}

function lettering(m: ModelBuilder, text: string, a: Point, b: Point, s: number, y: number, height: number, out: number, color = BLUE, surface: Surface = 'lamp'): void {
  const [u, v] = wallPoint(a, b)(s, 0, out);
  m.sign(text, u, v, y, height, outward(a, b), color, surface);
}

const SHOPS = ['CAFE', 'BAKERY', 'SHOES', 'BOOKS', 'NOODLES', 'PHARMACY', 'GRILL', 'TOYS', 'OPTICAL', 'TEA'];
const SHOP_COLORS = ['#2d4a44', '#7c2f27', '#24303c', '#8a6a35', '#3e3a37', '#5f6f3a'];

/** Shaded arcade: columns on the street line and shop fronts on the wall behind them. */
function arcade(m: ModelBuilder, a: Point, b: Point, backA: Point, backB: Point, names: boolean, bay = 8.4): void {
  const at = wallPoint(a, b);
  const length = distance(a, b);
  const count = Math.max(1, Math.round(length / bay));
  for (let i = 0; i <= count; i += 1) {
    const [u, v] = at(Math.min(length - 0.7, Math.max(0.7, (i * length) / count)), 0, -0.55);
    m.box(u, v, -FOUNDATION_M, 0.8, 0.8, ARCADE + FOUNDATION_M - 0.4, '#d8d2c5', 'concrete');
    if (m.detailed) m.box(u, v, -FOUNDATION_M, 1.05, 1.05, FOUNDATION_M + 1 + m.ground(u, v), '#4c4742', 'granite');
  }
  const deep = distance(backA, backB);
  const shops = Math.max(1, Math.round(deep / bay));
  const wide = deep / shops;
  const back = wallPoint(backA, backB);
  for (let i = 0; i < shops; i += 1) {
    const [s0, s1] = [i * wide + 0.45, (i + 1) * wide - 0.45];
    const [u, v] = back((s0 + s1) / 2, 0, 1.4);
    const floor = Math.min(3.6, m.ground(u, v) + 0.15);
    m.glass('litGlass', '#3a4c52', back(s0, floor, 0.12), back(s1, floor, 0.12), back(s1, 4.1, 0.12), back(s0, 4.1, 0.12));
    const color = pick(SHOP_COLORS, hash(i * 1.3 + a[0], b[1]));
    wallBox(m, backA, backB, s0 - 0.2, s1 + 0.2, 4.1, 5.2, 0.4, color, 'paint');
    if (i % 2 === 0) m.light(u, v, 4.4, 10, 0.9);
    if (!m.detailed) continue;
    if (names) lettering(m, SHOPS[Math.floor(hash(i + a[1], b[0]) * 97 + i) % SHOPS.length]!, backA, backB, (s0 + s1) / 2, 4.35, 0.6, 0.42, '#ffe9c4');
    else m.quad('lamp', WARM, back(s0 + 1, 4.5, 0.43), back(s1 - 1, 4.5, 0.43), back(s1 - 1, 4.75, 0.43), back(s0 + 1, 4.75, 0.43));
    m.quad('lamp', WARM, back(s1 - 1.5, 5.66, 1.9), back(s0 + 1.5, 5.66, 1.9), back(s0 + 1.5, 5.66, 1.6), back(s1 - 1.5, 5.66, 1.6));
  }
}

/** Mosaic pavement: tiles in waves of color that follow the ground in front of a wall. */
function mosaic(m: ModelBuilder, a: Point, b: Point, s0: number, s1: number, from: number, to: number, size = 1.45): void {
  const at = wallPoint(a, b);
  const cell = m.detailed ? size : size * 3;
  const [columns, rows] = [Math.max(1, Math.round((s1 - s0) / cell)), Math.max(1, Math.round((to - from) / cell))];
  const point = (i: number, k: number): Vec => {
    const [u, v] = at(s0 + ((s1 - s0) * i) / columns, 0, from + ((to - from) * k) / rows);
    return [u, v, m.ground(u, v) + 0.16];
  };
  for (let i = 0; i < columns; i += 1) {
    for (let k = 0; k < rows; k += 1) {
      const band = Math.floor(k * (cell / 1.4) + 2.2 + 2 * Math.sin((i * cell) / 4.4)) % 5;
      const color = band === 0 ? TILES[1]! : band === 2 ? TILES[3]! : TILES[(i + k) % 2 ? 0 : 2]!;
      m.quad('pave', color, point(i, k + 1), point(i + 1, k + 1), point(i + 1, k), point(i, k));
    }
  }
}

/** Glass vault over the hall below, along a curve of points. */
function skylight(m: ModelBuilder, path: readonly Point[], half: number, y: number, curb: number, crown: number): void {
  const steps = m.detailed ? 6 : 4;
  const side = path.map((p, i): Point => outward(path[Math.max(0, i - 1)]!, path[Math.min(path.length - 1, i + 1)]!));
  const at = (i: number, k: number): Vec => {
    const angle = (k / steps) * Math.PI;
    const [p, n] = [path[i]!, side[i]!];
    return [p[0] + n[0] * Math.cos(angle) * half, p[1] + n[1] * Math.cos(angle) * half, curb + Math.sin(angle) * (crown - curb)];
  };
  const foot = (i: number, s: number, h: number): Vec => [path[i]![0] + side[i]![0] * s * (half + 0.25), path[i]![1] + side[i]![1] * s * (half + 0.25), h];
  for (let i = 0; i < path.length - 1; i += 1) {
    m.quad('panel', '#e7e4dc', foot(i, 1, y), foot(i + 1, 1, y), foot(i + 1, 1, curb), foot(i, 1, curb));
    m.quad('panel', '#e7e4dc', foot(i + 1, -1, y), foot(i, -1, y), foot(i, -1, curb), foot(i + 1, -1, curb));
    for (const s of [1, -1]) {
      const [p, q] = s > 0 ? [i, i + 1] : [i + 1, i];
      m.quad('panel', TRIM, foot(p, s, curb), foot(q, s, curb), at(q, s > 0 ? 0 : steps), at(p, s > 0 ? 0 : steps));
    }
    for (let k = 0; k < steps; k += 1) m.glass('glass', '#41616e', at(i, k), at(i + 1, k), at(i + 1, k + 1), at(i, k + 1));
    // The ribs carry lines of light, so the curve of the hall shows at night too.
    if (m.detailed || i % 2) for (let k = 0; k < steps; k += 1) m.bar('lamp', '#f3efe4', at(i, k), at(i, k + 1), 0.13, 0.13, 3);
  }
  for (const [i, turn] of [[0, 1], [path.length - 1, -1]] as const) {
    for (let k = 0; k < steps; k += 1) {
      const middle: Vec = [...path[i]!, y];
      const [p, q] = turn > 0 ? [k, k + 1] : [k + 1, k];
      m.tri('panel', '#d9d6cd', middle, at(i, p), at(i, q));
    }
    m.quad('panel', '#d9d6cd', foot(i, -turn, y), foot(i, turn, y), foot(i, turn, curb), foot(i, -turn, curb));
  }
}

function fan(m: ModelBuilder, u: number, v: number, y: number, radius: number): void {
  const sides = m.detailed ? 10 : 6;
  m.cap('paint', '#23282b', circle(radius, sides, u, v), y + 0.04);
  if (!m.detailed) return;
  m.box(u, v, y + 0.05, radius * 1.8, 0.16, 0.08, '#aab0b2', 'paint');
  m.box(u, v, y + 0.05, 0.16, radius * 1.8, 0.08, '#aab0b2', 'paint');
}

/** Louvred screen with roof plant behind it: chillers, cooling towers, ducts and pipes. */
function plantYard(m: ModelBuilder, u: number, v: number, angleDeg: number, length: number, width: number, y: number, towers: number): void {
  m.within(u, v, y, angleDeg, () => {
    const ring = rect(-length / 2, length / 2, -width / 2, width / 2);
    m.cap('concrete', '#a9a69d', insetRing(ring, -0.8), 0.06);
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % 4]!;
      const span = distance(a, b);
      // One corner stays open as the way in.
      const end = i === 3 ? span - 2.4 : span;
      const at = wallPoint(a, b);
      for (let k = 0; k < (m.detailed ? 5 : 2); k += 1) {
        const [low, high] = m.detailed ? [0.35 + k * 0.5, 0.75 + k * 0.5] : [0.35 + k * 1.3, 1.45 + k * 1.3];
        m.quad('panel', '#b7ab98', at(0, low, 0.12), at(end, low, 0.12), at(end, high, 0), at(0, high, 0));
        m.quad('panel', '#8f8677', at(end, low, 0.1), at(0, low, 0.1), at(0, high, -0.02), at(end, high, -0.02));
      }
      if (m.detailed) for (let s = 0; s <= end + 0.1; s += end / Math.round(end / 4)) m.box(...(at(s, 0, -0.1).slice(0, 2) as Point), 0, 0.14, 0.14, 2.9, '#6d675d', 'paint');
    });
    const room = length - 3;
    for (let i = 0; i < towers; i += 1) {
      const x = -room / 2 + 2 + i * 4.3;
      const z = width / 2 - 3;
      m.box(x, z, 0.4, 3.5, 3.5, 2.5, '#d5d9d8', 'panel');
      m.box(x, z, 0.9, 3.56, 3.56, 0.9, '#4b5355', 'sheet');
      m.turned('panel', '#c3c8c8', [[1.5, 2.9], [1.25, 3.3], [1.35, 3.9]], m.detailed ? 14 : 8, x, z);
      fan(m, x, z, 3.72, 1.3);
    }
    const count = Math.floor((room - towers * 4.3) / 7.2);
    for (let i = 0; i < count; i += 1) {
      const x = room / 2 - 3.2 - i * 7.2;
      for (const z of width > 9 ? [width / 2 - 2.6, -width / 2 + 2.6] : [0]) {
        m.box(x, z, 0.3, 6.2, 2.2, 1.9, '#d3d6d4', 'panel');
        m.box(x, z, 0.06, 5.8, 1.9, 0.26, '#4a4e50', 'paint');
        m.box(x, z, 0.75, 5.7, 2.28, 0.85, '#7d8587', 'sheet');
        for (let n = -1; n <= 1; n += 1) fan(m, x + n * 1.95, z, 2.2, 0.82);
      }
    }
    if (!m.detailed) return;
    for (const [z, r] of [[0.45, 0.16], [0, 0.16], [-0.5, 0.11]] as const) m.bar('paint', z ? '#5f7f8f' : '#a4533c', [-room / 2, z, 0.6], [room / 2, z, 0.6], r, r, 6);
  });
}

/** Silver duct through the corners given, on short legs. */
function duct(m: ModelBuilder, line: readonly Point[], y: number, size = 0.9): void {
  for (let i = 0; i < line.length - 1; i += 1) {
    const [a, b] = [line[i]!, line[i + 1]!];
    const [u0, u1] = [Math.min(a[0], b[0]) - size / 2, Math.max(a[0], b[0]) + size / 2];
    const [v0, v1] = [Math.min(a[1], b[1]) - size / 2, Math.max(a[1], b[1]) + size / 2];
    m.block(rect(u0, u1, v0, v1), y + 0.4, y + 0.4 + size * 0.8 + i * 0.02, '#c6cbcc', '#c6cbcc', 'panel');
    if (m.detailed) m.box(...a, y, 0.3, 0.3, 0.42, '#5a5f61', 'paint');
  }
}

/** Caged ladder up the wall a to b, at s metres along it. */
function ladder(m: ModelBuilder, a: Point, b: Point, s: number, y0: number, y1: number): void {
  if (!m.detailed) return;
  const at = wallPoint(a, b);
  for (const side of [-0.28, 0.28]) m.bar('paint', '#d8b23c', at(s + side, y0, 0.95), at(s + side, y1 + 1, 0.95), 0.045, 0.045, 4);
  for (let y = y0 + 0.4; y < y1; y += 0.45) m.bar('paint', '#d8b23c', at(s - 0.28, y, 0.95), at(s + 0.28, y, 0.95), 0.025, 0.025, 3);
}

/** Small stair or lift house on a roof, with a door and an air grille. */
function roofHouse(m: ModelBuilder, u: number, v: number, y: number, du: number, dv: number, height: number): void {
  m.box(u, v, y, du, dv, height, '#dcd8cd', 'panel');
  m.box(u, v, y + height, du + 0.7, dv + 0.7, 0.22, TRIM, 'panel');
  m.pane(u + du / 2, v, y + 0.1, 1.2, 2.1, [1, 0], false, 'paint', '#6b4a35');
  m.pane(u, v + dv / 2, y + height * 0.45, du * 0.5, 0.9, [0, 1], false, 'sheet', '#5c6264');
}

/** Street mast with two arms. */
function mast(m: ModelBuilder, u: number, v: number, y: number, angleDeg: number): void {
  m.light(u, v, y + 5.6, 13, 0.9);
  m.within(u, v, y, angleDeg, () => {
    m.box(0, 0, 0, 0.6, 0.6, 0.7, '#e3c04a', 'concrete');
    m.bar('paint', '#6d7376', [0, 0, 0.6], [0, 0, 6], 0.09, 0.06, m.detailed ? 6 : 3);
    m.box(0, 0, 5.95, 2.8, 0.12, 0.1, '#6d7376', 'paint');
    for (const s of [-1.3, 1.3]) m.box(s, 0, 5.8, 0.8, 0.3, 0.14, '#fff0cf', 'lamp');
  });
}

/** Open car park: floor slabs, parapets, cars behind them, and a roof level with marked bays around a ramp. */
function carPark(m: ModelBuilder, ring: Point[], fronts: Array<[Point, Point]>): void {
  const floors = [4.8, 9.6, 14.4];
  const [q, foot, wingBack, gate, p] = ring as [Point, Point, Point, Point, Point];
  // The dark middle, behind the outer row of cars.
  const core = insetEdges(ring, (i) => (i === 0 || i === 3 ? 9 : 0.2));
  m.loft('concrete', '#77746c', core, -FOUNDATION_M, core, DECK - 0.6);
  for (const y of floors) m.block(ring, y - 0.45, y, '#d9d5ca', '#8f8c84', 'concrete');
  const hole = { u0: 27, u1: 34, v0: -34, v1: -8 };
  m.cap('concrete', '#b1aea5', ring, DECK - 0.5, false);
  // Roof level: four pieces around the opening of the ramp.
  const pit = rect(hole.u0, hole.u1, hole.v0, hole.v1);
  const top: Point[][] = [
    [q, [hole.u0, q[1] + (hole.u0 - q[0]) * ((foot[1] - q[1]) / (foot[0] - q[0]))], [hole.u0, 12], [20, 12], [20, 5], [18, 5]],
    [[hole.u0, q[1] + (hole.u0 - q[0]) * ((foot[1] - q[1]) / (foot[0] - q[0]))], [hole.u1, q[1] + (hole.u1 - q[0]) * ((foot[1] - q[1]) / (foot[0] - q[0]))], [hole.u1, hole.v0], [hole.u0, hole.v0]],
    [[hole.u0, hole.v1], [hole.u1, hole.v1], [hole.u1, 12], [hole.u0, 12]],
    [[hole.u1, q[1] + (hole.u1 - q[0]) * ((foot[1] - q[1]) / (foot[0] - q[0]))], foot, wingBack, gate, p, [hole.u1, 12]],
  ];
  for (const piece of top) m.cap('asphalt', '#8d8b86', piece, DECK);
  m.quad('concrete', '#a5a198', [hole.u0, hole.v0, 14.4], [hole.u1, hole.v0, 14.4], [hole.u1, hole.v1, DECK], [hole.u0, hole.v1, DECK]);
  m.loft('concrete', '#8d8981', [...pit].reverse(), 14.4, [...pit].reverse(), DECK);
  for (const [a, b] of [[pit[3]!, pit[0]!], [pit[0]!, pit[1]!], [pit[1]!, pit[2]!]] as Array<[Point, Point]>) {
    wallBox(m, a, b, -0.2, distance(a, b) + 0.2, DECK, DECK + 1.1, 0.22, '#e8e4d9', 'concrete');
    m.quad('concrete', '#d4d0c5', [...b, DECK], [...a, DECK], [...a, DECK + 1.1], [...b, DECK + 1.1]);
  }
  for (const s of [0, 1, 2]) {
    // Arrows on the ramp point down.
    const v = hole.v1 - 5 - s * 7;
    const y = 14.4 + ((v - hole.v0) / (hole.v1 - hole.v0)) * (DECK - 14.4) + 0.08;
    m.quad('paint', '#f0ce45', [30.2, v, y + 0.25], [30.2, v - 2, y - 0.12], [30.8, v - 2, y - 0.12], [30.8, v, y + 0.25]);
  }

  fronts.forEach(([a, b], front) => {
    const length = distance(a, b);
    const at = wallPoint(a, b);
    const bays = Math.round(length / 8.4);
    const angle = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
    for (let i = 0; i <= bays; i += 1) {
      const [u, v] = at(Math.min(length - 0.6, Math.max(0.6, (i * length) / bays)), 0, -0.9);
      m.box(u, v, -FOUNDATION_M, 0.75, 0.75, DECK + 3.5, '#cdc8bc', 'concrete');
    }
    for (const y of [...floors, DECK]) {
      wallBox(m, a, b, 0, length, y - 0.6, y + 1.05, 0.28, y === DECK ? TRIM : '#e6e2d7', 'concrete');
      m.quad('concrete', '#c9c5ba', at(length, y, -0.15), at(0, y, -0.15), at(0, y + 1.05, -0.15), at(length, y + 1.05, -0.15));
      m.quad('concrete', '#e6e2d7', at(0, y + 1.05, 0), at(length, y + 1.05, 0), at(length, y + 1.05, -0.15), at(0, y + 1.05, -0.15));
      if (m.detailed) m.quad('lamp', '#f3f6ff', at(length - 2, y - 0.62, -4), at(2, y - 0.62, -4), at(2, y - 0.62, -3.8), at(length - 2, y - 0.62, -3.8));
    }
    for (let i = 0; i < bays; i += 1) {
      const s = ((i + 0.5) * length) / bays;
      m.light(...(at(s, 0, -3).slice(0, 2) as Point), 8 + (i % 2) * 4.8, 9, 0.7);
      for (const y of floors) {
        if (hash(i * 3.1 + front, y) > (m.detailed ? 0.42 : 0.2)) continue;
        const [u, v] = at(s + 1.6 * (hash(y, i) - 0.5), 0, -3.1);
        car(m, u, v, angle + 90, y);
      }
      // Screens of upright fins and hanging gardens in front of every other bay.
      const [l, r] = [(i * length) / bays + 0.4, ((i + 1) * length) / bays - 0.4];
      if (i % 3 === 1) greenWall(m, a, b, l, r, 5.6, DECK - 0.4);
      else if (i % 3 === 2) for (let n = 0; n < (m.detailed ? 9 : 4); n += 1) wallBox(m, a, b, l + (n * (r - l)) / (m.detailed ? 9 : 4), l + (n * (r - l)) / (m.detailed ? 9 : 4) + 0.22, 5.2, DECK + 0.4, 0.75, n % 3 ? '#cfc6b4' : BRONZE, 'panel');
      else if (m.detailed) for (const y of floors) shrubs(m, at(l + 0.5, 0, 0.35).slice(0, 2) as Point, at(r - 0.5, 0, 0.35).slice(0, 2) as Point, 0.7, 0.55, y + 0.95);
    }
  });

  // Marked bays, some of them taken.
  const zone = insetEdges(ring, () => 1.2);
  const free = (u: number, v: number) => contains(zone, [u, v]) && !(u > hole.u0 - 4 && u < hole.u1 + 4 && v > hole.v0 - 1 && v < hole.v1 + 5) && !(u > 41.5 && u < 49.5 && v > -29.5 && v < -20.5);
  let parked = 0;
  for (const v of [-72, -67, -55.5, -50.5, -39, -34, -22.5, -17.5, -6, -1]) {
    for (let u = 20; u < 78; u += 2.7) {
      const corners: Point[] = [[u, v], [u + 2.7, v], [u + 2.7, v + 4.8], [u, v + 4.8]];
      if (!corners.every(([x, z]) => free(x, z))) continue;
      m.cap('paint', '#e6e4dc', rect(u - 0.07, u + 0.07, v, v + 4.8), DECK + 0.05);
      if (parked < (m.detailed ? 28 : 10) && hash(u * 1.7, v) > 0.62) {
        parked += 1;
        car(m, u + 1.35, v + 2.4, hash(v, u) > 0.5 ? 90 : 270, DECK + 0.05);
      }
    }
  }
  for (const [u, v, turn] of [[24, -60, 0], [44, -60, 0], [24, -28.5, 0], [53, -28.5, 40], [44, -11.6, 0], [60, -11.6, 0]] as const) mast(m, u, v, DECK, turn);
  roofHouse(m, 45.5, -25, DECK, 6, 7, 3.6);
}

/** Glass hall on the rounded north corner, with a deep canopy and the big sign. */
function hall(m: ModelBuilder, curve: Point[], north: Point): void {
  const out = (d: number): Point[] => insetEdges([...curve, mix(curve[0]!, curve.at(-1)!, 0.5)], (i) => (i < curve.length - 1 ? -d : 0)).slice(0, curve.length).map((p, i, all) => (i === 0 || i === all.length - 1 ? [p[0], p[1]] : p));
  for (let i = 0; i < curve.length - 1; i += 1) glassWall(m, curve[i]!, curve[i + 1]!, ARCADE + 0.9, 21.4, 3.6, m.detailed ? 3.1 : 6, TRIM, '#3b5f6d');
  const crown = out(0.75);
  const center = mix(crown[0]!, crown.at(-1)!, 0.5);
  volume(m, [...crown, along(center, north, -6)], 21.4, MIDDLE, '#f3f1ea', '#c9c7bf');
  const lip = out(5.6);
  const rim = out(0);
  for (let i = 0; i < curve.length - 1; i += 1) {
    const [a, b, c, d] = [rim[i]!, rim[i + 1]!, lip[i + 1]!, lip[i]!];
    m.quad('panel', '#dfdbd0', [...d, 7.1], [...c, 7.1], [...b, 7.1], [...a, 7.1]);
    m.quad('panel', TRIM, [...a, 6.4], [...b, 6.4], [...c, 6.6], [...d, 6.6]);
    m.quad('panel', BRONZE, [...d, 6.6], [...c, 6.6], [...c, 7.35], [...d, 7.35]);
    m.quad('lamp', WARM, [...mix(d, a, -0.012), 6.72], [...mix(c, b, -0.012), 6.72], [...mix(c, b, -0.012), 6.86], [...mix(d, a, -0.012), 6.86]);
    // Lines of light in the soffit.
    m.quad('lamp', WARM, [...mix(a, d, 0.55), 6.44], [...mix(b, c, 0.55), 6.44], [...mix(b, c, 0.62), 6.44], [...mix(a, d, 0.62), 6.44]);
    if (i % 2 === 1) {
      const p = mix(d, a, 0.16);
      m.light(...mix(a, d, 0.5), 5.4, 12, 1);
      m.block(circle(0.45, m.detailed ? 12 : 6, ...p), -FOUNDATION_M, 6.6, '#e9e5da', '#e9e5da', 'granite');
      m.light(...mix(a, d, 0.3), 24, 12, 0.6);
    }
    // Ribbons that turn the crown into courses of panels.
    for (const y of [21.7, 27.8]) wallBox(m, crown[i]!, crown[i + 1]!, 0, distance(crown[i]!, crown[i + 1]!), y, y + 0.22, 0.16, y < 25 ? BLUE : BRONZE, 'paint');
  }
  const middle = Math.floor(crown.length / 2);
  const [a, b] = [crown[middle - 2]!, crown[middle + 2]!];
  const reach = wallPoint(a, b);
  const span = distance(a, b);
  const front = 1.7;
  bigSm(m, a, b, span / 2, 22.5, 4.8, front);
  for (const s of [-3.2, 0, 3.2]) for (const y of [24, 26.2]) m.bar('paint', '#8c9092', reach(span / 2 + s, y, 0.1), reach(span / 2 + s, y, front - 0.4), 0.07, 0.07, 4);
}

function build(m: ModelBuilder, outline: Point[]): void {
  const [gate, bend, step, notch, north, northWest, southWest, inner, south, tip, foot, wingEast, wingNorth] = outline as [Point, Point, Point, Point, Point, Point, Point, Point, Point, Point, Point, Point, Point];
  // The north corner is rounded, inside the real outline.
  const [hallA, hallB] = [along(north, notch, 17), along(north, northWest, 19)];
  const pieces = m.detailed ? 10 : 6;
  const curve = Array.from({ length: pieces + 1 }, (_, i): Point => {
    const t = i / pieces;
    return mix(mix(hallA, north, t), mix(north, hallB, t), t);
  });
  const split = hallA[0];
  const shoulder = mix(bend, gate, 0.39);
  const seam = mix(tip, foot, 0.4);
  const ledge = mix(northWest, southWest, 0.79);
  const ledgeEnd = mix(southWest, inner, 0.72);
  const ledgeBack: Point = [ledgeEnd[0], ledge[1]];

  // Shops behind the arcades, the slab over them, and the restaurant floor behind its terrace.
  const mall: Point[] = [shoulder, bend, step, notch, ...curve, northWest, southWest, inner, south, tip, seam, [18, 5], [20, 5], [20, 12]];
  const c = curve.length;
  const hidden = mall.length - 4;
  const ground = insetEdges(mall, (i) => (i >= hidden ? 0 : RECESS));
  const terraced = insetEdges([shoulder, bend, step, notch, hallA, [split, 40]], (i) => (i === 1 || i === 3 ? RECESS : 0));
  const upper = [...terraced.slice(0, 5), ...mall.slice(4)];
  m.loft('wall', '#8c867b', ground, -FOUNDATION_M, ground, ARCADE - 0.5);
  m.block(mall, ARCADE - 0.5, ARCADE, '#efece4', '#cfc9bc', 'panel');
  m.loft('wall', BACKING, upper, ARCADE, upper, TERRACE);
  mall.slice(0, hidden).forEach((a, i) => {
    const b = mall[i + 1]!;
    if (i >= 4 && i < 3 + c) {
      glassWall(m, ground[i]!, ground[i + 1]!, 0.1, ARCADE - 0.5, 2.8, m.detailed ? 3.4 : 8, BRONZE, '#4a656c');
      return;
    }
    wallBox(m, a, b, 0, distance(a, b), ARCADE - 0.75, ARCADE + 0.35, 0.35, TRIM, 'panel');
    const at = wallPoint(a, b);
    m.quad('lamp', WARM, at(0.3, ARCADE - 0.55, 0.38), at(distance(a, b) - 0.3, ARCADE - 0.55, 0.38), at(distance(a, b) - 0.3, ARCADE - 0.42, 0.38), at(0.3, ARCADE - 0.42, 0.38));
    arcade(m, a, b, ground[i]!, ground[i + 1]!, i < 8 + c);
  });

  // The three blocks of the mall, each with its own height.
  const northRing: Point[] = [ledgeEnd, inner, [split, inner[1]], ...curve, northWest, ledge, ledgeBack];
  const middleRing: Point[] = [[split, 5], [20, 5], [20, 12], shoulder, bend, step, notch, hallA];
  const southRing: Point[] = [inner, south, tip, seam, [18, 5], [split, 5], [split, inner[1]]];
  volume(m, northRing, TERRACE, NORTH, BACKING, '#aeaca3');
  volume(m, middleRing, TERRACE, MIDDLE, BACKING, '#cdcbc3');
  volume(m, southRing, TERRACE, SOUTH, BACKING, '#a3a199');
  volume(m, [ledge, southWest, ledgeEnd, ledgeBack], TERRACE, 17.8, BACKING, '#b89f80');

  // Long front to the park: restaurant row below, lettering on a calm white field above.
  const parkFront = distance(bend, step);
  const at = wallPoint(bend, step);
  cladding(m, bend, step, TERRACE, MIDDLE - 0.5, NEUTRALS, [{ from: 9, to: 53, low: 2, high: 5 }, { from: 57, to: parkFront, low: 0, high: 6 }, { from: 0, to: 5.5, low: 0, high: 6 }]);
  const third = (MIDDLE - 0.5 - TERRACE) / 6;
  // In pieces, so that the lights below reach enough corners.
  const [columns, courses] = m.detailed ? [11, 3] : [5, 1];
  for (let i = 0; i < columns; i += 1) for (let k = 0; k < courses; k += 1) wallBox(m, bend, step, 9.1 + (i * 43.8) / columns, 9.1 + ((i + 1) * 43.8) / columns, TERRACE + (2 + (3 * k) / courses) * third + 0.07, TERRACE + (2 + (3 * (k + 1)) / courses) * third - 0.03, 0.72, '#f5f3ed', 'panel');
  bigSm(m, bend, step, 17, TERRACE + 2 * third + 1.3, 6.2, 1.35);
  for (const shift of m.detailed ? [0, 0.12] : [0]) {
    // Drawn twice, slightly apart, for bolder strokes.
    lettering(m, 'CITY OLONGAPO', bend, step, 37.7 + shift, TERRACE + 2 * third + 5 + shift, 2.2, 1.1);
    lettering(m, 'CENTRAL', bend, step, 31.4 + shift, TERRACE + 2 * third + 1.5 + shift, 2.2, 1.1);
  }
  for (const s of [14, 22, 30, 38, 46]) m.light(...(at(s, 0, 4).slice(0, 2) as Point), TERRACE + 2 * third + 3, 11, 0.9);
  greenWall(m, bend, step, 0.3, 5.3, TERRACE + 0.1, MIDDLE - 0.7);
  greenWall(m, bend, step, 57.2, parkFront - 0.3, TERRACE + 0.1, MIDDLE - 0.7);
  const notchFront = distance(notch, hallA);
  cladding(m, notch, hallA, TERRACE, MIDDLE - 0.5, NEUTRALS, [{ from: 8, to: 14.5, low: 0, high: 6 }, { from: 22, to: 31, low: 0, high: 4 }]);
  greenWall(m, notch, hallA, 8.2, 14.3, TERRACE + 0.1, MIDDLE - 0.7);
  glassWall(m, along(notch, hallA, 22), along(notch, hallA, 31), TERRACE + 0.1, TERRACE + 4 * third, 3, 3, TRIM, '#3b5f6d');
  for (const [a, b, i] of [[bend, step, 1], [notch, hallA, 3]] as const) {
    const [backA, backB] = [upper[i]!, upper[i + 1]!];
    glassWall(m, backA, backB, ARCADE + 0.1, TERRACE - 0.1, 4.7, 4.2, BRONZE, '#3f555b');
    const place = wallPoint(a, b);
    const length = distance(a, b);
    const bays = Math.round(length / 8.4);
    for (let n = 0; n <= bays; n += 1) m.bar('paint', '#efece4', place(Math.min(length - 0.5, Math.max(0.5, (n * length) / bays)), ARCADE, -0.5), place(Math.min(length - 0.5, Math.max(0.5, (n * length) / bays)), TERRACE, -0.5), 0.2, 0.2, m.detailed ? 8 : 4);
    for (let n = 0; n < bays; n += 1) {
      const [s0, s1] = [(n * length) / bays + 0.9, ((n + 1) * length) / bays - 0.9];
      planter(m, a, b, s0, s1, -0.7, ARCADE, 0.75);
      m.light(...(place((s0 + s1) / 2, 0, -1.4).slice(0, 2) as Point), 9.6, 9, 0.8);
      m.quad('lamp', WARM, place(s1 - 1, TERRACE - 0.06, -1.9), place(s0 + 1, TERRACE - 0.06, -1.9), place(s0 + 1, TERRACE - 0.06, -1.5), place(s1 - 1, TERRACE - 0.06, -1.5));
    }
  }
  cladding(m, shoulder, bend, TERRACE, MIDDLE - 0.5);
  cladding(m, step, notch, TERRACE, MIDDLE - 0.5, DARKS);

  // Fronts to Rizal Avenue, Dela Cruz Drive and the lane on the west.
  const avenue = distance(hallB, northWest);
  cladding(m, hallB, northWest, ARCADE + 0.4, NORTH - 0.5, NEUTRALS, [{ from: 4, to: avenue - 9, low: 1, high: 4 }]);
  const storey = (NORTH - 0.9 - ARCADE) / 6;
  glassWall(m, along(hallB, northWest, 4.1), along(hallB, northWest, avenue - 9.1), ARCADE + 0.4 + storey, ARCADE + 0.4 + 4 * storey, 3.2, 3.2, TRIM, '#3b5f6d');
  cladding(m, northWest, ledge, ARCADE + 0.4, NORTH - 0.5, NEUTRALS, [{ from: 9, to: 20, low: 0, high: 6 }, { from: 33, to: 41, low: 1, high: 5 }]);
  greenWall(m, northWest, ledge, 9.2, 19.8, ARCADE + 0.6, NORTH - 0.7);
  glassWall(m, along(northWest, ledge, 33.1), along(northWest, ledge, 40.9), ARCADE + 0.4 + storey, ARCADE + 0.4 + 5 * storey, 3.2, 2.7, BRONZE, '#3b5f6d');
  cladding(m, ledge, southWest, ARCADE + 0.4, 17.2);
  cladding(m, southWest, ledgeEnd, ARCADE + 0.4, 17.2, DARKS, [{ from: 6, to: 28, low: 1, high: 3 }]);
  glassWall(m, along(southWest, ledgeEnd, 6.1), along(southWest, ledgeEnd, 27.9), ARCADE + 0.4 + 2.8, 14.5, 3, 3.6, TRIM, '#3b5f6d');
  cladding(m, ledgeEnd, inner, ARCADE + 0.4, NORTH - 0.5, NEUTRALS, [{ from: 3, to: distance(ledgeEnd, inner) - 3, low: 0, high: 6 }]);
  greenWall(m, ledgeEnd, inner, 3.2, distance(ledgeEnd, inner) - 3.2, ARCADE + 0.6, NORTH - 0.7);
  const lane = distance(inner, south);
  cladding(m, inner, south, ARCADE + 0.4, SOUTH - 0.5, NEUTRALS, [{ from: 14, to: 27, low: 1, high: 6 }, { from: 44, to: 62, low: 1, high: 4 }, { from: 80, to: 91, low: 1, high: 6 }]);
  const layer = (SOUTH - 0.9 - ARCADE) / 6;
  for (const [s0, s1] of [[14.2, 26.8], [80.2, 90.8]] as const) greenWall(m, inner, south, s0, s1, ARCADE + 0.5 + layer, SOUTH - 0.7);
  glassWall(m, along(inner, south, 44.1), along(inner, south, 61.9), ARCADE + 0.4 + layer, ARCADE + 0.4 + 4 * layer, 3.1, 3, BRONZE, '#3b5f6d');
  cladding(m, south, tip, ARCADE + 0.4, SOUTH - 0.5, NEUTRALS, [{ from: 5, to: 20, low: 0, high: 4 }]);
  glassWall(m, along(south, tip, 5.1), along(south, tip, 19.9), ARCADE + 0.4, ARCADE + 0.4 + 4 * layer, 3.1, 3, TRIM, '#3b5f6d');
  bigSm(m, south, tip, 12.5, SOUTH - 5.6, 4, 1.25);
  const lower = distance(tip, seam);
  cladding(m, tip, seam, ARCADE + 0.4, SOUTH - 0.5, NEUTRALS, [{ from: 14, to: 23, low: 0, high: 6 }]);
  greenWall(m, tip, seam, 14.2, 22.8, ARCADE + 0.6, SOUTH - 0.7);
  for (const s of [6, lower - 6]) m.light(...(wallPoint(tip, seam)(s, 0, 2).slice(0, 2) as Point), 16, 11, 0.5);
  for (const s of [10, 40, 70, lane - 10]) m.light(...(wallPoint(inner, south)(s, 0, 2).slice(0, 2) as Point), 14, 11, 0.5);

  // Walls that look over the lower roofs.
  for (const [a, b, y0] of [[[split, 5], [18, 5], SOUTH], [hallA, [split, 5], NORTH], [[18, 5], [20, 5], DECK], [[20, 5], [20, 12], DECK]] as Array<[Point, Point, number]>) wallBox(m, a, b, 0, distance(a, b), y0 - 1.1, MIDDLE - 0.6, 0.15, '#d9d5ca', 'panel');
  cladding(m, seam, [18, 5], DECK + 0.1, SOUTH - 0.5, DARKS);
  cladding(m, [20, 12], shoulder, DECK + 0.1, MIDDLE - 0.5, NEUTRALS);
  glassWall(m, ledge, ledgeBack, 17, NORTH - 0.6, 4.2, 3.6, TRIM, '#3b5f6d');
  glassWall(m, ledgeBack, ledgeEnd, 17, NORTH - 0.6, 4.2, 3.6, TRIM, '#3b5f6d');

  carPark(m, [seam, foot, [56.4, -32.6], gate, shoulder, [20, 12], [20, 5], [18, 5]], [[seam, foot], [gate, shoulder]]);

  // East wing: darker, with bronze fins in front of tall glass.
  const wing: Point[] = [foot, wingEast, wingNorth, gate, [56.4, -32.6]];
  const wingGround = insetEdges(wing, (i) => (i < 2 ? RECESS : i === 2 ? 0.6 : 0));
  m.loft('wall', '#79736a', wingGround, -FOUNDATION_M, wingGround, ARCADE);
  volume(m, wing, ARCADE, WING, BACKING, '#c6c4bc');
  for (const i of [0, 1, 2]) {
    const [a, b] = [wing[i]!, wing[i + 1]!];
    const length = distance(a, b);
    wallBox(m, a, b, 0, length, ARCADE - 0.3, ARCADE + 0.4, 0.35, TRIM, 'panel');
    if (i < 2) arcade(m, a, b, wingGround[i]!, wingGround[i + 1]!, false);
    const row = (WING - ARCADE - 1) / 7;
    const y0 = ARCADE + 0.5;
    const gap = i === 1 ? { from: 9, to: length - 9, low: 0, high: 5 } : { from: 7, to: length - 7, low: 2, high: 6 };
    cladding(m, a, b, y0, WING - 0.5, DARKS, [gap]);
    if (i === 1) {
      greenWall(m, a, b, 9.2, length - 9.2, y0 + 0.1, y0 + 5 * row - 0.1);
      bigSm(m, a, b, length / 2, y0 + 5 * row + 0.8, 4.4, 1.3);
      continue;
    }
    glassWall(m, along(a, b, gap.from + 0.1), along(a, b, gap.to - 0.1), y0 + 2 * row, y0 + 6 * row, 4.2, 4.2, TRIM, '#35525d');
    for (let s = gap.from + 1; s < gap.to; s += m.detailed ? 1.4 : 4.2) {
      // The fins rise and fall in a slow wave.
      const wave = Math.sin(s * 0.16) * 1.3;
      wallBox(m, a, b, s - 0.09, s + 0.09, y0 + 2 * row + 1.6 + wave, y0 + 6 * row - 1.2 + wave * 0.6, 1.05, BRONZE, 'panel');
    }
    for (let s = 10; s < length; s += 14) m.light(...(wallPoint(a, b)(s, 0, 2.5).slice(0, 2) as Point), 14, 11, 0.5);
  }
  cladding(m, gate, [56.4, -32.6], DECK + 0.1, WING - 0.5, NEUTRALS);
  cladding(m, [56.4, -32.6], foot, DECK + 0.1, WING - 0.5, NEUTRALS);
  // Way in for cars, where the lane from the north meets the building.
  const side = distance(wingNorth, gate);
  const doorway = wallPoint(wingNorth, gate);
  m.quad('paint', '#17181a', doorway(side - 13, -1, 0.05), doorway(side - 3, -1, 0.05), doorway(side - 3, 4.6, 0.05), doorway(side - 13, 4.6, 0.05));
  wallBox(m, wingNorth, gate, side - 14, side - 2, 4.6, 6.1, 1.6, BLUE, 'paint');
  lettering(m, 'PARKING', wingNorth, gate, side - 8, 4.95, 0.85, 1.6, '#ffffff');
  for (const s of [side - 13.8, side - 8.3, side - 2.8]) wallBox(m, wingNorth, gate, s, s + 0.6, -1, 4.6, 0.9, '#e6c13f', 'concrete');
  m.light(...(doorway(side - 8, 0, 2).slice(0, 2) as Point), 4, 10, 1);
  glassWall(m, along(wingNorth, gate, 2), along(wingNorth, gate, side - 16), 0.2, ARCADE - 0.5, 2.8, 4, BRONZE, '#3f555b');

  roofs(m);
  hall(m, curve, north);
  terrace(m, southWest, ledgeEnd, ledge);
  forecourt(m, { bend, step, notch, hallA, curve, hallB, northWest, southWest, inner, ledgeEnd });
}

/** Skylights over the curving hallway and the machinery that a mall carries on its roof. */
function roofs(m: ModelBuilder): void {
  const [n, mid, s, w] = [NORTH - 1.1, MIDDLE - 1.1, SOUTH - 1.1, WING - 1.1];
  const bow = (a: Point, bend: Point, b: Point): Point[] => {
    const steps = m.detailed ? 14 : 7;
    return Array.from({ length: steps + 1 }, (_, i) => mix(mix(a, bend, i / steps), mix(bend, b, i / steps), i / steps));
  };
  skylight(m, bow([-21, -72], [-31, -30], [-26, 3.5]), 4.2, s, s + 1.6, 29.2);
  skylight(m, bow([-47, 28], [-62, 52], [-58, 90]), 4.2, n, n + 1.5, 29.4);
  // Oval glass lantern where the halls meet: the highest point of the roof.
  const oval = (k: number): Point[] => circle(1, m.detailed ? 24 : 12, 0, 0).map(([x, z]): Point => [-23.5 + x * 14 * k, 20 + z * 11.5 * k]);
  const rings = [[1, mid + 2.2], [0.8, mid + 3.9], [0.5, mid + 4.9], [0.16, mid + 5.3]] as const;
  m.loft('panel', '#e9e6de', oval(1.03), mid, oval(1.03), mid + 0.8);
  const base = oval(1);
  base.forEach((a, i) => {
    const b = base[(i + 1) % base.length]!;
    m.glass('litGlass', '#41616e', [...a, mid + 0.8], [...b, mid + 0.8], [...b, mid + 2], [...a, mid + 2]);
    for (let k = 0; k < 3; k += 1) {
      const [p, q] = [oval(rings[k]![0]), oval(rings[k + 1]![0])];
      const j = (i + 1) % base.length;
      const [y0, y1] = [rings[k]![1], rings[k + 1]![1]];
      if (i % 2 && k === 2) continue;
      const far = k === 2 ? (i + 2) % base.length : j;
      m.glass('glass', '#4a6d7a', [...p[i]!, y0], [...p[far]!, y0], [...q[far]!, y1], [...q[i]!, y1]);
      if (i % 2 === 0) m.bar('lamp', '#f3efe4', [...p[i]!, y0], [...q[i]!, y1], 0.12, 0.12, 3);
    }
  });
  m.block(oval(1.08), mid + 1.95, mid + 2.25, TRIM, TRIM, 'panel');
  m.block(oval(0.17), mid + 5.1, mid + 5.4, TRIM, TRIM, 'panel');

  plantYard(m, 23, 30, 0, 26, 13, mid, 3);
  plantYard(m, -79, 56, 88, 30, 12, n, 3);
  plantYard(m, 3, -38, 90, 36, 12, s, 3);
  plantYard(m, 98, -28, 22.3, 32, 13, w, 2);
  roofHouse(m, -12, 50, mid, 7, 5, 3.4);
  roofHouse(m, 12, 13, mid, 5, 5, 3.2);
  roofHouse(m, -36, -60, s, 4, 7, 3.4);
  roofHouse(m, -4, -78, s, 7, 5, 3.2);
  roofHouse(m, -74, 82, n, 6, 5, 3.2);
  roofHouse(m, 72, -40, w, 5, 6, 3.4);
  duct(m, [[23, 41], [23, 46], [2, 46], [2, 32]], mid);
  duct(m, [[-34, 50], [-34, 66], [-22, 66]], mid, 1.1);
  duct(m, [[-4, -14], [-14, -14], [-14, -50]], s, 1.1);
  duct(m, [[-70, 40], [-70, 33], [-84, 33]], n);
  duct(m, [[78, -46], [78, -30], [70, -30]], w);
  if (m.detailed) {
    // Rows of split units, vents and pale walkways between the machines.
    for (let i = 0; i < 9; i += 1) {
      for (const [u, v, y] of [[-33 + i * 2.1, 78 - i * 1.2, mid], [-37.5, -50 + i * 2.2, s], [104 + i * 1.7, -12 + i * 0.7, w]] as const) {
        if (y === mid && i > 5) continue;
        m.box(u, v, y + 0.15, 1.1, 1, 1.25, '#dfe1de', 'panel');
        m.cap('paint', '#2d3336', circle(0.38, 8, u, v), y + 1.44);
      }
    }
    for (const [u, v, y] of [[-6, 62, mid], [8, 54, mid], [40, 17, mid], [-34, 40, mid], [-86, 84, n], [-50, 70, n], [-48, 95, n], [10, -4, s], [12, -66, s], [-36, -10, s], [88, -42, w], [112, -30, w]] as const) {
      m.block(circle(0.45, 8, u, v), y, y + 0.9, '#b9bec0', '#b9bec0', 'panel');
      m.turned('panel', '#d2d6d7', [[0.75, y + 0.9], [0.55, y + 1.25], [0.05, y + 1.4]], 8, u, v);
    }
  }
  for (const [ring, y] of [[rect(-38, 40, 7.2, 8.4), mid], [rect(-8.6, -7.4, 9, 60), mid], [rect(-68, -66.8, 30, 92), n], [rect(-11.6, -10.4, -84, 3), s], [rect(-38, 12, -56.6, -55.4), s]] as const) m.cap('pave', '#e6e2d6', ring, y + 0.05);
  ladder(m, [-41, 5], [18, 5], 8, s, MIDDLE);
  ladder(m, [18, -82], [18, 5], 74, DECK, SOUTH);
  ladder(m, [79, -15.4], [56.4, -32.6], 9, DECK, WING);
  for (const [u, v, y] of [[-41.2, 60, n], [-10, 4, s], [30, 11.2, DECK], [-60, 40, n], [-26, -30, s], [80, -30, w]] as const) m.light(u, v - 2, y + 2.5, 14, 0.5);
}

/** Planted terrace on the lower roof at the south-west. */
function terrace(m: ModelBuilder, a: Point, b: Point, c: Point): void {
  const y = 17.8 - 1.1;
  const length = distance(a, b);
  const at = wallPoint(a, b);
  planter(m, a, b, 2, length - 2, -1.5, y, 1);
  planter(m, c, a, 2, distance(c, a) - 3, -1.5, y, 1);
  for (let i = 0; i < 4; i += 1) {
    const [u, v] = at(6 + i * 7.2, 0, -7);
    if (i % 2) palm(m, u, v - 1.6, 4.4, y);
    m.bar('paint', '#e8e6df', [u + 2.4, v, y], [u + 2.4, v, y + 2.5], 0.05, 0.05, 5);
    m.turned('paint', i % 2 ? '#c8573c' : '#e9dfc8', [[1.7, y + 2.25], [0.05, y + 2.95]], 8, u + 2.4, v);
    m.light(u + 2.4, v, y + 2, 9, 0.8);
  }
}

interface Corners { bend: Point; step: Point; notch: Point; hallA: Point; curve: Point[]; hallB: Point; northWest: Point; southWest: Point; inner: Point; ledgeEnd: Point }

/** Pavement, planters, palms and vehicles, at most 8 m in front of the walls. */
function forecourt(m: ModelBuilder, { bend, step, notch, hallA, curve, hallB, northWest, southWest, inner, ledgeEnd }: Corners): void {
  const flat = (a: Point, b: Point, s: number, out: number): Point => wallPoint(a, b)(s, 0, out).slice(0, 2) as Point;
  const park = distance(bend, step);
  const north = distance(notch, hallA);
  const avenue = distance(hallB, northWest);
  mosaic(m, bend, step, -1, park + 1, -RECESS, 7.6);
  mosaic(m, notch, hallA, 0, north, -RECESS, 7.6);
  mosaic(m, hallB, northWest, 0, avenue, -RECESS, 7.6);
  mosaic(m, northWest, southWest, 0, distance(northWest, southWest), -RECESS, 4.4, 2);
  mosaic(m, southWest, inner, 3, distance(southWest, inner) - 2, -RECESS, 5.2, 2);
  // Fan of tiles in front of the hall.
  const rings = m.detailed ? 7 : 3;
  const ray = (i: number, k: number): Vec => {
    const middle: Point = mix(hallA, hallB, 0.5);
    const p = curve[i]!;
    const [u, v] = along(p, middle, 3.6 - (k / rings) * 11.4);
    return [u, v, m.ground(u, v) + 0.17];
  };
  for (let i = 0; i < curve.length - 1; i += 1) {
    for (let k = 0; k < rings; k += 1) m.quad('pave', k % 3 === 2 ? TILES[3]! : pick(TILES, ((i + k * 2) % 6) / 6 + 0.01), ray(i, k + 1), ray(i + 1, k + 1), ray(i + 1, k), ray(i, k));
  }

  const beds: Array<[Point, Point, number, number, number]> = [
    [bend, step, 4, 13, 5.6], [bend, step, 20, 29, 5.6], [bend, step, 36, 45, 5.6], [bend, step, 52, 60, 5.6], [notch, hallA, 14, 22, 5.6], [notch, hallA, 29, 36, 5.6],
    [hallB, northWest, 4, 11, 5.6], [hallB, northWest, 18, 25, 5.6], [northWest, southWest, 8, 18, 3], [northWest, southWest, 30, 40, 3], [northWest, southWest, 52, 62, 3], [southWest, ledgeEnd, 8, 16, 3.4], [southWest, ledgeEnd, 22, 30, 3.4],
  ];
  beds.forEach(([a, b, s0, s1, out], i) => {
    planter(m, a, b, s0, s1, out);
    if (!m.detailed && i % 2) return;
    if (i < 8) palm(m, ...flat(a, b, (s0 + s1) / 2, out), 8 + (i % 3));
    else if (i % 2) palm(m, ...flat(a, b, (s0 + s1) / 2, out), 6.5);
  });
  const facing = (a: Point, b: Point) => (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
  jeepney(m, ...flat(bend, step, 16.4, 6.2), facing(step, bend));
  jeepney(m, ...flat(notch, hallA, 25.4, 6.3), facing(hallA, notch));
  jeepney(m, ...flat(hallB, northWest, 14.6, 6.2), facing(hallB, northWest));
  for (const [a, b, s] of [[bend, step, 32.5], [bend, step, 48.6], [hallB, northWest, 29.5]] as const) car(m, ...flat(a, b, s, 6.4), facing(a, b));
  for (const [a, b, s] of [[bend, step, 1.5], [bend, step, 34], [bend, step, 63], [notch, hallA, 38.5], [hallB, northWest, 1.6], [hallB, northWest, avenue - 1]] as const) {
    const [u, v] = flat(a, b, s, 7.2);
    mast(m, u, v, m.ground(u, v), facing(a, b) + 90);
  }
}

export const SM_CENTRAL: LandmarkModel = {
  name: 'SM City Olongapo Central',
  height: 33,
  // The ground rises by some metres towards the park, so stand on the middle level and not on the lowest corner.
  footing: [[-51.34, 113]],
  source: `Outline: ${OSM}. Heights of its parts, the ridges on the roof and the lower car park and terrace: ${HEIGHTS}. The Philippine Star (15 September 2019) describes modular patterns in neutral colors, soaring glass walls, shaded arcades, terraced planters, green walls, mosaic pavement, a two-level restaurant row that looks over the park, a skylight over a gently curving hallway, and covered parking at the south end.`,
  guessed: 'No photo could be seen, so where each of these parts stands, the glass hall and canopy on the north corner, all signs and shop names, colors, the roof machinery, the ramp and what the east wing is used for are guesses.',
  build,
};
