import * as THREE from 'three';
import { glassWall, wallBox, wallPoint } from './facades';
import { circle, FOUNDATION_M, hash, insetRing, rect, type ModelBuilder, type Point, type Surface, type Vec } from './kit';
import { HEIGHTS, OSM, type LandmarkModel } from './model';
import { tree } from './props';

/** Colors read off the entrance photo: the grey plaza wall, the cream park wall, the dark canopies and the blue signs. */
const GREY = { panels: ['#c9cbcb', '#c1c4c4', '#cfd1d0'], joint: '#6b7173', fold: '#858c8e' };
const KERB = '#e0a63c';
const CREAM = { panels: ['#f3e6cc', '#efe0c5', '#f6ebd5'], joint: '#a39a8a', fold: '#cfc4b0' };
const TRIM = '#eceeeb';
const FRAME = '#474d54';
const BLUE = '#62aed2';
const BLUE_DARK = '#3f8cb3';
const NAVY = '#2c2858';
const BRONZE = '#5a4a3b';
const WARM = '#ffe2b0';
const GREENS = ['#436a2c', '#4f7733', '#3d6229', '#5b8339', '#7d7a34', '#4a7031'];
const PAVERS = ['#b4b5b1', '#a6a8a5', '#c0c0bb'];

/** Heights of the dark slab over the arcade, of the low wall next to the glass corner, and of the roofs. */
const ARCADE = 6.2;
const LEDGE = 20;
const TOP = 27.5;
const PORTAL = 17;
/** Top of the wall towards the plaza, which stands higher than the roof. */
const SCREEN = 30.6;
const ANNEX = 28.2;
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

/** Part of the building between two heights, with a roof behind a parapet and a pale coping. */
function volume(m: ModelBuilder, ring: readonly Point[], y0: number, y1: number, wall: string, roof: string, bare = -1): void {
  const inner = insetRing(ring, 0.5);
  const lip = insetRing(ring, -0.7);
  const back = [...inner].reverse();
  m.loft('paint', wall, ring, y0, ring, y1);
  m.cap('paint', '#b9bdbc', ring, y0, false);
  m.cap('deck', roof, inner, y1 - 1.1);
  m.loft('wall', '#d8d5cc', back, y1 - 1.1, back, y1);
  ring.forEach((a, i) => {
    // A taller wall stands on the bare side, so it has no edge strip.
    if (i === bare) return;
    const n = (i + 1) % ring.length;
    m.quad('panel', TRIM, [...lip[i]!, y1 - 0.45], [...lip[n]!, y1 - 0.45], [...lip[n]!, y1 + 0.1], [...lip[i]!, y1 + 0.1]);
    m.quad('panel', TRIM, [...lip[i]!, y1 + 0.1], [...lip[n]!, y1 + 0.1], [...inner[n]!, y1 + 0.1], [...inner[i]!, y1 + 0.1]);
    m.quad('panel', '#b9b5ab', [...a, y1 - 0.45], [...ring[n]!, y1 - 0.45], [...lip[n]!, y1 - 0.45], [...lip[i]!, y1 - 0.45]);
  });
}

/** Keep the part of a counter-clockwise polygon that lies inside a convex one. */
function clip(shape: Point[], frame: readonly Point[]): Point[] {
  let out = shape;
  frame.forEach((a, i) => {
    const b = frame[(i + 1) % frame.length]!;
    const inside = (p: Point) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    const kept: Point[] = [];
    out.forEach((p, k) => {
      const q = out[(k + 1) % out.length]!;
      const [d, e] = [inside(p), inside(q)];
      if (d >= 0) kept.push(p);
      if (d >= 0 !== e >= 0) kept.push(mix(p, q, d / (d - e)));
    });
    out = kept;
  });
  return out;
}

/** Flat polygon on the wall a to b. Its corners are metres along the wall and height. */
function plate(m: ModelBuilder, a: Point, b: Point, shape: readonly Point[], out: number, color: string, surface: Surface = 'paint'): void {
  const at = wallPoint(a, b);
  for (let i = 1; i + 1 < shape.length; i += 1) m.tri(surface, color, at(...shape[0]!, out), at(...shape[i]!, out), at(...shape[i + 1]!, out));
}

/**
 * The mall's skin: long level courses of panels. Slanted joints run through every course, and each second one is a
 * wide grey fold, so that two courses together draw arrows along the wall. The frame is convex.
 */
function courses(m: ModelBuilder, a: Point, b: Point, frame: readonly Point[], skin: typeof GREY, surface: Surface = 'concrete', row = 1.55): void {
  const [ss, ys] = [frame.map((p) => p[0]), frame.map((p) => p[1])];
  const [s0, s1, y0, y1] = [Math.min(...ss), Math.max(...ss), Math.min(...ys), Math.max(...ys)];
  const show = (shape: Point[], out: number, color: string, kind: Surface = 'paint') => {
    const part = clip(shape, frame);
    if (part.length >= 3) plate(m, a, b, part, out, color, kind);
  };
  plate(m, a, b, frame, 0.1, skin.joint);
  const height = m.detailed ? row : row * 2;
  const period = height * 8.6;
  const piece = m.detailed ? period / 3 : period;
  const rows = Math.max(1, Math.round((y1 - y0) / height));
  const h = (y1 - y0) / rows;
  for (let k = 0; k < rows; k += 1) {
    const [low, high] = [y0 + k * h, y0 + (k + 1) * h - 0.05];
    for (let s = s0; s < s1 - 0.01; s += piece) show(wallFrame(s, Math.min(s1, s + piece), low, high), 0.2, pick(skin.panels, hash(k * 2.7 + a[0], Math.floor(s / piece / 2))), surface);
    // Where the folds and the joints start in each of four courses, as a share of the period. Read off the photo.
    const [fold, joint] = ([[0, 0.56], [0.25, 0.87], [0.81, 0.42], [0.44, 0.07]] as const)[k % 4]!;
    for (let i = Math.floor(s0 / period) - 1; i * period < s1 + period; i += 1) {
      const [f, j] = [(i + fold) * period, (i + joint) * period];
      show([[f + h * 1.55, low], [f + h * 2.35, low], [f + h * 0.8, high], [f, high]], 0.23, skin.fold);
      if (m.detailed) show([[j, low], [j + 0.06, low], [j + h * 0.95 + 0.06, high], [j + h * 0.95, high]], 0.22, skin.joint);
    }
  }
}

const wallFrame = (s0: number, s1: number, y0: number, y1: number): Point[] => [[s0, y0], [s1, y0], [s1, y1], [s0, y1]];

/** Rows of boards in white and greys that are broken at uneven places, with dark window strips between them. */
function boards(m: ModelBuilder, a: Point, b: Point, y0: number, y1: number): void {
  const at = wallPoint(a, b);
  const length = distance(a, b);
  const rows = Math.round((y1 - y0) / (m.detailed ? 1.45 : 2.9));
  const step = (y1 - y0) / rows;
  m.quad('paint', '#5d6668', at(0, y0, 0.06), at(length, y0, 0.06), at(length, y1, 0.06), at(0, y1, 0.06));
  for (let k = 0; k < rows; k += 1) {
    const [low, high] = [y0 + k * step + 0.05, y0 + (k + 1) * step - 0.05];
    // Every third row is thinner and leaves a strip of windows open.
    const open = k % 3 === 1 && k < rows - 1;
    let s = 0;
    for (let i = 0; s < length - 0.2; i += 1) {
      const dice = hash(k * 4.7 + i * 2.3 + a[0], b[1] + i);
      let width = (3 + 9 * dice) * (m.detailed ? 1 : 2.2);
      if (length - s - width < 2.5) width = length - s;
      const tone = hash(i * 5.1 + b[0], k * 3.9 + a[1]);
      if (open && tone > 0.42) m.glass('litGlass', '#4a5c62', at(s, low, 0.12), at(s + width, low, 0.12), at(s + width, high, 0.12), at(s, high, 0.12));
      else {
        const color = tone < 0.5 ? '#f3f4f1' : tone < 0.72 ? '#d3d7d6' : tone < 0.9 ? '#a9b1b1' : '#7f898b';
        wallBox(m, a, b, s + 0.03, s + width - 0.03, low, high, 0.18 + 0.32 * hash(k, i + a[0]), color, 'paint');
      }
      s += width;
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

/** The letters SM. Their feet are at y, their middle at s along the wall. */
function letters(m: ModelBuilder, a: Point, b: Point, s: number, y: number, height: number, out: number, color: string): void {
  const at = wallPoint(a, b);
  for (const [letter, shift] of [[LETTER_S, -0.88], [LETTER_M, -0.06]] as const) {
    const point = ([x, h]: Point, o: number): Vec => at(s + (x + shift) * height, y + h * height, o);
    const flat = letter.map(([x, h]) => new THREE.Vector2(x, h));
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(flat, []) as Array<[number, number, number]>) {
      const [p, q, r] = [letter[i]!, letter[j]!, letter[k]!];
      const ccw = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]) > 0;
      m.tri('paint', color, point(p, out), point(ccw ? q : r, out), point(ccw ? r : q, out));
    }
  }
}

function lettering(m: ModelBuilder, text: string, a: Point, b: Point, s: number, y: number, height: number, out: number, color = '#ffffff', surface: Surface = 'lamp'): void {
  const [u, v] = wallPoint(a, b)(s, 0, out);
  m.sign(text, u, v, y, height, outward(a, b), color, surface);
}

/** Teal sign with the round SM badge, as a slab in front of the wall a to b. */
function badgeSign(m: ModelBuilder, a: Point, b: Point, s: number, y0: number, y1: number, width: number, out: number, words: readonly string[]): void {
  const at = wallPoint(a, b);
  const [l, r] = [s - width / 2, s + width / 2];
  wallBox(m, a, b, l, r, y0, y1, out, BLUE, 'paint');
  m.quad('paint', BLUE_DARK, at(r, y0, out - 0.6), at(l, y0, out - 0.6), at(l, y1, out - 0.6), at(r, y1, out - 0.6));
  const radius = width * 0.36;
  const middle = y1 - radius - width * 0.09;
  plate(m, a, b, wallFrame(l + 0.15, r - 0.15, y0 + 0.15, y1 - 0.15), out + 0.03, BLUE);
  plate(m, a, b, circle(radius * 1.1, m.detailed ? 28 : 14).map(([x, z]): Point => [s + x, middle + z]), out + 0.06, NAVY);
  plate(m, a, b, circle(radius, m.detailed ? 28 : 14).map(([x, z]): Point => [s + x, middle + z]), out + 0.08, '#ffffff', 'lamp');
  letters(m, a, b, s, middle - radius * 0.52, radius * 1.05, out + 0.13, NAVY);
  let y = middle - radius;
  words.forEach((word, i) => {
    const height = width * (i ? 0.085 : 0.155);
    y -= height + width * (i ? 0.045 : 0.07);
    // Drawn twice, slightly apart, for bolder strokes.
    for (const shift of m.detailed ? [0, 0.07] : [0]) lettering(m, word, a, b, s + shift, y + shift, height, out + 0.1, NAVY, 'paint');
  });
  m.light(...(at(s, 0, out + 3).slice(0, 2) as Point), (y0 + y1) / 2, 11, 1);
}

const SHOPS = ['CAFE', 'BAKERY', 'SHOES', 'BOOKS', 'NOODLES', 'PHARMACY', 'GRILL', 'TOYS', 'OPTICAL', 'TEA'];
const SHOP_COLORS = ['#1b5f73', '#7c2f27', '#24303c', '#3e4345', '#2b7f97', '#8d9496'];

/** Shaded arcade: columns on the street line and shop fronts on the wall behind them. */
function arcade(m: ModelBuilder, a: Point, b: Point, backA: Point, backB: Point, names: boolean, bay = 8.4): void {
  const at = wallPoint(a, b);
  const length = distance(a, b);
  const count = Math.max(1, Math.round(length / bay));
  for (let i = 0; i <= count; i += 1) {
    const [u, v] = at(Math.min(length - 0.7, Math.max(0.7, (i * length) / count)), 0, -0.55);
    m.box(u, v, -FOUNDATION_M, 0.8, 0.8, ARCADE + FOUNDATION_M - 0.4, '#e3e5e2', 'concrete');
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

/** Grey pavers that follow the ground in front of a wall. */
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
      const color = pick(PAVERS, hash(i * 1.9 + a[0], k * 3.1));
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

/** Height of the dark edge around the walkway roofs. */
const FASCIA = 0.75;

/** Flat roof on slim double posts over a footpath. */
function walkway(m: ModelBuilder, line: readonly Point[], clear: number, width = 3): void {
  const side = line.map((p, i): Point => outward(line[Math.max(0, i - 1)]!, line[Math.min(line.length - 1, i + 1)]!));
  const edge = (i: number, s: number, y: number): Vec => {
    const [p, n] = [line[i]!, side[i]!];
    return [p[0] + (n[0] * s * width) / 2, p[1] + (n[1] * s * width) / 2, m.ground(...p) + clear + y];
  };
  for (let i = 0; i + 1 < line.length; i += 1) {
    const j = i + 1;
    m.quad('panel', '#5b6167', edge(i, 1, FASCIA), edge(j, 1, FASCIA), edge(j, -1, FASCIA), edge(i, -1, FASCIA));
    m.quad('paint', '#cfd4d3', edge(i, -1, 0), edge(j, -1, 0), edge(j, 1, 0), edge(i, 1, 0));
    m.quad('paint', FRAME, edge(i, 1, 0), edge(j, 1, 0), edge(j, 1, FASCIA), edge(i, 1, FASCIA));
    m.quad('paint', FRAME, edge(j, -1, 0), edge(i, -1, 0), edge(i, -1, FASCIA), edge(j, -1, FASCIA));
    const [a, b] = [line[i]!, line[j]!];
    const length = distance(a, b);
    const count = Math.max(1, Math.round(length / 6));
    for (let k = i ? 1 : 0; k <= count; k += 1) {
      const p = mix(a, b, Math.min(0.97, Math.max(0.03, k / count)));
      const n = outward(a, b);
      const base = m.ground(...p);
      for (const s of m.detailed ? [-1, 1].map((k) => k * Math.min(0.9, width * 0.33)) : [0]) m.bar('paint', '#6b7278', [p[0] + n[0] * s, p[1] + n[1] * s, base - 0.4], [p[0] + n[0] * s, p[1] + n[1] * s, base + clear], 0.09, 0.09, m.detailed ? 6 : 3);
      if (k < count) {
        const c = mix(a, b, (k + 0.5) / count);
        m.light(...c, base + clear - 0.5, 8, 0.75);
        if (m.detailed) m.box(...c, base + clear - 0.07, 1.4, 0.16, 0.06, '#fff0cf', 'lamp');
      }
    }
  }
  for (const [i, turn] of [[0, 1], [line.length - 1, -1]] as const) m.quad('paint', FRAME, edge(i, -turn, 0), edge(i, turn, 0), edge(i, turn, FASCIA), edge(i, -turn, FASCIA));
}

/** Yellow painted kerb along the road, following the ground. */
function kerb(m: ModelBuilder, line: readonly Point[]): void {
  for (let i = 0; i + 1 < line.length; i += 1) {
    const [a, b] = [line[i]!, line[i + 1]!];
    const steps = Math.max(1, Math.round(distance(a, b) / 4));
    for (let k = 0; k < steps; k += 1) {
      const [p, q] = [mix(a, b, k / steps), mix(a, b, (k + 1) / steps)];
      const [y, z] = [m.ground(...p), m.ground(...q)];
      kerbPiece(m, p, q, y, z);
    }
  }
}

/** One length of kerb between two ground heights. */
function kerbPiece(m: ModelBuilder, a: Point, b: Point, y: number, z: number): void {
  const [n0, n1] = outward(a, b);
  const [c, d]: Point[] = [[a[0] - n0 * 0.35, a[1] - n1 * 0.35], [b[0] - n0 * 0.35, b[1] - n1 * 0.35]] as const;
  m.quad('paint', KERB, [...a, y - 0.3], [...b, z - 0.3], [...b, z + 0.22], [...a, y + 0.22]);
  m.quad('paint', KERB, [...a, y + 0.22], [...b, z + 0.22], [...d!, z + 0.22], [...c!, y + 0.22]);
}

/** White street railing with upright bars, following the ground. */
function railing(m: ModelBuilder, line: readonly Point[]): void {
  for (let i = 0; i + 1 < line.length; i += 1) {
    const [a, b] = [line[i]!, line[i + 1]!];
    const length = distance(a, b);
    const at = (s: number, y: number): Vec => {
      const p = mix(a, b, s / length);
      return [...p, m.ground(...p) + 0.15 + y];
    };
    const posts = Math.max(1, Math.round(length / 2.4));
    for (let k = 0; k < posts; k += 1) {
      const [s0, s1] = [(k * length) / posts, ((k + 1) * length) / posts];
      m.bar('paint', '#e9ebea', at(s0, -0.4), at(s0, 1.12), 0.045, 0.045, m.detailed ? 5 : 3);
      for (const y of m.detailed ? [0.18, 1.04] : [1.04]) m.bar('paint', '#e9ebea', at(s0, y), at(s1, y), 0.03, 0.03, 3);
      if (m.detailed) for (let s = s0 + 0.34; s < s1 - 0.1; s += 0.34) m.bar('paint', '#e9ebea', at(s, 0.18), at(s, 1.04), 0.014, 0.014, 3);
    }
  }
}

/** A visitor on foot: just enough shape to give the building its scale. */
function visitor(m: ModelBuilder, u: number, v: number): void {
  if (!m.detailed) return;
  const seed = hash(u * 3.1, v * 1.7);
  const [shirt, legs] = [pick(['#c7433b', '#e9e6dc', '#2f6f9a', '#e0b13e', '#4a4f55', '#5f8c5a', '#d58aa0'], seed), pick(['#2c3644', '#4c4a46', '#6c6250'], hash(v, u))];
  const y = m.ground(u, v) + 0.15;
  m.within(u, v, y, seed * 360, () => {
    for (const s of [-0.09, 0.09]) m.bar('paint', legs, [s, s * 1.2, 0], [s * 0.8, 0, 0.85], 0.07, 0.09, 4);
    m.bar('paint', shirt, [0, 0, 0.8], [0, 0, 1.42], 0.17, 0.2, 5);
    m.bar('paint', '#a9754f', [0, 0, 1.42], [0, 0, 1.52], 0.06, 0.06, 4);
    m.turned('paint', '#8a5c3e', [[0.02, 1.48], [0.11, 1.56], [0.11, 1.68], [0.02, 1.76]], 6);
    m.turned('paint', '#1f1a17', [[0.12, 1.65], [0.1, 1.76], [0.01, 1.8]], 6);
  });
}

/** Tall glass front: clear panes in fine dark frames, thin white fins, and pale strips of glass at the heights given. */
function glazing(m: ModelBuilder, a: Point, b: Point, y0: number, y1: number, strips: readonly number[]): void {
  const at = wallPoint(a, b);
  const width = distance(a, b);
  const panes = Math.max(1, Math.round(width / (m.detailed ? 1.45 : 3.8)));
  const rows = Math.max(1, Math.round((y1 - y0) / (m.detailed ? 3.3 : 5)));
  plate(m, a, b, wallFrame(0, width, y0, y1), 0.02, '#46565a');
  for (let i = 0; i < panes; i += 1) {
    const [l, r] = [(i * width) / panes + 0.04, ((i + 1) * width) / panes - 0.04];
    for (let k = 0; k < rows; k += 1) {
      const [low, high] = [y0 + ((y1 - y0) * k) / rows + 0.04, y0 + ((y1 - y0) * (k + 1)) / rows - 0.04];
      m.glass(hash(i, k * 3) > 0.35 ? 'litGlass' : 'glass', k > rows * 0.72 ? '#8d7a6c' : '#8fa89f', at(l, low, 0.1), at(r, low, 0.1), at(r, high, 0.1), at(l, high, 0.1));
    }
    if (i % 2 === 0) wallBox(m, a, b, l - 0.09, l + 0.03, y0, y1, 0.42, TRIM, 'paint');
  }
  wallBox(m, a, b, width - 0.12, width, y0, y1, 0.42, TRIM, 'paint');
  for (const y of strips) if (y >= y0 && y < y1) plate(m, a, b, wallFrame(0, width, y, y + 1.05), 0.16, '#cfe2dc', 'panel');
}

/** Glass corner between the two white walls: tall panes behind white posts, pale bands at the floors and the sign in front. */
function corner(m: ModelBuilder, a: Point, b: Point): void {
  const width = distance(a, b);
  const at = wallPoint(a, b);
  glazing(m, a, b, ARCADE + 0.4, TOP - 0.3, [ARCADE + 0.4, 13.1, LEDGE, TOP - 1.5]);
  // Light inside the hall, seen through the glass.
  for (const s of [3, width / 2, width - 3]) for (const y of [11, 19]) m.light(...(at(s, 0, 2.4).slice(0, 2) as Point), y, 9, 0.6);
  badgeSign(m, a, b, width * 0.68, TOP - 8.4, TOP + 1.5, 6.4, 1.6, ['CITY', 'OLONGAPO', 'CENTRAL']);
}

/** Big printed banner: an invented picture, not a real advertisement. */
function banner(m: ModelBuilder, a: Point, b: Point, s0: number, s1: number, y0: number, y1: number): void {
  wallBox(m, a, b, s0, s1, y0, y1, 0.42, '#d3202b', 'paint');
  const [w, h] = [s1 - s0, y1 - y0];
  const part = (x0: number, x1: number, z0: number, z1: number, color: string) => plate(m, a, b, wallFrame(s0 + w * x0, s0 + w * x1, y0 + h * z0, y0 + h * z1), 0.46, color);
  part(0, 1, 0, 0.2, '#f6f5f0');
  part(0.12, 0.88, 0.86, 0.88, '#ffffff');
  const middle = (s0 + s1) / 2;
  for (const [text, z, size] of [['BIG', 0.68, 0.13], ['SALE', 0.46, 0.17], ['ALL WEEK', 0.32, 0.07]] as const) for (const shift of [0, 0.08]) lettering(m, text, a, b, middle + shift, y0 + h * z + shift, h * size, 0.47, text === 'SALE' ? '#ffe36b' : '#ffffff', 'paint');
  lettering(m, 'SEE YOU INSIDE', a, b, middle, y0 + h * 0.08, h * 0.05, 0.47, '#3c4245', 'paint');
  m.light(...(wallPoint(a, b)(middle, 0, 3.5).slice(0, 2) as Point), y0 + h * 0.6, 11, 1.1);
}

function build(m: ModelBuilder, outline: Point[]): void {
  const [gate, bend, step, notch, north, northWest, southWest, inner, south, tip, foot, wingEast, wingNorth] = outline as [Point, Point, Point, Point, Point, Point, Point, Point, Point, Point, Point, Point, Point];
  const flat = (a: Point, b: Point, s: number, out: number): Point => wallPoint(a, b)(s, 0, out).slice(0, 2) as Point;
  // The north corner is cut off by the glass front.
  const [cornerA, cornerB] = [along(north, notch, 11), along(north, northWest, 11)];
  const back: Point = [15, -41];
  const seam = mix(tip, foot, 0.37);
  const front = distance(notch, cornerA);
  // Where the wall to the park steps down towards the glass, in metres from the notch.
  const [high, low] = [front - 24, front - 17];

  const mall: Point[] = [gate, bend, step, notch, cornerA, cornerB, northWest, southWest, inner, south, tip, seam, back];
  const arcaded = new Set([0, 1, 3, 6, 7, 8, 9, 10]);
  const ground = insetEdges(mall, (i) => (arcaded.has(i) || i === 4 ? RECESS : 0));
  m.loft('wall', '#8e9493', ground, -FOUNDATION_M, ground, ARCADE - 0.5);
  m.block(mall, ARCADE - 0.5, ARCADE, FRAME, '#c9ccca', 'paint');
  mall.forEach((a, i) => {
    const b = mall[(i + 1) % mall.length]!;
    if (i === 4) glassWall(m, ground[i]!, ground[i + 1]!, 0.1, ARCADE - 0.5, 2.8, m.detailed ? 3 : 8, TRIM, '#4a656c');
    if (!arcaded.has(i)) return;
    const length = distance(a, b);
    const at = wallPoint(a, b);
    wallBox(m, a, b, 0, length, ARCADE - 0.75, ARCADE + 0.35, 0.3, FRAME, 'paint');
    m.quad('lamp', WARM, at(0.3, ARCADE - 0.6, 0.33), at(length - 0.3, ARCADE - 0.6, 0.33), at(length - 0.3, ARCADE - 0.48, 0.33), at(0.3, ARCADE - 0.48, 0.33));
    arcade(m, a, b, ground[i]!, ground[i + 1]!, i < 4);
  });

  // The white body. Above the ledge it steps back behind the glass corner.
  const rest = [cornerB, northWest, southWest, inner, south, tip, seam, back];
  const [ledgeA, ledgeB] = [flat(notch, cornerA, high, 0), flat(notch, cornerA, low, -5.5)];
  const body: Point[] = [gate, notch, cornerA, ...rest];
  m.loft('paint', '#b3b9b9', body, ARCADE, body, LEDGE);
  m.cap('deck', '#c9ccca', [ledgeA, cornerA, ledgeB], LEDGE);
  volume(m, [gate, notch, ledgeA, ledgeB, cornerA, ...rest], LEDGE, TOP, '#c5caca', '#e4e6e3', 5);

  // Front to the park.
  const y0 = ARCADE + 0.4;
  courses(m, notch, cornerA, wallFrame(0, high, y0, TOP - 0.5), CREAM, 'paint');
  courses(m, notch, cornerA, [[high, y0], [low, y0], [low, LEDGE], [high, TOP - 0.5]], CREAM, 'paint');
  courses(m, notch, cornerA, wallFrame(low, front, y0, LEDGE), CREAM, 'paint');
  banner(m, notch, cornerA, 8.5, 15.5, 11, 23.5);
  const place = wallPoint(notch, cornerA);
  // The sloping edge has a dark metal cover.
  const cover = (t: number, out: number): Vec => place(high + (low - high) * t, TOP + (LEDGE + 0.1 - TOP) * t, out);
  m.quad('paint', '#6d7476', cover(0, 0.3), cover(1, 0.3), cover(1, -5.5), cover(0, 0));
  glazing(m, ledgeB, cornerA, LEDGE + 0.1, TOP - 0.3, [TOP - 1.5]);
  for (const s of [3, 9, 15]) m.light(...flat(ledgeB, cornerA, s, 1.5), LEDGE + 0.8, 8, 0.9);
  corner(m, cornerA, cornerB);
  // Dark canopy around the corner, widest over the main entrance, on round white columns.
  const cover2: Point[] = [flat(notch, cornerA, 4, 0.2), flat(notch, cornerA, 4, 2.6), flat(notch, cornerA, front - 8, 4.4), flat(notch, cornerA, front + 4.5, 5.8), flat(cornerB, northWest, 3, 6), flat(cornerB, northWest, 9, 0.2), cornerB, cornerA].reverse();
  m.block(cover2, ARCADE - 1, ARCADE + 0.35, FRAME, '#5b6167', 'paint');
  m.cap('panel', '#d6d8d5', insetRing(cover2, 0.25), ARCADE - 1.03, false);
  for (const [a, b, s, out] of [[notch, cornerA, front + 1.5, 4.2], [cornerB, northWest, 0.5, 4], [notch, cornerA, front - 14, 2.6], [notch, cornerA, front - 28, 2.2]] as const) m.block(circle(0.5, m.detailed ? 14 : 6, ...flat(a, b, s, out)), -FOUNDATION_M, ARCADE - 1, '#eceeea', '#eceeea', 'paint');
  for (const s of [3, 8, 13]) m.light(...flat(cornerA, cornerB, s, 2.5), ARCADE - 1.8, 10, 1);

  // Straight wall above the blue wing.
  courses(m, gate, notch, wallFrame(0, distance(gate, notch), PORTAL - 1, TOP - 0.5), CREAM, 'paint');
  // The blue wing: a frame around tall pale panels, over glass at street level.
  const wing: Point[] = [gate, bend, step, notch];
  volume(m, wing, ARCADE, PORTAL, BLUE, '#dcdfdc');
  for (const [a, b, pier, end] of [[bend, step, 0.6, 10], [gate, bend, 5, 0.6]] as const) {
    const length = distance(a, b);
    const at = wallPoint(a, b);
    const [s0, s1, top] = [pier, length - end, PORTAL - 3.6];
    wallBox(m, a, b, 0, length, top, PORTAL - 0.4, 0.7, BLUE, 'paint');
    wallBox(m, a, b, s1, length, ARCADE + 0.36, top, 0.7, BLUE, 'paint');
    wallBox(m, a, b, 0, s0, ARCADE + 0.36, top, 0.7, BLUE, 'paint');
    // Lines between the blue sheets.
    if (m.detailed) for (let y = ARCADE + 1.4; y < PORTAL - 0.5; y += 1.25) for (const [l, r] of y > top ? [[0, length]] : [[s1, length], [0, s0]]) plate(m, a, b, wallFrame(l!, r!, y, y + 0.07), 0.73, BLUE_DARK);
    const count = Math.round((s1 - s0) / (m.detailed ? 1.5 : 5));
    for (let i = 0; i < count; i += 1) {
      const [l, r] = [s0 + ((s1 - s0) * i) / count, s0 + ((s1 - s0) * (i + 1)) / count];
      if (i % 4 === 3) m.glass('litGlass', '#4d6a72', at(l, ARCADE + 0.4, 0.1), at(r, ARCADE + 0.4, 0.1), at(r, top, 0.1), at(l, top, 0.1));
      else wallBox(m, a, b, l + 0.05, r - 0.05, ARCADE + 0.4, top, i % 2 ? 0.16 : 0.3, i % 2 ? '#d9d2c0' : '#e8e3d5', 'paint');
    }
    for (let s = 6; s < length; s += 12) m.light(...flat(a, b, s, 3), 10.5, 10, 0.75);
  }
  const stepLength = distance(step, notch);
  wallBox(m, step, notch, 0, stepLength, ARCADE + 0.36, PORTAL - 0.4, 0.4, BLUE, 'paint');
  if (m.detailed) for (let y = ARCADE + 1.4; y < PORTAL - 0.5; y += 1.25) plate(m, step, notch, wallFrame(0, stepLength, y, y + 0.07), 0.43, BLUE_DARK);

  // Front to the plaza on the north-west.
  const plaza = distance(cornerB, northWest);
  // This wall stands higher than the roof behind it.
  const screen: Point[] = [cornerB, northWest, flat(cornerB, northWest, plaza, -0.6), flat(cornerB, northWest, 0, -0.6)];
  m.block(screen, TOP - 1, SCREEN, '#c9cbca', '#d8dad8', 'concrete');
  courses(m, cornerB, northWest, wallFrame(0, plaza, y0, SCREEN - 0.1), GREY);
  for (const s of [5, 16, 28]) m.light(...flat(cornerB, northWest, s, 4), 17, 13, 0.6);

  // The sides away from the park carry the same panels, with fewer folds.
  for (const [a, b] of [[northWest, southWest], [southWest, inner], [inner, south], [south, tip], [tip, seam]] as const) {
    const length = distance(a, b);
    courses(m, a, b, wallFrame(0, length, y0, TOP - 0.5), GREY);
    for (let s = 8; s < length; s += 20) m.light(...flat(a, b, s, 2.5), 11, 12, 0.5);
  }
  badgeSign(m, northWest, southWest, 9, TOP - 9, TOP - 0.8, 6.4, 0.9, ['CITY']);

  // Annex with covered parking on the south-east: rows of boards over an open ground floor.
  const annex: Point[] = [back, seam, foot, wingEast, wingNorth, gate];
  const annexGround = insetEdges(annex, (i) => (i > 0 && i < 4 ? RECESS : i === 4 ? 0.6 : 0));
  m.loft('wall', '#6f7678', annexGround, -FOUNDATION_M, annexGround, ARCADE);
  volume(m, annex, ARCADE, ANNEX, '#7d8688', '#e4e6e3');
  for (const i of [1, 2, 3, 4]) {
    const [a, b] = [annex[i]!, annex[i + 1]!];
    const length = distance(a, b);
    wallBox(m, a, b, 0, length, ARCADE - 0.3, ARCADE + 0.4, 0.35, TRIM, 'paint');
    if (i < 4) arcade(m, a, b, annexGround[i]!, annexGround[i + 1]!, false);
    boards(m, a, b, ARCADE + 0.45, ANNEX - 0.45);
    for (let s = 8; s < length; s += 16) m.light(...flat(a, b, s, 2.5), 12, 12, 0.6);
  }
  boards(m, gate, back, TOP + 0.1, ANNEX - 0.45);
  badgeSign(m, wingNorth, gate, 6, ANNEX - 11, ANNEX - 1.6, 6.4, 1.1, ['CITY']);
  // Way in for cars, where the lane along the park meets the building.
  const side = distance(wingNorth, gate);
  const doorway = wallPoint(wingNorth, gate);
  m.quad('paint', '#17181a', doorway(side - 13, -1, 0.05), doorway(side - 3, -1, 0.05), doorway(side - 3, 4.6, 0.05), doorway(side - 13, 4.6, 0.05));
  wallBox(m, wingNorth, gate, side - 14, side - 2, 4.6, 6.1, 1.6, BLUE, 'paint');
  lettering(m, 'PARKING', wingNorth, gate, side - 8, 4.95, 0.85, 1.65, '#ffffff');
  for (const s of [side - 13.8, side - 8.3, side - 2.8]) wallBox(m, wingNorth, gate, s, s + 0.6, -1, 4.6, 0.9, '#e6c13f', 'concrete');
  m.light(...(doorway(side - 8, 0, 2).slice(0, 2) as Point), 4, 10, 1);
  glassWall(m, along(wingNorth, gate, 2), along(wingNorth, gate, side - 16), 0.2, ARCADE - 0.5, 2.8, 4, FRAME, '#3f555b');

  lowHall(m, north, northWest);
  roofs(m);
  forecourt(m, { gate, bend, step, notch, cornerA, cornerB, north, northWest, southWest, inner });
}

/** Low cream hall in front of the plaza wall, with ivy and a planted terrace. */
function lowHall(m: ModelBuilder, north: Point, northWest: Point): void {
  const point = (s: number, out: number): Point => wallPoint(north, northWest)(s, 0, out).slice(0, 2) as Point;
  // Its near end is cut at a slant, away from the glass corner.
  const ring = [point(17, 0.3), point(14, 10.5), point(33.5, 10.5), point(33.5, 0.3)];
  volume(m, ring, 0, 10.8, '#ddd6c4', '#e4e2d9');
  m.loft('paint', '#ddd6c4', ring, -FOUNDATION_M, ring, 0.1);
  const [a, b] = [ring[1]!, ring[2]!];
  const length = distance(a, b);
  // Ivy on the wall, and below it a terrace of colored blocks with plants between them.
  greenWall(m, a, b, 0.2, length - 0.3, 2.2, 5.2);
  const cell = m.detailed ? 1.25 : 4;
  for (let k = 0; k < 4; k += 1) {
    const [y, out] = [k * 0.55, 3.4 - k * 0.75];
    for (let s = 0.2, i = 0; s < length - 0.5; i += 1) {
      const width = Math.min(length - 0.3 - s, cell * (0.8 + 1.4 * hash(i, k * 3.3)));
      wallBox(m, a, b, s, s + width, y - (k ? 0 : 0.8), y + 0.55, out, pick(['#8f3d2d', '#a3483a', '#b9caa9', '#7d3427', '#d9d5c6', '#a9bd9a'], hash(k * 5.1, i * 1.9)), 'concrete');
      s += width;
    }
  }
  const at = (s: number, out: number): Point => wallPoint(a, b)(s, 0, out).slice(0, 2) as Point;
  for (const [s0, s1, out, y] of [[1, 6, 0.6, 2.2], [8, 11, 2, 1.1], [13, 19, 0.6, 2.2]] as const) shrubs(m, at(s0, out), at(s1, out), 1, 1, y);
}

interface Corners { gate: Point; bend: Point; step: Point; notch: Point; cornerA: Point; cornerB: Point; north: Point; northWest: Point; southWest: Point; inner: Point }

/** Pavement, covered walkways, planters, visitors and vehicles, at most 8 m in front of the walls. */
function forecourt(m: ModelBuilder, { gate, bend, step, notch, cornerA, cornerB, north, northWest, southWest, inner }: Corners): void {
  const flat = (a: Point, b: Point, s: number, out: number): Point => wallPoint(a, b)(s, 0, out).slice(0, 2) as Point;
  const [park, side, lane] = [distance(bend, step), distance(notch, cornerA), distance(gate, bend)];
  mosaic(m, bend, step, -1, park + 1, -RECESS, 6.4);
  mosaic(m, gate, bend, 6, lane, -RECESS, 4.6);
  mosaic(m, notch, cornerA, 0, side, -RECESS, 7.4);
  mosaic(m, cornerA, cornerB, -4, distance(cornerA, cornerB) + 3, -RECESS, 13);
  mosaic(m, north, northWest, 14, 34, 10.6, 16);
  mosaic(m, northWest, southWest, 0, distance(northWest, southWest), -RECESS, 4.4, 2);
  mosaic(m, southWest, inner, 3, distance(southWest, inner) - 2, -RECESS, 5.2, 2);

  // Covered ways: along the blue wing, across the street, along the other side of it, and over the plaza.
  walkway(m, [flat(gate, bend, 8, 3), flat(gate, bend, lane - 1, 3), flat(bend, step, 6, 3.4), flat(bend, step, park - 2, 3.4)], 3.6, 2.8);
  walkway(m, [flat(notch, cornerA, side - 12, 4), flat(notch, cornerA, side - 11, 18.5)], 5, 3.2);
  // It keeps to the pavement, outside the fence of Marikit Park and clear of the gate.
  walkway(m, [[-33.1, 118.0], [6.2, 80.9]], 3.4, 1.9);
  walkway(m, [flat(cornerA, cornerB, 11, 5.5), flat(north, northWest, 13, 15.5), flat(north, northWest, 28, 16.4)], 3.6, 3.4);

  // Railings along the kerb, and the blue sign on a pole.
  railing(m, [flat(notch, cornerA, 4, 7.6), flat(notch, cornerA, side - 14, 7.6)]);
  railing(m, [flat(notch, cornerA, side - 7, 7.6), flat(notch, cornerA, side + 8, 8.4)]);
  railing(m, [flat(cornerA, cornerB, 9, 15.5), flat(north, northWest, 12, 19), flat(north, northWest, 27, 18.4)]);
  kerb(m, [flat(notch, cornerA, side - 7, 8.1), flat(notch, cornerA, side + 8, 8.9)]);
  kerb(m, [flat(cornerA, cornerB, 9, 16), flat(north, northWest, 12, 19.5), flat(north, northWest, 27, 18.9)]);
  const [pu, pv] = flat(notch, cornerA, side + 11, 10);
  const py = m.ground(pu, pv);
  m.bar('paint', '#dfe3e3', [pu, pv, py - 0.4], [pu, pv, py + 5.2], 0.11, 0.09, 8);
  const [bl, br]: [Point, Point] = [[pu + 0.2, pv + 0.1], [pu + 3.7, pv + 1.4]];
  for (const [a, b] of [[bl, br], [br, bl]] as const) {
    const board = distance(a, b);
    plate(m, a, b, wallFrame(0, board, py + 3.5, py + 5.1), 0.06, '#ffffff');
    plate(m, a, b, wallFrame(0.07, board - 0.07, py + 3.57, py + 5.03), 0.08, '#1d63b8');
    lettering(m, 'ENTRANCE', a, b, board * 0.64, py + 4.2, 0.3, 0.1, '#ffffff', 'paint');
    plate(m, a, b, circle(0.42, m.detailed ? 16 : 8).map(([x, z]): Point => [0.62 + x, py + 4.4 + z]), 0.1, '#ffffff');
    if (m.detailed) letters(m, a, b, 0.62, py + 4.2, 0.4, 0.12, '#1d63b8');
  }

  for (const [a, b, s0, s1, out] of [[notch, cornerA, 12, 20, 6.7], [notch, cornerA, 26, 33, 6.7], [northWest, southWest, 8, 18, 3], [northWest, southWest, 30, 40, 3], [northWest, southWest, 52, 62, 3], [southWest, inner, 8, 16, 3.4], [southWest, inner, 26, 34, 3.4]] as const) {
    planter(m, a, b, s0, s1, out);
    if (m.detailed) tree(m, ...flat(a, b, (s0 + s1) / 2, out), 5.4 + 2 * hash(s0, out));
  }
  for (let i = 0; i < 26; i += 1) {
    const spread = hash(i * 1.7, 3) - 0.5;
    if (i < 9) visitor(m, ...flat(cornerA, cornerB, 1 + i * 1.8, 5 + 7 * hash(i, 9)));
    else if (i < 16) visitor(m, ...flat(notch, cornerA, 4 + (i - 9) * 6, 4 + spread * 3));
    else if (i < 22) visitor(m, ...flat(bend, step, 5 + (i - 16) * 10, 3.6 + spread * 2));
    else visitor(m, ...flat(north, northWest, 14 + (i - 22) * 4, 14 + spread * 2));
  }
  const facing = (a: Point, b: Point) => (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
  for (const [a, b, s] of [[notch, cornerA, 1.5], [notch, cornerA, 38], [bend, step, 34], [northWest, southWest, 24], [northWest, southWest, 46]] as const) {
    const [u, v] = flat(a, b, s, a === northWest ? 3.6 : 7);
    mast(m, u, v, m.ground(u, v), facing(a, b) + 90);
  }
}

/** Skylights over the curving hallway and the machinery that a mall carries on its roof. */
function roofs(m: ModelBuilder): void {
  const [n, mid, s, w] = [TOP - 1.1, TOP - 1.1, TOP - 1.1, ANNEX - 1.1];
  const bow = (a: Point, bend: Point, b: Point): Point[] => {
    const steps = m.detailed ? 14 : 7;
    return Array.from({ length: steps + 1 }, (_, i) => mix(mix(a, bend, i / steps), mix(bend, b, i / steps), i / steps));
  };
  skylight(m, bow([-21, -72], [-31, -30], [-26, 3.5]), 4.2, s, s + 1.6, s + 4.6);
  skylight(m, bow([-47, 28], [-62, 52], [-58, 90]), 4.2, n, n + 1.5, n + 4.6);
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
  ladder(m, [79, -15.4], [15, -41], 30, TOP - 1, ANNEX);
  for (const [u, v, y] of [[-41.2, 60, n], [-10, 4, s], [-60, 40, n], [-26, -30, s], [80, -30, w]] as const) m.light(u, v - 2, y + 2.5, 14, 0.5);
}

export const SM_CENTRAL: LandmarkModel = {
  name: 'SM City Olongapo Central',
  height: 33,
  // The ground rises by some metres towards the park, so stand on the middle level and not on the lowest corner.
  footing: [[-51.34, 113]],
  source: `Outline: ${OSM}. Heights: ${HEIGHTS}. The person who asked for this model sent two drawings of the design and a drone photo of the building site. They, and a photo of the finished main entrance, show the grey and cream walls with their arrow pattern, the glass corner with the blue sign, the stepped park wall, the blue wing, the annex with rows of boards, the low hall with the plant terrace, the dark covered walkways and the plan of each part. The Philippine Star (15 September 2019) describes shaded arcades, green walls, a skylight over a gently curving hallway and covered parking at the south end.`,
  guessed: 'Only the main entrance could be matched to a photo of the finished mall. The rest follows the drawings and may differ. The sides away from the park, the roof machinery and skylights, shop names and the picture on the banner are guesses.',
  build,
};
