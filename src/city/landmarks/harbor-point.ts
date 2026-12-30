import * as THREE from 'three';
import { canopy, glassWall, wallBox, wallPoint } from './facades';
import { circle, clipRing, FOUNDATION_M, hash, insetRing, rect, type Bounds, type ModelBuilder, type Point, type Vec } from './kit';
import { HEIGHTS, OSM, PHOTO, type LandmarkModel } from './model';
import { car, clump, lampPost, metalRail, roofMachines } from './props';
import { tinted } from './shape';

const BRICK = '#8f7356';
const PLASTER = '#dfcba8';
const CREAM = '#f3ecdc';
const TIMBER = '#a9713f';
const DARK_TIMBER = '#6d4526';
const BRONZE = '#40352c';
const STEEL = '#e4e6e3';
const TINT = '#2f4a55';
const SKYLIGHT = '#5c8794';
const SEAM = '#8f9c97';
const TERRACOTTA = '#7c4a33';
const DECK = '#b3a998';
const PAVING = '#c9b99f';
const PAVING_DARK = '#94694a';
const LEAVES = ['#3f6b2c', '#4d7d35', '#345d29', '#5a8a3c'];
const FRONDS = ['#4b7a33', '#5b8a3a', '#3d6a2c'];
const LAWN = '#5d7a36';
const WARM = '#ffd79a';
/** Floor of the upper storey, and how far the shops stand back under it. */
const STOREY = 5.2;
const ARCADE = 4;
/** The piers stand this far in front of the glass and panels. */
const PIER = 0.6;

type Side = 'front' | 'side' | 'back' | 'joined';

/** Which way the wall from a to b looks. A wall that is not on the outline is joined to the next part. */
function sideOf(outline: readonly Point[], a: Point, b: Point): Side {
  const mid: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const onOutline = outline.some((p, i) => {
    const q = outline[(i + 1) % outline.length]!;
    const [du, dv] = [q[0] - p[0], q[1] - p[1]];
    const t = Math.min(1, Math.max(0, ((mid[0] - p[0]) * du + (mid[1] - p[1]) * dv) / (du * du + dv * dv)));
    return Math.hypot(p[0] + du * t - mid[0], p[1] + dv * t - mid[1]) < 0.1;
  });
  if (!onOutline) return 'joined';
  const facing = -(b[0] - a[0]) / Math.hypot(b[0] - a[0], b[1] - a[1]);
  return facing < -0.7 ? 'front' : facing > 0.7 ? 'back' : 'side';
}

/** Move every wall of a ring inwards by its own distance. */
function shiftRing(ring: readonly Point[], depths: readonly number[]): Point[] {
  const count = ring.length;
  const normal = (i: number): Point => {
    const [a, b] = [ring[i]!, ring[(i + 1) % count]!];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
  };
  return ring.map((p, i): Point => {
    const before = (i + count - 1) % count;
    const [m, n] = [normal(before), normal(i)];
    const [d, e] = [depths[before]!, depths[i]!];
    const cross = m[0] * n[1] - m[1] * n[0];
    if (Math.abs(cross) < 0.05) return [p[0] + n[0] * e, p[1] + n[1] * e];
    return [p[0] + (d * n[1] - e * m[1]) / cross, p[1] + (e * m[0] - d * n[0]) / cross];
  });
}

/** Upright slats in front of a dark backing. */
function slats(m: ModelBuilder, a: Point, b: Point, s0: number, s1: number, y0: number, y1: number, out: number): void {
  const at = wallPoint(a, b);
  if (!m.detailed) {
    m.quad('wood', TIMBER, at(s0, y0, out * 0.7), at(s1, y0, out * 0.7), at(s1, y1, out * 0.7), at(s0, y1, out * 0.7));
    return;
  }
  m.quad('wood', DARK_TIMBER, at(s0, y0, 0.06), at(s1, y0, 0.06), at(s1, y1, 0.06), at(s0, y1, 0.06));
  const count = Math.max(2, Math.round((s1 - s0) / 0.6));
  for (let n = 0; n < count; n += 1) {
    const s = s0 + ((n + 0.5) * (s1 - s0)) / count;
    const [l, r] = [s - 0.11, s + 0.11];
    m.quad('wood', TIMBER, at(l, y0, out), at(r, y0, out), at(r, y1, out), at(l, y1, out));
    m.quad('wood', TIMBER, at(l, y0, 0.06), at(l, y0, out), at(l, y1, out), at(l, y1, 0.06));
    m.quad('wood', TIMBER, at(r, y0, out), at(r, y0, 0.06), at(r, y1, 0.06), at(r, y1, out));
  }
}

/** One bay of the upper storey: G is glass, T a timber screen, P plaster with a tall slot, B brick with small windows. */
function upperBay(m: ModelBuilder, a: Point, b: Point, s0: number, s1: number, y0: number, y1: number, kind: string): void {
  const at = wallPoint(a, b);
  const width = s1 - s0;
  const glass = (l: number, r: number, low: number, high: number) => m.glass(hash(l + a[0], low + a[1]) > 0.2 ? 'litGlass' : 'glass', TINT, at(l, low, 0.1), at(r, low, 0.1), at(r, high, 0.1), at(l, high, 0.1));
  if (kind === 'G') {
    glass(s0, s1, y0, y1);
    if (!m.detailed) return;
    wallBox(m, a, b, s0, s1, y0, y0 + 0.5, 0.42, CREAM);
    // Timber sunshades keep the afternoon sun off the glass.
    for (const drop of [0.35, 0.95, 1.55]) wallBox(m, a, b, s0, s1, y1 - drop - 0.12, y1 - drop, 0.95, TIMBER, 'wood');
  } else if (kind === 'T') {
    slats(m, a, b, s0, s1, y0, y1, 0.44);
    if (m.detailed) wallBox(m, a, b, s0, s1, (y0 + y1) / 2 - 0.1, (y0 + y1) / 2 + 0.1, 0.5, BRONZE, 'paint');
  } else if (kind === 'P') {
    const slot = Math.min(1.5, width * 0.3);
    const l = s0 + width * 0.62;
    if (m.detailed) {
      wallBox(m, a, b, s0, l, y0, y1, 0.42, PLASTER, 'panel');
      wallBox(m, a, b, l + slot, s1, y0, y1, 0.42, PLASTER, 'panel');
      wallBox(m, a, b, l - 0.1, l + slot + 0.1, y0 + 1.6, y0 + 1.8, 0.5, BRONZE, 'paint');
    } else {
      m.quad('wall', PLASTER, at(s0, y0, 0.3), at(l, y0, 0.3), at(l, y1, 0.3), at(s0, y1, 0.3));
      m.quad('wall', PLASTER, at(l + slot, y0, 0.3), at(s1, y0, 0.3), at(s1, y1, 0.3), at(l + slot, y1, 0.3));
    }
    glass(l, l + slot, y0, y1);
  } else {
    // Brick around a band of small windows, each in its own thick frame.
    const [low, high] = [y0 + (y1 - y0) * 0.42, y1 - 0.7];
    if (!m.detailed) {
      m.quad('stone', BRICK, at(s0, y0, 0.08), at(s1, y0, 0.08), at(s1, y1, 0.08), at(s0, y1, 0.08));
      return;
    }
    wallBox(m, a, b, s0, s1, y0, low, 0.4, BRICK, 'stone');
    wallBox(m, a, b, s0, s1, high, y1, 0.4, BRICK, 'stone');
    glass(s0, s1, low, high);
    for (let n = 0; n <= 3; n += 1) wallBox(m, a, b, s0 + ((width - 0.7) * n) / 3, s0 + ((width - 0.7) * n) / 3 + 0.7, low, high, 0.4, BRICK, 'stone');
    wallBox(m, a, b, s0, s1, low - 0.14, low, 0.52, CREAM);
  }
}

const SHOP_COLORS = ['#7d2f2a', '#2f5a5d', '#c98a3c', '#3c4a63', '#5a6a3a', '#8a4a2c'];

/** Shop front at the back of the arcade: a low brick base, tall glass and the shop's name board. */
function shopFront(m: ModelBuilder, a: Point, b: Point, s0: number, s1: number): void {
  const at = wallPoint(a, b);
  const seed = hash(a[0] + s0, b[1]);
  m.glass('litGlass', '#3a4c50', at(s0, 0.3, 0.1), at(s1, 0.3, 0.1), at(s1, 3.7, 0.1), at(s0, 3.7, 0.1));
  if (!m.detailed) return;
  wallBox(m, a, b, s0, s1, 3.7, 4.55, 0.3, SHOP_COLORS[Math.floor(seed * SHOP_COLORS.length)]!, 'paint');
  const [mid, half] = [(s0 + s1) / 2, (s1 - s0) * (0.16 + 0.16 * seed)];
  m.quad('lamp', '#fff0d2', at(mid - half, 3.95, 0.35), at(mid + half, 3.95, 0.35), at(mid + half, 4.28, 0.35), at(mid - half, 4.28, 0.35));
  wallBox(m, a, b, s0, s0 + (s1 - s0) * 0.55, -0.6, 0.45, 0.25, BRICK, 'stone');
}

const SHADES = ['#c96f3a', '#efe3ca', '#2f7f86'];

/** Sloping canvas awning on the edge of the arcade. */
function awning(m: ModelBuilder, a: Point, b: Point, s0: number, s1: number, color: string): void {
  const at = wallPoint(a, b);
  const [high, low, back, out] = [STOREY - 0.15, STOREY - 1.15, 0.85, 2.1];
  m.quad('wall', color, at(s0, low, out), at(s1, low, out), at(s1, high, back), at(s0, high, back));
  m.quad('wall', color, at(s1, low, out), at(s0, low, out), at(s0, high, back), at(s1, high, back));
  m.quad('wall', color, at(s0, low - 0.3, out), at(s1, low - 0.3, out), at(s1, low, out), at(s0, low, out));
}

interface Part {
  box: Bounds;
  height: number;
  /** Letters of upperBay, repeated along each wall. */
  bays: string;
  /** Pieces of the outline that touch the other building get no bays and no eaves. */
  touches?: (u: number, v: number) => boolean;
}

/** Part of the mall: shops behind an arcade, an upper storey between piers, deep eaves and a parapet. */
function wing(m: ModelBuilder, outline: readonly Point[], { box, height, bays, touches }: Part): void {
  const ring = clipRing(outline, box);
  const count = ring.length;
  const sides = ring.map((a, i): Side => {
    const b = ring[(i + 1) % count]!;
    return touches?.((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) ? 'joined' : sideOf(outline, a, b);
  });
  const by = (depth: Record<Side, number>): Point[] => shiftRing(ring, sides.map((side) => depth[side]));
  const core = by({ front: PIER, side: PIER, back: 0.3, joined: 0 });
  const shops = by({ front: ARCADE, side: PIER, back: 0.3, joined: 0 });
  const eaves = by({ front: -1.7, side: -1.3, back: -0.5, joined: 0 });
  const slab = by({ front: -0.2, side: -0.2, back: 0.2, joined: 0 });
  const top = height - 1.35;

  m.loft('wall', PLASTER, shops, -FOUNDATION_M, shops, STOREY - 0.5);
  m.cap('wood', '#b98452', core, STOREY - 0.5, false);
  m.loft('wall', CREAM, slab, STOREY - 0.5, slab, STOREY);
  m.loft('wall', PLASTER, core, STOREY - 0.5, core, top);
  for (const [y, up] of [[STOREY - 0.5, false], [STOREY, true]] as const) ring.forEach((_, i) => {
    const n = (i + 1) % count;
    if (sides[i] === 'joined') return;
    const [a, b, c, d]: Vec[] = [[...slab[i]!, y], [...slab[n]!, y], [...core[n]!, y], [...core[i]!, y]] as Vec[];
    if (up) m.quad('wall', CREAM, a!, b!, c!, d!);
    else m.quad('wall', CREAM, d!, c!, b!, a!);
  });
  // Eaves: timber boards below, a dark metal edge, and the roof above.
  m.cap('wood', TIMBER, eaves, top, false);
  m.loft('paint', BRONZE, eaves, top, eaves, top + 0.38);
  m.cap('deck', '#85705c', eaves, top + 0.38);
  const inner = insetRing(core, 0.35);
  m.loft('wall', CREAM, core, top + 0.38, core, height);
  m.loft('wall', PLASTER, [...inner].reverse(), top + 0.38, [...inner].reverse(), height);
  m.cap('deck', DECK, inner, top + 0.46);
  core.forEach((a, i) => {
    const n = (i + 1) % count;
    m.quad('wall', CREAM, [...a, height], [...core[n]!, height], [...inner[n]!, height], [...inner[i]!, height]);
  });

  core.forEach((a, i) => {
    const side = sides[i]!;
    const b = core[(i + 1) % count]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (side === 'joined' || length < 4) return;
    const front = side === 'front';
    const bay = side === 'back' ? 9 : 6.4;
    const columns = Math.max(1, Math.round(length / bay));
    const step = length / columns;
    const at = wallPoint(a, b);
    const [sa, sb] = [shops[i]!, shops[(i + 1) % count]!];
    const inShop = wallPoint(sa, sb);
    const shopStep = Math.hypot(sb[0] - sa[0], sb[1] - sa[1]) / columns;
    const angle = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
    for (let n = 0; n <= columns; n += 1) {
      const s = Math.min(length - 0.42, Math.max(0.42, n * step));
      if (side !== 'back' || m.detailed) wallBox(m, a, b, s - 0.4, s + 0.4, front ? STOREY : -1, top, side === 'back' ? 0.35 : PIER, CREAM);
      if (front) {
        // Brick column with a cream collar on the edge of the arcade.
        const [u, v] = at(s, 0, 0.2);
        m.within(u, v, 0, angle, () => {
          const post = rect(-0.42, 0.42, -0.42, 0.42);
          m.loft('stone', BRICK, post, -1.5, post, STOREY - 1.1);
          if (m.detailed) m.box(0, 0, STOREY - 1.1, 1.06, 1.06, 0.6, CREAM);
          else m.loft('wall', CREAM, post, STOREY - 1.1, post, STOREY - 0.5);
        });
      }
      if (n === columns) continue;
      const [s0, s1] = [n * step + 0.4, (n + 1) * step - 0.4];
      if (side === 'back') {
        if (n % 2) upperBay(m, a, b, s0 + 1, s1 - 1, STOREY + 1.8, top - 0.6, 'G');
        else if (m.detailed) wallBox(m, a, b, s0 + 2, s1 - 2, -1, 4, 0.16, '#7b8584', 'sheet');
        continue;
      }
      upperBay(m, a, b, s0, s1, STOREY, top, bays[(n + i) % bays.length]!);
      if (front) {
        if (n % 3 === 1) awning(m, a, b, s0 + 0.15, s1 - 0.15, SHADES[((n - 1) / 3 + i) % SHADES.length]!);
        shopFront(m, sa, sb, n * shopStep + 0.25, (n + 1) * shopStep - 0.25);
        const [u, v] = inShop((n + 0.5) * shopStep, 0, ARCADE * 0.5);
        m.light(u, v, 3.6, 8.5, 0.95);
        // Small floodlights on the ledge wash the upper storey.
        if (n % 2 === 0) m.light(...at((n + 0.5) * step, STOREY + 0.8, 2.6), 8, 0.55);
        if (m.detailed) for (const q of [-1.6, 1.6]) {
          const [lu, lv] = inShop((n + 0.5) * shopStep + q, 0, ARCADE * 0.5);
          m.cap('lamp', WARM, circle(0.2, 6, lu, lv), STOREY - 0.55, false);
        }
      } else {
        // Along the sides the shops look out through framed windows.
        const pane = wallPoint(a, b);
        m.glass('litGlass', TINT, pane(s0 + 0.5, 1, 0.1), pane(s1 - 0.5, 1, 0.1), pane(s1 - 0.5, 4, 0.1), pane(s0 + 0.5, 4, 0.1));
        if (m.detailed) {
          wallBox(m, a, b, s0, s1, -1, 1, 0.3, BRICK, 'stone');
          wallBox(m, a, b, s0 + 0.2, s1 - 0.2, 4, 4.2, 1, BRONZE, 'paint');
        }
      }
    }
  });
}

/** Stone block built up in courses that stand forward in turn, like the stacked stone of the entrance. */
function coursed(m: ModelBuilder, u0: number, u1: number, v0: number, v1: number, y0: number, y1: number): void {
  const cut = (width: number) => Math.max(1, Math.round(width / 3));
  const count = m.detailed ? Math.round((y1 - Math.max(0, y0)) / 0.9) : 1;
  const base = Math.max(0, y0);
  const edge = (out: number): Point[] => {
    const [a, b, c, d] = [u0 - out, u1 + out, v0 - out, v1 + out];
    const pieces = m.detailed ? cut(u1 - u0) : 1;
    return [...Array.from({ length: pieces }, (_, i): Point => [a + ((b - a) * i) / pieces, c]), [b, c], [b, d], [a, d]];
  };
  for (let n = 0; n < count; n += 1) {
    const ring = edge(n % 2 ? 0.09 : 0);
    const [low, high] = [n ? base + ((y1 - base) * n) / count : y0, base + ((y1 - base) * (n + 1)) / count];
    m.loft('stone', BRICK, ring, low, ring, high);
    if (n % 2) for (const [y, up] of [[low, false], [high, true]] as const) m.cap('stone', BRICK, ring, y, up);
  }
  if (y0 > 0) m.cap('wood', TIMBER, edge(0), y0, false);
  m.block(edge(0.2), y1, y1 + 0.3, CREAM, '#cfc6b4');
}

/** Sailing boat of the mall's logo: [x, y] in pixels of the photo, measured from the middle of the letters. */
const LOGO: Array<[color: string, outline: Point[]]> = [
  ['#1553cf', [[-98, 28], [-70, 23], [-20, 23], [30, 28], [70, 35], [90, 50], [101, 74], [82, 74], [75, 62], [30, 52], [-20, 42], [-70, 35]]],
  ['#1553cf', [[-40, 50], [-10, 55], [15, 75], [30, 95], [35, 120], [27, 112], [10, 88], [-15, 65]]],
  ['#25a9c9', [[10, 54], [45, 62], [63, 80], [70, 105], [67, 130], [57, 147], [45, 118], [35, 95], [22, 75]]],
];

/** The lit name on a wall that faces -v: blue on a white glow, as in the photo. */
function nameSign(m: ModelBuilder, u: number, v: number, y: number, height: number, logo: boolean): void {
  const rim = height * 0.055;
  for (const [du, dy] of m.detailed ? [[-rim, 0], [rim, 0], [0, -rim], [0, rim]] : [[0, -rim]]) m.sign('HARBOR POINT', u + du!, v, y + dy!, height, [0, -1], '#f4fbff', 'lamp');
  m.sign('HARBOR POINT', u, v - 0.07, y, height, [0, -1], '#1553cf', 'lamp');
  if (!logo) return;
  const scale = (height * 11) / 610;
  for (const [color, shape] of LOGO) {
    const outline = shape.map(([x, h]): Point => [u + x * scale, y + height * 0.95 + h * scale]);
    m.extrude('lamp', '#f4fbff', insetRing(outline, -rim * 1.3), v - 0.08, v);
    m.extrude('lamp', color, outline, v - 0.16, v - 0.08);
  }
}

/** Glazed barrel roof along u in its own frame, centred on the origin, with white steel ribs. */
function glazedVault(m: ModelBuilder, length: number, width: number, y0: number, crown: number, bay = 4): void {
  const steps = m.detailed ? 7 : 4;
  const curve = (lift: number): Point[] => Array.from({ length: steps + 1 }, (_, i): Point => {
    const angle = Math.PI * (i / steps);
    return [-Math.cos(angle) * (width / 2 + lift), y0 + Math.sin(angle) * (crown - y0 + lift)];
  });
  const [skin, rib] = [curve(0), curve(0.12)];
  const count = Math.max(1, Math.round(length / bay));
  const u = (n: number) => -length / 2 + (n * length) / count;
  m.box(0, -width / 2 - 0.15, y0 - 0.6, length + 0.4, 0.5, 0.75, STEEL, 'paint');
  m.box(0, width / 2 + 0.15, y0 - 0.6, length + 0.4, 0.5, 0.75, STEEL, 'paint');
  for (let i = 0; i < steps; i += 1) {
    const [p, q] = [skin[i]!, skin[i + 1]!];
    for (let n = 0; n < count; n += 1) m.glass(hash(n, i) > 0.3 ? 'litGlass' : 'glass', SKYLIGHT, [u(n), ...p], [u(n + 1), ...p], [u(n + 1), ...q], [u(n), ...q]);
    const [r, s] = [rib[i]!, rib[i + 1]!];
    for (let n = 0; n <= count; n += m.detailed ? 1 : 3) {
      const [a, b] = [u(n) - 0.2, u(n) + 0.2];
      m.quad('paint', STEEL, [a, ...r], [b, ...r], [b, ...s], [a, ...s]);
    }
  }
  for (const s of [-1, 1]) for (let i = 1; i < steps; i += 1) {
    const [p, q] = [skin[i]!, skin[i + 1]!];
    const [b, c] = s < 0 ? [q, p] : [p, q];
    m.tri('litGlass', SKYLIGHT, [(s * length) / 2, ...skin[0]!], [(s * length) / 2, ...b], [(s * length) / 2, ...c]);
  }
}

/** Glass lantern with four sloping panes. */
function lantern(m: ModelBuilder, u: number, v: number, y: number, du: number, dv: number, rise = 1.1): void {
  m.box(u, v, y, du + 0.5, dv + 0.5, 0.55, STEEL, 'paint');
  const [low, high] = [rect(u - du / 2, u + du / 2, v - dv / 2, v + dv / 2), rect(u - du / 2 + dv * 0.42, u + du / 2 - dv * 0.42, v - dv * 0.08, v + dv * 0.08)];
  low.forEach((a, i) => {
    const n = (i + 1) % 4;
    m.glass('litGlass', SKYLIGHT, [...a, y + 0.57], [...low[n]!, y + 0.57], [...high[n]!, y + 0.57 + rise], [...high[i]!, y + 0.57 + rise]);
  });
  m.cap('paint', STEEL, high, y + 0.57 + rise);
}

function chiller(m: ModelBuilder, u: number, v: number, y: number): void {
  m.box(u, v, y, 5.6, 1.9, 0.3, '#5a5d5f', 'paint');
  m.box(u, v, y + 0.3, 6, 2.2, 1.6, '#c9ccc8', 'panel');
  for (const n of [-1, 0, 1]) m.cap('paint', '#2b2e30', circle(0.82, m.detailed ? 10 : 5, u + n * 1.95, v), y + 1.95);
}

/** Air duct on low legs along u or v. */
function duct(m: ModelBuilder, a: Point, b: Point, y: number): void {
  const [du, dv] = [Math.abs(b[0] - a[0]) + 0.9, Math.abs(b[1] - a[1]) + 0.9];
  m.box((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, y + 0.45, du, dv, 0.8, '#bcc1c0', 'panel');
  if (!m.detailed) return;
  const count = Math.round(Math.max(du, dv) / 5);
  for (let n = 0; n <= count; n += 1) m.box(a[0] + ((b[0] - a[0]) * n) / count, a[1] + ((b[1] - a[1]) * n) / count, y, du > dv ? 0.16 : 1.15, du > dv ? 1.15 : 0.16, 1.36, '#8b9190', 'paint');
}

/** Machines behind a timber louvre screen. */
function machineYard(m: ModelBuilder, u0: number, u1: number, v0: number, v1: number, y: number): void {
  const ring = rect(u0, u1, v0, v1);
  const inner = insetRing(ring, 0.12);
  const levels = m.detailed ? 5 : 1;
  for (let n = 0; n < levels; n += 1) {
    const [low, high] = [y + 0.25 + (n * 2.3) / levels, y + 0.25 + ((n + (m.detailed ? 0.72 : 1)) * 2.3) / levels];
    m.loft('wood', TIMBER, ring, low, ring, high);
    m.loft('wood', DARK_TIMBER, [...inner].reverse(), low, [...inner].reverse(), high);
    ring.forEach((a, i) => m.quad('wood', TIMBER, [...a, high], [...ring[(i + 1) % 4]!, high], [...inner[(i + 1) % 4]!, high], [...inner[i]!, high]));
  }
  if (m.detailed) for (let u = u0; u <= u1 + 0.1; u += (u1 - u0) / Math.round((u1 - u0) / 4)) for (const v of [v0, v1]) m.box(u, v, y, 0.2, 0.36, 2.7, BRONZE, 'paint');
  for (let u = u0 + 4.6; u < u1 - 3.4; u += 7.4) for (let v = v0 + 2.6; v < v1 - 1.5; v += 5.4) chiller(m, u, v, y);
}

/** Roof with four slopes and deep eaves over a rectangle. */
function hipRoof(m: ModelBuilder, u0: number, u1: number, v0: number, v1: number, y: number, rise: number, out: number, color = SEAM): void {
  const low = rect(u0 - out, u1 + out, v0 - out, v1 + out);
  const half = Math.min(u1 - u0, v1 - v0) / 2;
  const high = rect(u0 + half, u1 - half + 0.01, v0 + half, v1 - half + 0.01);
  m.cap('wood', TIMBER, low, y - 0.3, false);
  m.loft('paint', BRONZE, low, y - 0.3, low, y);
  m.loft('sheet', color, low, y, high, y + rise);
}

/** Table under a big umbrella, with chairs. */
function table(m: ModelBuilder, u: number, v: number, y: number): void {
  const color = SHADES[Math.floor(hash(u, v) * SHADES.length)]!;
  const sides = m.detailed ? 8 : 4;
  const turn = hash(v, u) * 3;
  m.loft('wall', color, circle(1.75, sides, u, v, turn), y + 2.35, circle(0.05, sides, u, v, turn), y + 3.1);
  if (!m.detailed) return;
  m.cap('wall', color, circle(1.72, sides, u, v, turn), y + 2.36, false);
  m.bar('paint', STEEL, [u, v, y], [u, v, y + 2.9], 0.05, 0.05, 4);
  m.block(circle(0.55, 6, u, v), y + 0.72, y + 0.79, '#d8c6a5', '#d8c6a5', 'wood');
  for (let n = 0; n < 3; n += 1) {
    const angle = turn + n * 2.09;
    m.within(u + Math.cos(angle) * 1.05, v + Math.sin(angle) * 1.05, y, (angle * 180) / Math.PI, () => {
      m.box(0, 0, 0.12, 0.46, 0.46, 0.36, DARK_TIMBER, 'wood');
      m.quad('wood', DARK_TIMBER, [0.24, -0.23, 0.4], [0.24, 0.23, 0.4], [0.24, 0.23, 0.95], [0.24, -0.23, 0.95]);
      m.quad('wood', DARK_TIMBER, [0.2, 0.23, 0.4], [0.2, -0.23, 0.4], [0.2, -0.23, 0.95], [0.2, 0.23, 0.95]);
    });
  }
}

/** Shade tree with a round crown on a clear trunk. */
function shadeTree(m: ModelBuilder, u: number, v: number, height: number): void {
  const y = m.ground(u, v);
  const crown = height * 0.27;
  m.bar('wood', '#6e5c48', [u, v, y - 0.4], [u, v, y + height * 0.62], height * 0.03, height * 0.018, m.detailed ? 6 : 4);
  if (!m.detailed) {
    clump(m, u, v, y + height * 0.5, crown * 1.35);
    return;
  }
  const turn = hash(u, v) * 6;
  for (let n = 0; n < 3; n += 1) clump(m, u + Math.cos(turn + n * 2.1) * crown * 0.62, v + Math.sin(turn + n * 2.1) * crown * 0.62, y + height * (0.48 + 0.05 * n), Math.min(1.2, crown * 0.8));
  clump(m, u, v, y + height * 0.66, Math.min(1.2, crown * 0.82));
}

/** Low rounded shrub of few triangles, for the many beds. */
function shrub(m: ModelBuilder, u: number, v: number, y: number, radius: number, color = LEAVES[Math.floor(hash(u, v) * LEAVES.length)]!): void {
  // Shaded as a smooth ball, so the few sides do not show.
  const dome = new THREE.SphereGeometry(radius, m.detailed ? 6 : 4, 2, 0, Math.PI * 2, 0, Math.PI * 0.62).rotateY(hash(v, u) * 6).scale(1, 1 + 0.4 * hash(u, 5), 1);
  m.mesh('leaf', tinted(dome.translate(u, y + radius * 0.35, -v), color));
}

/** Royal palm for the long rows, with half the triangles of the shared palm. */
function rowPalm(m: ModelBuilder, u: number, v: number, height: number, y = m.ground(u, v)): void {
  const seed = hash(u, v);
  const top: Vec = [u + (seed - 0.5) * 0.5, v + (hash(v, u) - 0.5) * 0.5, y + height * 0.8];
  m.bar('concrete', '#a79c8a', [u, v, y - 0.3], top, 0.2, 0.13, m.detailed ? 6 : 3);
  if (m.detailed) m.bar('leaf', '#5f7f3a', top, [top[0], top[1], top[2] + 0.7], 0.15, 0.05, 5);
  const [fronds, steps, reach] = [m.detailed ? 9 : 5, m.detailed ? 3 : 2, Math.min(3.2, height * 0.4)];
  for (let i = 0; i < fronds; i += 1) {
    const angle = seed * 7 + i * 2.4;
    const rise = 0.15 + 0.95 * ((i + 0.5) / fronds);
    const length = reach * (0.85 + 0.25 * hash(seed * 5, i));
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const at = (t: number, side: number): Vec => {
      const wide = side * length * 0.19 * Math.sin(Math.PI * Math.min(1, 0.14 + t * 0.9));
      const out = length * (t - 0.12 * t * t);
      return [top[0] + cos * out - sin * wide, top[1] + sin * out + cos * wide, top[2] + 0.4 + length * (rise * t - 1.2 * t * t) - Math.abs(wide) * 0.7];
    };
    for (let n = 0; n < steps; n += 1) {
      const [t0, t1] = [n / steps, (n + 1) / steps];
      for (const side of [-1, 1]) m.frond(FRONDS[i % FRONDS.length]!, at(t0, 0), at(t1, 0), at(t1, side), at(t0, side), t0 * length, t1 * length);
    }
  }
}

/** Raised bed with a stone edge, low shrubs, flowers and palms. */
function bed(m: ModelBuilder, u0: number, u1: number, v0: number, v1: number, palms: number, height = 7.5): void {
  const ring = rect(u0, u1, v0, v1);
  const y = m.ground((u0 + u1) / 2, (v0 + v1) / 2) + 0.5;
  m.loft('stone', '#b59a78', ring, y - 1.6, ring, y);
  const soil = insetRing(ring, 0.22);
  ring.forEach((a, i) => m.quad('wall', CREAM, [...a, y], [...ring[(i + 1) % 4]!, y], [...soil[(i + 1) % 4]!, y], [...soil[i]!, y]));
  m.cap('grass', LAWN, soil, y - 0.05);
  // Plants stand along the longer side.
  const [du, dv] = [u1 - u0, v1 - v0];
  const at = (t: number, off: number): Point => (du > dv ? [u0 + t * du, (v0 + v1) / 2 + off * dv] : [(u0 + u1) / 2 + off * du, v0 + t * dv]);
  const flowers = hash(u0, v0) > 0.5 ? '#b8452f' : '#c9a11f';
  const shrubs = m.detailed ? Math.round(Math.max(du, dv) / 1.1) : 0;
  for (let n = 0; n < shrubs; n += 1) {
    const [u, v] = at((n + 0.6) / (shrubs + 0.2), (hash(n, u0) - 0.5) * 0.45);
    shrub(m, u, v, y - 0.1, 0.42 + 0.25 * hash(u, 3 + v), hash(u, v1 + n) > 0.7 ? flowers : undefined);
  }
  for (let n = 0; n < palms; n += 1) rowPalm(m, ...at((n + 0.5) / palms, 0), height * (0.88 + 0.3 * hash(n, u0)), y);
}

function bench(m: ModelBuilder, u: number, v: number, angleDeg = 0): void {
  m.within(u, v, m.ground(u, v) + 0.15, angleDeg, () => {
    m.box(0, 0, 0.38, 2.2, 0.55, 0.1, TIMBER, 'wood');
    for (const s of [-0.8, 0.8]) m.box(s, 0, 0, 0.18, 0.5, 0.38, BRONZE, 'paint');
  });
}

/** Timber pergola: posts, two beams and slats across them. */
function pergola(m: ModelBuilder, u0: number, u1: number, v0: number, v1: number, y: number): void {
  const count = Math.max(1, Math.round((u1 - u0) / 5));
  for (const v of [v0, v1]) {
    m.box((u0 + u1) / 2, v, y + 2.55, u1 - u0 + 0.8, 0.2, 0.28, DARK_TIMBER, 'wood');
    for (let n = 0; n <= count; n += 1) m.box(u0 + ((u1 - u0) * n) / count, v, y, 0.24, 0.24, 2.55, DARK_TIMBER, 'wood');
  }
  for (let u = u0; u <= u1; u += m.detailed ? 0.8 : 2.4) m.box(u, (v0 + v1) / 2, y + 2.83, m.detailed ? 0.14 : 0.5, v1 - v0 + 1, 0.18, TIMBER, 'wood');
}

/** The stone entrance of the photo: coursed stone, the lit boat and name, and a steel canopy with six downlights. */
function stoneTower(m: ModelBuilder): void {
  const [u0, u1, front, back] = [2.7, 12.95, -53.7, -44];
  const [left, right, head, deep] = [4.7, 10.95, 7.7, -50.9];
  const mid = (left + right) / 2;
  coursed(m, u0, left, front, deep, -FOUNDATION_M, head);
  coursed(m, right, u1, front, deep, -FOUNDATION_M, head);
  coursed(m, u0, u1, front, deep, head, 15.2);
  m.block(rect(u0, u1, deep, back), -FOUNDATION_M, 14.9, BRICK, DECK, 'stone');
  m.pane(mid, deep, 0.15, right - left - 0.1, 4.7, [0, -1]);
  m.pane(mid, deep, 5.9, right - left - 0.3, 1.6, [0, -1], false, 'paint', '#b9c8d4');
  if (m.detailed) {
    // Bronze door frames and the reveal around the opening.
    for (const u of [left + 0.1, mid - 1.5, mid + 1.5, right - 0.1]) m.box(u, deep - 0.2, 0, 0.18, 0.24, 5, BRONZE, 'paint');
    m.box(mid, deep - 0.25, 2.7, right - left, 0.3, 0.2, BRONZE, 'paint');
    // Slit windows and downpipes on both flanks.
    for (const [u, n] of [[u0, -1], [u1, 1]] as const) for (const y of [8.8, 11]) m.pane(u + n * 0.05, front + 1.5, y, 0.6, 1.5, [n, 0]);
  }
  nameSign(m, (u0 + u1) / 2, front - 0.12, 9.3, 0.8, true);

  const [a, b, c, d, y] = [mid - 4.3, mid + 4.3, -56, front + 0.6, 5.3];
  for (const v of [c, d]) m.box(mid, v, y, b - a + 0.2, 0.2, 0.5, BRONZE, 'paint');
  for (const u of [a, mid, b]) m.box(u, (c + d) / 2, y, 0.2, d - c, 0.5, BRONZE, 'paint');
  m.quad('glass', '#d9cda4', [a, c, y + 0.44], [b, c, y + 0.44], [b, d, y + 0.44], [a, d, y + 0.44]);
  m.quad('lamp', '#a8915a', [a, d, y + 0.38], [b, d, y + 0.38], [b, c, y + 0.38], [a, c, y + 0.38]);
  if (m.detailed) {
    for (let n = 1; n < 5; n += 1) m.box(mid, c + ((d - c) * n) / 5, y + 0.22, b - a, 0.12, 0.14, BRONZE, 'paint');
    for (const u of [mid - 2.2, mid + 2.2]) for (let n = 0; n < 3; n += 1) m.block(circle(0.14, 8, u, c + 0.6 + n * 0.75), y - 0.25, y + 0.05, '#fff0cc', '#fff0cc', 'lamp');
    for (const u of [a + 0.6, b - 0.6]) m.bar('paint', BRONZE, [u, c + 0.3, y + 0.5], [u, front, 8.6], 0.05, 0.05, 5);
  }
  m.light(mid, -55.2, 4, 9, 1.1);
  // Floodlights wash the stone from below and beside the canopy.
  for (const u of [u0 + 0.6, u1 - 0.6]) for (const h of [2, 7]) m.light(u, front - 1.8, h, 11, 0.8);
  m.light((u0 + u1) / 2, front - 3.5, 12.5, 10, 0.6);
}

/** Wide entrance to the atrium: a glass lobby between two stone pylons, under a timber roof on slim columns. */
function glassEntrance(m: ModelBuilder): void {
  const [u0, u1, front] = [50.75, 74.9, -53.7];
  const [left, right, glass, top] = [54.8, 70.85, -50.4, 12.1];
  const mid = (left + right) / 2;
  for (const [a, b] of [[u0, left], [right, u1]] as const) {
    coursed(m, a, b, front, -43, -FOUNDATION_M, 14.6);
    // A tall slot of glass and a timber blade break up each pylon.
    m.pane((a + b) / 2, front - 0.1, 5.6, 0.9, 7.2, [0, -1]);
    if (m.detailed) for (const s of [-0.62, 0.62]) m.box((a + b) / 2 + s, front - 0.18, 5.3, 0.16, 0.5, 7.6, DARK_TIMBER, 'wood');
    m.light((a + b) / 2, front - 1.7, 1.5, 12, 0.9);
    m.light((a + b) / 2, front - 1.7, 8, 9, 0.5);
  }
  m.block(rect(left, right, glass, -43), -FOUNDATION_M, top, PLASTER, DECK);
  glassWall(m, [left, glass], [right, glass], 0.2, top - 0.3, 4, 2.7, STEEL, TINT);
  // Doors under their own low canopy.
  canopy(m, [left, glass], [right, glass], 3, right - left - 3, 3.7, 2.6, BRONZE, 0);
  if (m.detailed) for (let n = 0; n < 4; n += 1) m.cap('lamp', WARM, circle(0.18, 6, left + 4.6 + n * 2.3, glass - 1.4), 3.67, false);
  const roof = rect(left - 0.9, right + 0.9, -56, -43.4);
  m.cap('wood', TIMBER, roof, top, false);
  m.loft('paint', BRONZE, roof, top, roof, top + 0.65);
  m.cap('sheet', SEAM, roof, top + 0.65);
  if (m.detailed) for (let u = left; u < right; u += 1.6) m.box(u + 0.4, -53.2, top - 0.22, 0.16, 5.4, 0.2, DARK_TIMBER, 'wood');
  for (const u of [left + 1.4, mid - 2.7, mid + 2.7, right - 1.4]) {
    m.bar('paint', STEEL, [u, -54.9, -1], [u, -54.9, 8.6], 0.2, 0.15, m.detailed ? 10 : 5);
    if (!m.detailed) continue;
    // Each column branches out to carry the roof.
    for (const [du, dv] of [[-1.3, -0.7], [1.3, -0.7], [-1.3, 1.6], [1.3, 1.6]]) m.bar('paint', STEEL, [u, -54.9, 8.5], [u + du!, -54.9 + dv!, top], 0.09, 0.07, 6);
  }
  nameSign(m, mid, -55.75, top + 0.85, 1.3, false);
  if (m.detailed) for (let n = 0; n <= 6; n += 1) m.bar('paint', BRONZE, [mid - 6.6 + n * 2.2, -55.7, top + 0.6], [mid - 6.6 + n * 2.2, -55.7, top + 2.1], 0.04, 0.04, 4);
  for (const u of [left + 3, mid, right - 3]) m.light(u, -53, 9.4, 11, 0.8);
  m.light(mid, -54, 3.4, 11, 0.9);
}

/** The raised roof over the atrium: a ring of high windows, two shallow metal slopes and a long glass vault between them. */
function atrium(m: ModelBuilder): void {
  const [u0, u1, v0, v1] = [-30, 58, -25, 36.5];
  const ring = rect(u0, u1, v0, v1);
  m.loft('wall', PLASTER, ring, 10.4, ring, 15.4);
  m.windows(ring, { from: 12.2, to: 15.2, floors: 1, bay: 4.4, width: 0.9, height: 0.86 });
  if (m.detailed) m.pilasters(ring, 11, 15.4, 8.8, CREAM);
  const eaves = insetRing(ring, -1.5);
  m.cap('wood', TIMBER, eaves, 15.4, false);
  m.loft('paint', BRONZE, eaves, 15.4, eaves, 15.75);
  const [a, b, low, high] = [u0 - 1.5, u1 + 1.5, 0, 11.5];
  m.quad('sheet', SEAM, [a, v0 - 1.5, 15.75], [b, v0 - 1.5, 15.75], [b, low, 16.75], [a, low, 16.75]);
  m.quad('sheet', SEAM, [b, v1 + 1.5, 15.75], [a, v1 + 1.5, 15.75], [a, high, 16.75], [b, high, 16.75]);
  m.quad('sheet', SEAM, [a, low, 16.75], [b, low, 16.75], [b, high, 16.75], [a, high, 16.75]);
  for (const [u, s] of [[a, -1], [b, 1]] as const) {
    const [p, q] = s < 0 ? [v1 + 1.5, v0 - 1.5] : [v0 - 1.5, v1 + 1.5];
    const [r, t] = s < 0 ? [low, high] : [high, low];
    m.quad('paint', BRONZE, [u, p, 15.75], [u, q, 15.75], [u, r, 16.75], [u, t, 16.75]);
  }
  m.within((u0 + u1) / 2, (low + high) / 2, 0, 0, () => glazedVault(m, 82, high - low - 1.2, 16.85, 18.4));
  // Lanterns over the shops on both sides, with walkways and vents between them.
  for (let u = u0 + 9; u < u1 - 4; u += 14) {
    for (const v of [-13.5, 25]) lantern(m, u, v, 16.1, 7.4, 2.8, 0.9);
    if (m.detailed) for (const v of [-20, 32]) m.box(u + 7, v, 15.8, 1.3, 1.3, 1.1, '#c3c8c4', 'panel');
  }
}

/** Wooden terrace on the roof of the west wing, with a bar, pergolas, umbrellas and planting. */
function roofTerrace(m: ModelBuilder, y: number): void {
  const [u0, u1, v0, v1] = [-105.8, -52.6, -40.6, -20];
  m.cap('pave', '#cbb998', rect(u0, u1, v0, v1), y + 0.06);
  for (let u = u0 + 2; u < u1 - 9; u += 13) m.cap('wood', '#b98a5a', rect(u, u + 10, v0 + 3.5, v0 + 11), y + 0.14);
  for (let u = u0 + 1.2; u < u1; u += m.detailed ? 1.5 : 3) shrub(m, u, v0 + 1.1, y, m.detailed ? 0.95 : 1.5);
  for (let n = 0; n < 12; n += 1) table(m, u0 + 4.6 + (n % 6) * 8.4, v0 + 5 + Math.floor(n / 6) * 4.4, y + 0.14);
  pergola(m, u0 + 4, u0 + 19, v1 - 6.4, v1 - 1.6, y);
  pergola(m, u1 - 19, u1 - 4, v1 - 6.4, v1 - 1.6, y);
  // The bar: a small glass pavilion with a hipped roof.
  const bar = rect(-85.5, -73, v1 - 7, v1);
  m.loft('wall', PLASTER, bar, y, bar, y + 2.7);
  m.windows(bar, { from: y, to: y + 2.7, floors: 1, bay: 3.2, width: 0.9, height: 0.9 });
  hipRoof(m, -85.5, -73, v1 - 7, v1, y + 3, 1.3, 1.2, TERRACOTTA);
  for (const u of [-98, -88, -70, -60]) m.light(u, v0 + 6, y + 3, 10, 0.8);
}

function westRoofs(m: ModelBuilder): void {
  roofTerrace(m, 11.62);
  const wingRoof = 11.61;
  machineYard(m, -96, -70, -14, 2, wingRoof);
  duct(m, [-66, -12], [-66, 10], wingRoof);
  duct(m, [-66, 10], [-94, 10], wingRoof);
  for (const v of [-12, -4, 4]) lantern(m, -58, v, wingRoof, 6.4, 3.4);
  // The north-west wing: a hipped hall and small plant.
  hipRoof(m, -84, -62, 17, 36, 13.5, 1.6, 1, TERRACOTTA);
  const hall = rect(-84, -62, 17, 36);
  m.loft('wall', PLASTER, hall, 12.6, hall, 13.3);
  chiller(m, -93, 30, 13.1);
  chiller(m, -93, 25, 13.1);
  for (const v of [45, 52, 59]) lantern(m, -71, v, 13.1, 9, 3.4);

  const y = 11.11;
  // Along the front: machines behind screens, planted roof and lanterns.
  machineYard(m, -46.5, -23, -43, -30.5, y);
  duct(m, [-20.5, -42], [-20.5, -27], y);
  for (const [a, b] of [[-17, 0.6], [15.5, 32], [35, 51]] as const) {
    m.block(rect(a, b, -44.5, -39), y - 0.1, y + 0.4, CREAM);
    m.cap('grass', LAWN, rect(a + 0.3, b - 0.3, -44.2, -39.3), y + 0.45);
    if (m.detailed) for (let u = a + 1.4; u < b - 1; u += 1.9) shrub(m, u, -41.7 + (hash(u, 2) - 0.5) * 2.6, y + 0.35, 0.65 + 0.3 * hash(u, 7));
    for (let u = a + 4; u < b - 2; u += 8.4) lantern(m, u, -34, y, 6.4, 4);
  }
  for (const [u, width, crown] of [[7.8, 6.4, 13.9], [62.8, 12.4, 15.2]] as const) {
    m.within(u, -35, 0, 90, () => glazedVault(m, 17.6, width, 12, crown, 3.5));
    m.block(rect(u - width / 2 - 0.4, u + width / 2 + 0.4, -43.8, -26.2), y - 0.1, 11.45, CREAM);
  }
  // Beside the atrium: ducts that climb its walls, tanks and stair heads.
  for (const [u, s] of [[-41, 1], [67, -1]] as const) {
    duct(m, [u, -20], [u, 32], y);
    for (const v of [-12, 6, 24]) {
      duct(m, [u + s * 1, v], [u + s * 8.4, v], y);
      m.box(u + s * 9.6, v, y + 0.4, 1.4, 1.6, 3.1, '#bcc1c0', 'panel');
    }
    m.box(u - s * 5, -15, y, 4.4, 5.4, 2.7, PLASTER);
    m.box(u - s * 5, -15, y + 2.7, 5, 6, 0.2, BRONZE, 'paint');
    for (const v of [2, 7, 12]) m.turned('paint', '#5d7f91', [[1.5, y], [1.5, y + 2], [0.4, y + 2.5]], 12, u - s * 4.8, v);
    for (const v of [20, 26, 32]) m.box(u - s * 4.8, v, y, 2.6, 1.6, 1.3, '#d0d2ce', 'panel');
  }

  // East hall: a long glass vault with plant on both sides.
  m.within(88.5, 17, 0, 90, () => glazedVault(m, 60, 6, 12.4, 13.9));
  m.block(rect(85.1, 91.9, -13.2, 47.2), 11.5, 11.85, CREAM);
  for (const v of [54, 60]) lantern(m, 89, v, 12.11, 12, 3.6);
  duct(m, [81, -16], [81, 46], 11.61);
  for (const v of [-10, 2, 14, 26, 38]) {
    if (hash(v, 4) > 0.3) m.within(96.2, v, 11.61, 90, () => chiller(m, 0, 0, 0));
    else m.box(96, v, 11.61, 2, 3.4, 1.5, '#d0d2ce', 'panel');
  }
}

/** Fountain with a stone rim and jets, in the middle of the restaurant plaza. */
function fountain(m: ModelBuilder, u: number, v: number): void {
  const y = m.ground(u, v);
  for (const [r, color, lift] of [[6.3, PAVING_DARK, 0.26], [5.3, '#e0d2b6', 0.32], [4.3, PAVING_DARK, 0.38]] as const) m.drape('pave', color, circle(r, 20, u, v), lift, 6);
  m.turned('stone', '#c9b592', [[3.4, y - 0.8], [3.4, y + 0.65], [2.95, y + 0.65], [2.9, y + 0.2]], 24, u, v);
  m.cap('glass', '#4d97a6', circle(3, 20, u, v), y + 0.52);
  m.turned('stone', '#c9b592', [[0.35, y], [0.3, y + 1.3], [1.2, y + 1.6], [1.25, y + 1.75], [0.05, y + 1.7]], 12, u, v);
  if (!m.detailed) return;
  for (let n = 0; n < 8; n += 1) {
    const [cos, sin] = [Math.cos(n * 0.785), Math.sin(n * 0.785)];
    m.bar('lamp', '#c9dde3', [u + cos * 2.5, v + sin * 2.5, y + 0.5], [u + cos * 1.7, v + sin * 1.7, y + 1.6], 0.05, 0.03, 4);
  }
  m.bar('lamp', '#c9dde3', [u, v, y + 1.7], [u, v, y + 3.1], 0.1, 0.03, 5);
}

function westGround(m: ModelBuilder): void {
  // The drive passes the front at v = -58, so the walk ends in a kerb before it.
  const kerb = -56;
  for (const area of [rect(-112.5, -51, kerb, -37.5), rect(-51, 76, kerb, -44.5), rect(76, 108, kerb, -40.5), rect(98.6, 108, -40.5, -24.5), rect(-112.5, -99, -37.5, -5), rect(-108, -98.5, -5, 36)]) m.drape('pave', PAVING, area, 0.14, 8);
  m.kerb([[-112.5, kerb], [108, kerb]], 0.3, 0.28, '#d9d3c4');
  // Bands of brick that run out from the columns, and one along the whole walk.
  m.drape('pave', PAVING_DARK, rect(-112, 107.5, -53.1, -52.3), 0.2, 12);
  if (m.detailed) for (let u = -108; u < 107; u += 6.4) if (Math.abs(u + 79) > 7) m.drape('pave', PAVING_DARK, rect(u, u + 0.8, -52.3, u < -51 ? -38 : u < 76 ? -45 : -41.5), 0.2, 16);

  // Restaurant plaza in front of the west wing.
  fountain(m, -79, -48.2);
  for (const u of [-105.5, -100.5, -95.5, -90.5, -67.5, -62.5, -57.5]) for (const v of [-49.6, -45.2]) if (m.detailed || v < -47) table(m, u + (hash(u, v) - 0.5) * 1.2, v, m.ground(u, v) + 0.2);
  for (const u of [-109.5, -87.4, -70.6, -54]) {
    const y = m.ground(u, -47.4);
    m.block(circle(1.3, m.detailed ? 12 : 6, u, -47.4), y - 0.6, y + 0.55, '#b59a78', LAWN, 'stone');
    shadeTree(m, u, -47.4, 7.4);
  }
  // Beds with palms line the drive and leave gaps for people to walk through.
  const beds: Array<[number, number]> = [[-108, -99], [-95, -86], [-72, -63], [-59, -50], [-46, -36], [-31, -21], [-16, -6], [16.5, 25.5], [29, 38], [41, 49], [78.5, 87], [91, 99]];
  for (const [a, b] of beds) bed(m, a, b, kerb + 0.4, kerb + 2.3, 2);
  for (const [a, b] of beds) bench(m, (a + b) / 2, kerb + 2.95);
  for (let i = 1; i < beds.length; i += 1) {
    const u = (beds[i - 1]![1] + beds[i]![0]) / 2;
    if (Math.abs(u - 7.8) > 6 && Math.abs(u - 62.8) > 6) lampPost(m, u, kerb + 1.2, 4.6);
  }
  for (const u of [-3, 14.6, 48.8, 76.8]) lampPost(m, u, kerb + 1.2, 4.6);
  // Dark mats lead from the drive to the two entrances.
  m.drape('pave', '#6f5a4a', rect(4.8, 10.9, kerb, -51), 0.26, 6);
  m.drape('pave', '#6f5a4a', rect(56, 69.8, kerb, -50.4), 0.26, 8);
  for (let u = 56; u < 70.5; u += 2.3) m.block(circle(0.13, 6, u, kerb + 0.3), m.ground(u, kerb) - 0.2, m.ground(u, kerb) + 0.95, BRONZE, STEEL, 'paint');
  // Small square in the corner between the two buildings.
  bed(m, 100.2, 101.8, -42, -28, 3, 8.5);
  for (const v of [-41, -34, -27.5]) table(m, 105.2, v, m.ground(105, v) + 0.2);
  lampPost(m, 104, -47, 4.6);
  shadeTree(m, 104.5, -51, 6.8);
  // Planting along the west side.
  bed(m, -112, -110.2, -36, -9, m.detailed ? 3 : 2);
  bed(m, -106.6, -105, 2, 32, m.detailed ? 3 : 2);
  for (const [u, angle] of [[-89, 0], [-41, 0], [-10, 180], [22, 0], [34, 0], [71.5, 180]] as const) car(m, u, angle ? -59.6 : -57.8, angle);
}

/** The outline without the two entrance bumps, which are built as towers. */
const withoutBumps = (outline: readonly Point[], front: number): Point[] => outline.filter(([, v]) => v > front);

export const HARBOR_POINT: LandmarkModel = {
  name: 'Harbor Point',
  height: 18.5,
  source: `Outline: ${OSM}. Heights of its parts: ${HEIGHTS}. The stone entrance, its canopy with six lamps, the boat and the blue and white name follow a night photo on ${PHOTO}. Brick, straight and crossing lines, fountains, trees, the promenade with restaurants and an activity center with huge windows: Rappler (2012). A resort-like mood and natural light: Philippine Daily Inquirer (2012).`,
  guessed: 'Which entrance the photo shows, the wide glass entrance, the pattern of bays, all colors except the stone and the sign, the glass vaults and everything else on the roof, the roof terrace, the fountain and all planting, tables and cars.',
  build: (m, outline) => {
    const shell = withoutBumps(outline, -50);
    wing(m, shell, { box: { u1: -51, v1: 14 }, height: 12.5, bays: 'GTGBGP' });
    wing(m, shell, { box: { u1: -51, v0: 14 }, height: 14, bays: 'PTB' });
    wing(m, shell, { box: { u0: -51, u1: 76 }, height: 12, bays: 'GPTGBGTP' });
    wing(m, shell, { box: { u0: 76, v1: -24 }, height: 12.5, bays: 'GTG' });
    wing(m, shell, { box: { u0: 76, v0: -24, v1: 49 }, height: 12.5, bays: 'PTP', touches: (u) => u > 95 });
    wing(m, shell, { box: { u0: 76, v0: 49 }, height: 13, bays: 'PTP' });
    hipRoof(m, 78, 97.6, -43.6, -25.6, 12.7, 1.6, 1, TERRACOTTA);
    stoneTower(m);
    glassEntrance(m);
    atrium(m);
    westRoofs(m);
    westGround(m);
  },
};

export const HARBOR_POINT_EAST: LandmarkModel = {
  name: '',
  height: 12.5,
  source: `Outline: ${OSM}. Heights of its parts: ${HEIGHTS}. Its style follows the west building.`,
  guessed: 'The facades, colors, roof, planting and the look of the covered walk.',
  build: (m, outline) => {
    const shell = withoutBumps(outline, -38).filter(([u]) => u < 100);
    wing(m, shell, { box: { u1: -17 }, height: 11.4, bays: 'GTPGB', touches: (u) => u < -60 });
    wing(m, shell, { box: { u0: -17 }, height: 10, bays: 'PGTGB' });

    // Entrance pavilion in the bump of the outline: brick piers, tall glass and a hipped roof.
    const [u0, u1, front, back] = [-17.7, 4.5, -39.9, -31];
    m.block(rect(u0 + 0.6, u1 - 0.6, front + 0.9, back), -FOUNDATION_M, 9.6, PLASTER);
    glassWall(m, [u0 + 3, front + 0.9], [u1 - 3, front + 0.9], 0.2, 9.3, 4.4, 2.7, STEEL, TINT);
    for (const [a, b] of [[u0, u0 + 3], [u1 - 3, u1]] as const) {
      coursed(m, a, b, front, front + 3, -FOUNDATION_M, 9.3);
      m.light((a + b) / 2, front - 1.2, 1.5, 10, 0.8);
    }
    canopy(m, [u0 + 3, front + 0.9], [u1 - 3, front + 0.9], 2, u1 - u0 - 8, 3.8, 1.8, BRONZE, 0);
    hipRoof(m, u0, u1, front, back, 9.9, 2, 0.9, TERRACOTTA);
    m.light((u0 + u1) / 2, front - 1, 5, 11, 0.8);

    const y = 10.51;
    m.within(-41, 1, 0, 90, () => glazedVault(m, 56, 6.4, 11.1, 12.5));
    m.block(rect(-44.6, -37.4, -27.4, 29.4), y - 0.1, 10.7, CREAM);
    duct(m, [-52, -26], [-52, 28], y);
    duct(m, [-30, -26], [-30, 28], y);
    for (const v of [-22, -8, 6, 20]) {
      m.within(-57.5, v, y, 90, () => chiller(m, 0, 0, 0));
      if (hash(v, 1) > 0.4) m.within(-24, v, y, 90, () => chiller(m, 0, 0, 0));
      else lantern(m, -24, v, y, 6, 3.4);
    }
    const low = 9.11;
    machineYard(m, 20, 50, 12, 26, low);
    for (const v of [-22, -10]) for (const u of [-6, 6, 18, 30, 42]) lantern(m, u, v, low, 7, 3.6);
    duct(m, [-10, 4], [52, 4], low);
    roofMachines(m, rect(-16, 18, 6, 32), low, 8);
    m.block(rect(-14, 54, -30.6, -27.4), low - 0.1, low + 0.4, CREAM);
    m.cap('grass', LAWN, rect(-13.7, 53.7, -30.3, -27.7), low + 0.45);

    // Paved strip between the walls and the parking area, which starts at v = -41.
    for (const area of [rect(-55, u0, -41, -31), rect(u1, 60, -40.4, -29)]) {
      m.drape('pave', PAVING, area, 0.14, 8);
      m.drape('pave', PAVING_DARK, rect(area[0]![0], area[1]![0], -37.4, -36.8), 0.2, 12);
    }
    for (const [a, b] of [[-51, -42], [-38, -29], [6.5, 16], [20, 29], [33, 42], [46, 55]] as const) bed(m, a, b, -40.4, -38.7, 2, 7);
    for (const u of [-40, -26, 18, 31, 44, 57.5]) lampPost(m, u, -39.6, 4.4);

    // Covered walk to the street in the east.
    m.drape('pave', PAVING, rect(58, 125, -14.6, -8), 0.14, 10);
    for (let u = 62; u < 126; u += m.detailed ? 6.2 : 12.4) {
      const mid = -13 + ((u - 58) * 1.6) / 67 + 1.6;
      for (const s of [-1.9, 1.9]) {
        m.box(u, mid + s, m.ground(u, mid) - 0.8, 0.5, 0.5, 1.6, BRICK, 'stone');
        m.box(u, mid + s, m.ground(u, mid) + 0.8, 0.26, 0.26, 2.9, TIMBER, 'wood');
      }
      if (m.detailed) m.cap('lamp', WARM, circle(0.2, 6, u + 2, mid), 3.62, false);
      m.light(u, mid, 3, 7, 0.7);
    }
    m.block([[58.4, -14.4], [125.1, -12.8], [125, -8.2], [58.3, -9.8]], 3.66, 3.95, BRONZE, SEAM, 'paint');
    metalRail(m, [[60, -8.4], [90, -7.7], [120, -7]], 0.2, 1, BRONZE, 2);
  },
};
