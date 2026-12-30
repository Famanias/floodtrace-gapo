/** Parts that Kalaklan Lighthouse and its headland share: weathered surfaces, round shapes, log fences and lamps. */
import * as THREE from 'three';
import { circle, hash, type ModelBuilder, type Point, type Surface, type Vec } from './kit';

export const PLASTER = '#e8e6de';
export const STEEL = '#c3c8c8';
export const DULL_STEEL = '#8b9294';
export const DARK = '#2f3436';
const BARK = ['#7e4a3a', '#87523f', '#724235', '#8d5946'];
const CUT_WOOD = '#cfae7c';

export type Shade = (p: Vec) => THREE.Color;
export const pick = <T>(list: readonly T[], value: number): T => list[Math.floor(value * list.length) % list.length]!;
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
export const smooth = (x: number): number => clamp01(x) ** 2 * (3 - 2 * clamp01(x));

/** Smooth 0..1 noise along a line. */
export function noise(x: number, seed = 0): number {
  const i = Math.floor(x);
  return mix(hash(i, seed), hash(i + 1, seed), smooth(x - i));
}

export function plain(color: string): Shade {
  const value = new THREE.Color(color);
  return () => value;
}

/** Paint that has weathered: rust and black rain marks run down from a ledge at height top, dirt creeps up from foot. */
export function weathered(color: string, top: number, reach: number, foot = -99, rust = 1): Shade {
  const [base, brown, black, soil] = [color, '#8d5a35', '#6d6c64', '#7b7160'].map((c) => new THREE.Color(c)) as [THREE.Color, THREE.Color, THREE.Color, THREE.Color];
  return ([u, v, y]) => {
    const along = u * 1.13 - v * 0.97;
    const down = Math.max(0, top - y);
    const stain = clamp01(1 - down / (reach * (0.15 + 1.1 * noise(along * 2.3, 5) ** 2)));
    const rusty = clamp01(1 - down / (reach * 1.3 * noise(along * 3.1, 9) ** 3 + 0.02)) * rust;
    const dirt = clamp01(1 - (y - foot) / (0.25 + 0.55 * noise(along * 2.7, 2)));
    return base.clone().lerp(black, stain * 0.62).lerp(brown, rusty * 0.8).lerp(soil, dirt * 0.6);
  };
}

/** Grid of corners with its own color at each one. s runs to the right and t up, seen from outside. */
export function sheet(m: ModelBuilder, surface: Surface, columns: number, rows: number, at: (s: number, t: number) => Vec, shade: Shade, plan = false): void {
  const [position, color, index]: [number[], number[], number[]] = [[], [], []];
  for (let j = 0; j <= rows; j += 1) {
    for (let i = 0; i <= columns; i += 1) {
      const p = at(i / columns, j / rows);
      position.push(p[0], p[2], -p[1]);
      color.push(...shade(p).toArray());
      if (i === columns || j === rows) continue;
      const a = j * (columns + 1) + i;
      index.push(a, a + 1, a + columns + 2, a, a + columns + 2, a + columns + 1);
    }
  }
  const grid = new THREE.BufferGeometry().setIndex(index);
  grid.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  grid.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  const flat = grid.toNonIndexed();
  flat.computeVertexNormals();
  m.mesh(surface, flat, plan);
}

/**
 * Round part about any axis, from a profile of [radius, distance along the axis]. A profile that turns
 * back towards its start also shows its inside, as in the mouth of a horn.
 */
export function revolve(m: ModelBuilder, surface: Surface, shade: Shade, origin: Vec, axis: Vec, profile: ReadonlyArray<readonly [radius: number, along: number]>, sides: number): void {
  const a = new THREE.Vector3(...axis).normalize();
  const side = new THREE.Vector3(...(Math.abs(a.z) > 0.9 ? [1, 0, 0] : [0, 0, 1]) as Vec).cross(a).normalize();
  const other = a.clone().cross(side);
  const [position, normal, color]: [number[], number[], number[]] = [[], [], []];
  const corner = (n: number, r: number, h: number, out: number, up: number) => {
    const angle = (n / sides) * Math.PI * 2;
    const ray = side.clone().multiplyScalar(Math.cos(angle)).addScaledVector(other, Math.sin(angle));
    const p: Vec = [origin[0] + ray.x * r + a.x * h, origin[1] + ray.y * r + a.y * h, origin[2] + ray.z * r + a.z * h];
    position.push(p[0], p[2], -p[1]);
    normal.push(ray.x * out + a.x * up, ray.z * out + a.z * up, -(ray.y * out + a.y * up));
    color.push(...shade(p).toArray());
  };
  for (let k = 0; k < profile.length - 1; k += 1) {
    const [[r0, h0], [r1, h1]] = [profile[k]!, profile[k + 1]!];
    const length = Math.hypot(r1 - r0, h1 - h0) || 1;
    const [out, up] = [(h1 - h0) / length, (r0 - r1) / length];
    for (let n = 0; n < sides; n += 1) {
      // Where the profile meets the axis, one triangle is enough.
      const corners: Array<[number, number, number]> = [];
      if (r0 > 0) corners.push([n, r0, h0], [n + 1, r0, h0], [n + 1, r1, h1]);
      if (r1 > 0) corners.push([n, r0, h0], [n + 1, r1, h1], [n, r1, h1]);
      for (const [i, r, h] of corners) corner(i, r, h, out, up);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  m.mesh(surface, geometry);
}

export const UP: Vec = [0, 0, 1];

/** Pipe through several points. */
export function pipe(m: ModelBuilder, color: string, points: readonly Vec[], radius: number, sides = 5): void {
  for (let i = 0; i < points.length - 1; i += 1) m.bar('paint', color, points[i]!, points[i + 1]!, radius, radius, sides);
}

/** Warning horn: a driver at the back, and a bell that is open at the front. */
export function horn(m: ModelBuilder, at: Vec, axis: Vec, size: number, color: string, inside = '#5a5f60'): void {
  const sides = m.detailed ? 10 : 5;
  revolve(m, 'paint', plain(DULL_STEEL), at, axis, [[0, -0.34], [0.13, -0.34], [0.13, -0.08], [0.06, -0.04]], m.detailed ? 7 : 4);
  revolve(m, 'paint', plain(color), at, axis, [[0.05, -0.08], [size * 0.24, 0.1], [size * 0.55, 0.24], [size, 0.36], [size * 0.9, 0.38]], sides);
  revolve(m, 'paint', plain(inside), at, axis, [[size * 0.9, 0.38], [size * 0.5, 0.24], [size * 0.2, 0.1]], sides);
  if (m.detailed) revolve(m, 'paint', plain(color), at, axis, [[size * 0.24, 0.1], [size * 0.24, 0.27], [0, 0.3]], 6);
}

/** Fence of round logs, cast in concrete and painted: thick posts with a pale cut top, knots, and rails that are never quite straight. */
export function logFence(m: ModelBuilder, line: readonly Vec[], towards: number): void {
  const fine = m.detailed;
  const lift = ([u, v, y]: Vec, h: number): Vec => [u, v, y + h];
  line.forEach((a, i) => {
    const seed = hash(a[0] * 3.3, a[1] * 1.7);
    const height = 1.18 + seed * 0.14;
    const r = 0.115 + 0.02 * hash(i, seed);
    const color = pick(BARK, seed);
    m.bar('skin', color, lift(a, -0.7), lift(a, height), r * 1.06, r, fine ? 8 : 5);
    if (fine) {
      revolve(m, 'skin', plain('#b5793f'), a, UP, [[r, height], [r * 0.9, height + 0.025]], 8);
      revolve(m, 'skin', plain(CUT_WOOD), a, UP, [[r * 0.9, height + 0.025], [0, height + 0.035]], 8);
    } else m.cap('skin', CUT_WOOD, circle(r, 5, a[0], a[1]), a[2] + height);
    const b = line[i + 1];
    if (!b) return;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const out: Point = [(-(b[1] - a[1]) / length) * towards, ((b[0] - a[0]) / length) * towards];
    const between = (t: number, h: number): Vec => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t) + h];
    const knot = (p: Vec, reach: number, size: number) => m.disc(p[0] + out[0] * reach, p[1] + out[1] * reach, p[2], size, out, CUT_WOOD, 'skin', 1, 6);
    // The top rail bends where the real ones copy a crooked branch.
    const [bend, dip] = [0.3 + 0.4 * hash(i, 8), (hash(seed, 4) - 0.55) * 0.12];
    const rail = (h: number, radius: number, kink: number) => {
      const tone = pick(BARK, hash(h + i, seed));
      if (!fine) return m.bar('skin', tone, between(0, h), between(1, h), radius, radius, 5);
      m.bar('skin', tone, between(0, h), between(bend, h + kink), radius, radius * 1.08, 7);
      return m.bar('skin', tone, between(bend, h + kink), between(1, h), radius * 1.08, radius * 0.94, 7);
    };
    rail(0.92, 0.088, dip);
    rail(0.17, 0.076, -dip * 0.3);
    if (fine && seed > 0.35) knot(between(0, 0.45 + seed * 0.45), r + 0.012, 0.035);
    if (!fine) {
      for (const t of [0.33, 0.67]) m.bar('skin', color, between(t, 0.15), between(t, 0.9), 0.06, 0.06, 4);
      return;
    }
    const count = Math.max(2, Math.round(length / 0.45) - 1);
    for (let n = 1; n <= count; n += 1) {
      const wobble = hash(n, seed * 7);
      const t = (n + (wobble - 0.5) * 0.3) / (count + 1);
      const thick = 0.052 + 0.014 * wobble;
      m.bar('skin', pick(BARK, wobble), between(t, 0.14), between(t + (wobble - 0.5) * 0.02, 0.92 + dip * 0.8), thick * 1.08, thick, 5);
      if (wobble > 0.72) knot(between(t, 0.3 + 0.45 * hash(seed, n)), thick + 0.012, 0.026);
    }
  });
}

/** Lamp with a white globe on a thin steel pole. */
export function globeLamp(m: ModelBuilder, [u, v, y]: Vec, height = 4.3): void {
  const fine = m.detailed;
  m.box(u, v, y - 0.4, 0.36, 0.36, 0.62, '#b9b3a5', 'concrete');
  m.bar('paint', '#bfc4c3', [u, v, y + 0.2], [u, v, y + height], 0.045, 0.038, fine ? 6 : 4);
  if (fine) revolve(m, 'paint', plain(DULL_STEEL), [u, v, y], UP, [[0.09, 0.22], [0.09, 0.26], [0.05, 0.3]], 8);
  revolve(m, 'paint', plain(DULL_STEEL), [u, v, y + height], UP, [[0.04, -0.1], [0.1, 0], [0.1, 0.04]], fine ? 8 : 4);
  const globe = Array.from({ length: fine ? 8 : 5 }, (_, i): [number, number] => {
    const angle = mix(-1.15, Math.PI / 2, i / (fine ? 7 : 4));
    return [Math.max(0, Math.cos(angle) * 0.2), height + 0.2 + Math.sin(angle) * 0.2];
  });
  globe[globe.length - 1]![0] = 0;
  revolve(m, 'lamp', plain('#f8f4e8'), [u, v, y], UP, globe, fine ? 12 : 6);
  m.light(u, v, y + height, 10, 0.9);
}
