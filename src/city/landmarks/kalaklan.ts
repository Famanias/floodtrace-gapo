import * as THREE from 'three';
import { hash, rect, circle, type ModelBuilder, type Point, type Vec } from './kit';
import { ROCK_TOP } from './kalaklan-headland';
import { DARK, DULL_STEEL, horn, mix, noise, pipe, plain, PLASTER, logFence, revolve, sheet, smooth, STEEL, UP, weathered, type Shade } from './kalaklan-parts';
import { DIRECTORY, type LandmarkModel } from './model';
import { arc, metalRail } from './props';

/** The low building on the landward side of the tower. */
const HOUSE = { u0: -2.5, u1: 2.5, v0: 1.05, v1: 4.1, top: 3.05 };
/** The column ends under the round platform. */
const COLUMN_TOP = 9.95;
const CLEAN = '#eeece5';

/** Half the width of the square column: a wide foot that curves into a slim, tapered shaft. */
function half(y: number): number {
  const shaft = mix(0.94, 0.64, y / COLUMN_TOP);
  return shaft + (y < 0.75 ? 0.5 : 0.5 * Math.max(0, 1 - (y - 0.75) / 1.05) ** 2.2);
}

/** One wall of the house, seen from its own front: from a to b, with an opening set back into it. */
function wall(m: ModelBuilder, a: Point, b: Point, opening?: [x0: number, x1: number, y0: number, y1: number], fill?: (at: (x: number, out: number, y: number) => Vec) => void): void {
  const wide = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const [du, dv] = [(b[0] - a[0]) / wide, (b[1] - a[1]) / wide];
  const at = (x: number, out: number, y: number): Vec => [a[0] + du * x + dv * out, a[1] + dv * x - du * out, y];
  const shade: Shade = m.detailed ? weathered(PLASTER, HOUSE.top, 1.2, 0.1) : plain(PLASTER);
  const part = (x0: number, x1: number, y0: number, y1: number) => {
    const [columns, rows] = m.detailed ? [Math.max(1, Math.round((x1 - x0) / 0.35)), Math.max(1, Math.round((y1 - y0) / 0.42))] : [1, 2];
    sheet(m, 'wall', columns, rows, (s, t) => at(mix(x0, x1, s), 0, mix(y0, y1, t)), shade);
  };
  if (!opening) return part(0, wide, -0.3, HOUSE.top);
  const [x0, x1, y0, y1] = opening;
  part(0, x0, -0.3, HOUSE.top);
  part(x1, wide, -0.3, HOUSE.top);
  part(x0, x1, y1, HOUSE.top);
  if (y0 > 0.05) part(x0, x1, -0.3, y0);
  const [f, d, shadow] = [0, -0.22, '#cbc8be'];
  m.quad('wall', shadow, at(x0, f, y0), at(x0, d, y0), at(x0, d, y1), at(x0, f, y1));
  m.quad('wall', shadow, at(x1, d, y0), at(x1, f, y0), at(x1, f, y1), at(x1, d, y1));
  m.quad('wall', shadow, at(x0, d, y1), at(x1, d, y1), at(x1, f, y1), at(x0, f, y1));
  m.quad('wall', shadow, at(x0, f, y0), at(x1, f, y0), at(x1, d, y0), at(x0, d, y0));
  return fill?.(at);
}

function house(m: ModelBuilder): void {
  const fine = m.detailed;
  const { u0, u1, v0, v1, top } = HOUSE;
  // Louvred window on both short sides.
  const louvres = ([x0, x1, y0, y1]: [number, number, number, number]) => (at: (x: number, out: number, y: number) => Vec) => {
    m.quad('paint', '#20272a', at(x0, -0.2, y0), at(x1, -0.2, y0), at(x1, -0.2, y1), at(x0, -0.2, y1));
    const count = fine ? 8 : 3;
    const h = (y1 - y0) / count;
    for (let i = 0; i < count; i += 1) m.quad('paint', '#99a19e', at(x0, -0.06, y0 + h * i), at(x1, -0.06, y0 + h * i), at(x1, -0.16, y0 + h * (i + 0.62)), at(x0, -0.16, y0 + h * (i + 0.62)));
  };
  const window: [number, number, number, number] = [1.05, 2.1, 1.35, 2.2];
  wall(m, [u1, v0], [u1, v1], window, louvres(window));
  wall(m, [u0, v1], [u0, v0], window, louvres(window));
  wall(m, [u0, v0], [u1, v0]);

  // North, towards the walkway: a wide blue-grey steel door west of the middle.
  const door: [number, number, number, number] = [2.45, 4.35, 0.1, 2.35];
  wall(m, [u1, v1], [u0, v1], door, (at) => {
    const [x0, x1, y0, y1] = door;
    sheet(m, 'paint', fine ? 6 : 1, fine ? 5 : 1, (s, t) => at(mix(x0, x1, s), -0.2, mix(y0, y1, t)), weathered('#8ba0ab', y1, 0.8, y0, 0.7));
    if (!fine) return;
    const strip = (xa: number, xb: number, ya: number, yb: number, color: string, out = -0.16) => m.quad('paint', color, at(xa, out, ya), at(xb, out, ya), at(xb, out, yb), at(xa, out, yb));
    for (const x of [x0, (x0 + x1) / 2 - 0.04, x1 - 0.08]) strip(x, x + 0.08, y0, y1, '#71858f');
    for (const y of [y0, 1.15, y1 - 0.09]) strip(x0, x1, y, y + 0.09, '#7b8f99', -0.17);
    for (let i = 0; i < 6; i += 1) strip(x0 + 0.2, x0 + 0.75, y0 + 0.22 + i * 0.11, y0 + 0.27 + i * 0.11, '#5b6c74', -0.17);
    strip((x0 + x1) / 2 + 0.08, (x0 + x1) / 2 + 0.12, 1.2, 1.5, DARK, -0.13);
  });
  const middle = u1 - (door[0] + door[1]) / 2;
  m.box(middle, v1 + 0.3, -0.05, 2.3, 0.6, 0.13, '#b3ab9b', 'concrete');

  // Flat roof, and a lower slab that shelters the door and sticks out past the corner.
  const slab = (ring: Point[], y0: number, y1: number, color: string) => {
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]!;
      const rim = fine ? weathered(color, y1, 0.3, -99, 0.7) : plain(color);
      sheet(m, 'wall', fine ? 10 : 2, 1, (s, t) => [mix(a[0], b[0], s), mix(a[1], b[1], s), mix(y0, y1, t)], rim);
    });
    m.cap('deck', '#bdb8aa', ring, y1);
    m.cap('wall', '#c9c6bc', ring, y0, false);
  };
  slab(rect(u0 - 0.08, u1 + 0.08, v0 - 0.08, v1 + 0.08), top, top + 0.17, '#e5e2d9');
  slab(rect(u0 - 0.55, 0.45, v1 - 0.4, v1 + 0.75), top - 0.24, top - 0.08, '#d9cfb4');
  if (!fine) return;
  // Meter box and pipes on the blank half of the front.
  m.box(1.9, v1 + 0.1, 1.45, 0.46, 0.2, 0.6, '#8f9694', 'panel');
  m.box(1.9, v1 + 0.21, 1.53, 0.38, 0.03, 0.44, '#a9afac', 'panel');
  for (const [u, y0, y1] of [[1.8, 0, 1.45], [2, 0, 1.45], [1.9, 2.05, 3.05], [0.8, 0, 3.05]] as const) pipe(m, DULL_STEEL, [[u, v1 + 0.06, y0], [u, v1 + 0.06, y1]], 0.028);
  m.box(1.2, v1 + 0.08, 2.35, 0.3, 0.16, 0.2, DARK, 'paint');
}

/** Rust that has run down from bolts, and spots where the paint has fallen off, on the column. */
function scars(m: ModelBuilder): void {
  const at = (n: Point, across: number, y: number): Vec => {
    const out = half(y) + 0.02;
    return [n[0] * out - n[1] * across, n[1] * out + n[0] * across, y];
  };
  const drip = (n: Point, across: number, y: number, length: number) => {
    m.tri('paint', '#a98a6c', at(n, across + 0.03, y), at(n, across - 0.03, y), at(n, across + 0.01, y - length));
    m.tri('paint', '#c9b49b', at(n, across + 0.07, y), at(n, across + 0.045, y), at(n, across + 0.055, y - length * 0.6));
  };
  const [east, west, south]: [Point, Point, Point] = [[1, 0], [-1, 0], [0, -1]];
  for (const y of [4.1, 6.6, 8.9]) for (const a of [-0.24, 0.22]) drip(west, a, y, 0.4 + hash(a, y) * 0.5);
  for (const y of [2.6, 4.2, 5.8, 7.4, 9]) for (const a of [-0.2, 0.2]) drip(east, a, y, 0.35 + hash(a, y) * 0.5);
  for (const [a, y, size] of [[0.35, 3.2, 0.16], [-0.3, 7.1, 0.1], [-0.6, 0.55, 0.2]] as const) {
    const rim = Array.from({ length: 9 }, (_, i): Vec => {
      const [angle, r] = [(i / 9) * Math.PI * 2, size * (0.35 + 0.6 * hash(i, size * 90 + a))];
      return at(south, a + Math.cos(angle) * r, y + Math.sin(angle) * r * 1.3);
    });
    for (let i = 1; i < 8; i += 1) m.tri('concrete', '#c4bfb1', rim[0]!, rim[i]!, rim[i + 1]!);
  }
}

/** Square column, the round platform and the flat round roof on four posts. */
function tower(m: ModelBuilder): void {
  const fine = m.detailed;
  const shade = weathered(CLEAN, COLUMN_TOP, 1.5, 0, 0.6);
  const levels = fine ? [-0.4, 0.35, 0.75, 0.9, 1.1, 1.35, 1.7, 2.5, 3.4, 4.3, 5.2, 6.1, 7, 7.9, 8.6, 9.2, 9.6, COLUMN_TOP] : [-0.4, 0.75, 1.1, 1.8, 6, COLUMN_TOP];
  for (let i = 0; i < 4; i += 1) {
    const corner = (k: number, h: number): Point => circle(h * Math.SQRT2, 4, 0, 0, Math.PI / 4)[k % 4]!;
    for (let j = 0; j < levels.length - 1; j += 1) {
      const [low, high] = [levels[j]!, levels[j + 1]!];
      sheet(m, 'wall', fine ? 5 : 1, 1, (s, t) => {
        const y = mix(low, high, t);
        const [a, b] = [corner(i, half(y)), corner(i + 1, half(y))];
        return [mix(a[0], b[0], s), mix(a[1], b[1], s), y];
      }, shade);
    }
  }

  const sides = fine ? 36 : 16;
  revolve(m, 'wall', weathered('#e3e1d9', 10.3, 0.7, -99, 0.5), [0, 0, 0], UP, [[0.7, 9.85], [1.1, 9.92], [1.75, 10.08], [2.06, 10.24]], sides);
  revolve(m, 'wall', weathered('#e8e6de', 10.62, 0.3, -99, 0.5), [0, 0, 0], UP, [[2.06, 10.24], [2.14, 10.27], [2.14, 10.48], [2.14, 10.62]], sides);
  revolve(m, 'skin', plain('#cfccc1'), [0, 0, 0], UP, [[2.14, 10.62], [1.1, 10.65], [0, 10.66]], sides);
  // The rail leaves a gap where the ladder arrives.
  metalRail(m, arc(2.05, -169, 169, fine ? 20 : 10), 10.6, 1.25, '#9aa1a2', 4);

  const post = fine ? weathered(CLEAN, 13.26, 0.5, 10.66, 0.5) : plain(CLEAN);
  for (const [u, v] of rect(-1.25, 1.25, -1.25, 1.25)) {
    revolve(m, 'wall', post, [u, v, 0], UP, [[0.16, 10.6], [0.16, 12.2], [0.16, 13.27]], fine ? 12 : 6);
  }
  // The roof is a thick flat disc: a plain white ring from the side.
  revolve(m, 'wall', plain('#dedcd3'), [0, 0, 0], UP, [[0, 13.27], [1.2, 13.27], [2.4, 13.24], [2.46, 13.18]], sides);
  revolve(m, 'wall', weathered('#ebe9e2', 13.8, 0.45, -99, 0.5), [0, 0, 0], UP, [[2.46, 13.18], [2.46, 13.5], [2.46, 13.8]], sides);
  const [clean, damp] = ['#d9d6cb', '#99958a'].map((c) => new THREE.Color(c)) as [THREE.Color, THREE.Color];
  revolve(m, 'paint', ([u, v]) => clean.clone().lerp(damp, 0.6 * noise(Math.atan2(v, u) * 5, 3) * smooth(Math.hypot(u, v) / 2.3)), [0, 0, 0], UP, [[2.46, 13.8], [2.38, 13.84], [1.6, 13.9], [0, 13.98]], sides);
  m.bar('paint', DULL_STEEL, [0, 0, 13.9], [0, 0, 15], 0.025, 0.012, 5);
  if (!fine) return;
  // Loudspeakers under the roof, a wind vane on the rail, and a small aerial.
  for (const [u, v] of [[0.75, -0.55], [0.55, 0.8], [-0.8, 0.5], [-0.6, -0.75]] as const) revolve(m, 'paint', plain('#3a3f41'), [u, v, 13.28], [u, v, -1.6], [[0.09, 0], [0.13, 0.2], [0.17, 0.24], [0.1, 0.22], [0, 0.18]], 9);
  const arm: Vec = [1.95, -0.65, 11.7];
  pipe(m, '#7d8485', [arm, [2.75, -0.95, 12], [2.75, -0.95, 12.55]], 0.022);
  pipe(m, '#7d8485', [[2.55, -1.2, 12.3], [2.95, -0.7, 12.3]], 0.018, 4);
  m.box(2.95, -0.7, 12.2, 0.05, 0.22, 0.2, '#8f9696', 'paint');
  m.bar('paint', DULL_STEEL, [-0.9, 0.5, 13.85], [-0.9, 0.5, 14.6], 0.015, 0.01, 4);
}

/** Beacon in a small cage on a pedestal, in the middle of the platform. */
function beacon(m: ModelBuilder): void {
  const fine = m.detailed;
  const sides = fine ? 14 : 8;
  revolve(m, 'paint', weathered('#dfe0db', 11.95, 1.2, 10.66), [0, 0, 0], UP, [[0.34, 10.62], [0.34, 10.74], [0.2, 10.82], [0.18, 11.3], [0.2, 11.6], [0.46, 11.86], [0.46, 11.93], [0, 11.95]], sides);
  // Stacked rings of the lens.
  const lens: Array<[number, number]> = [[0.26, 11.95]];
  const rings = fine ? 5 : 2;
  for (let i = 0; i < rings; i += 1) {
    const [y, h] = [11.98 + (i * 0.66) / rings, 0.66 / rings];
    lens.push([0.29, y], [0.35, y + h * 0.5], [0.29, y + h]);
  }
  revolve(m, 'lamp', plain('#fff0c2'), [0, 0, 0], UP, lens, sides);
  revolve(m, 'paint', plain('#c8ccca'), [0, 0, 0], UP, [[0, 12.7], [0.5, 12.7], [0.5, 12.76], [0.2, 12.88], [0.1, 12.9]], sides);
  revolve(m, 'lamp', plain('#fff6dc'), [0, 0, 0], UP, [[0.1, 12.9], [0.13, 13], [0.08, 13.1], [0, 13.12]], 8);
  for (const [u, v] of circle(0.46, fine ? 8 : 4)) m.bar('paint', DULL_STEEL, [u, v, 11.9], [u, v, 12.72], 0.016, 0.016, 4);
  if (fine) pipe(m, DULL_STEEL, [...circle(0.46, 8), [0.46, 0] as Point].map(([u, v]): Vec => [u, v, 12.3]), 0.014, 4);
  m.light(0, 0, 12.3, 8, 1.5);
  // Light that spills down the column and over the shelter.
  m.light(1.9, 1.9, 9.6, 8, 0.7);
  m.light(-1.9, -1.9, 9.6, 8, 0.7);
}

/** Ladder on the west side, leaning a little towards the platform, in a cage of hoops. */
function ladder(m: ModelBuilder): void {
  const fine = m.detailed;
  const [v, foot, top] = [-0.3, -2.95, 11.85];
  const lean = (y: number) => mix(foot, -2.3, y / 10.6);
  for (const s of [-0.24, 0.24]) {
    m.bar('paint', STEEL, [lean(0), v + s, -0.1], [lean(10.6), v + s, 10.6], 0.034, 0.034, fine ? 6 : 4);
    m.bar('paint', STEEL, [lean(10.6), v + s, 10.6], [lean(10.6), v + s, top], 0.034, 0.034, fine ? 6 : 4);
    if (fine) pipe(m, STEEL, [[lean(10.6), v + s, top], [lean(10.6) + 0.15, v + s, top + 0.1], [-1.95, v + s * 1.4, top]], 0.028);
  }
  for (let y = 0.3; y < 10.7; y += fine ? 0.3 : 0.75) m.bar('paint', STEEL, [lean(y), v - 0.24, y], [lean(y), v + 0.24, y], 0.02, 0.02, fine ? 5 : 3);
  // Arms that hold the ladder to the column.
  for (const y of [2.2, 4.3, 6.8, 9]) {
    for (const s of [-0.2, 0.2]) m.bar('paint', DULL_STEEL, [lean(y), v + s, y], [-half(y) + 0.02, v + s, y], 0.03, 0.03, 4);
    if (fine) m.box(-half(y) - 0.02, v, y - 0.12, 0.05, 0.6, 0.24, '#8f8574', 'paint');
  }
  const hoop = (y: number): Vec[] => arc(0.4, 90, 270, fine ? 6 : 4, lean(Math.min(y, 10.6)) - 0.3, v).map(([a, b]): Vec => [a, b, y]);
  const levels = [2.5, 3.8, 5.1, 6.4, 7.7, 9, 10.3, 11.55];
  for (const y of fine ? levels : levels.filter((_, i) => i % 2 === 0)) {
    const u = lean(Math.min(y, 10.6));
    pipe(m, STEEL, [[u, v + 0.24, y], ...hoop(y), [u, v - 0.24, y]], 0.024, fine ? 4 : 3);
  }
  for (const [from, to] of [[hoop(2.5), hoop(10.3)], [hoop(10.3), hoop(11.55)]] as const) {
    for (let i = 0; i < from.length; i += 2) m.bar('paint', STEEL, from[i]!, to[i]!, 0.018, 0.018, fine ? 4 : 3);
  }
}

/** Lattice mast on the east side that carries the fog horns, more horns under the platform, floodlights and cables. */
function mast(m: ModelBuilder): void {
  const fine = m.detailed;
  const [u, v, w, top] = [1.95, -0.3, 0.27, 10.1];
  const legs = rect(u - w, u + w, v - w, v + w);
  for (const [a, b] of legs) m.bar('paint', '#a5abab', [a, b, -0.1], [a, b, top], 0.034, 0.034, fine ? 6 : 4);
  const step = fine ? 0.72 : 1.7;
  for (let y = 0.2, i = 0; y < top - step; y += step, i += 1) {
    legs.forEach((a, n) => {
      const b = legs[(n + 1) % 4]!;
      if (fine || n % 2 === 0) m.bar('paint', '#a5abab', [...a, y], [...b, y], 0.017, 0.017, fine ? 4 : 3);
      const [p, q] = i % 2 ? [a, b] : [b, a];
      m.bar('paint', '#a5abab', [...p, y], [...q, y + step], 0.016, 0.016, fine ? 4 : 3);
    });
  }
  for (const y of [1.9, 3.9, 5.8, 7.6, 9.4]) for (const s of [-w, w]) m.bar('paint', DULL_STEEL, [u - w, v + s, y], [half(y) - 0.02, v + s, y - 0.18], 0.026, 0.026, 4);
  for (let i = 0; i < 4; i += 1) {
    const y = 6.1 + i * 1.04;
    // Big white bells face the harbour road, and a square white panel stands on its corner beside each.
    horn(m, [u - 0.02, v + 0.42, y], [-0.12, 1, 0], 0.44, '#ecebe4', '#b4b8b4');
    horn(m, [u + 0.05, v - 0.42, y - 0.2], [0.3, -1, 0], 0.32, i % 2 ? '#d5d6cf' : '#e6e6df');
    const s = 0.42;
    const out = u + w + 0.3;
    m.bar('paint', DARK, [u + w, v, y], [out, v, y], 0.08, 0.08, fine ? 8 : 4);
    m.box(out, v, y - 0.06, 0.06, 0.6, 0.12, '#cfd1cc', 'paint');
    const [a, b, c, d]: [Vec, Vec, Vec, Vec] = [[out + 0.04, v, y - s], [out + 0.04, v + s, y], [out + 0.04, v, y + s], [out + 0.04, v - s, y]];
    m.quad('paint', '#eceae3', a, b, c, d);
    m.quad('paint', '#b9bdb9', d, c, b, a);
  }
  const under: Array<[number, number, string]> = [[62, 0.24, '#7c8383'], [98, 0.27, '#858b8b'], [140, 0.3, '#e3dcc6'], [315, 0.27, '#e3dcc6']];
  for (const [deg, size, color] of fine ? under : under.slice(1, 3)) {
    const [cu, cv] = arc(1, deg, deg, 1)[0]!;
    horn(m, [cu * 1.12, cv * 1.12, 9.68], [cu, cv, -0.5], size, color);
    m.bar('paint', DARK, [cu * 1.05, cv * 1.05, 9.66], [cu * 1.2, cv * 1.2, 10.06], 0.03, 0.03, 4);
  }
  // Floodlights on arms at the corners of the column.
  for (const s of [-1, 1]) {
    const [fu, fv] = [-1.3 * s, 0.62 * s];
    m.bar('paint', DARK, [-half(8.1) * s, half(8.1) * s, 8.15], [fu, fv, 8.2], 0.025, 0.025, 4);
    m.box(fu, fv, 8.12, 0.4, 0.3, 0.1, DARK, 'paint');
    m.cap('lamp', '#fff2d6', rect(fu - 0.14, fu + 0.14, fv - 0.11, fv + 0.11), 8.08, false);
    m.light(fu * 1.2, fv * 1.2, 7.9, 6, 0.8);
  }
  if (!fine) return;
  // Pipe strapped to the column, and loose black cables.
  const face = (y: number, out = 0.03) => half(y) + out;
  pipe(m, '#b5b9b4', [[0.25, face(3.3), 3.3], [0.25, face(6.5), 6.5], [0.25, face(9.8), 9.8]], 0.028);
  for (const y of [4.6, 5.9, 7.2, 8.5]) m.box(0.25, face(y, 0.02), y, 0.16, 0.05, 0.05, '#86724f', 'paint');
  pipe(m, DARK, [[0.4, face(9.7), 9.7], [0.3, face(8.9), 8.9], [0.05, face(8.2), 8.2], [-0.2, face(8.1), 8.12], [-0.67, 0.7, 8.15]], 0.012, 4);
  pipe(m, DARK, [[0.66, 0.3, 9.3], [1.2, 0.3, 8.98], [1.7, -0.05, 9.2]], 0.014, 4);
  pipe(m, DARK, [[u, v + 0.3, 9.4], [u + 0.03, v + 0.31, 6.4], [u - 0.02, v + 0.3, 0.1]], 0.018, 4);
}

/** Teal generator under a white sheet roof, beside the door. */
function machine(m: ModelBuilder): void {
  const [u, v] = [0.55, 5.25];
  m.box(u, v, -0.05, 1.7, 0.95, 0.14, '#9b9487', 'concrete');
  m.box(u, v, 0.09, 1.45, 0.75, 0.92, '#2a7f80', 'panel');
  if (m.detailed) {
    for (let i = 0; i < 6; i += 1) m.box(u + 0.25, v + 0.39, 0.3 + i * 0.09, 0.75, 0.04, 0.03, '#1d5a5c', 'paint');
    m.box(u - 0.48, v + 0.39, 0.45, 0.3, 0.04, 0.4, '#3b9796', 'paint');
    for (const [a, b] of rect(u - 0.8, u + 0.8, v - 0.45, v + 0.45)) m.bar('paint', DULL_STEEL, [a, b, 0], [a, b, 1.38], 0.02, 0.02, 4);
  }
  // Two small sheets that meet in a low ridge.
  for (const s of [-1, 1]) {
    const [edge, ridge]: [Vec[], Vec[]] = [[[u - 1, v + s * 0.75, 1.32], [u + 1, v + s * 0.75, 1.32]], [[u - 1, v, 1.62], [u + 1, v, 1.62]]];
    const [a, b, c, d] = s > 0 ? [edge[1]!, edge[0]!, ridge[0]!, ridge[1]!] : [edge[0]!, edge[1]!, ridge[1]!, ridge[0]!];
    m.quad('sheet', '#e6e7e3', a, b, c, d);
    m.quad('sheet', '#b4b7b3', d, c, b, a);
  }
}

/** Concrete floor on top of the rock, and the log fence along its edge. */
function pad(m: ModelBuilder): void {
  const fine = m.detailed;
  const rim: Point[] = [...arc(4.05, 180, 360, fine ? 26 : 12), [4.05, 5.6], [-4.05, 5.6]];
  m.block(rim, -1, 0.02, '#8d8273', '#9c917f', 'concrete');
  const line: Point[] = [[-3.42, 5.9], [-3.55, 4], [-3.65, 2], [-3.62, 0], [-3.1, -1.95], [-1.65, -3.3], [0.2, -3.7], [2, -3.15], [3.25, -1.75], [3.68, 0.1], [3.7, 2.1], [3.6, 4.1], [3.3, 6]];
  logFence(m, line.map(([u, v]): Vec => [u, v, 0]), 1);
}

function kalaklan(m: ModelBuilder): void {
  pad(m);
  house(m);
  tower(m);
  if (m.detailed) scars(m);
  beacon(m);
  ladder(m);
  mast(m);
  machine(m);
  // Light that spills over the floor in front of the door.
  m.light(-0.9, 5, 2.6, 7, 0.8);
}

export const KALAKLAN: LandmarkModel = {
  name: 'Kalaklan Lighthouse',
  height: 15,
  level: ROCK_TOP,
  source: `Position and 15 m height: ${DIRECTORY}. The tower, its platform, round roof, beacon, horns, caged ladder and lattice mast, the low building, the generator and the fence follow three photos from the project's owner.`,
  guessed: 'The windows on the sides that no photo shows, and the exact place of cables, stains and patches.',
  build: (m) => kalaklan(m),
};
