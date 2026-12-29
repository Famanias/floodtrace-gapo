import * as THREE from 'three';
import { circle, FOUNDATION_M, hash, insetRing, rect, type ModelBuilder, type Point, type Surface, type Vec } from './kit';
import { HEIGHTS, OSM, type LandmarkModel } from './model';
import { car, clump, hedge, lampPost, palm, parkingRow, tree } from './props';

const WALL = '#e0ceac';
const TRIM = '#e4dac2';
const INNER = '#c4b592';
const STAIN = '#7d7461';
const RED = '#b4473b';
const CRIMSON = '#9c3843';
const CROSS = '#f0ede4';
const ROOF = '#8b918f';
const METAL = '#6d7270';
const PLINTH = '#5d5a57';
const GLOW = '#ffdca0';

/** Top of the wing walls, underside of their deep parapet, and how far the walls below stand back. */
const PARAPET = 6.2;
const HEAD = 4.1;
const PORCH = 1.9;
/** The red slab: width along the front wall, and how far it stands out from it and reaches in. */
const SLAB = { width: 2.8, out: 0.5, back: 0.55 };
const CANOPY = { top: 4.9, soffit: 3.55 };
/** East 1st Street, and with it the canopy, runs 14.2 degrees off the model's own axis. */
const STREET_DEG = -14.2;

/** Draw in the frame of the wall from a to b: u runs along it from a, v goes into the building. */
function onWall(m: ModelBuilder, a: Point, b: Point, draw: (length: number) => void): void {
  m.within(a[0], a[1], 0, THREE.MathUtils.radToDeg(Math.atan2(b[1] - a[1], b[0] - a[0])), () => draw(Math.hypot(b[0] - a[0], b[1] - a[1])));
}

function smoothNoise(x: number, seed: number): number {
  const i = Math.floor(x);
  return THREE.MathUtils.lerp(hash(i, seed), hash(i + 1, seed), THREE.MathUtils.smoothstep(x - i, 0, 1));
}

/** Upright sheet that faces -v, cut into cells so that rain marks and lamp light can fade across it. */
function sheet(m: ModelBuilder, us: readonly number[], rows: readonly number[], v: number, color: (u: number, y: number) => THREE.Color, surface: Surface = 'wall', y = (_u: number, row: number) => row): void {
  const position: number[] = [];
  const normal: number[] = [];
  const tint: number[] = [];
  const index: number[] = [];
  rows.forEach((row, k) => us.forEach((u, i) => {
    const h = y(u, row);
    position.push(u, h, -v);
    normal.push(0, 0, 1);
    tint.push(...color(u, h).toArray());
    if (!i || !k) return;
    const n = k * us.length + i;
    index.push(n - us.length - 1, n - us.length, n, n - us.length - 1, n, n - 1);
  }));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(tint, 3));
  geometry.setIndex(index);
  m.mesh(surface, geometry);
}

const range = (from: number, to: number, step: number): number[] => {
  const count = Math.max(1, Math.round((to - from) / step));
  return Array.from({ length: count + 1 }, (_, i) => from + ((to - from) * i) / count);
};

/** Plaster wall with rain marks that run down from `top`. */
function plaster(m: ModelBuilder, s0: number, s1: number, y0: number, y1: number, v: number, color: string, top = y1, strength = 0.5): void {
  if (s1 - s0 < 0.01 || y1 - y0 < 0.01) return;
  const [clean, dirty] = [new THREE.Color(color), new THREE.Color(STAIN)];
  const drops = m.detailed ? [0, 0.14, 0.4, 0.85, 1.5, 2.4] : [0, 1.2];
  const rows = [y0, ...drops.map((d) => top - d).filter((y) => y > y0 + 0.05 && y < y1 - 0.05).reverse(), y1];
  sheet(m, range(s0, s1, m.detailed ? 0.5 : 3), rows, v, (s, y) => {
    const wet = smoothNoise(s * 1.7, top + v) ** 2;
    const mark = Math.max(0, 1 - (top - y) / (0.35 + 2.3 * wet));
    return clean.clone().lerp(dirty, m.detailed ? strength * mark * (0.25 + 0.75 * wet) : 0);
  });
}

interface Hole { s0: number; s1: number; y0: number; y1: number; fill: (s0: number, s1: number, y0: number, y1: number, v: number) => void }

/** Wall at depth v with real openings: their sides are set back by `deep`. Holes run from left to right. */
function pierced(m: ModelBuilder, s0: number, s1: number, y0: number, y1: number, v: number, color: string, holes: readonly Hole[], deep = 0.3, top = y1): void {
  let from = s0;
  for (const hole of holes) {
    plaster(m, from, hole.s0, y0, y1, v, color, top);
    plaster(m, hole.s0, hole.s1, y0, hole.y0, v, color, hole.y0, 0.7);
    plaster(m, hole.s0, hole.s1, hole.y1, y1, v, color, top);
    const [a, b, low, high, back] = [hole.s0, hole.s1, hole.y0, hole.y1, v + deep];
    m.quad('wall', color, [a, v, low], [a, back, low], [a, back, high], [a, v, high]);
    m.quad('wall', color, [b, back, low], [b, v, low], [b, v, high], [b, back, high]);
    m.quad('wall', color, [a, back, high], [b, back, high], [b, v, high], [a, v, high]);
    m.quad('concrete', TRIM, [a, v, low], [b, v, low], [b, back, low], [a, back, low]);
    hole.fill(a, b, low, high, back);
    from = hole.s1;
  }
  plaster(m, from, s1, y0, y1, v, color, top);
}

const STAINED = ['#16307c', '#1d4f94', '#1c6b63', '#7d1733', '#a8281f', '#c0761a', '#d7a531'];

/** Colored glass between dark lead bars. It glows in its own colors at night. */
function stained(m: ModelBuilder, s0: number, s1: number, y0: number, y1: number, v: number, columns = 2): void {
  m.quad('paint', '#191a1c', [s0, v, y0], [s1, v, y0], [s1, v, y1], [s0, v, y1]);
  const across = m.detailed ? columns : 1;
  const up = m.detailed ? Math.max(1, Math.round((y1 - y0) / 0.46)) : 5;
  const bar = m.detailed ? 0.03 : 0;
  for (let i = 0; i < across; i += 1) {
    for (let k = 0; k < up; k += 1) {
      // Blue at the foot, gold at the head, with a few panes out of order.
      const t = (k + 0.5) / up + (hash(s0 + i * 3.3, k * 1.7 + v) - 0.5) * 0.55;
      const color = STAINED[THREE.MathUtils.clamp(Math.floor(t * STAINED.length), 0, STAINED.length - 1)]!;
      const [a, b] = [s0 + ((s1 - s0) * i) / across + bar, s0 + ((s1 - s0) * (i + 1)) / across - bar];
      const [c, d] = [y0 + ((y1 - y0) * k) / up + bar, y0 + ((y1 - y0) * (k + 1)) / up - bar];
      m.quad('lamp', color, [a, v - 0.04, c], [b, v - 0.04, c], [b, v - 0.04, d], [a, v - 0.04, d]);
    }
  }
}

/** Three narrow colored strips side by side. */
const trio = (m: ModelBuilder, middle: number, y0: number, y1: number): Hole[] =>
  [-0.95, 0, 0.95].map((d): Hole => ({ s0: middle + d - 0.31, s1: middle + d + 0.31, y0, y1, fill: (...at) => stained(m, ...at) }));

/** Glass doors with a transom, dark steel frames and long pull handles. */
function doors(m: ModelBuilder, s0: number, s1: number, y0: number, y1: number, v: number, leaves: number): void {
  const step = (s1 - s0) / leaves;
  const head = y1 - 0.75;
  for (let i = 0; i < leaves; i += 1) {
    const [a, b] = [s0 + i * step, s0 + (i + 1) * step];
    m.glass('litGlass', '#33434a', [a, v, y0], [b, v, y0], [b, v, head], [a, v, head]);
    m.glass('litGlass', '#33434a', [a, v, head], [b, v, head], [b, v, y1], [a, v, y1]);
    if (!m.detailed) continue;
    m.box(a, v - 0.05, y0, 0.09, 0.14, y1 - y0, '#2b2d2f', 'paint');
    const pull = i % 2 ? a + 0.2 : b - 0.2;
    m.bar('panel', '#c9ccc9', [pull, v - 0.13, y0 + 0.75], [pull, v - 0.13, y0 + 1.75], 0.025, 0.025, 5);
  }
  for (const y of [y0, head - 0.05, y1 - 0.09]) m.box((s0 + s1) / 2, v - 0.06, y, s1 - s0, 0.16, 0.1, '#2b2d2f', 'paint');
}

/** One wing of the front: a deep parapet over a long porch with rounded upper corners. Where the sail rises from the wall, from sail[0] to sail[1], no rain drips off a ledge. */
function wing(m: ModelBuilder, length: number, sail: readonly [s0: number, s1: number], r0: number, r1: number, holes: readonly Hole[], posts: readonly number[]): void {
  plaster(m, 0, sail[0], HEAD, PARAPET, 0, WALL);
  plaster(m, sail[0], sail[1], HEAD, PARAPET, 0, WALL, PARAPET, 0);
  plaster(m, sail[1], length, HEAD, PARAPET, 0, WALL);
  plaster(m, 0, r0, -FOUNDATION_M, HEAD, 0, WALL, PARAPET, 0);
  plaster(m, r1, length, -FOUNDATION_M, HEAD, 0, WALL, PARAPET, 0);
  const steps = m.detailed ? 8 : 3;
  const radius = 1.1;
  const corner = Array.from({ length: steps + 1 }, (_, i): Point => {
    const angle = (i / steps) * (Math.PI / 2);
    return [radius * (1 - Math.cos(angle)), HEAD - radius * (1 - Math.sin(angle))];
  });
  m.extrude('wall', WALL, [[r0, HEAD], ...corner.map(([x, y]): Point => [r0 + x, y])], 0, PORCH);
  m.extrude('wall', WALL, [[r1, HEAD], ...corner.map(([x, y]): Point => [r1 - x, y]).reverse()], 0, PORCH);
  m.quad('wall', WALL, [r0, 0, -1], [r0, PORCH, -1], [r0, PORCH, HEAD], [r0, 0, HEAD]);
  m.quad('wall', WALL, [r1, PORCH, -1], [r1, 0, -1], [r1, 0, HEAD], [r1, PORCH, HEAD]);
  m.quad('wall', TRIM, [r0, PORCH, HEAD - 0.01], [r1, PORCH, HEAD - 0.01], [r1, 0, HEAD - 0.01], [r0, 0, HEAD - 0.01]);
  pierced(m, r0, r1, -1, HEAD, PORCH, INNER, holes);
  // Raised floor with a dark skirting, and a shadow gap where wall and parapet meet.
  m.block(rect(r0, r1, -0.35, PORCH), -FOUNDATION_M, 0.3, '#b5aa96', '#b5aa96', 'granite');
  if (m.detailed) {
    m.box((r0 + r1) / 2, -0.5, -1, r1 - r0, 0.36, 1.15, '#a39a8a', 'concrete');
    m.box(length / 2, -0.03, HEAD + 0.16, length, 0.08, 0.07, '#8d8269');
  }
  if (m.detailed) {
    for (const [a, b] of [[0, r0], [r1, length]] as const) if (b - a < 6) m.box((a + b) / 2, -0.04, -1, b - a - 0.02, 0.1, 1.55, PLINTH, 'granite');
    // Spouts that drain the gutter behind the parapet, each with the mark it leaves on the wall.
    for (const s of range(r0 + 0.6, r1 - 0.6, 3.9)) {
      m.box(s, -0.14, 5.12, 0.16, 0.36, 0.12, METAL, 'paint');
      const drip = new THREE.Color(WALL);
      const dark = new THREE.Color('#8a7f69');
      sheet(m, [s - 0.15, s - 0.06, s + 0.06, s + 0.15], [HEAD + 0.24, 4.7, 5.1], -0.035, (u, y) => drip.clone().lerp(dark, Math.abs(u - s) < 0.1 ? 0.75 * ((y - HEAD) / 1) ** 1.5 : 0));
    }
    // Lamps on the piers beside the porch.
    for (const s of [r0 - 0.5, r1 + 0.5]) {
      if (s < SLAB.width + 0.8 && r0 > 2) continue;
      m.box(s, -0.1, 2.35, 0.16, 0.2, 0.5, '#2b2d2f', 'paint');
      m.box(s, -0.16, 2.42, 0.2, 0.16, 0.34, GLOW, 'lamp');
      m.light(s, -0.6, 2.6, 3, 0.7);
    }
  }
  for (const s of posts) {
    m.bar('wall', TRIM, [s, 0.42, 0.3], [s, 0.42, HEAD], 0.2, 0.2, m.detailed ? 14 : 6);
    if (!m.detailed) continue;
    m.block(circle(0.3, 14, s, 0.42), 0.3, 0.5, PLINTH, PLINTH, 'granite');
    m.block(circle(0.29, 14, s, 0.42), HEAD - 0.16, HEAD, TRIM);
  }
  // Downlights in the soffit wash the inner wall.
  for (const s of range(r0 + 1.4, r1 - 1.4, m.detailed ? 2.6 : 5)) {
    m.light(s, 1, HEAD - 0.4, 4.6, 0.65);
    if (m.detailed) m.cap('lamp', GLOW, circle(0.13, 8, s, 1), HEAD - 0.05, false);
  }
}

function coping(m: ModelBuilder, s0: number, s1: number, y = PARAPET): void {
  m.box((s0 + s1) / 2, 0.14, y, s1 - s0, 0.5, 0.1, TRIM, 'concrete');
}

/** Beige fin left of the slab, drawn in the frame of the left wing. x is the distance from the slab. */
function sail(m: ModelBuilder, end: number): void {
  const edge: Array<[y: number, x: number]> = [[PARAPET, 3.8], [6.9, 3.28], [7.6, 2.88], [8.4, 2.53], [9.2, 2.24], [10.1, 1.96], [11.1, 1.7], [12, 0.85]];
  const slit = (y: number) => y >= 7.6 && y < 9.2;
  for (let i = 0; i < edge.length - 1; i += 1) {
    const [[y0, x0], [y1, x1]] = [edge[i]!, edge[i + 1]!];
    const piece = (a0: number, b0: number, a1: number, b1: number) => m.extrude('wall', WALL, [[end - a0, y0], [end - b0, y0], [end - b1, y1], [end - a1, y1]], 0, 0.5);
    if (slit(y0)) {
      piece(x0, x0 - 0.26, x1, x1 - 0.26);
      piece(x0 - 0.78, 0, x1 - 0.78, 0);
    } else piece(x0, 0, x1, 0);
  }
}

/** The tall red slab with the white cross, drawn in the frame of the front wall. */
function tower(m: ModelBuilder): void {
  const { width, out, back } = SLAB;
  const crest = (s: number) => (s < 0.02 ? 14.94 : 15.12 + 0.88 * (s / width) ** 0.8);
  const foot = CANOPY.top - 0.6;
  const us = m.detailed ? [0, 0.14, 0.5, 0.85, 1.12, 1.4, 1.68, 1.95, 2.3, width] : [0, 1.1, 1.7, width];
  const rows = range(foot, 14.6, m.detailed ? 0.46 : 1.3);
  const [low, high, dirty] = [new THREE.Color(CRIMSON), new THREE.Color(RED), new THREE.Color('#5b2a26')];
  const red = (s: number, y: number) => {
    const wet = smoothNoise(s * 2.6, 4.2) ** 2;
    const mark = Math.max(0, 1 - (crest(s) - y) / (0.5 + 3.5 * wet));
    return low.clone().lerp(high, THREE.MathUtils.smoothstep(y, 5, 12)).lerp(dirty, 0.45 * mark * wet);
  };
  sheet(m, us, [...rows, 15], -out, red, 'wall', (s, row) => (row === 15 ? crest(s) : row));
  plaster(m, 0, width, -FOUNDATION_M, foot, -out, CRIMSON, foot, 0);
  if (m.detailed) {
    // Foot of the slab under the canopy: dark granite and a bronze plate.
    m.box(width / 2, -out + 0.06, -1, width + 0.12, 0.24, 1.75, PLINTH, 'granite');
    m.box(width / 2, -out - 0.02, 1.45, 1.1, 0.1, 0.8, '#8a6a3c', 'bronze');
  }
  // Back, both edges and the sloping top.
  const side = range(-FOUNDATION_M, 14.94, 1.9);
  side.slice(1).forEach((y1, i) => {
    const y0 = side[i]!;
    m.quad('wall', RED, [0, back, y0], [0, -out, y0], [0, -out, y1], [0, back, y1]);
    m.quad('wall', RED, [width, -out, y0], [width, back, y0], [width, back, y1], [width, -out, y1]);
    m.quad('wall', RED, [width, back, y0], [0, back, y0], [0, back, y1], [width, back, y1]);
  });
  m.quad('wall', RED, [width, -out, 14.94], [width, back, 14.94], [width, back, 16], [width, -out, 16]);
  us.slice(1).forEach((s1, i) => {
    const s0 = us[i]!;
    m.quad('wall', '#a5574b', [s0, -out, crest(s0)], [s1, -out, crest(s1)], [s1, back, crest(s1)], [s0, back, crest(s0)]);
    m.quad('wall', RED, [s1, back, 14.94], [s0, back, 14.94], [s0, back, crest(s0)], [s1, back, crest(s1)]);
  });
  // The right-hand end of the sail shows as a narrow wedge beside the slab.
  for (const [y0, x0, y1, x1] of [[PARAPET, 1.1, 7.6, 0.52], [7.6, 0.52, 9, 0]] as const) m.extrude('wall', WALL, x1 ? [[width, y0], [width + x0, y0], [width + x1, y1], [width, y1]] : [[width, y0], [width + x0, y0], [width, y1]], 0, 0.45);

  // The cross is cast in blocks and stands clear of the slab, with a strip of light behind it.
  const middle = 1.46;
  const [near, far] = [-out - 0.14, -out - 0.66];
  const block = (s0: number, s1: number, y0: number, y1: number) => m.box((s0 + s1) / 2, (near + far) / 2, y0, s1 - s0, near - far, y1 - y0, CROSS);
  const gap = m.detailed ? 0.025 : 0;
  const cuts = [...range(foot, 13.1, m.detailed ? 0.98 : 3), 13.7, 15.05];
  cuts.slice(1).forEach((y1, i) => block(middle - 0.29, middle + 0.29, cuts[i]! + gap / 2, y1 - gap / 2));
  for (const s of [-1, 1]) block(Math.min(middle + s * 1.24, middle + s * (0.29 + gap)), Math.max(middle + s * 1.24, middle + s * (0.29 + gap)), 13.13, 13.67);
  if (m.detailed) {
    m.box(middle, (near + far) / 2, foot, 0.52, near - far - 0.06, 15 - foot, '#a39e90');
    m.box(middle, (near + far) / 2, 13.17, 2.42, near - far - 0.06, 0.46, '#a39e90');
  }
  m.box(middle, near + 0.07, foot, 0.5, 0.14, 14.98 - foot, GLOW, 'lamp');
  m.box(middle, near + 0.07, 13.17, 2.4, 0.14, 0.46, GLOW, 'lamp');
  for (const y of range(5.6, 14.6, m.detailed ? 1.5 : 2.4)) for (const s of [-0.62, 0.62]) m.light(middle + s, -out - 0.5, y, 2.5, 0.55);
  m.light(middle, -5.2, 8.5, 9.5, 0.75);
  m.light(middle, -4.6, 13.2, 7, 0.7);
}

/** Flat entrance canopy with a deep, slightly undercut fascia. Drawn in the street's frame from the bend in the front wall. */
function canopy(m: ModelBuilder): void {
  const ring: Point[] = [[-2.3, -7.6], [6.8, -7.6], [6.8, 0.9], [0, -0.03], [-2.3, 0.55]];
  const { top, soffit } = CANOPY;
  const lip = insetRing(ring, 0.12);
  const under = insetRing(ring, 0.42);
  const inner = insetRing(ring, 0.35);
  const dirty = m.detailed ? '#b7ab8e' : WALL;
  m.loft('wall', WALL, under, soffit, lip, top - 0.34);
  m.loft('wall', dirty, lip, top - 0.34, lip, top - 0.27);
  m.loft('wall', TRIM, ring, top - 0.27, ring, top);
  m.loft('wall', TRIM, lip, top - 0.27, ring, top - 0.27);
  m.loft('concrete', TRIM, ring, top, inner, top);
  m.loft('wall', INNER, [...inner].reverse(), top - 0.3, [...inner].reverse(), top);
  m.cap('deck', '#a7a294', inner, top - 0.3);
  m.cap('wall', TRIM, under, soffit, false);
  // Floor under it: one low step all round.
  m.block(insetRing(ring, 0.5), -FOUNDATION_M, 0.24, '#b5aa96', '#b5aa96', 'granite');
  for (const [p, q] of [[-1.25, -6.6], [5.75, -6.6], [-1.25, -2], [5.75, -2]] as Point[]) {
    const [foot, head] = [rect(p - 0.24, p + 0.24, q - 0.24, q + 0.24), rect(p - 0.33, p + 0.33, q - 0.33, q + 0.33)];
    m.loft('wall', TRIM, foot, 0.24, head, soffit);
    if (m.detailed) m.block(rect(p - 0.33, p + 0.33, q - 0.33, q + 0.33), 0.2, 0.62, PLINTH, PLINTH, 'granite');
  }
  for (const p of [0.6, 3.9]) for (const q of [-5.6, -3]) {
    m.light(p, q, soffit - 0.3, 5.2, 0.7);
    if (m.detailed) {
      m.block(rect(p - 0.32, p + 0.32, q - 0.32, q + 0.32), soffit - 0.05, soffit, '#d8d2c2');
      m.cap('lamp', GLOW, rect(p - 0.24, p + 0.24, q - 0.24, q + 0.24), soffit - 0.09, false);
    }
  }
  // Small floodlights on top aim at the slab and the sail; others wash the fascia from the kerb.
  for (const [p, q] of [[-1.6, -3], [3.6, -2.6]] as Point[]) {
    m.light(p, q, top + 0.3, 8, 0.6);
    if (!m.detailed) continue;
    m.box(p, q, top - 0.3, 0.12, 0.12, 0.42, METAL, 'paint');
    m.box(p, q, top + 0.12, 0.42, 0.22, 0.28, '#2c2f31', 'paint');
    m.quad('lamp', GLOW, [p + 0.17, q + 0.13, top + 0.16], [p - 0.17, q + 0.13, top + 0.16], [p - 0.17, q + 0.13, top + 0.36], [p + 0.17, q + 0.13, top + 0.36]);
  }
  for (const p of [-1.5, 2.2, 6]) m.light(p, -9.2, 2.4, 4.6, 0.5);
}

/** Low steel roof: its ridge falls towards the narrow end, where both long eaves would meet. */
function roof(m: ModelBuilder, hall: readonly Point[]): void {
  const EAVES = 5.35;
  m.cap('deck', '#8f8b80', insetRing(hall, 0.36), EAVES - 0.2);
  const [r0, r1, r2, r3, r4] = insetRing(hall, 0.85) as [Point, Point, Point, Point, Point];
  const front: Vec = [-2.4, -6.5, 8.6];
  const [e, w]: Point[] = [[r3[0] - r2[0], r3[1] - r2[1]], [r0[0] - r4[0], r0[1] - r4[1]]] as [Point, Point];
  const t = ((r4[0] - r2[0]) * w![1] - (r4[1] - r2[1]) * w![0]) / (e![0] * w![1] - e![1] * w![0]);
  const meet: Vec = [r2[0] + e![0] * t, r2[1] + e![1] * t, EAVES];
  const back = front.map((a, i) => a + (meet[i]! - a) * 0.56) as Vec;
  const at = (p: Point): Vec => [...p, EAVES];
  m.tri('sheet', ROOF, at(r0), at(r1), front);
  m.tri('sheet', ROOF, at(r1), at(r2), front);
  m.quad('sheet', ROOF, at(r2), at(r3), back, front);
  m.tri('sheet', ROOF, at(r3), at(r4), back);
  m.quad('sheet', ROOF, at(r4), at(r0), front, back);
  const eaves = [r0, r1, r2, r3, r4];
  m.loft('paint', METAL, eaves, EAVES - 0.2, eaves, EAVES);
  for (const [a, b] of [[front, back], [at(r0), front], [at(r1), front], [at(r2), front], [at(r3), back], [at(r4), back]] as Array<[Vec, Vec]>) m.bar('paint', '#a4aaa7', a, b, 0.13, 0.13, m.detailed ? 7 : 4);
  if (!m.detailed) return;
  // Spinning ventilators along the ridge.
  for (const k of [0.12, 0.34, 0.56, 0.78]) {
    const [u, v, y] = front.map((a, i) => a + (back[i]! - a) * k) as Vec;
    m.turned('panel', '#c4c9c7', [[0.2, y - 0.1], [0.2, y + 0.24], [0.33, y + 0.36], [0.33, y + 0.54], [0.06, y + 0.7]], 12, u, v);
  }
}

/** Side towards the lane: sloping buttresses, tall windows and downpipes. */
function eastSide(m: ModelBuilder, length: number): void {
  const bays = 8;
  const step = length / bays;
  const holes = Array.from({ length: bays }, (_, i): Hole => {
    const s = (i + 0.5) * step;
    return {
      s0: s - 0.85, s1: s + 0.85, y0: 1.15, y1: 4.75,
      fill: (a, b, y0, y1, v) => {
        const split = y1 - 1.1;
        m.glass(hash(i, 3) > 0.3 ? 'litGlass' : 'glass', '#2c3d45', [a, v, y0], [b, v, y0], [b, v, split], [a, v, split]);
        stained(m, a, b, split, y1, v, 4);
        m.box((a + b) / 2, v - 0.05, split - 0.05, b - a, 0.14, 0.1, '#2b2d2f', 'paint');
      },
    };
  });
  pierced(m, 0, length, -FOUNDATION_M, PARAPET, 0, WALL, holes, 0.28);
  for (const { s0, s1, y0, y1 } of m.detailed ? holes : []) {
    const s = (s0 + s1) / 2;
    m.box(s, -0.07, y0 - 0.14, 2.1, 0.3, 0.14, TRIM, 'concrete');
    m.box(s, -0.07, y1, 2.1, 0.34, 0.14, TRIM, 'concrete');
    // Steel window bars, as on most street-side windows in the city.
    for (const x of range(s0 + 0.17, s1 - 0.17, 0.227)) m.bar('paint', '#eceae2', [x, 0.08, y0], [x, 0.08, y1 - 1.1], 0.014, 0.014, 4);
    for (const y of [y0 + 0.5, y0 + 1.25, y0 + 2]) m.box(s, 0.08, y, s1 - s0, 0.03, 0.04, '#eceae2', 'paint');
    m.box(s, -0.03, -1, step - 0.5, 0.1, 1.5, PLINTH, 'granite');
  }
  for (let i = 0; i <= bays; i += 1) {
    const s = THREE.MathUtils.clamp(i * step, 0.3, length - 0.3);
    m.loft('wall', WALL, rect(s - 0.26, s + 0.26, -0.75, 0.05), -FOUNDATION_M, rect(s - 0.22, s + 0.22, -0.5, 0.05), 4.7);
    m.loft('concrete', TRIM, rect(s - 0.3, s + 0.3, -0.58, 0.05), 4.7, rect(s - 0.3, s + 0.3, -0.06, 0.05), 5.35);
    if (!m.detailed || i % 2 === 0) continue;
    m.bar('paint', '#b7ad96', [s + 0.45, -0.12, 0.2], [s + 0.45, -0.12, 5.3], 0.06, 0.06, 6);
    m.box(s + 0.45, -0.14, 5.3, 0.32, 0.28, 0.3, '#b7ad96', 'paint');
    for (const y of [1.4, 3.4]) m.box(s + 0.45, -0.1, y, 0.2, 0.18, 0.05, METAL, 'paint');
    if (i > 2) airConditioner(m, s - 1.05, 3.6);
  }
}

/** Outdoor unit of an air conditioner on brackets, in the frame of a wall. */
function airConditioner(m: ModelBuilder, s: number, y: number): void {
  m.box(s, -0.32, y, 0.86, 0.36, 0.62, '#dadcd8', 'panel');
  if (!m.detailed) return;
  m.disc(s - 0.14, -0.53, y + 0.31, 0.24, [0, -1], '#3a3e40', 'paint', 1, 12);
  m.disc(s - 0.14, -0.56, y + 0.31, 0.07, [0, -1], '#c5c8c5', 'paint', 1, 6);
  for (const d of [-0.3, 0.3]) m.box(s + d, -0.26, y - 0.06, 0.05, 0.52, 0.06, METAL, 'paint');
  m.bar('paint', '#e9e6dc', [s + 0.38, -0.08, y + 0.2], [s + 0.38, -0.08, y + 1.5], 0.03, 0.03, 5);
}

/** Lower block at the narrow end. */
function sacristy(m: ModelBuilder, ring: readonly Point[]): void {
  const height = 5;
  m.building(ring, height, WALL, '#9c988c', 0.5);
  onWall(m, ring[1]!, ring[2]!, (length) => {
    coping(m, 0, length, height);
    for (const s of [2.2, 5.4]) {
      m.box(s, -0.05, 1, 1.5, 0.12, 1.5, TRIM);
      m.pane(s, 0, 1.08, 1.34, 1.34, [0, -1]);
      m.box(s, -0.25, 2.66, 1.8, 0.6, 0.1, TRIM, 'concrete');
      airConditioner(m, s, 3.15);
    }
    m.pane(7, 0, 0.1, 0.9, 2.1, [0, -1], false, 'paint', '#6a4a35');
  });
  const [u, v] = [5, 25.6];
  m.box(u, v, height - 0.5, 1.9, 1.9, 0.9, '#8d897f', 'concrete');
  m.turned('panel', '#c6cbcb', [[0.75, height + 0.4], [0.75, height + 1.9], [0.1, height + 2.15]], 16, u, v);
}

/** Things on the roof that the street photo shows, plus the parapets around it. */
function roofline(m: ModelBuilder, outline: readonly Point[], hall: readonly Point[]): void {
  const [bend, start] = [outline[1]!, outline[0]!];
  onWall(m, start, bend, (length) => {
    coping(m, -0.1, length - 3.8);
    m.loft('concrete', '#d9d6cb', rect(8, 9.8, 1.4, 3.2), 5.3, rect(8.88, 8.92, 2.28, 2.32), 7.75);
    m.block(rect(12.4, 14, 0.7, 2.3), 5, 7, '#a59d8c', '#a59d8c', 'concrete');
    if (!m.detailed) return;
    m.bar('paint', '#8b8f8f', [6.1, 0.8, 5.2], [6.1, 0.8, 8.5], 0.035, 0.025, 5);
    for (const [y, half] of [[8.45, 0.3], [8.2, 0.45], [7.95, 0.38]] as const) m.bar('paint', '#8b8f8f', [6.1 - half, 0.8, y], [6.1 + half, 0.8, y], 0.018, 0.018, 4);
    m.bar('paint', '#8b8f8f', [6.1, 0.4, 8.2], [6.1, 1.2, 8.2], 0.018, 0.018, 4);
  });
  onWall(m, bend, outline[2]!, (length) => coping(m, SLAB.width + 1.1, length + 0.1));
  onWall(m, outline[2]!, outline[3]!, (length) => coping(m, 0, length));
  onWall(m, outline[3]!, outline[6]!, (length) => {
    plaster(m, 0, length, 4, PARAPET, 0, WALL);
    coping(m, 0, length);
  });
  // The long west wall stands against the school next door, so it is blank.
  onWall(m, outline[6]!, start, (length) => {
    plaster(m, 0, length, -FOUNDATION_M, PARAPET, 0, WALL);
    coping(m, 0, length);
  });
  const inner = [...insetRing(hall, 0.36)].reverse();
  m.loft('wall', INNER, inner, 5.1, inner, PARAPET);
}

/** Planter box with shrubs, in the current frame. */
function planter(m: ModelBuilder, u0: number, u1: number, v0: number, v1: number, bloom: string): void {
  const [u, v] = [(u0 + u1) / 2, (v0 + v1) / 2];
  const y = m.ground(u, v);
  m.block(rect(u0, u1, v0, v1), y - 1, y + 0.52, TRIM, '#5a4a3a', 'concrete');
  if (m.detailed) m.kerb([[u0, v0], [u1, v0], [u1, v1], [u0, v1]], 0.16, 0.6, '#c9bfa8', 'concrete', true);
  hedge(m, [[u0 + 0.3, v], [u1 - 0.3, v]], y + 0.42, 0.44);
  if (m.detailed) for (const s of range(u0 + 0.5, u1 - 0.5, 1.9)) clump(m, s, v0 + 0.32, y + 0.55, 0.26, bloom);
}

/** Paved forecourt between the church and East 1st Street. p runs along the street, q away from it; the origin is the bend in the front wall. */
function forecourt(m: ModelBuilder): void {
  const KERB = -8.45;
  m.drape('pave', '#b3aa9a', [[-19.6, KERB], [18.6, KERB], [18.4, 2.3], [6.8, 0.9], [0, -0.1], [-17.7, 4.4], [-19.2, 0]], 0.14, 4.5);
  m.drape('granite', '#8f6e5f', [[-19.4, KERB + 0.1], [18.4, KERB + 0.1], [18.4, KERB + 0.6], [-19.4, KERB + 0.6]], 0.17, 9);
  m.kerb([[-19.6, KERB], [18.6, KERB]], 0.22, 0.2, '#c4c0b5');
  m.drape('asphalt', '#75736f', rect(-17.7, -6.5, KERB + 0.65, -2.3), 0.17, 4.5);
  parkingRow(m, -17.3, -7.6, 0, 4, 0.74);
  planter(m, -15.6, -9.4, 0.2, 1.25, '#c8452f');
  planter(m, 8.2, 15.6, -1.2, -0.1, '#d1a02a');

  // Name wall by the street, with the lawn and shrubs behind it.
  m.drape('grass', '#71803f', rect(8.4, 16.8, -7.1, -4), 0.2, 4.5);
  m.kerb([[8.4, -7.1], [16.8, -7.1], [16.8, -4], [8.4, -4]], 0.18, 0.3, '#c9bfa8', 'concrete', true);
  const y = m.ground(12.4, -6.4);
  m.box(12.4, -6.4, y - 0.8, 6.8, 0.42, 2, WALL);
  m.box(12.4, -6.4, y + 1.2, 7, 0.56, 0.1, TRIM, 'concrete');
  m.box(12.4, -6.42, y - 0.5, 6.95, 0.5, 0.75, PLINTH, 'granite');
  if (m.detailed) m.sign('ST COLUMBAN CHURCH', 12.4, -6.62, y + 0.55, 0.36, [0, -1], '#7c2a22', 'paint');
  for (const p of [10.4, 14.4]) m.light(p, -7.6, y + 0.5, 3, 0.7);
  hedge(m, [[9.4, -5.6], [15.6, -5.6]], y + 0.1, 0.5);
  palm(m, 16, -5.1, 6.4);
  palm(m, 9.1, -4.7, 5.4);

  // Palms and lamps frame the front, as at the left edge of the photo.
  palm(m, -18.5, -1.2, 8.2);
  palm(m, -8.4, -0.9, 6);
  tree(m, -17.4, 2.2, 4.6);
  for (const [p, q] of [[-18.6, -7.7], [-5.6, -7.6], [7.6, -7.6], [17.8, -7.6]] as Point[]) lampPost(m, p, q, 4.2);
  if (!m.detailed) return;
  for (const p of [-4.4, -3.4, 7.7]) m.block(circle(0.12, 8, p, p > 0 ? -6 : -7.8), m.ground(p, -7.8) - 0.3, m.ground(p, -7.8) + 0.85, '#c9bfa8', '#c9bfa8', 'concrete');
  // Benches on the shady side of the porch.
  for (const p of [-7.2, -5]) {
    const base = m.ground(p, -0.2) + 0.1;
    for (const d of [-0.6, 0.6]) m.box(p + d, -0.3, base, 0.14, 0.42, 0.4, '#9b968b', 'concrete');
    for (const d of [-0.15, 0, 0.15]) m.box(p, -0.3 + d, base + 0.4, 1.7, 0.12, 0.06, '#8a5a38', 'wood');
  }
}

/** Strip between the church and the lane on the east: narrow at the front, with parking at the wide back. */
function sideYard(m: ModelBuilder): void {
  m.drape('asphalt', '#7b7975', [[12.3, -20.5], [13.4, -20.5], [17, 0], [18, 5.5], [18, 24.5], [12, 25.6], [10.9, 20.4]], 0.14, 6);
  parkingRow(m, 17.7, 4.2, 90, 6, 0.6);
  hedge(m, [[12.6, -9], [12.3, 2.6]], m.ground(12.6, -4) + 0.05, 0.42);
  lampPost(m, 15.6, 1.6, 4.4);
  tree(m, 14.6, -1.4, 4.6);
  car(m, 14.6, 22.4, 172);
}

export const ST_COLUMBAN: LandmarkModel = {
  name: 'St. Columban Church',
  height: 16,
  source: `Fan-shaped outline: ${OSM}. Roof about 8.5 m high: ${HEIGHTS}. The beige wings with deep flat parapets, the red slab with a sloping top and a white cross, the sail-shaped fin with its slit, the flat canopy, and the small pyramid and mast on the roof follow a dark street photo.`,
  guessed: 'All heights except the roof (the slab is taken as 16 m), everything below the parapets and under the canopy, windows, stained glass, doors, the side and back walls, the steel roof and its color, and the forecourt with its name wall, plants, lamps and cars.',
  build: (m, outline) => {
    const [start, bend, right, back] = outline as [Point, Point, Point, Point];
    const hall = [start, bend, right, back, outline[6]!];
    onWall(m, start, bend, (length) => {
      wing(m, length, [length - 3.8, length], 0.9, 12.7, [2.4, 5.2, 8.4, 11.1].flatMap((s, i) => trio(m, s, 0.75, 2.75 + i * 0.27)), [3.8, 6.8, 9.8]);
      sail(m, length);
    });
    onWall(m, bend, right, (length) => {
      const entrance: Hole = { s0: 4.6, s1: 8.6, y0: 0.3, y1: 3.45, fill: (s0, s1, y0, y1, v) => doors(m, s0, s1, y0, y1, v, 4) };
      wing(m, length, [0, SLAB.width + 1.1], 4.1, length - 0.9, [entrance, ...[10.9, 14.6].flatMap((s) => trio(m, s, 0.75, 3.55))], [9.3, 12.8]);
      tower(m);
    });
    onWall(m, right, back, (length) => eastSide(m, length));
    roofline(m, outline, hall);
    roof(m, hall);
    sacristy(m, [outline[6]!, back, outline[4]!, outline[5]!]);
    m.within(bend[0], bend[1], 0, STREET_DEG, () => {
      canopy(m);
      forecourt(m);
    });
    sideYard(m);
  },
};
