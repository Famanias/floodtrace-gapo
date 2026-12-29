import { wallBox, wallPoint } from './facades';
import { circle, clipRing, FOUNDATION_M, hash, insetRing, rect, type ModelBuilder, type Point, type Vec } from './kit';
import { FLAT_ROOF, HEIGHTS, OSM, PHOTO, type LandmarkModel } from './model';
import { arc, car, clump, flagpole, hedge, lampPost, metalRail, palm, tree } from './props';

const WALL = '#eadeb5';
const TRIM = '#f4eacb';
const SHADE = '#cfc19a';
/** Shadow line in a moulding. */
const LINE = '#a3946e';
const OCHRE = '#e6c37c';
const DARK = '#2a2723';
const STEEL = '#8f979b';
const WHITE_PAINT = '#efeee8';
const GLASS = '#202c34';

/** Middle of the gable along the front. */
const MID = 3;
const HALF_GABLE = 16.4;
/** Floor levels, then the ceiling over the open floors. */
const FLOORS = [0.35, 3.75, 7.05];
const CEILING = 9.9;
const [EAVES, RIDGE] = [12.2, 15.6];
/** Front of the gable, of the wings and the middle of the columns. */
const [FACE, WING, COLUMNS] = [-17.5, -15.6, -16.35];
const PARAPET = 11.8;
const DECK = 11.1;
/** The open floors step back towards the middle: distance from the middle, back wall, and front of the balcony. */
const ZONES = [
  { from: 5, to: 8.4, wall: -10.4, rail: -12.4, windows: 1 },
  { from: 8.4, to: 12.9, wall: -12.2, rail: -14.1, windows: 1 },
  { from: 12.9, to: 18.6, wall: -13.7, rail: -15.4, windows: 2 },
];
const LOBBY = -7.4;

/** Upright face in small tiles, because light at night is worked out at the corners. */
function tiles(m: ModelBuilder, outline: readonly Point[], v: number, size: number, color: string): void {
  const cell = m.detailed ? size : size * 2;
  const [us, ys] = [outline.map((p) => p[0]), outline.map((p) => p[1])];
  for (let u = Math.min(...us); u < Math.max(...us) - 0.01; u += cell) {
    for (let y = Math.min(...ys); y < Math.max(...ys) - 0.01; y += cell) {
      const piece = clipRing(outline, { u0: u, u1: u + cell, v0: y, v1: y + cell });
      for (let i = 1; i < piece.length - 1; i += 1) {
        const [a, b, c] = [piece[0]!, piece[i]!, piece[i + 1]!];
        m.tri('wall', color, [a[0], v, a[1]], [b[0], v, b[1]], [c[0], v, c[1]]);
      }
    }
  }
}

/** Window with a thick frame, a sill, a hood and, on some, a burglar grille. It is centred s metres along the wall a to b. */
function framed(m: ModelBuilder, a: Point, b: Point, s: number, y: number, width: number, height: number, grille = false): void {
  const at = wallPoint(a, b);
  const [s0, s1] = [s - width / 2, s + width / 2];
  const lit = hash(s + a[0], y + b[1]) > 0.35;
  m.glass(lit ? 'litGlass' : 'glass', GLASS, at(s0, y, 0.05), at(s1, y, 0.05), at(s1, y + height, 0.05), at(s0, y + height, 0.05));
  if (!m.detailed) return;
  wallBox(m, a, b, s0 - 0.12, s0, y, y + height, 0.17, TRIM);
  wallBox(m, a, b, s1, s1 + 0.12, y, y + height, 0.17, TRIM);
  wallBox(m, a, b, s0 - 0.24, s1 + 0.24, y - 0.14, y, 0.32, TRIM);
  wallBox(m, a, b, s0 - 0.24, s1 + 0.24, y + height, y + height + 0.16, 0.36, TRIM);
  if (!grille) return;
  const flat = (x0: number, x1: number, y0: number, y1: number) => m.quad('paint', '#d9d3c0', at(x0, y0, 0.14), at(x1, y0, 0.14), at(x1, y1, 0.14), at(x0, y1, 0.14));
  const bars = Math.round(width / 0.3);
  for (let i = 1; i < bars; i += 1) flat(s0 + (width * i) / bars - 0.014, s0 + (width * i) / bars + 0.014, y, y + height);
  flat(s0, s1, y + height * 0.33, y + height * 0.33 + 0.03);
}

/** Outdoor unit of an air conditioner on two brackets. */
function cooler(m: ModelBuilder, a: Point, b: Point, s: number, y: number, tall = false): void {
  const at = wallPoint(a, b);
  const [height, width] = [tall ? 1.3 : 0.72, 0.95];
  const [near, far] = [at(0, 0, 0), at(0, 0, 1)];
  const n: Point = [far[0] - near[0], far[1] - near[1]];
  wallBox(m, a, b, s - width / 2, s + width / 2, y, y + height, 0.52, '#e9e9e3', 'paint');
  for (let i = 0; i < (tall ? 2 : 1); i += 1) {
    const [u, v, h] = at(s - 0.14, y + 0.36 + i * 0.6, 0.55);
    m.disc(u, v, h, 0.27, n, '#33373a', 'paint', 1, m.detailed ? 12 : 6);
    if (m.detailed) m.disc(...at(s - 0.14, 0, 0.58).slice(0, 2) as Point, h, 0.09, n, '#c9ccca', 'paint', 1, 6);
  }
  if (!m.detailed) return;
  for (const x of [-0.36, 0.36]) wallBox(m, a, b, s + x - 0.03, s + x + 0.03, y - 0.09, y, 0.55, '#6d6a62', 'paint');
}

/** Dark opening with slats. */
function louvre(m: ModelBuilder, a: Point, b: Point, s0: number, s1: number, y0: number, y1: number): void {
  const at = wallPoint(a, b);
  m.quad('paint', DARK, at(s0, y0, 0.04), at(s1, y0, 0.04), at(s1, y1, 0.04), at(s0, y1, 0.04));
  if (!m.detailed) return;
  const slats = Math.round((y1 - y0) / 0.13);
  for (let i = 0; i < slats; i += 1) {
    const y = y0 + ((y1 - y0) * (i + 0.2)) / slats;
    m.quad('wall', TRIM, at(s0, y, 0.12), at(s1, y, 0.12), at(s1, y + 0.05, 0.06), at(s0, y + 0.05, 0.06));
  }
  wallBox(m, a, b, s0 - 0.05, s1 + 0.05, y1, y1 + 0.05, 0.13, TRIM);
}

/** Stain that rain has washed down from an edge. */
function stain(m: ModelBuilder, a: Point, b: Point, s: number, y: number, length: number, out: number): void {
  const at = wallPoint(a, b);
  const width = 0.012 + 0.032 * hash(s, y);
  m.tri('wall', '#d8cba4', at(s, y - length, out), at(s + width, y, out), at(s - width, y, out));
}

/** Christmas star lantern (parol) that faces -v. */
function star(m: ModelBuilder, u: number, v: number, y: number, radius: number, turnDeg = 0): void {
  m.within(u, v, y, turnDeg, () => {
    const rim = Array.from({ length: 10 }, (_, i): Point => {
      const angle = Math.PI / 2 + (i / 10) * Math.PI * 2;
      const r = i % 2 ? radius * 0.42 : radius;
      return [Math.cos(angle) * r, Math.sin(angle) * r];
    });
    rim.forEach((p, i) => {
      const q = rim[(i + 1) % 10]!;
      const color = i % 2 ? '#e4e2da' : '#fbf7ea';
      m.tri('lamp', color, [0, -radius * 0.3, 0], [p[0], 0, p[1]], [q[0], 0, q[1]]);
      m.tri('lamp', color, [0, radius * 0.3, 0], [q[0], 0, q[1]], [p[0], 0, p[1]]);
    });
  });
}

/** Ceiling lamp that also lights what is around it. */
function downlight(m: ModelBuilder, u: number, v: number, y: number, strength = 0.7): void {
  if (m.detailed) m.box(u, v, y - 0.07, 1.1, 0.24, 0.05, '#fff1d2', 'lamp');
  m.light(u, v, y - 0.4, 6.5, strength);
}

/** The body: outer walls that step back behind the columns, with windows on the sides and the back. */
function body(m: ModelBuilder, outline: Point[]): void {
  const edge = clipRing(outline, { v0: WING });
  const inner = insetRing(edge, 0.35);
  const front = edge.findIndex((p, i) => Math.abs(p[1] - WING) < 0.1 && Math.abs(edge[(i + 1) % edge.length]![1] - WING) < 0.1);
  const right = front + 1;
  // Walls of the open floors, from left to right.
  const niche: Point[] = [];
  for (const s of [-1, 1]) {
    const list = s < 0 ? [...ZONES].reverse() : ZONES;
    for (const { from, to, wall } of list) for (const x of s < 0 ? [-to, -from] : [from, to]) niche.push([MID + x, wall]);
    if (s < 0) niche.push([MID - ZONES[0]!.from, LOBBY], [MID + ZONES[0]!.from, LOBBY]);
  }
  const [left0, right0] = [niche[0]!, niche.at(-1)!];
  const foot = [...inner.slice(0, right), [left0[0], WING + 0.35] as Point, ...niche, [right0[0], WING + 0.35] as Point, ...inner.slice(right)];
  foot.forEach((a, i) => {
    const b = foot[(i + 1) % foot.length]!;
    // The middle recess lies deepest in the shadow.
    const color = a[1] > ZONES[0]!.wall - 0.1 && b[1] > ZONES[0]!.wall - 0.1 && Math.abs(a[0] - MID) < 5.1 && Math.abs(b[0] - MID) < 5.1 ? '#bdad86' : WALL;
    const pieces = m.detailed ? Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4)) : 1;
    const at = wallPoint(a, b);
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let n = 0; n < pieces; n += 1) {
      const [s0, s1] = [(length * n) / pieces, (length * (n + 1)) / pieces];
      const levels = [-FOUNDATION_M, ...FLOORS, CEILING];
      for (let k = 0; k < levels.length - 1; k += 1) m.quad('wall', color, at(s0, levels[k]!, 0), at(s1, levels[k]!, 0), at(s1, levels[k + 1]!, 0), at(s0, levels[k + 1]!, 0));
    }
  });

  // Attic storey with a coping, its underside is the ceiling of the open floors.
  m.loft('wall', WALL, edge, CEILING, edge, PARAPET);
  m.cap('wall', '#6f634d', edge, CEILING, false);
  const ledge = insetRing(edge, -0.12);
  const inside = insetRing(edge, 0.42);
  m.loft('wall', TRIM, ledge, PARAPET, ledge, PARAPET + 0.16);
  edge.forEach((_, i) => {
    const n = (i + 1) % edge.length;
    m.quad('wall', TRIM, [...ledge[i]!, PARAPET + 0.16], [...ledge[n]!, PARAPET + 0.16], [...inside[n]!, PARAPET + 0.16], [...inside[i]!, PARAPET + 0.16]);
    m.quad('wall', SHADE, [...edge[i]!, PARAPET], [...edge[n]!, PARAPET], [...ledge[n]!, PARAPET], [...ledge[i]!, PARAPET]);
  });
  m.loft('wall', SHADE, [...inside].reverse(), DECK, [...inside].reverse(), PARAPET + 0.16);
  m.cap('deck', FLAT_ROOF, inside, DECK);
  m.band(edge, CEILING, CEILING + 0.28, TRIM, 0.16);
  if (m.detailed) m.band(edge, PARAPET - 0.55, PARAPET - 0.43, SHADE, 0.07);

  // Sides and back: piers and floor bands stand proud, so the windows lie in real recesses.
  inner.forEach((a, i) => {
    if (i === front) return;
    const b = inner[(i + 1) % inner.length]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const at = wallPoint(a, b);
    if (length < 6) return;
    const bays = Math.round(length / 3.8);
    const bay = length / bays;
    // The light well at the back has only small windows.
    const well = i === front + 2 || i === front + 4;
    wallBox(m, a, b, 0, length, -FOUNDATION_M, 0.75, 0.24, SHADE, 'concrete');
    for (const y of FLOORS.slice(1)) {
      wallBox(m, a, b, 0, length, y - 0.32, y + 0.04, 0.3, TRIM);
      if (m.detailed) wallBox(m, a, b, 0, length, y - 0.5, y - 0.32, 0.17, SHADE);
    }
    for (let n = 0; n <= bays; n += 1) {
      const s = Math.min(length - 0.25, Math.max(0.25, n * bay));
      wallBox(m, a, b, s - 0.25, s + 0.25, -FOUNDATION_M, CEILING, 0.35, WALL);
      if (m.detailed && n % 3 === 1) {
        m.bar('paint', '#d5c9a4', at(s + 0.4, 0.1, 0.12), at(s + 0.4, CEILING, 0.12), 0.07, 0.07, 6);
        for (const y of [1.6, 5.2, 8.6]) wallBox(m, a, b, s + 0.29, s + 0.51, y, y + 0.07, 0.21, STEEL, 'paint');
      }
      if (n === bays) continue;
      const middle = (n + 0.5) * bay;
      FLOORS.forEach((floor, k) => {
        const roll = hash(i * 7.1 + n * 2.3, k * 5.9);
        if (k === 0 && roll > 0.86) {
          // Service door under a small canopy.
          wallBox(m, a, b, middle - 0.6, middle + 0.6, 0.1, 2.35, 0.08, '#5e4b38', 'wood');
          wallBox(m, a, b, middle - 0.9, middle + 0.9, 2.5, 2.64, 0.95, TRIM);
          return;
        }
        framed(m, a, b, middle, floor + (well ? 1.35 : 0.95), well ? 1.2 : bay - 1.35, well ? 0.9 : 1.5, k === 0 || roll > 0.7);
        if (m.detailed && roll < 0.4) cooler(m, a, b, middle + (roll - 0.2) * 3, floor + 0.08);
      });
      if (m.detailed) for (let k = 0; k < 2; k += 1) stain(m, a, b, (n + 0.2 + 0.55 * k) * bay, PARAPET, 0.6 + hash(n, k + i) * 0.9, 0.39);
    }
    if (m.detailed) {
      const y = 2.98;
      m.bar('paint', '#9b9686', at(0.4, y, 0.4), at(length - 0.4, y, 0.4), 0.03, 0.03, 5);
      wallBox(m, a, b, bay * 0.5 - 1.55, bay * 0.5 - 1.2, 1.1, 1.8, 0.2, STEEL, 'paint');
    }
  });
}

/** Closed ends of the front: a blank wall with ochre panels on the left, windows on the right. */
function wings(m: ModelBuilder): void {
  const v = WING + 0.35;
  for (const [u0, u1] of [[-21.4, MID - 18.6], [MID + 18.6, 23.28]] as const) {
    const [a, b]: [Point, Point] = [[u0, v], [u1, v]];
    const width = u1 - u0;
    wallBox(m, a, b, 0, width, -FOUNDATION_M, 0.8, 0.3, SHADE, 'concrete');
    tiles(m, rect(u0 - 0.3, u1, 0.8, CEILING), v - 0.2, 2.2, WALL);
    m.quad('wall', WALL, [u0 - 0.3, v, 0.8], [u0 - 0.3, v - 0.2, 0.8], [u0 - 0.3, v - 0.2, CEILING], [u0 - 0.3, v, CEILING]);
    for (const s of [0, 1]) m.quad('wall', WALL, [s ? u1 : u0, v - 0.2, 0.8], [s ? u1 : u0, v, 0.8], [s ? u1 : u0, v, CEILING], [s ? u1 : u0, v - 0.2, CEILING]);
    const out: [Point, Point] = [[u0, v - 0.2], [u1, v - 0.2]];
    for (const y of FLOORS.slice(1)) wallBox(m, ...out, -0.3, width, y - 0.12, y, 0.07, SHADE);
    if (width > 4) {
      wallBox(m, ...out, 0.5, 3.9, 6.4, 9.7, 0.08, OCHRE);
      wallBox(m, ...out, 1.7, 2.7, 8.55, 9.4, 0.14, TRIM);
      for (const s of [1.5, 2.9]) framed(m, [u0, v - 0.28], [u1, v - 0.28], s, 7.2, 0.8, 1.05);
      wallBox(m, ...out, 4.3, 5.2, 7.1, 8.2, 0.08, OCHRE);
      wallBox(m, ...out, 0.5, 3.9, 1, 5.6, 0.06, OCHRE);
      for (const s of [1.4, 3]) framed(m, [u0, v - 0.26], [u1, v - 0.26], s, 4.1, 0.9, 1.1);
    } else for (const y of FLOORS) framed(m, ...out, width / 2, y + 0.95, 1, 1.4, true);
    if (m.detailed) for (let i = 0; i < width; i += 1) stain(m, ...out, 0.3 + i, CEILING, 0.7 + hash(i, u0) * 1.4, 0.05);
  }
}

/** Balconies, doors, windows and lamps of the three open floors on one side of the middle. */
function openFloors(m: ModelBuilder, side: 1 | -1): void {
  for (const zone of ZONES) {
    const [u0, u1] = side < 0 ? [MID - zone.to, MID - zone.from] : [MID + zone.from, MID + zone.to];
    const [a, b]: [Point, Point] = [[u0, zone.wall], [u1, zone.wall]];
    const width = u1 - u0;
    const middle = (u0 + u1) / 2;
    // The end towards the middle, where the next balcony lies further back.
    const end = side < 0 ? u1 : u0;
    FLOORS.forEach((floor, k) => {
      for (let n = 0; n < zone.windows; n += 1) {
        const s = ((n + 0.5) * width) / zone.windows;
        const w = Math.min(3.1, width / zone.windows - 0.75);
        if (zone.windows > 1 && n === (side < 0 ? 1 : 0)) {
          // Panelled door beside a narrow window.
          wallBox(m, a, b, s - 1.05, s - 0.05, floor, floor + 2.25, 0.08, '#6b4a30', 'wood');
          wallBox(m, a, b, s - 1.15, s + 0.05, floor + 2.25, floor + 2.37, 0.15, TRIM);
          framed(m, a, b, s + 0.7, floor + 1, 0.9, 1.3);
        } else framed(m, a, b, s, floor + 0.95, w, 1.5, k < 2);
      }
      downlight(m, middle, (zone.wall + zone.rail) / 2, k === 2 ? CEILING : FLOORS[k + 1]! - 0.42, 0.75);
      if (k === 0) return;
      // Slab with stepped mouldings under it, then the solid front.
      const reach = zone.rail;
      m.block(rect(u0, u1, reach + 0.12, zone.wall), floor - 0.4, floor, TRIM);
      m.block(rect(u0, u1, reach + 0.42, zone.wall), floor - 0.62, floor - 0.4, SHADE);
      if (m.detailed) m.block(rect(u0, u1, reach + 0.75, zone.wall), floor - 0.84, floor - 0.62, WALL);
      const [low, high] = [floor - 0.2, floor + 1.02];
      const pieces = m.detailed ? 3 : 1;
      for (let i = 0; i < pieces; i += 1) m.block(rect(u0 + (width * i) / pieces, u0 + (width * (i + 1)) / pieces, reach, reach + 0.16), low, high, WALL);
      m.block(rect(Math.min(end, end - side * 0.16), Math.max(end, end - side * 0.16), reach, zone.wall), low, high, WALL);
      m.block(rect(u0 - 0.05, u1 + 0.05, reach - 0.06, reach + 0.22), high, high + 0.09, TRIM);
      const [fa, fb]: [Point, Point] = [[u0, reach], [u1, reach]];
      const slot = side < 0 ? width - 1.25 : 0.35;
      louvre(m, fa, fb, slot, slot + 0.9, floor + 0.12, floor + 0.78);
      if (m.detailed) for (let i = 0; i < 4; i += 1) stain(m, fa, fb, 0.4 + (width - 0.8) * hash(i, floor + u0), high, 0.4 + hash(u0, i) * 0.6, 0.03);
      if (hash(u0, k) > 0.35) cooler(m, a, b, side < 0 ? 0.65 : width - 0.65, floor + 0.7, k === 1);
    });
  }
}

/** Tall round columns on square pedestals. */
function column(m: ModelBuilder, u: number): void {
  const y = Math.max(0, m.ground(u, COLUMNS));
  const ring = (half: number) => rect(u - half, u + half, COLUMNS - half, COLUMNS + half);
  m.block(ring(0.86), -FOUNDATION_M, y + 0.16, SHADE, SHADE, 'concrete');
  m.block(ring(0.78), y + 0.1, y + 0.95, TRIM);
  m.block(ring(0.85), y + 0.95, y + 1.07, TRIM);
  const [low, high] = [y + 1.07, 9.1];
  const shaft = Array.from({ length: 6 }, (_, i): [number, number] => [0.6 - 0.05 * (i / 5), low + 0.22 + ((high - low - 0.22) * i) / 5]);
  m.turned('wall', TRIM, [[0.72, low], [0.72, low + 0.12], [0.6, low + 0.22], ...shaft.slice(1), [0.64, 9.14], [0.64, 9.24], [0.56, 9.3], [0.6, 9.5], [0.78, 9.72]], 24, u, COLUMNS);
  m.block(ring(0.84), 9.72, CEILING + 0.02, TRIM);
}

/** The wide gable: a thick plate with stepped edges and a half sun behind a square. */
function gable(m: ModelBuilder): void {
  const [l, r] = [MID - HALF_GABLE, MID + HALF_GABLE];
  const back = 4;
  const slope = (RIDGE - EAVES) / HALF_GABLE;
  /** Outline of the gable, drawn in by d metres at the top and the sides. */
  const outline = (d: number, foot = CEILING): Point[] => [[l + d, foot], [r - d, foot], [r - d, EAVES - d * 0.98], [MID, RIDGE - d * 1.02], [l + d, EAVES - d * 0.98]];
  tiles(m, outline(1.3), FACE + 0.2, 1.7, WALL);
  // Two raised steps run up the sides and along the slopes.
  for (const [d0, d1, v] of [[0, 0.95, FACE], [0.93, 1.06, FACE + 0.13], [1.04, 1.34, FACE + 0.06]] as const) {
    const groove = d1 - d0 < 0.2;
    const [outer, inner] = [outline(d0), outline(d1)];
    for (const [i, j] of [[1, 2], [2, 3], [3, 4], [4, 0]] as const) {
      const pieces = m.detailed && i !== 1 && j !== 0 ? 6 : 1;
      const mix = (p: Point, q: Point, t: number): Point => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
      for (let n = 0; n < pieces; n += 1) {
        const [a, b] = [mix(outer[i]!, outer[j]!, n / pieces), mix(outer[i]!, outer[j]!, (n + 1) / pieces)];
        const [c, d] = [mix(inner[i]!, inner[j]!, (n + 1) / pieces), mix(inner[i]!, inner[j]!, n / pieces)];
        m.quad('wall', groove ? LINE : TRIM, [a[0], v, a[1]], [b[0], v, b[1]], [c[0], v, c[1]], [d[0], v, d[1]]);
        if (!groove) m.quad('wall', SHADE, [c[0], v, c[1]], [c[0], FACE + 0.2, c[1]], [d[0], FACE + 0.2, d[1]], [d[0], v, d[1]]);
      }
    }
  }
  m.extrude('wall', WALL, outline(0), FACE + 0.24, FACE + 0.55);
  for (const u of [l, r]) m.quad('wall', TRIM, ...(u === l ? [[u, FACE + 0.55, CEILING], [u, FACE, CEILING], [u, FACE, EAVES], [u, FACE + 0.55, EAVES]] : [[u, FACE, CEILING], [u, FACE + 0.55, CEILING], [u, FACE + 0.55, EAVES], [u, FACE, EAVES]]) as [Vec, Vec, Vec, Vec]);
  // Coping on the slopes.
  for (const s of [-1, 1]) {
    const e = MID + s * (HALF_GABLE + 0.12);
    const cope: Point[] = [[e, EAVES - 0.02], [MID, RIDGE - 0.02], [MID, RIDGE + 0.12], [e, EAVES + 0.12]];
    m.extrude('wall', TRIM, s > 0 ? cope : [...cope].reverse(), FACE - 0.12, FACE + 0.65);
  }
  // Soffit and a beam behind the plate, so the gable has a body above the columns.
  m.block(rect(l, r, FACE, FACE + 0.18), CEILING, CEILING + 0.34, TRIM);
  m.block(rect(l + 0.02, r - 0.02, FACE + 0.5, WING), CEILING - 0.02, PARAPET, WALL);

  const base = 10.75;
  const steps = m.detailed ? 28 : 14;
  m.extrude('wall', TRIM, arc(3.45, 0, 180, steps, MID, base), FACE + 0.1, FACE + 0.2);
  m.extrude('wall', OCHRE, arc(2.95, 0, 180, steps, MID, base), FACE + 0.02, FACE + 0.2);
  m.box(MID, FACE + 0.02, base - 0.36, 2.26, 0.16, 2.3, LINE);
  m.box(MID, FACE - 0.02, base - 0.24, 2, 0.24, 2.06, '#ecd097');
  m.box(MID + 1.95, FACE + 0.03, base + 0.92, 1.7, 0.1, 0.09, LINE);
  const line: [Point, Point] = [[l, FACE], [r, FACE]];
  if (m.detailed) {
    // Rain streaks follow the slope of the coping.
    for (let i = 0; i < 34; i += 1) {
      const s = 0.5 + (i + hash(i, 3)) * 0.94;
      stain(m, ...line, s, RIDGE - 0.05 - Math.abs(s - HALF_GABLE) * slope, 0.35 + hash(i, 8) * 1, 0.035);
    }
  }

  // Steel roof behind it, in runs of slightly different age.
  const roof = (x: number, lift = 0) => RIDGE - 0.55 - Math.abs(x) * slope + lift;
  const start = FACE + 0.55;
  m.extrude('wall', WALL, [[l + 0.1, DECK - 0.2], [r - 0.1, DECK - 0.2], [r - 0.1, roof(HALF_GABLE, -0.08)], [MID, roof(0, -0.08)], [l + 0.1, roof(HALF_GABLE, -0.08)]], start, back);
  const runs = m.detailed ? 7 : 1;
  const shades = ['#9d9a86', '#a7a38e', '#94907b', '#a19b83', '#8f8d7c', '#a5a08a', '#989581'];
  const reach = HALF_GABLE - 0.02;
  for (let i = 0; i < runs; i += 1) {
    const [v0, v1] = [start + ((back + 0.4 - start) * i) / runs, start + ((back + 0.4 - start) * (i + 1)) / runs];
    const color = shades[i]!;
    m.quad('sheet', color, [MID - reach, v1, roof(reach)], [MID - reach, v0, roof(reach)], [MID, v0, roof(0)], [MID, v1, roof(0)]);
    m.quad('sheet', color, [MID + reach, v0, roof(reach)], [MID + reach, v1, roof(reach)], [MID, v1, roof(0)], [MID, v0, roof(0)]);
  }
  m.extrude('sheet', '#7f7c6b', [[MID - 0.5, roof(0.5, 0.05)], [MID + 0.5, roof(0.5, 0.05)], [MID, roof(0, 0.14)]], start, back + 0.45);
  m.pane(MID, back, 12.6, 2.2, 1.1, [0, 1], false, 'paint', DARK);
  for (const s of [-1, 1]) {
    const e = MID + s * (reach + 0.08);
    m.box(e + s * 0.05, (WING + 0.5 + back) / 2, roof(reach) - 0.16, 0.24, back - WING - 0.5, 0.18, STEEL, 'paint');
    if (!m.detailed) continue;
    // Translucent sheets and whirling vents let light and heat through the roof.
    for (const v of [-11.5, -6.5, -1.5]) {
      const [x0, x1] = [5, 9.5];
      const corners: Vec[] = [[MID + s * x1, v, roof(x1, 0.06)], [MID + s * x1, v + s * 0.95, roof(x1, 0.06)], [MID + s * x0, v + s * 0.95, roof(x0, 0.06)], [MID + s * x0, v, roof(x0, 0.06)]];
      m.quad('sheet', '#c8d2cf', corners[0]!, corners[1]!, corners[2]!, corners[3]!);
    }
    for (const v of [-13.5, -4, 1.6]) {
      const [u, y] = [MID + s * 2.2, roof(2.2)];
      m.turned('panel', '#b7bcbc', [[0.2, y - 0.1], [0.2, y + 0.22], [0.34, y + 0.36], [0.34, y + 0.5], [0.05, y + 0.66]], 10, u, v);
    }
  }
}

/** White wire lattice with rosettes that hangs under the gable for the feasts. */
function swag(m: ModelBuilder, u0: number, u1: number): void {
  const v = FACE + 0.35;
  const mid = (u0 + u1) / 2;
  const depth = (u: number) => 0.32 + 1.25 * (Math.abs(u - mid) / ((u1 - u0) / 2));
  const strip = (a: Point, b: Point, w: number) => {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const [du, dy] = [((b[1] - a[1]) / length) * w, ((b[0] - a[0]) / length) * w];
    const corners: Vec[] = [[a[0] + du, v, a[1] - dy], [b[0] + du, v, b[1] - dy], [b[0] - du, v, b[1] + dy], [a[0] - du, v, a[1] + dy]];
    m.quad('paint', WHITE_PAINT, corners[0]!, corners[1]!, corners[2]!, corners[3]!);
  };
  const count = Math.round((u1 - u0) / 0.42);
  for (let i = 0; i <= count; i += 1) {
    const u = u0 + ((u1 - u0) * i) / count;
    strip([u, CEILING - depth(u)], [u, CEILING], i % 4 ? 0.014 : 0.03);
  }
  for (let y = 0.35; y < 1.5; y += 0.3) {
    const x = Math.max(0, ((y - 0.32) / 1.25) * ((u1 - u0) / 2));
    strip([u0, CEILING - y], [mid - x, CEILING - y], 0.014);
    strip([mid + x, CEILING - y], [u1, CEILING - y], 0.014);
  }
  strip([u0, CEILING - depth(u0)], [mid, CEILING - 0.32], 0.035);
  strip([mid, CEILING - 0.32], [u1, CEILING - depth(u1)], 0.035);
  for (const t of [0.05, 0.2, 0.35, 0.65, 0.8, 0.95]) {
    const u = u0 + (u1 - u0) * t;
    const ring = arc(0.24, 0, 360, 8, u, CEILING - depth(u) - 0.02);
    for (let i = 0; i < 8; i += 1) strip(ring[i]!, ring[i + 1]!, 0.022);
    m.disc(u, v - 0.02, CEILING - depth(u) - 0.02, 0.09, [0, -1], '#fff6dc', 'lamp', 1, 6);
  }
}

/** Glazed half-round canopy over the terrace, on a cream beam between the middle columns. */
function archCanopy(m: ModelBuilder): void {
  const [half, base, rise] = [3.7, 7.42, 1.95];
  const [front, back] = [-15.7, -9.6];
  for (const s of [-1, 1]) m.block(rect(Math.min(MID + s * half, MID + s * 5.4), Math.max(MID + s * half, MID + s * 5.4), front + 0.05, back), 6.55, 6.85, TRIM);
  m.block(rect(MID - 5, MID + 5, front - 0.15, front + 0.25), 6.4, base, WALL);
  m.block(rect(MID - 5.05, MID + 5.05, front - 0.22, front + 0.32), base, base + 0.1, TRIM);
  for (const s of [-1, 1]) m.block(rect(MID + s * half - 0.14, MID + s * half + 0.14, front, back), 6.8, base + 0.05, WALL);
  const steps = m.detailed ? 12 : 8;
  const curve = (i: number, scale = 1): Point => {
    const angle = Math.PI - (i / steps) * Math.PI;
    return [MID + Math.cos(angle) * half * scale, base + 0.08 + Math.sin(angle) * rise * scale];
  };
  const lengths = m.detailed ? 4 : 1;
  for (let i = 0; i < steps; i += 1) {
    const [p, q] = [curve(i), curve(i + 1)];
    for (let n = 0; n < lengths; n += 1) {
      const [v0, v1] = [front + ((back - front) * n) / lengths, front + ((back - front) * (n + 1)) / lengths];
      m.glass('litGlass', '#6f8791', [p[0], v0, p[1]], [q[0], v0, q[1]], [q[0], v1, q[1]], [p[0], v1, p[1]]);
      if (m.detailed) m.glass('litGlass', '#6f8791', [q[0], v0, q[1]], [p[0], v0, p[1]], [p[0], v1, p[1]], [q[0], v1, q[1]]);
    }
    // The round front, a fan of panes.
    m.tri('glass', '#4b5f69', [MID, front + 0.02, base + 0.08], [q[0], front + 0.02, q[1]], [p[0], front + 0.02, p[1]]);
    m.bar('paint', TRIM, [p[0], front, p[1]], [q[0], front, q[1]], 0.09, 0.09, m.detailed ? 6 : 4);
    if (!m.detailed) continue;
    const [e, f] = [curve(i, 0.5), curve(i + 1, 0.5)];
    m.bar('paint', TRIM, [e[0], front, e[1]], [f[0], front, f[1]], 0.05, 0.05, 5);
    if (i % 2 === 0 && i) m.bar('paint', TRIM, [...[e[0], front, e[1]]] as Vec, [p[0], front, p[1]], 0.05, 0.05, 5);
    for (let n = 1; n <= lengths; n += 1) {
      const v = front + ((back - front) * n) / lengths;
      m.bar('paint', '#d9d5c4', [p[0], v, p[1]], [q[0], v, q[1]], 0.05, 0.05, 4);
    }
  }
  // Wire flower in front of the arch.
  if (m.detailed) for (let i = 0; i < 6; i += 1) {
    const angle = (i / 6) * Math.PI * 2 + Math.PI / 6;
    const tip = (r: number, turn: number): Vec => [MID + Math.cos(angle + turn) * r, front - 0.18, base + 1.05 + Math.sin(angle + turn) * r];
    m.bar('lamp', '#fbf7ea', tip(0.12, 0), tip(0.45, 0.4), 0.025, 0.025, 4);
    m.bar('lamp', '#fbf7ea', tip(0.45, 0.4), tip(0.72, 0), 0.025, 0.025, 4);
    m.bar('lamp', '#fbf7ea', tip(0.72, 0), tip(0.45, -0.4), 0.025, 0.025, 4);
    m.bar('lamp', '#fbf7ea', tip(0.45, -0.4), tip(0.12, 0), 0.025, 0.025, 4);
  }
  m.light(MID, front - 0.8, base + 1.4, 6, 0.8);
}

/** Round city seal built from small flat shapes, seen from -v. */
function seal(m: ModelBuilder, u: number, v: number, y: number, r: number): void {
  const round = m.detailed ? 28 : 14;
  const plate = (radius: number, color: string, out: number) => m.disc(u, v - out, y, radius, [0, -1], color, 'paint', 1, round);
  m.extrude('paint', '#17305f', arc(r, 0, 360, round, u, y).slice(0, -1), v - 0.08, v);
  plate(r * 0.97, '#d5a93a', 0.1);
  plate(r * 0.9, '#1d4796', 0.125);
  if (!m.detailed) {
    plate(r * 0.55, '#8fb8dc', 0.15);
    return;
  }
  // Ticks stand for the ring of letters.
  for (let i = 0; i < 26; i += 1) {
    const angle = (i / 26) * Math.PI * 2;
    if (i % 13 === 0) continue;
    const at = (radius: number, turn: number): Vec => [u + Math.cos(angle + turn) * radius * r, v - 0.15, y + Math.sin(angle + turn) * radius * r];
    m.quad('paint', '#f3efe0', at(0.7, -0.07), at(0.82, -0.06), at(0.82, 0.06), at(0.7, 0.07));
  }
  plate(r * 0.63, '#d5a93a', 0.15);
  plate(r * 0.58, '#9cc5e6', 0.175);
  const s = r * 0.58;
  const poly = (points: Point[], color: string, out: number) => {
    for (let i = 1; i < points.length - 1; i += 1) m.tri('paint', color, ...([points[0]!, points[i]!, points[i + 1]!].map(([x, h]): Vec => [u + x * s, v - out, y + h * s]) as [Vec, Vec, Vec]));
  };
  // Sun over green hills, the bay, and a white ship.
  poly(arc(0.3, 0, 360, 12, 0, 0.36).slice(0, -1), '#f4c53d', 0.2);
  poly([[-0.97, 0], [-0.1, 0], [-0.5, 0.42]], '#2f7a41', 0.225);
  poly([[-0.2, 0], [0.97, 0], [0.42, 0.5]], '#3c8c4c', 0.23);
  poly(arc(0.97, 180, 360, 14), '#2358a6', 0.225);
  poly([[-0.42, -0.42], [0.34, -0.42], [0.52, -0.14], [-0.52, -0.14]], '#f5f3ea', 0.25);
  poly([[-0.2, -0.14], [0.16, -0.14], [0.16, 0.1], [-0.2, 0.1]], '#f5f3ea', 0.25);
  poly([[-0.05, 0.1], [0.05, 0.1], [0.05, 0.3], [-0.05, 0.3]], '#ce1126', 0.25);
}

/** The projecting balcony with the name, and the flag that leans out from it. */
function nameBalcony(m: ModelBuilder): void {
  const [u0, u1, front, back] = [MID - 5.75, MID + 5.75, -20.15, LOBBY];
  const [low, high] = [3, 5.1];
  m.block(rect(u0 + 0.1, u1 - 0.1, front + 0.1, back), low, low + 0.36, SHADE);
  // The front in tiles for the light at night; the sides run back to the columns.
  tiles(m, rect(u0, u1, low, high), front, 1.15, WALL);
  m.block(rect(u0, u1, front + 0.02, front + 0.26), low, high, WALL);
  for (const u of [u0, u1 - 0.26]) for (let i = 0; i < 2; i += 1) m.block(rect(u, u + 0.26, front + 0.26 + i * 2.2, front + 2.46 + i * 2.2), low, high, WALL);
  m.block(rect(u0 - 0.05, u1 + 0.05, front - 0.06, front + 0.32), high, high + 0.1, TRIM);
  for (const u of [u0 - 0.05, u1 - 0.32]) m.block(rect(u, u + 0.37, front + 0.32, -15.6), high, high + 0.1, TRIM);
  const lip = low + 0.12;
  m.block(rect(u0 - 0.04, u1 + 0.04, front - 0.05, front), low, lip, TRIM);
  const corners: Point[] = [[u0 + 0.12, -16.9], [u0 + 0.12, front + 0.12], [MID, front + 0.12], [u1 - 0.12, front + 0.12], [u1 - 0.12, -16.9]];
  metalRail(m, m.detailed ? [corners[0]!, corners[1]!, [MID - 2.8, front + 0.12], corners[2]!, [MID + 2.8, front + 0.12], corners[3]!, corners[4]!] : corners, high + 0.08, 0.6, '#a3abae', 3);
  // Capitals in layers, so they stand off the wall like cast letters.
  const nameAt = MID - 0.75;
  for (const out of m.detailed ? [0, 0.035, 0.07] : [0]) m.sign('OLONGAPO CITY HALL', nameAt, front - out, 3.42, 0.52, [0, -1], out < 0.07 ? '#1d1a17' : DARK, 'paint');
  seal(m, nameAt, front, 4.56, 0.44);
  if (m.detailed) {
    const line: [Point, Point] = [[u0, front], [u1, front]];
    for (let i = 0; i < 16; i += 1) stain(m, ...line, 0.3 + (i + hash(i, 1)) * 0.68, high, 0.3 + hash(i, 2) * 0.9, 0.035);
  }
  // Pots with small trees behind the railing.
  for (const [i, x] of [-4.7, -2.3, 0.4, 2.9, 4.8].entries()) {
    const [u, v] = [MID + x, front + 1.05];
    m.turned('concrete', '#a5583d', [[0.26, low + 0.36], [0.42, low + 1.3]], 10, u, v);
    const size = 0.42 + 0.14 * hash(i, 4);
    m.bar('wood', '#6e5c48', [u, v, 4.3], [u, v, 5.9 + size], 0.05, 0.03, 5);
    for (const [du, dv, dy] of [[0, 0, 0.75], [0.35, 0.1, 0.35], [-0.35, -0.1, 0.2]] as const) if (m.detailed || dy > 0.7) clump(m, u + du, v + dv, 5.55 + dy, size * (m.detailed ? 1 : 1.5), i % 2 ? '#5d8a3a' : '#6f9a45', 1);
  }
  // The flag hangs from a pole that leans out over the name.
  const [foot, tip]: [Vec, Vec] = [[nameAt - 0.75, front, 4.85], [nameAt - 2.2, front - 1.4, 6.8]];
  m.bar('paint', '#c9b78a', foot, tip, 0.035, 0.025, 6);
  const cloth = (s: number, t: number): Vec => {
    const along = 0.42 + 0.56 * s;
    return [foot[0] + (tip[0] - foot[0]) * along - t * 0.35 + Math.sin(t * 4 + s * 3) * 0.07, foot[1] + (tip[1] - foot[1]) * along + Math.sin(t * 5 + s * 4) * 0.09, foot[2] + (tip[2] - foot[2]) * along - t * 1.35];
  };
  const folds = m.detailed ? 5 : 2;
  for (let i = 0; i < folds; i += 1) for (const [s0, s1, color] of [[0, 0.5, '#ce1126'], [0.5, 1, '#0038a8']] as const) {
    const [a, b, c, d] = [cloth(s0, i / folds), cloth(s0, (i + 1) / folds), cloth(s1, (i + 1) / folds), cloth(s1, i / folds)];
    m.quad('paint', color, a, b, c, d);
    m.quad('paint', color, d, c, b, a);
  }
  for (const u of [-3.6, 0, 3.6]) {
    downlight(m, MID + u, -18.2, low, 0.8);
    m.light(MID + u, front - 1.9, 3.1, 4.5, 0.75);
  }
}

/** The recess in the middle: entrance steps, glass doors, a gallery and windows far back in the shadow. */
function lobby(m: ModelBuilder): void {
  const half = ZONES[0]!.from;
  const [a, b]: [Point, Point] = [[MID - half, LOBBY], [MID + half, LOBBY]];
  for (let i = 0; i < 2; i += 1) m.block(rect(MID - 9 + i * 0.1, MID + 9 - i * 0.1, -14.2 + i * 0.4, LOBBY), i ? 0.1 : -1, 0.26 * (i + 1), '#a59a88', '#b3a996', 'concrete');
  wallBox(m, a, b, 0.3, 2 * half - 0.3, 0.4, 2.95, 0.05, '#4a433a', 'paint');
  for (let i = 0; i < 4; i += 1) {
    const at = wallPoint(a, b);
    const s = 1.4 + i * 1.8;
    m.glass('litGlass', '#33444d', at(s, 0.56, 0.1), at(s + 1.65, 0.56, 0.1), at(s + 1.65, 2.7, 0.1), at(s, 2.7, 0.1));
    if (m.detailed) wallBox(m, a, b, s - 0.1, s, 0.5, 2.8, 0.2, STEEL, 'paint');
  }
  for (const k of [1, 2]) for (let i = 0; i < 3; i += 1) framed(m, a, b, 1.75 + i * 3.25, FLOORS[k]! + (k === 1 ? 0.1 : 0.95), 2.4, k === 1 ? 2.3 : 1.5);
  // Gallery on the top floor.
  m.block(rect(MID - half, MID + half, -9.3, LOBBY), FLOORS[2]! - 0.4, FLOORS[2]!, TRIM);
  m.block(rect(MID - half, MID + half, -9.5, -9.3), FLOORS[2]! - 0.45, FLOORS[2]! + 1, WALL);
  for (const u of [-3, 0, 3]) {
    downlight(m, MID + u, -11.4, CEILING, 0.8);
    downlight(m, MID + u, -10.4, 3, 0.9);
  }
  if (m.detailed) for (let u = -4; u <= 4; u += 2) m.box(MID + u, -12.4, CEILING - 0.22, 0.22, 7, 0.24, '#6f6350');
  // Potted palms beside the way in.
  for (const u of m.detailed ? [-4.3, 4.3] : []) {
    m.turned('concrete', '#a5583d', [[0.3, 0.2], [0.44, 0.85]], 10, MID + u, -15);
    palm(m, MID + u, -15, 2, 0.75);
  }
}

/** What stands on the flat roof: a raised hall roof, a stair head, tanks, coolers, ducts, pipes and masts. */
function rooftop(m: ModelBuilder): void {
  // Clerestory over the hall at the back.
  const [u0, u1, v0, v1] = [-17, -2.5, 8, 18.4];
  m.block(rect(u0, u1, v0, v1), DECK - 0.2, 12.5, WALL);
  m.gable(u0, u1, v0, v1, 12.5, 14, '#7f8f8a', WALL, 0.55);
  for (const [v, n] of [[v0, -1], [v1, 1]] as const) for (let u = u0 + 1.6; u < u1 - 1; u += 2.3) m.pane(u, v, 11.65, 1.5, 0.55, [0, n]);
  m.bar('sheet', '#6d7b77', [u0 - 0.5, (v0 + v1) / 2, 14], [u1 + 0.5, (v0 + v1) / 2, 14], 0.16, 0.16, 6);
  // Stair head with a door and its own coping.
  m.block(rect(0.6, 5, 13.6, 18), DECK - 0.2, 13.9, WALL, '#b4b0a4');
  m.band(rect(0.6, 5, 13.6, 18), 13.7, 14, TRIM, 0.18);
  m.pane(2.8, 13.6, DECK, 1.1, 2.1, [0, -1], false, 'wood', '#6a5138');
  m.box(2.8, 13.1, DECK + 2.25, 1.7, 1.1, 0.12, TRIM);
  // Water tanks on steel frames.
  for (const [u, v] of [[13.4, 15.6], [16.6, 15.6], [19.8, 15.6]] as const) {
    m.box(u, v, DECK + 0.55, 2.3, 2.3, 0.14, STEEL, 'paint');
    for (const [du, dv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) m.box(u + du, v + dv, DECK, 0.14, 0.14, 0.55, STEEL, 'paint');
    const tank = u > 16 ? '#2f6da8' : '#c7cdd0';
    const y = DECK + 0.69;
    m.turned('panel', tank, [[1.04, y], [1.04, y + 0.55], [1.09, y + 0.6], [1.04, y + 0.65], [1.04, y + 1.25], [1.09, y + 1.3], [1.04, y + 1.35], [1.02, y + 1.85], [0.4, y + 2.15], [0.4, y + 2.28], [0.05, y + 2.3]], 18, u, v);
    if (m.detailed) m.bar('paint', '#e3e3dd', [u, v - 1.15, DECK + 0.15], [u, v - 1.15, y + 1.6], 0.05, 0.05, 5);
  }
  if (m.detailed) m.bar('paint', '#e3e3dd', [5, 14.4, DECK + 0.15], [20, 14.4, DECK + 0.15], 0.06, 0.06, 6);
  // Rows of outdoor units on sleepers.
  const units = (us: number[], v: number) => us.forEach((u) => {
    m.box(u, v, DECK + 0.2, 1.15, 0.95, 1.05, '#dcdedb', 'panel');
    if (!m.detailed) return;
    m.box(u, v, DECK, 1, 0.7, 0.2, '#5b5e5f', 'paint');
    m.cap('paint', '#2c3032', circle(0.38, 10, u, v), DECK + 1.28);
    m.cap('paint', '#a9adac', circle(0.12, 6, u, v), DECK + 1.31);
  });
  units([8, 9.6, 11.2, 12.8, 14.4], 5.9);
  units([-15.5, -13.9, -12.3], 20.2);
  units([21.4], -12);
  units([21.4], -9.4);
  units([-19.6, -18], -11);
  // Silver ducts from a large air handler.
  m.box(-6, 6, DECK + 0.2, 3.6, 1.7, 1.5, '#cbcfce', 'panel');
  m.box(-1.6, 6, DECK + 0.55, 5.2, 0.7, 0.7, '#b9bfc0', 'panel');
  m.box(1.3, 9.4, DECK + 0.55, 0.7, 7.5, 0.7, '#b9bfc0', 'panel');
  if (m.detailed) {
    // Newer membrane patches, a cable tray, pipes and roof drains.
    for (const [u, v, du, dv, color] of [[21.4, -3, 2.6, 5, '#c9c6bb'], [-17.8, 0, 5.4, 6, '#bdb9ac'], [-18.6, -7, 3, 3.6, '#cfccc2'], [15, 5.8, 13, 2.4, '#bfbcb0'], [0, 20.3, 9, 2, '#c8c4b7'], [17, 15.6, 11.5, 4.4, '#bab6a9']] as const) m.box(u, v, DECK - 0.1, du, dv, 0.15, color, 'deck');
    m.box(-18.7, 2, DECK + 0.12, 0.35, 25, 0.12, STEEL, 'paint');
    m.bar('paint', '#d9d7cd', [22.3, -13, DECK + 0.14], [22.3, 6.5, DECK + 0.14], 0.07, 0.07, 6);
    m.bar('paint', '#d9d7cd', [21.2, -7, DECK + 0.14], [22.3, -7, DECK + 0.14], 0.07, 0.07, 6);
    for (let i = 0; i < 9; i += 1) m.turned('paint', '#c4c6c0', [[0.09, DECK], [0.09, DECK + 0.55], [0.17, DECK + 0.6], [0.02, DECK + 0.7]], 6, -20.4 + (i % 2) * 1.1, -8 + i * 3.1);
  }
  // Lattice mast on the left wing, as in the photo, and thin whips.
  const [mu, mv, top] = [-19.4, -4, 17.3];
  if (m.detailed) {
    const legs = circle(0.24, 3, mu, mv);
    for (const leg of legs) m.bar('paint', '#c9ccca', [...leg, DECK], [...leg, top - 0.7], 0.025, 0.025, 4);
    for (let i = 0; i < 11; i += 1) legs.forEach((leg, k) => m.bar('paint', '#c9ccca', [...leg, DECK + i * 0.5], [...legs[(k + 1) % 3]!, DECK + 0.5 + i * 0.5], 0.015, 0.015, 3));
    for (const [y, w] of [[15.2, 0.9], [15.7, 0.7], [16.2, 0.55]] as const) m.bar('paint', STEEL, [mu - w, mv, y], [mu + w, mv, y], 0.02, 0.02, 4);
    for (const [du, dv] of [[-1.6, 4], [1.3, -4.5]] as const) m.bar('paint', '#7c8285', [mu, mv, 15.4], [mu + du, mv + dv, DECK + 0.1], 0.012, 0.012, 3);
    for (const [u, v, y] of [[-17.2, -13.6, 16], [21.9, -13.2, 15.6], [22.6, -11.4, 14.9], [4.2, 17.2, 16.6]] as const) m.bar('paint', '#d4d7d6', [u, v, DECK], [u, v, y], 0.04, 0.015, 5);
    // Dish.
    m.bar('paint', STEEL, [21, 4, DECK], [21, 4, DECK + 1], 0.05, 0.05, 6);
    m.bar('paint', '#e6e7e4', [21, 3.95, DECK + 1.1], [21, 3.7, DECK + 1.25], 0.12, 0.75, 14);
    m.bar('paint', '#c7cac8', [21, 3.7, DECK + 1.25], [21, 3.95, DECK + 1.1], 0.75, 0.12, 14);
  }
  m.bar('paint', '#d4d7d6', [mu, mv, m.detailed ? top - 0.8 : DECK], [mu, mv, top], 0.035, 0.02, 5);
}

/** Cone of white star lanterns, put up on the forecourt every Christmas. */
function starTree(m: ModelBuilder, u: number, v: number): void {
  const y = m.ground(u, v) + 0.15;
  const [height, radius] = [6.4, 1.75];
  const legs = m.detailed ? 12 : 6;
  circle(radius, legs, u, v).forEach((p) => m.bar('paint', WHITE_PAINT, [...p, y], [u, v, y + height], 0.035, 0.025, 4));
  for (const t of m.detailed ? [0.04, 0.28, 0.5, 0.7] : [0.28]) {
    const ring = circle(radius * (1 - t), m.detailed ? 12 : 6, u, v);
    ring.forEach((p, i) => m.bar('paint', WHITE_PAINT, [...p, y + height * t], [...ring[(i + 1) % ring.length]!, y + height * t], 0.022, 0.022, 3));
  }
  for (const [k, t] of [0.12, 0.34, 0.55, 0.73].entries()) {
    const count = 8 - k;
    for (let i = 0; i < count; i += 1) {
      const angle = (i / count) * Math.PI * 2 + k * 0.5;
      const r = radius * (1 - t) + 0.08;
      star(m, u + Math.cos(angle) * r, v + Math.sin(angle) * r, y + height * t, 0.4, (angle * 180) / Math.PI + 90);
    }
  }
  star(m, u, v, y + height + 0.3, 0.55);
  m.light(u, v, y + 2.5, 7, 0.7);
}

/** White planter wall with shrubs. */
function planter(m: ModelBuilder, u0: number, u1: number, v0: number, v1: number): void {
  const y = m.ground((u0 + u1) / 2, (v0 + v1) / 2);
  m.block(rect(u0, u1, v0, v1), y - 0.8, y + 0.62, WHITE_PAINT, '#6d5842');
  m.kerb([[u0, v0], [u1, v0], [u1, v1], [u0, v1]], 0.2, 0.74, WHITE_PAINT, 'wall', true);
  hedge(m, [[u0 + 0.5, (v0 + v1) / 2], [u1 - 0.5, (v0 + v1) / 2]], y + 0.55, 0.62);
}

function forecourt(m: ModelBuilder): void {
  // Dark red walk up to the building, a pale border and the white kerb.
  m.drape('pave', '#84544a', rect(-21, 23.5, -23.6, LOBBY), 0.15, 5);
  m.drape('concrete', '#c9bfa8', rect(-21, 23.5, -24.6, -23.6), 0.16, 5);
  if (m.detailed) for (const u of [-12.5, -2.6, 8.6, 18.5]) m.drape('pave', '#b9a48c', rect(u - 0.3, u + 0.3, -23.6, -17.4), 0.19, 5);
  m.kerb([[-21, -24.7], [23.5, -24.7]], 0.22, 0.26, WHITE_PAINT);
  // Asphalt between the walk and the driveway that OpenStreetMap already maps.
  const drive: Point[] = [[-10.4, -34.2], [-7.4, -31.8], [-2, -29.6], [5, -29.2], [10.8, -30.3], [13.8, -33.8]];
  m.drape('asphalt', '#77756f', [[-21, -24.7], [-21, -34.2], ...drive, [26, -33.8], [26, -24.7]], 0.09, 5);

  // The island inside the loop: clipped shrubs in rows and lanterns.
  const island: Point[] = [[-8, -38.3], [11.8, -38.3], [10.7, -35.7], [9.2, -34.2], [5, -33.1], [-0.9, -33.4], [-5, -35.1], [-7, -36.6]];
  m.drape('grass', '#5d7a36', island, 0.3, 4);
  m.kerb(island, 0.24, 0.42, WHITE_PAINT, 'concrete', true);
  const rim = insetRing(island, 0.85);
  const at = (u: number, v: number) => m.ground(u, v) + 0.18;
  hedge(m, [...rim, rim[0]!], at(2, -36), 0.6, '#4f7d33');
  for (const [i, u] of [-4.6, -2.2, 0.6, 3.4, 6.2, 8.6].entries()) clump(m, u, -36.1 + (i % 2) * 0.8, at(u, -36), 0.72, i % 3 === 1 ? '#8c3f2c' : i % 3 === 2 ? '#b59b2e' : '#3f6f2e', 0.75);
  for (const [u, v, h, r] of [[-5.2, -36.8, 1.7, 0.6], [-2.4, -35.4, 2, 0.75], [0.8, -36.9, 2.7, 1.15], [4.6, -35.2, 2, 0.75], [7.8, -36.8, 1.7, 0.6]] as const) {
    const y = m.ground(u, v);
    m.bar('paint', WHITE_PAINT, [u, v, y], [u, v, y + h - r * 0.3], 0.04, 0.04, 6);
    if (m.detailed) for (const s of [-1, 1]) m.bar('paint', WHITE_PAINT, [u + s * 0.35, v, y], [u, v, y + h * 0.55], 0.022, 0.022, 4);
    star(m, u, v - 0.06, y + h, r);
    m.light(u, v, y + h, 5, 0.6);
  }
  flagpole(m, 3, -34.4, 11.5);

  // Lawns on both sides of the drive, by the street.
  for (const ring of [[[-25, -38.2], [-14.2, -38.2], [-12.6, -34.6], [-25, -34.6]], [[18.4, -38.2], [30, -38.2], [30, -34.2], [16.9, -34.2]]] as Point[][]) {
    m.drape('grass', '#64803a', ring, 0.26, 5);
    m.kerb(ring, 0.22, 0.36, WHITE_PAINT, 'concrete', true);
    const beds = insetRing(ring, 0.8);
    hedge(m, [beds[0]!, beds[1]!], at(ring[0]![0], -37), 0.6);
  }
  tree(m, 27.6, -36, 7.4);
  tree(m, -23, -36.2, 6.6);
  palm(m, -17.4, -36.2, 8.2);
  palm(m, 21, -36.1, 8);

  // Palms and beds at the feet of both wings, as in the photo.
  for (const [u0, u1] of [[-21, -14.6], [19.8, 23.4]] as const) {
    const bed = rect(u0, u1, -19.4, -16.2);
    m.drape('grass', '#56722f', bed, 0.3, 4);
    m.kerb([...bed], 0.2, 0.42, WHITE_PAINT, 'concrete', true);
    hedge(m, [[u0 + 0.4, -18.9], [u1 - 0.4, -18.9]], at(u0, -18.9), 0.55);
  }
  for (const [u, v, h] of [[-19.8, -17.8, 7.4], [-17.3, -17.6, 6.6], [-15.4, -18.2, 6], [21.6, -18, 6.8]] as const) palm(m, u, v, h);
  if (m.detailed) for (const [u, v] of [[-18.5, -18.2], [20.4, -18.3]] as const) palm(m, u, v, 2.6);
  planter(m, 13.6, 22.5, -22.6, -21.3);
  starTree(m, -7.6, -21.2);
  // White crowd fences beside the star tree and pots along the walk.
  if (m.detailed) {
    for (const u of [-13.4, -11.1]) metalRail(m, [[u, -21.4], [u + 1, -21.4], [u + 2, -21.4]], m.ground(u, -21.4) + 0.15, 1, WHITE_PAINT, 4);
    for (const u of [-10, -4.2, 10.2, 12]) {
      const y = m.ground(u, -18.4) + 0.12;
      m.turned('concrete', '#a5583d', [[0.28, y], [0.42, y + 0.6]], 10, u, -18.4);
      clump(m, u, -18.4, y + 0.6, 0.55, '#4b7a33', 1);
    }
  }
  for (const u of [-13.8, 11.4]) lampPost(m, u, -24.1, 4.4, true);

  // Parked cars face the walk and leave the way to the entrance free.
  for (const [u, turn] of [[-18.6, 90], [-15.6, 90], [-12.4, 270], [15.4, 90], [18.4, 270], [24, 90]] as const) if (m.detailed || turn === 90) car(m, u, -27.6, turn, m.ground(u, -27.6) + 0.1);
  if (m.detailed) for (let u = -20; u <= 26; u += 2.95) if (u < -10 || u > 13) m.drape('paint', '#dcdcd4', rect(u - 0.06, u + 0.06, -30, -25.2), 0.13, 5.2);

  // Service path around the sides and the back, with beds, bins and a generator.
  const path: Point[][] = [rect(-24.4, -21.9, -15.2, 24.6), rect(-21.9, 6.6, 22.3, 24.6), rect(6.6, 26, 18.9, 24.6), rect(23.9, 26.4, -15.2, 18.9)];
  for (const ring of path) m.drape('concrete', '#aba698', ring, 0.12, 6);
  m.kerb([[-24.5, -15.2], [-24.5, 24.7], [26.5, 24.7], [26.5, -15.2]], 0.2, 0.28, '#c4c0b4');
  m.drape('grass', '#64803a', rect(26.6, 29.6, -14, 24), 0.16, 6);
  for (const v of m.detailed ? [-9, -0.5, 8, 16.5] : [-0.5, 16.5]) tree(m, 28.1, v, 4.6 + 1.6 * hash(v, 2));
  const yard = m.ground(20, 21) + 0.1;
  m.box(21.5, 21.2, yard, 4.2, 1.6, 1.9, '#c9a43a', 'panel');
  m.box(21.5, 21.2, yard + 1.9, 4.4, 1.8, 0.1, '#5b5e5f', 'paint');
  if (m.detailed) {
    louvre(m, [19.4, 20.4], [23.6, 20.4], 0.4, 1.9, yard + 0.5, yard + 1.5);
    louvre(m, [23.6, 22], [19.4, 22], 0.4, 1.9, yard + 0.5, yard + 1.5);
    m.bar('paint', '#5b5e5f', [23, 21.2, yard + 1.9], [23, 21.2, yard + 2.9], 0.09, 0.09, 8);
    for (const [i, u] of [9.4, 10.4, 11.4].entries()) {
      m.box(u, 20.1, yard, 0.75, 0.8, 1.05, ['#2f6a43', '#28539a', '#2f6a43'][i]!, 'paint');
      m.box(u, 20.1, yard + 1.05, 0.82, 0.9, 0.08, '#22262a', 'paint');
    }
    car(m, -5, 23.6, 0);
  }
  for (const [u, v] of [[-9, 23], [15, 20], [25.2, 0], [-23.2, 4]] as const) m.light(u, v, 5, 9, 0.5);

  // Light on the gable and the columns at night.
  for (const u of [-19.8, -16.6, 21.6]) m.light(u, -18.6, 2.2, 8, 0.7);
  m.light(-18.4, -18.4, 11, 6, 0.4);
  for (const u of [-11, -4, 3, 10, 17]) m.light(u, -20.6, 9.7, 9.5, 0.75);
  for (const u of [-1.5, 3, 7.5]) m.light(u, -20.2, 13, 6, 0.6);
  for (const x of [-14.8, -5.5, 5.5, 14.8]) {
    m.light(MID + x, -18.2, 1.2, 5, 1);
    if (m.detailed) m.box(MID + x, -18, m.ground(MID + x, -18) + 0.12, 0.34, 0.26, 0.2, '#ffe7b6', 'lamp');
  }
}

export const CITY_HALL: LandmarkModel = {
  name: 'Olongapo City Hall',
  height: 17.3,
  lookAt: 6.4,
  source: `Outline: ${OSM}. Main block 13 to 14.5 m high with a low front strip: ${HEIGHTS}. Gable with its half sun, four columns, open floors, balcony with name and seal, arched canopy, lanterns, palms and colors: a photo on ${PHOTO}.`,
  guessed: 'The sides, the back, everything on the roof, the drawing inside the seal, the exact depth of the open floors, and that the front faces the low strip on the south-east. The top of the mast is a guess too; the gable is about 15.7 m high.',
  build: (m, outline) => {
    body(m, outline);
    wings(m);
    lobby(m);
    for (const side of [-1, 1] as const) openFloors(m, side);
    for (const x of [-14.8, -5.5, 5.5, 14.8]) column(m, MID + x);
    gable(m);
    if (m.detailed) for (const [a, b] of [[-14, -6.3], [-4.7, 4.7], [6.3, 14]] as const) swag(m, MID + a, MID + b);
    archCanopy(m);
    nameBalcony(m);
    rooftop(m);
    forecourt(m);
  },
};
