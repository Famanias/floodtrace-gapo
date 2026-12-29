import * as THREE from 'three';
import { wallBox, wallPoint } from './facades';
import { circle, clipRing, FOUNDATION_M, hash, insetRing, rect, type ModelBuilder, type Point, type Surface, type Vec } from './kit';
import { HEIGHTS, OSM, type LandmarkModel } from './model';
import { clump, flagpole, lampPost, palm, parkingRow, rock, roofMachines } from './props';

const WALL = '#fdfcf7';
const TRIM = '#b88d64';
const RECESS = '#cf9d6e';
const COLUMN = '#b06f50';
const TAN = '#d8b497';
const LAWN = '#62803a';
const PAVING = '#c9c2b8';
const STEEL = '#8d9395';
const ROOF = '#cfd4d4';

/** The entrance sits here along u. The two wings mirror each other around it. */
const MID = -10.5;
/** Face of the front wall, the back of the front strip, and its two far ends. */
const FRONT = -42.3;
const BACK = -28.65;
const WEST = -74.8;
const EAST = 56.75;
/** Terrace in front of the doors, five steps above the drive. */
const FLOOR = 0.75;
/** Half the gap between the wings, and half the opening below them. */
const GAP = 2.3;
const OPENING = 7;
const LINTEL = FLOOR + 3.75;
const ARCH = { half: 3.05, rise: 4, first: 10.9, pitch: 6.8, count: 8, depth: 1.15 };
const WINDOW = { half: 0.34, low: FLOOR + 5.85, high: FLOOR + 8.3 };

const mirror = (side: number, distance: number): number => MID + side * distance;
/** Rectangle on one side of the entrance, from distance d0 to d1. */
const beside = (side: number, d0: number, d1: number, v0: number, v1: number): Point[] =>
  rect(Math.min(mirror(side, d0), mirror(side, d1)), Math.max(mirror(side, d0), mirror(side, d1)), v0, v1);

/** Height of the wings' roof edge: it sweeps up to a point at the gap and lifts again at the far ends. */
function roofEdge(u: number): number {
  const d = Math.abs(u - MID);
  const far = Math.max(0, (d - 38) / 27) ** 1.8 * (u < MID ? 2 : 1.1);
  return FLOOR + 10.4 + 2.55 * Math.max(0, (17.5 - d) / 15.2) ** 1.7 + far;
}

const wingEnds = (side: number): [near: number, far: number] => [mirror(side, GAP), side < 0 ? WEST : EAST];
const archCentres = (side: number): number[] => Array.from({ length: ARCH.count }, (_, i) => mirror(side, ARCH.first + i * ARCH.pitch));
/** Middle of each pair of windows. The pairs lie a little inwards of the arches, as in the photo. */
const windowPairs = (side: number): number[] => archCentres(side).map((_, i) => mirror(side, i === 0 ? 11.35 : 9.35 + i * ARCH.pitch));

const archPoint = (centre: number, angle: number, grow = 0): Point => [centre + Math.cos(angle) * (ARCH.half + grow), FLOOR + Math.sin(angle) * (ARCH.rise + grow)];

/** Front wall of one wing, cut around its arches and windows. */
function wingFront(m: ModelBuilder, side: number): void {
  const [near, far] = wingEnds(side);
  const [u0, u1] = [Math.min(near, far), Math.max(near, far)];
  const arches = archCentres(side);
  const windows = windowPairs(side).flatMap((u) => [u - 0.75, u + 0.75]);
  const steps = m.detailed ? 14 : 8;
  const cuts = new Set([u0, u1, mirror(side, OPENING)]);
  for (const centre of arches) for (let i = 0; i <= steps; i += 1) cuts.add(archPoint(centre, (i / steps) * Math.PI)[0]);
  if (m.detailed) for (const u of windows) for (const s of [-1, 1]) cuts.add(u + s * WINDOW.half);
  const line = [...cuts].sort((a, b) => a - b).filter((u, i, all) => i === 0 || u - all[i - 1]! > 0.005);
  for (let i = 0; i < line.length - 1; i += 1) {
    const [a, b] = [line[i]!, line[i + 1]!];
    const middle = (a + b) / 2;
    const arch = arches.find((centre) => Math.abs(middle - centre) < ARCH.half);
    const foot = (u: number): number => {
      if (Math.abs(middle - MID) < OPENING) return LINTEL;
      return arch === undefined ? -FOUNDATION_M : FLOOR + ARCH.rise * Math.sqrt(Math.max(0, 1 - ((u - arch) / ARCH.half) ** 2));
    };
    const strip = (y0: (u: number) => number, y1: (u: number) => number) => m.quad('wall', WALL, [a, FRONT, y0(a)], [b, FRONT, y0(b)], [b, FRONT, y1(b)], [a, FRONT, y1(a)]);
    strip(foot, () => WINDOW.low);
    if (!m.detailed || !windows.some((u) => Math.abs(middle - u) < WINDOW.half)) strip(() => WINDOW.low, () => WINDOW.high);
    strip(() => WINDOW.high, roofEdge);
  }
  windows.forEach((u, i) => tallWindow(m, u, i));
  arches.forEach((centre, i) => arch(m, centre, i, side));
}

/** Two panes over each other in a white frame, set back into the wall. Some lower panes stand open. */
function tallWindow(m: ModelBuilder, u: number, index: number): void {
  const { half, low, high } = WINDOW;
  const middle = (low + high) / 2;
  const tint = '#2c5f62';
  if (!m.detailed) {
    m.pane(u, FRONT, low, half * 2, high - low, [0, -1], false, 'litGlass', tint);
    return;
  }
  const [l, r, back] = [u - half, u + half, FRONT + 0.2];
  m.quad('wall', WALL, [l, back, low], [l, FRONT, low], [l, FRONT, high], [l, back, high]);
  m.quad('wall', WALL, [r, FRONT, low], [r, back, low], [r, back, high], [r, FRONT, high]);
  m.quad('wall', WALL, [l, back, high], [l, FRONT, high], [r, FRONT, high], [r, back, high]);
  const pane = (y0: number, y1: number, foot: number, surface: 'glass' | 'litGlass') => m.glass(surface, tint, [l, foot, y0], [r, foot, y0], [r, back - 0.02, y1], [l, back - 0.02, y1]);
  const lit = hash(u, 3) > 0.4 ? 'litGlass' : 'glass';
  pane(middle, high, back - 0.02, lit);
  if (index % 5 === 1) {
    m.quad('paint', '#17201f', [l, back, low], [r, back, low], [r, back, middle], [l, back, middle]);
    pane(low + 0.12, middle, FRONT - 0.42, 'glass');
  } else pane(low, middle, back - 0.02, lit);
  const frame = (s0: number, s1: number, y0: number, y1: number, out: number) => wallBox(m, [u, FRONT], [u + 1, FRONT], s0, s1, y0, y1, out, '#fbfbf8', 'paint');
  frame(-half - 0.09, half + 0.09, low - 0.1, low, 0.12);
  frame(-half - 0.09, half + 0.09, high, high + 0.08, 0.1);
  frame(-half - 0.09, -half, low, high, 0.06);
  frame(half, half + 0.09, low, high, 0.06);
}

/** Half-round recess: a tan ring, a white ring inside it and a brown wall at the back. */
function arch(m: ModelBuilder, centre: number, index: number, side: number): void {
  const steps = m.detailed ? 14 : 8;
  const at = (i: number, grow: number, v: number): Vec => {
    const [u, y] = archPoint(centre, (i / steps) * Math.PI, grow);
    return [u, v, y];
  };
  const back = FRONT + ARCH.depth;
  for (let i = 0; i < steps; i += 1) {
    const ring = (color: string, inner: number, outer: number, v: number) => m.quad('paint', color, at(i, inner, v), at(i, outer, v), at(i + 1, outer, v), at(i + 1, inner, v));
    const reveal = (color: string, grow: number, v0: number, v1: number) => m.quad('paint', color, at(i, grow, v0), at(i + 1, grow, v0), at(i + 1, grow, v1), at(i, grow, v1));
    ring(TRIM, 0, 0.22, FRONT - 0.13);
    ring('#fdfdfa', -0.15, 0.02, FRONT + 0.06);
    reveal(TRIM, 0, FRONT - 0.13, FRONT + 0.06);
    reveal('#e9e2d6', -0.15, FRONT + 0.06, back);
    if (m.detailed) m.quad('wall', TRIM, at(i, 0.22, FRONT - 0.13), at(i, 0.22, FRONT), at(i + 1, 0.22, FRONT), at(i + 1, 0.22, FRONT - 0.13));
  }
  m.light(centre, FRONT - 0.5, FLOOR + 2.6, 5, 0.8);
  if (index % 3 === 2) {
    // The glazed arches, with a pair of doors in the middle.
    m.pane(centre, back + 0.1, FLOOR, ARCH.half * 2, ARCH.rise + 0.1, [0, -1], true, 'litGlass', '#27424a');
    if (!m.detailed) return;
    for (const s of [-1.9, -0.95, 0, 0.95, 1.9]) m.box(centre + s, back - 0.06, FLOOR, 0.09, 0.1, ARCH.rise * Math.sqrt(1 - (s / ARCH.half) ** 2) - 0.1, '#f4f4f0', 'paint');
    m.box(centre, back - 0.07, FLOOR + 2.3, ARCH.half * 1.6, 0.12, 0.12, '#f4f4f0', 'paint');
    return;
  }
  for (let i = 0; i < steps; i += 1) m.tri('paint', RECESS, [centre, back, FLOOR], at(i, 0, back), at(i + 1, 0, back));
  if (!m.detailed) return;
  if (index > 0) for (const s of [-1, 1]) m.pane(centre + s * 0.95, back, FLOOR + 2.3, 0.95, 0.75, [0, -1], false, hash(centre, s) > 0.5 ? 'litGlass' : 'glass', '#23383a');
  m.box(centre, FRONT + 0.6, FLOOR + ARCH.rise - 0.36, 0.3, 0.3, 0.12, '#fff0cf', 'lamp');
  if (index === 0) {
    // Potted plant, as beside the entrance in the photo.
    const u = centre + side * 1.4;
    m.turned('paint', '#b9532f', [[0.18, FLOOR], [0.27, FLOOR + 0.5], [0.22, FLOOR + 0.5]], 10, u, FRONT + 0.35);
    clump(m, u, FRONT + 0.35, FLOOR + 0.6, 0.42, '#5a8a3c', 1.3);
  }
}

/** Rounded brown edge that follows the sweep of a wing's roof, and its roof sheets. */
function wingRoof(m: ModelBuilder, side: number): void {
  const [near, far] = wingEnds(side);
  const [u0, u1] = [Math.min(near, far), Math.max(near, far)];
  const count = m.detailed ? 30 : 16;
  // More steps near the gap, where the curve is strongest.
  const at = (i: number): number => near + (far - near) * (i / count) ** 1.35;
  const line = Array.from({ length: count + 1 }, (_, i) => at(i)).sort((a, b) => a - b);
  const bulge = m.detailed ? [[0, -0.66], [0.3, -0.6], [0.46, -0.32], [0.38, 0], [0.12, 0.14], [-0.35, 0.14]] as const : [[0, -0.66], [0.42, -0.5], [0.34, 0.06], [-0.35, 0.14]] as const;
  for (let i = 0; i < count; i += 1) {
    const [a, b] = [line[i]!, line[i + 1]!];
    const [ya, yb] = [roofEdge(a), roofEdge(b)];
    for (let k = 0; k < bulge.length - 1; k += 1) {
      const [[o0, h0], [o1, h1]] = [bulge[k]!, bulge[k + 1]!];
      m.quad('paint', TRIM, [a, FRONT - o0, ya + h0], [b, FRONT - o0, yb + h0], [b, FRONT - o1, yb + h1], [a, FRONT - o1, ya + h1]);
    }
    m.quad('paint', ROOF, [a, FRONT + 0.35, ya - 0.1], [b, FRONT + 0.35, yb - 0.1], [b, BACK, yb - 0.1], [a, BACK, ya - 0.1]);
    m.quad('wall', TRIM, [b, FRONT + 0.35, yb - 0.1], [a, FRONT + 0.35, ya - 0.1], [a, FRONT + 0.35, ya + 0.14], [b, FRONT + 0.35, yb + 0.14]);
    m.quad('wall', WALL, [b, BACK, 6], [a, BACK, 6], [a, BACK, ya - 0.1], [b, BACK, yb - 0.1]);
  }
  if (m.detailed) for (let u = u0 + 1.6; u < u1 - 1; u += 2.4) {
    // Standing seams from front to back.
    const y = roofEdge(u);
    m.quad('paint', '#a9b0b1', [u - 0.07, FRONT + 0.4, y - 0.02], [u + 0.07, FRONT + 0.4, y - 0.02], [u + 0.07, BACK, y - 0.02], [u - 0.07, BACK, y - 0.02]);
  }
  // Pointed brown tip beside the gap, leaning over it, with the same edge along the side.
  const tip = roofEdge(near);
  const over = (d: number): number => near - side * d;
  const point: Point[] = [[over(-0.3), tip + 0.1], [over(0.34), tip + 0.24], [over(0.12), tip - 3.2], [over(-0.04), tip - 3.2]];
  m.extrude('paint', TRIM, side < 0 ? [...point].reverse() : point, FRONT - 0.46, FRONT + 0.1);
  for (const [u, y] of [[near, tip], [far, roofEdge(far)]] as const) m.box(u, (FRONT + BACK) / 2, y - 0.5, 0.5, BACK - FRONT + 0.1, 0.66, TRIM, 'paint');
  // Side walls, split so that the lamps show on them.
  for (const [u, facing, foot] of [[near, -side, LINTEL], [far, side, -FOUNDATION_M]] as const) {
    const top = roofEdge(u) - 0.1;
    const ends: Point = facing > 0 ? [FRONT, BACK] : [BACK, FRONT];
    for (let i = 0; i < 3; i += 1) {
      const [a, b] = [ends[0] + ((ends[1] - ends[0]) * i) / 3, ends[0] + ((ends[1] - ends[0]) * (i + 1)) / 3];
      for (const [y0, y1] of [[foot, 5], [5, top]] as const) m.quad('wall', WALL, [u, a, y0], [u, b, y0], [u, b, y1], [u, a, y1]);
    }
  }
}

/** Short outer end of a wing: a tan foot, windows like those in front, a door and a downpipe. */
function wingEnd(m: ModelBuilder, side: number): void {
  const u = side < 0 ? WEST : EAST;
  const [a, b]: [Point, Point] = side < 0 ? [[u, BACK], [u, FRONT]] : [[u, FRONT], [u, BACK]];
  const { half, low, high } = WINDOW;
  wallBox(m, a, b, 0, BACK - FRONT, -FOUNDATION_M, 1.1, 0.07, TAN, 'paint');
  for (const s of [3, 4.5, 9.1, 10.6]) {
    const [x, v] = wallPoint(a, b)(s, 0, 0);
    m.pane(x, v, low, half * 2, high - low, [side, 0], false, hash(s, side) > 0.5 ? 'litGlass' : 'glass', '#2c5f62');
    if (!m.detailed) continue;
    wallBox(m, a, b, s - half - 0.1, s + half + 0.1, low - 0.12, low, 0.2, '#fbfbf8', 'paint');
    wallBox(m, a, b, s - half - 0.1, s + half + 0.1, high, high + 0.1, 0.26, '#fbfbf8', 'paint');
  }
  exitDoor(m, a, b, 6.8);
  if (!m.detailed) return;
  const at = wallPoint(a, b);
  for (const s of [0.5, BACK - FRONT - 0.5]) m.bar('paint', '#c4c8c7', at(s, -0.5, 0.12), at(s, roofEdge(u) - 0.5, 0.12), 0.09, 0.09, 6);
}

/** Raised bed with a tan wall around it. */
function planter(m: ModelBuilder, ring: readonly Point[], top: number, fill: number, rim = 0.3): void {
  m.loft('paint', TAN, ring, -1.2, ring, top);
  const inner = insetRing(ring, rim);
  m.loft('paint', '#e2c2a8', ring, top, inner, top + 0.02);
  m.loft('paint', TAN, [...inner].reverse(), fill - 0.2, [...inner].reverse(), top + 0.02);
  m.cap('grass', LAWN, inner, fill);
}

const smooth = (points: readonly Point[], count: number): Point[] =>
  new THREE.SplineCurve(points.map(([u, v]) => new THREE.Vector2(u, v))).getPoints(count).map((p): Point => [p.x, p.y]);

/** Entrance canopy: a thin roof on slanted columns, with a folded underside that drops to a lower ceiling. */
function canopy(m: ModelBuilder): void {
  const white = '#eeeeea';
  const [edge, top, low] = [-53.2, FLOOR + 5.64, FLOOR + 3.45];
  // Inside this frame the first number is v itself, and the shapes are pushed out along u.
  const profile = (outline: Point[], u: number, half: number, color: string, surface: Surface = 'panel') => m.within(u, 0, 0, 90, () => m.extrude(surface, color, outline, -half, half));
  profile([[edge, top], [FRONT, top], [FRONT, top + 0.6], [-44, top + 0.74], [-47, top + 0.9], [-50, top + 0.88], [-52, top + 0.7], [edge, top + 0.48]], MID, 7.5, white, 'paint');
  profile([[-52.9, top], [-50.95, low + 0.62], [-50.95, low], [FRONT, low], [FRONT, top]], MID, 5.85, '#e2e2dc', 'paint');
  // The fold is lined with long narrow strips.
  const strips = m.detailed ? 10 : 2;
  for (let i = 0; i < strips; i += 1) {
    const slope = (t: number): [v: number, y: number] => [-50.99 - 1.95 * t, low + 0.66 + (top - low - 0.68) * t];
    const [[v0, y0], [v1, y1]] = [slope((i + 0.06) / strips), slope((i + 1) / strips)];
    for (let k = 0; k < 4; k += 1) {
      const [a, b] = [MID - 5.8 + k * 2.9, MID - 5.8 + (k + 1) * 2.9];
      m.quad('paint', i % 2 ? '#a3a598' : '#9b9d90', [a, v0, y0], [b, v0, y0], [b, v1, y1], [a, v1, y1]);
    }
  }
  const trunk: Point[] = [[-52.6, -1], [-51.8, -1], [-51.8, FLOOR], [-51.62, FLOOR + 2.1], [-50.6, low + 0.02], [-51.5, low + 0.02], [-52.2, top + 0.02], [-53.08, top + 0.02], [-52.62, FLOOR + 3.2]];
  for (const d of [-5.65, -2.7, 2.7, 5.65]) {
    profile(trunk, MID + d, 0.31, COLUMN, 'paint');
    if (m.detailed) for (const [y, v0, v1] of [[2.1, -52.63, -51.6], [3.2, -52.65, -50.78], [5.42, -53.03, -52.1]] as const) m.box(MID + d, (v0 + v1) / 2, FLOOR + y, 0.64, v1 - v0, 0.03, '#54301f', 'paint');
    m.box(MID + d, -52.2, FLOOR, 0.78, 1, 0.07, TAN, 'wall');
  }
  if (m.detailed) for (let d = -6; d <= 6; d += 2) {
    // Seams on the roof, along its curve.
    const crown: Point[] = [[edge + 0.02, top + 0.5], [-52, top + 0.72], [-50, top + 0.9], [-47, top + 0.92], [-44, top + 0.76], [FRONT - 0.5, top + 0.65]];
    for (let i = 0; i < crown.length - 1; i += 1) {
      const [[v0, y0], [v1, y1]] = [crown[i]!, crown[i + 1]!];
      m.quad('paint', '#bfc3c1', [MID + d - 0.05, v0, y0], [MID + d + 0.05, v0, y0], [MID + d + 0.05, v1, y1], [MID + d - 0.05, v1, y1]);
    }
  }
  // Second row beside the doors.
  for (const s of [-1, 1]) {
    const lean = (d0: number, d1: number, v0: number, v1: number) => beside(s, d0, d1, v0, v1);
    m.loft('paint', COLUMN, lean(6.3, 6.85, -43.7, -43), -1, lean(6.3, 6.85, -43.7, -43), FLOOR + 2.4);
    m.loft('paint', COLUMN, lean(6.3, 6.85, -43.7, -43), FLOOR + 2.4, lean(6.5, 7.15, -44.3, -43.3), top);
  }
}

/** Brown board between the middle columns with the name in dark letters. */
function nameBoard(m: ModelBuilder): void {
  const [low, high, face] = [FLOOR + 2.8, FLOOR + 4.24, -52.78];
  m.box(MID, face + 0.2, low, 4.8, 0.4, high - low, '#8a5a3d', 'paint');
  // Planks, so that the lamps have corners to light.
  const rows = m.detailed ? 6 : 2;
  for (let i = 0; i < rows; i += 1) {
    for (let k = 0; k < 6; k += 1) {
      const y = low + ((high - low) * i) / rows;
      m.box(MID - 2 + k * 0.8, face - 0.02, y + 0.012, 0.8, 0.04, (high - low) / rows - 0.024, '#9a6a4c', 'paint');
    }
  }
  // The kit's capitals stand far apart; the real ones are narrower.
  const letters = (text: string, y: number, color: string, out: number, bold: number, surface: Surface) => {
    const narrow = Object.create(m) as ModelBuilder;
    narrow.quad = (kind, tint, ...corners) => {
      const [a, b, c, d] = corners.map(([u, v, h]): Vec => [MID + (u - MID) * 0.63, v, h]) as [Vec, Vec, Vec, Vec];
      m.quad(kind, tint, a, b, c, d);
    };
    for (const shift of bold ? [-bold, bold] : [0]) narrow.sign(text, MID + shift, face - out, y, 0.38, [0, -1], color, surface);
  };
  for (const [text, y] of [['SUBIC BAY EXHIBITION', low + 0.8], ['& CONVENTION CENTER', low + 0.24]] as const) {
    // A strip behind the letters looks like the board by day and lights them from behind at night.
    letters(text, y, '#ad7a58', -0.03, 0.06, 'lamp');
    letters(text, y, '#1d1815', 0.03, m.detailed ? 0.018 : 0, 'paint');
  }
}

/** Two interlocking S shapes, red upright and blue lying, each made of two rings. */
function emblem(m: ModelBuilder, u: number, v: number, y: number, size: number): void {
  const steps = m.detailed ? 28 : 12;
  const thick = 0.09;
  for (let lobe = 0; lobe < 4; lobe += 1) {
    const [cos, sin] = [Math.cos((lobe * Math.PI) / 2), Math.sin((lobe * Math.PI) / 2)];
    const color = lobe % 2 ? '#12268c' : '#c4121c';
    // Every ring is tilted, so it passes over the next one and under the one before.
    const at = (angle: number, radius: number, out: number): Vec => {
      const [x, h] = [Math.cos(angle) * radius, 0.7 + Math.sin(angle) * radius];
      return [u + (x * cos - h * sin) * size, v + x * size * 0.17 - out, y + (x * sin + h * cos) * size];
    };
    for (let i = 0; i < steps; i += 1) {
      // A ring stops under the next one, or its end would show through that one's hole.
      const angle = (n: number): number => ((-20 + (290 * n) / steps) * Math.PI) / 180;
      const [a, b] = [angle(i), angle(i + 1)];
      const band = (surface: Surface, tint: string, r0: number, r1: number, out: number) => m.quad(surface, tint, at(a, r0, out), at(a, r1, out), at(b, r1, out), at(b, r0, out));
      band('paint', color, 0.33, 1, 0);
      band('lamp', '#cfeaf5', 0.62, 0.685, 0.015);
      m.quad('paint', color, at(b, 0.33, -thick), at(b, 1, -thick), at(a, 1, -thick), at(a, 0.33, -thick));
      m.quad('paint', color, at(a, 1, 0), at(a, 1, -thick), at(b, 1, -thick), at(b, 1, 0));
      if (m.detailed) m.quad('paint', color, at(b, 0.33, 0), at(b, 0.33, -thick), at(a, 0.33, -thick), at(a, 0.33, 0));
    }
  }
  const face = v - 0.17 * size * 0.35;
  m.disc(u, face - 0.02, y, 0.35 * size, [0, -1], '#cfeaf5', 'lamp', 1, m.detailed ? 24 : 12);
  m.disc(u, face - 0.04, y, 0.28 * size, [0, -1], '#c4121c', 'paint', 1, m.detailed ? 24 : 12);
}

/** Doors, terrace, steps and the planted oval with the emblem. */
function entrance(m: ModelBuilder): void {
  const doors = FRONT + 2.1;
  m.block(rect(MID - 6.6, MID + 6.6, -53, doors), -1.5, FLOOR, PAVING, PAVING, 'pave');
  m.cap('pave', PAVING, rect(MID - 6.6, MID + 6.6, -53, doors), FLOOR + 0.01);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 5; i += 1) m.block(beside(s, 2.4, 8.4, -54.75 + i * 0.36, -52.9), -1, (FLOOR * (i + 1)) / 5 - (i === 4 ? 0.02 : 0), '#d3cec6', '#d8d4cc', 'concrete');
    m.box(mirror(s, 3.5), FRONT + 0.4, FLOOR, 0.72, 0.72, LINTEL - FLOOR, WALL);
    const u = mirror(s, OPENING);
    const [v0, v1] = s < 0 ? [doors, FRONT] : [FRONT, doors];
    m.quad('wall', WALL, [u, v1, FLOOR], [u, v0, FLOOR], [u, v0, LINTEL], [u, v1, LINTEL]);
  }
  m.quad('wall', '#dedcd4', [MID - OPENING, doors, LINTEL], [MID + OPENING, doors, LINTEL], [MID + OPENING, FRONT, LINTEL], [MID - OPENING, FRONT, LINTEL]);
  for (let i = 0; i < 8; i += 1) {
    const [a, b] = [MID - OPENING + i * 1.75, MID - OPENING + (i + 1) * 1.75];
    m.glass('litGlass', '#1d2c30', [a, doors - 0.05, FLOOR], [b, doors - 0.05, FLOOR], [b, doors - 0.05, FLOOR + 2.45], [a, doors - 0.05, FLOOR + 2.45]);
    m.glass('litGlass', '#1d2c30', [a, doors - 0.05, FLOOR + 2.55], [b, doors - 0.05, FLOOR + 2.55], [b, doors - 0.05, LINTEL], [a, doors - 0.05, LINTEL]);
    if (!m.detailed) continue;
    m.box(a, doors - 0.12, FLOOR, 0.1, 0.14, LINTEL - FLOOR, '#dfe1df', 'paint');
    if (i > 1 && i < 6) m.box(i % 2 ? a + 0.14 : b - 0.14, doors - 0.14, FLOOR + 0.8, 0.05, 0.08, 0.9, '#c8cccd', 'panel');
  }
  m.box(MID, doors - 0.12, FLOOR + 2.44, OPENING * 2, 0.16, 0.12, '#dfe1df', 'paint');
  // Low roof in the gap between the wings.
  m.cap('deck', '#b9b8b2', rect(MID - GAP, MID + GAP, FRONT, BACK), 6.9);
  m.quad('wall', WALL, [MID - GAP, FRONT, LINTEL], [MID + GAP, FRONT, LINTEL], [MID + GAP, FRONT, 7.3], [MID - GAP, FRONT, 7.3]);
  // Lamps in the ceiling.
  for (const u of [-4.2, 0, 4.2]) {
    m.light(MID + u, -47.5, FLOOR + 2.9, 9, 0.75);
    for (const v of m.detailed ? [-49.5, -46.5, -43.8] : [-47]) m.box(MID + u, v, FLOOR + 3.4, 0.42, 0.42, 0.08, '#fff0cf', 'lamp');
  }
  for (const s of [-1, 1]) m.light(MID + s * 3.4, -55, FLOOR + 1.6, 8, 0.75);

  const oval = smooth([[-2.3, -51.7], [-3.1, -53], [-3.5, -54.6], [-2.6, -56.1], [0, -56.8], [2.6, -56.1], [3.5, -54.6], [3.1, -53], [2.3, -51.7]], m.detailed ? 30 : 14).map(([d, v]): Point => [MID + d, v]);
  planter(m, oval, FLOOR - 0.03, FLOOR - 0.08, 0.24);
  emblem(m, MID, -53.75, FLOOR + 1.3, 0.82);
  m.box(MID, -53.66, FLOOR - 0.2, 1.1, 0.4, 0.28, '#b8b2a6', 'concrete');
  m.light(MID, -56.2, FLOOR + 0.6, 5, 1);
  for (const [d, v, size] of [[-1.25, -54.75, 0.36], [-0.55, -54.45, 0.3], [0.25, -54.7, 0.34], [1.15, -54.45, 0.32]] as const) rock(m, MID + d, v, FLOOR - 0.06, size, '#d8c9ac');
  for (const [d, v, size] of [[-2.55, -53.9, 0.36], [-2, -53.2, 0.52], [-1.4, -52.8, 0.4], [1.7, -53, 0.5], [2.35, -53.5, 0.44], [2.75, -54.1, 0.34]] as const) clump(m, MID + d, v, FLOOR - 0.12, size, hash(d) > 0.5 ? '#2f5a26' : '#3d6b2c', 0.95);
}

/** Outdoor unit of an air conditioner on a small pad. Its fan looks towards -v. */
function condenser(m: ModelBuilder, u: number, v: number, y: number): void {
  m.box(u, v, y, 1.1, 0.5, 0.1, '#a9a49a', 'concrete');
  m.box(u, v, y + 0.1, 0.95, 0.38, 0.72, '#e4e5e1', 'panel');
  if (!m.detailed) return;
  m.disc(u - 0.14, v - 0.2, y + 0.46, 0.28, [0, -1], '#3a3f41', 'paint', 1, 12);
  m.disc(u - 0.14, v - 0.215, y + 0.46, 0.08, [0, -1], '#c9ccca', 'paint', 1, 8);
}

/** Lawns, walk, parking and planting in front of one wing. */
function forecourt(m: ModelBuilder, side: number): void {
  const far = side < 0 ? MID - WEST : EAST - MID;
  // Walk along the arches, level with the terrace. It also makes the floor of the recesses.
  m.block(beside(side, 6.6, far, -44.6, FRONT), -1.5, FLOOR, PAVING, PAVING, 'pave');
  m.cap('pave', '#b9ab9b', beside(side, OPENING, far - 0.4, FRONT, FRONT + ARCH.depth), FLOOR);
  const curve = smooth([[6.35, -52.7], [7.1, -53.9], [9, -55.3], [12.5, -56.2], [17, -56], [20.5, -54.2], [23.5, -51.6]], m.detailed ? 22 : 10);
  const bed = [...curve, [far, -51.4], [far, -44.6], [6.35, -44.6]] as Point[];
  const ring = bed.map(([d, v]): Point => [mirror(side, d), v]);
  planter(m, side > 0 ? ring : ring.reverse(), FLOOR + 0.12, FLOOR + 0.04);

  archCentres(side).forEach((centre, i) => {
    const outer = centre + (side * ARCH.pitch) / 2;
    if (i < ARCH.count - 1 || side < 0) condenser(m, outer - side * 0.5, FRONT - 0.42, FLOOR);
    if (i > 0) m.light(centre, -47.2, FLOOR + 0.6, 10, 0.55);
    // Shrubs before the arches, thinner next to the entrance.
    for (let k = 0; k < (m.detailed ? 3 : 2); k += 1) {
      const d = (k - (m.detailed ? 1 : 0.5)) * (m.detailed ? 1.5 : 2.2);
      if (i === 0 && side > 0) continue;
      clump(m, centre + d, -45.5 - 0.5 * hash(k, centre), FLOOR, 0.5 + 0.28 * hash(centre, k), undefined, 0.95);
    }
    if (i % 2 === 1) palm(m, outer, -48.4 - hash(i, side) * 0.8, 7.2 + 1.5 * hash(side, i), FLOOR);
    else if (i > 0) lampPost(m, outer, -50.4, 4.4, false, FLOOR);
  });
  flagpole(m, mirror(side, 15.6), -53.4, 9.5);
  // Rocks and flowering shrubs near the steps.
  for (const [d, v, size] of [[9.4, -53.6, 0.42], [17.2, -53.4, 0.4]] as const) rock(m, mirror(side, d), v, FLOOR + 0.04, size, '#d3c4a8');
  for (const [d, v, size, color] of [[8.6, -51.6, 0.62, '#4d7d35'], [9.8, -50.9, 0.8, '#3f6b2c'], [11.2, -51.3, 0.62, '#8f3f4a'], [18.4, -52.4, 0.6, '#5a8a3c'], [19.4, -51.8, 0.48, '#8f3f4a']] as const) clump(m, mirror(side, d), v, FLOOR, size, color);

  // Bays with their open end towards the road.
  const bays = Math.floor((far - 25) / 2.6);
  parkingRow(m, side < 0 ? WEST + 0.4 : mirror(side, 25), -56.8, 0, bays, 0.7);
}

/** Door of steel slats in a frame, with a lamp over it. */
function shutter(m: ModelBuilder, a: Point, b: Point, s: number, width: number, height: number): void {
  const at = wallPoint(a, b);
  const [u, v] = at(s, 0, 0);
  const y = m.ground(u, v) + 0.12;
  const box = (s0: number, s1: number, y0: number, y1: number, out: number, color: string, surface: Surface) => wallBox(m, a, b, s0, s1, y + y0, y + y1, out, color, surface);
  const half = width / 2;
  box(s - half, s + half, -0.6, height, 0.1, '#9aa3a6', 'sheet');
  if (m.detailed) for (let h = 0.45; h < height; h += 0.45) box(s - half, s + half, h, h + 0.05, 0.14, '#7c8588', 'paint');
  for (const side of [-1, 1]) box(s + side * (half + 0.1) - 0.12, s + side * (half + 0.1) + 0.12, -0.6, height, 0.3, TRIM, 'wall');
  box(s - half - 0.3, s + half + 0.3, height, height + 0.45, 0.55, TRIM, 'wall');
  if (!m.detailed) return;
  box(s - 0.25, s + 0.25, height + 0.75, height + 0.95, 0.3, '#fff0cf', 'lamp');
  const [lu, lv] = at(s, 0, 1.6);
  m.light(lu, lv, y + height + 0.6, 7, 0.8);
}

/** Way out with a small roof over it. */
function exitDoor(m: ModelBuilder, a: Point, b: Point, s: number): void {
  const [u, v] = wallPoint(a, b)(s, 0, 0);
  const y = m.ground(u, v) + 0.12;
  wallBox(m, a, b, s - 1.05, s + 1.05, y - 0.5, y + 2.35, 0.08, '#efeeea', 'paint');
  wallBox(m, a, b, s - 0.92, s + 0.92, y - 0.4, y + 2.2, 0.13, '#7c4a35', 'paint');
  wallBox(m, a, b, s - 1.4, s + 1.4, y + 2.6, y + 2.75, 1.2, TRIM, 'paint');
}

/** Steel stairs along a wall, from a door high up down to the ground. */
function fireStair(m: ModelBuilder, a: Point, b: Point, s: number, height: number): void {
  const at = wallPoint(a, b);
  const box = (s0: number, s1: number, y0: number, y1: number, out0: number, out1: number) => {
    const ring = [at(s0, 0, out1), at(s1, 0, out1), at(s1, 0, out0), at(s0, 0, out0)].map(([u, v]): Point => [u, v]);
    m.block(ring, y0, y1, STEEL, STEEL, 'paint');
  };
  const [u, v] = at(s, 0, 0);
  const foot = m.ground(u, v) + 0.1;
  wallBox(m, a, b, s - 0.55, s + 0.55, height, height + 2.15, 0.12, '#7c4a35', 'paint');
  box(s - 1, s + 1, height - 0.16, height, 0, 1.55);
  const run = (height - foot) * 1.25;
  const count = m.detailed ? 13 : 5;
  for (let i = 0; i < count; i += 1) {
    const [x, y] = [s + 1 + (run * i) / count, height - ((height - foot) * (i + 1)) / count];
    box(x, x + (run / count) * 0.95, y - 0.06, y, 0.55, 1.5);
  }
  const bar = (p: Vec, q: Vec, r = 0.03) => m.bar('paint', TRIM, p, q, r, r, m.detailed ? 5 : 3);
  for (const out of [0.55, 1.5]) {
    bar(at(s + 1, height - 0.12, out), at(s + 1 + run, foot, out), 0.08);
    bar(at(s + 1, height + 1, out), at(s + 1 + run, foot + 1, out));
    for (let i = 0; i <= 4 && m.detailed; i += 1) {
      const [x, y] = [s + 1 + (run * i) / 4, height + ((foot - height) * i) / 4];
      bar(at(x, y, out), at(x, y + 1, out));
    }
  }
  bar(at(s - 1, height + 1, 1.5), at(s + 1, height + 1, 1.5));
  for (const x of [-0.95, 0.95]) bar(at(s + x, foot - 1, 1.45), at(s + x, height + 1, 1.45), 0.05);
}

/** Piers, gutter, downpipes and a row of louvred windows on a long side of a hall. */
function hallSide(m: ModelBuilder, a: Point, b: Point, eaves: number, from = 0): void {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const count = Math.round(length / 7.4);
  const at = wallPoint(a, b);
  wallBox(m, a, b, 0, length, eaves - 0.85, eaves - 0.3, 0.2, TRIM, 'paint');
  wallBox(m, a, b, 0, length, eaves - 0.24, eaves + 0.06, 0.62, '#b9bfc0', 'panel');
  for (let i = 0; i <= count; i += 1) {
    const s = Math.min(length - 0.35, Math.max(0.35, (i * length) / count));
    wallBox(m, a, b, s - 0.35, s + 0.35, from === 0 ? -FOUNDATION_M : from, eaves - 0.86, 0.3, WALL);
    if (i % 2 === 0 && m.detailed) {
      m.bar('paint', '#c4c8c7', at(s, from === 0 ? -0.5 : from, 0.4), at(s, eaves - 0.2, 0.4), 0.09, 0.09, 6);
      for (const y of [from + 2.6, eaves - 2]) wallBox(m, a, b, s - 0.16, s + 0.16, y, y + 0.08, 0.52, '#9fa5a5', 'paint');
    }
    if (i === count) continue;
    if (from === 0) {
      // The ground rises behind the halls, so the tan foot of the wall follows it.
      const [u, v] = at(((i + 0.5) * length) / count, 0, 0);
      wallBox(m, a, b, (i * length) / count + 0.2, ((i + 1) * length) / count - 0.2, -FOUNDATION_M, Math.max(0, m.ground(u, v)) + 1.1, 0.07, TAN, 'paint');
    }
    const [s0, s1] = [((i + 0.24) * length) / count, ((i + 0.76) * length) / count];
    const [y0, y1] = [eaves - 3, eaves - 1.7];
    m.glass(hash(s0, a[0]) > 0.6 ? 'litGlass' : 'glass', '#2b4247', at(s0, y0, 0.05), at(s1, y0, 0.05), at(s1, y1, 0.05), at(s0, y1, 0.05));
    if (!m.detailed) continue;
    wallBox(m, a, b, s0 - 0.1, s1 + 0.1, y0 - 0.14, y0, 0.2, '#dcd9d0');
    wallBox(m, a, b, s0 - 0.1, s1 + 0.1, y1, y1 + 0.14, 0.34, '#dcd9d0');
  }
}

/** Long hall under a shallow curved steel roof, with a raised vent along its crown. */
function hall(m: ModelBuilder, outline: Point[], u0: number, u1: number, v0: number, v1: number, eaves: number, crown: number): void {
  const ring = clipRing(outline, { u0, u1, v0, v1 });
  m.loft('wall', WALL, ring, -FOUNDATION_M, ring, eaves);
  const steps = m.detailed ? 16 : 10;
  const [lo, hi] = [v0 - 0.5, v1 + 0.5];
  m.vault(u0 - 0.5, u1 + 0.5, lo, hi, eaves, crown, ROOF, WALL, steps);
  const rise = (v: number) => eaves + (crown - eaves) * (1 - ((2 * (v - lo)) / (hi - lo) - 1) ** 2);
  // Strips laid on the roof's own facets: pale skylights, and brown edges at both ends.
  const strip = (a: number, b: number, from: number, to: number, lift: number, color: string, surface: Surface) => {
    for (let i = from; i < to; i += 1) {
      const [p, q] = [lo + ((hi - lo) * i) / steps, lo + ((hi - lo) * (i + 1)) / steps];
      m.quad(surface, color, [a, p, rise(p) + lift], [b, p, rise(p) + lift], [b, q, rise(q) + lift], [a, q, rise(q) + lift]);
    }
  };
  for (const [end, inner] of [[u0 - 0.62, u0 + 0.2], [u1 + 0.62, u1 - 0.2]] as const) {
    strip(Math.min(end, inner), Math.max(end, inner), 0, steps, 0.16, TRIM, 'paint');
    const facing = end < inner;
    for (let i = 0; i < steps; i += 1) {
      const [p, q] = [lo + ((hi - lo) * i) / steps, lo + ((hi - lo) * (i + 1)) / steps];
      const [a, b] = facing ? [q, p] : [p, q];
      m.quad('paint', TRIM, [end, a, rise(a) - 0.6], [end, b, rise(b) - 0.6], [end, b, rise(b) + 0.16], [end, a, rise(a) + 0.16]);
    }
  }
  const gap = m.detailed ? 7.6 : 15.2;
  const [near, far] = [Math.round(steps * 0.12), Math.round(steps * 0.38)];
  for (let u = u0 + 5; u < u1 - 2; u += gap) for (const from of [near, steps - far]) strip(u, u + 1.1, from, from + far - near, 0.07, '#e9f0f0', 'panel');
  // Vent along the crown, open under its small roof.
  const mid = (lo + hi) / 2;
  for (let u = u0 + 6; u < u1 - 12; u += 21) {
    m.block(rect(u, u + 15, mid - 0.8, mid + 0.8), crown - 0.3, crown + 0.32, '#5d6467', '#5d6467', 'paint');
    m.gable(u, u + 15, mid - 0.95, mid + 0.95, crown + 0.36, crown + 0.68, '#b7bdbe', '#9aa1a3', 0.3);
  }
  if (!m.detailed) return;
  // Turning roof fans.
  for (let u = u0 + 10; u < u1 - 4; u += 15.2) {
    for (const t of [0.3, 0.7]) {
      const v = lo + (hi - lo) * t;
      const y = rise(v) - 0.1;
      m.turned('panel', '#d5d9d9', [[0.3, y], [0.3, y + 0.35], [0.5, y + 0.5], [0.52, y + 0.72], [0.26, y + 0.94]], 10, u, v);
      m.cap('panel', '#d5d9d9', circle(0.26, 10, u, v), y + 0.94);
    }
  }
}

function annex(m: ModelBuilder, outline: Point[]): void {
  const ring = clipRing(outline, { v0: 34.95 });
  m.building(ring, 6.6, WALL, '#b4b2aa', 0.6);
  m.band(ring, 6.05, 6.62, TRIM, 0.18);
  m.windows(ring, { from: 2.6, to: 5.4, floors: 1, bay: 4.6, width: 0.42, height: 0.5, minWall: 10, sill: '#dcd9d0', wall: (_a, _b, n) => n[1] > -0.5 });
  roofMachines(m, ring, 6, 6.5);
}

/** Paved strip around the sides and the back. */
function yard(m: ModelBuilder): void {
  const color = '#a9a59c';
  const strips = [rect(-73.5, -68.2, -28.6, 40), rect(-68.2, -42.5, 35, 40), rect(-47.5, -42.5, 40, 52), rect(-42.5, -0.5, 47.3, 52), rect(-5.2, -0.5, 35, 47.3), rect(-0.5, 90.5, 35, 40), rect(90.5, 95.5, 0.5, 40), rect(62, 90.5, 0.5, 5.6), rect(56.7, 62, -42, 5.6)];
  for (const ring of strips) m.drape('concrete', color, ring, 0.13, 7);
  // Drive in front: pale concrete at the entrance, asphalt at the parking bays.
  m.drape('concrete', '#c6bcb4', rect(MID - 24.5, MID + 24.5, -57, -51), 0.13, 7);
  m.drape('asphalt', '#77756f', rect(WEST - 2, MID - 24.5, -57, -51.2), 0.13, 7);
  m.drape('asphalt', '#77756f', rect(MID + 24.5, EAST + 3, -57, -51.2), 0.13, 7);
}

export const CONVENTION_CENTER: LandmarkModel = {
  name: 'Subic Bay Exhibition and Convention Center',
  height: 16.1,
  source: `Outline: ${OSM}. Heights of the halls, the front wings and the canopy: ${HEIGHTS}. The front follows a photo of the entrance: wings with rising roof edges, arches, windows, canopy, columns, name board, steps and emblem. Glazed arches: a photo from inside, on the Subic Bay tourism site (visit.mysubicbay.com.ph/sbecc).`,
  guessed: 'The wings beyond the part that the photo shows, which arches are glazed, the sides and the back with their doors and stairs, the roof vents, and the parking, plants, lamps and flags.',
  build: (m, outline) => {
    hall(m, outline, -68.2, 90.5, 5.55, 34.95, 11.8, 15.35);
    hall(m, outline, -68.2, 56.7, BACK, 5.55, 10.7, 13.7);
    annex(m, outline);
    yard(m);
    for (const side of [-1, 1]) {
      wingFront(m, side);
      wingEnd(m, side);
      wingRoof(m, side);
      forecourt(m, side);
    }
    canopy(m);
    nameBoard(m);
    entrance(m);

    // Outer walls of the halls, each named by its two ends with the outside on the right.
    const west: [Point, Point] = [[-68.2, 34.95], [-68.2, BACK]];
    const east: [Point, Point] = [[56.7, BACK], [56.7, 5.55]];
    const yardSide: [Point, Point] = [[56.7, 5.55], [90.5, 5.55]];
    const farEast: [Point, Point] = [[90.5, 5.55], [90.5, 34.95]];
    const north: [Point, Point] = [[90.5, 34.95], [-5.2, 34.95]];
    const northWest: [Point, Point] = [[-42.5, 34.95], [-68.2, 34.95]];
    for (const [a, b] of [west, east]) hallSide(m, a, b, 10.7);
    for (const [a, b] of [yardSide, farEast, north, northWest]) hallSide(m, a, b, 11.8);
    hallSide(m, [-5.2, 34.95], [-42.5, 34.95], 11.8, 6.6);
    for (const s of [18.4, 25.8, 55.2, 62.6]) shutter(m, ...north, s, 4.6, 4.4);
    shutter(m, ...yardSide, 16.9, 5, 4.6);
    shutter(m, ...farEast, 11, 4.6, 4.4);
    shutter(m, ...west, 17.7, 4.4, 4.2);
    for (const s of [40.5, 84.6]) exitDoor(m, ...north, s);
    exitDoor(m, ...farEast, 18.4);
    exitDoor(m, ...east, 10.3);
    exitDoor(m, ...west, 31.8);
    fireStair(m, ...west, 46, 5.4);
    fireStair(m, ...east, 17.1, 5.4);
    fireStair(m, ...north, 69.9, 6.6);
    for (const u of [43, 44.5, 46, 57.5, 59]) m.within(u, 36, m.ground(u, 36) + 0.13, 180, () => condenser(m, 0, 0, 0));
    if (m.detailed) for (const [u, v] of [[-70, -12], [60, -20], [93, 20], [53, 37.5]] as const) m.block(circle(0.5, 10, u, v), m.ground(u, v), m.ground(u, v) + 1.1, '#3f6b52', '#2c4d3b', 'paint');
  },
};
