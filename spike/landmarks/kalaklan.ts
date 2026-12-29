import * as THREE from 'three';
import { circle, hash, rect, type ModelBuilder, type Point, type Surface, type Vec } from './kit';
import { DIRECTORY, type LandmarkModel } from './model';
import { arc, clump, metalRail } from './props';

const PLASTER = '#e3e0d6';
const STEEL = '#c3c8c8';
const DULL_STEEL = '#8b9294';
const DARK = '#2f3436';
const BARK = ['#7e4a3a', '#87523f', '#724235', '#8d5946'];
const CUT_WOOD = '#cfae7c';
/** Radius of the round pad the shelter stands on. The walk joins it from the north. */
const PAD_R = 4.7;
/** Half the width of the square shelter. */
const SHELTER = 1.75;
const ROOF_Y = 3.4;
/** The old round tank or stage beside the walk. */
const DRUM = { u: 2.65, v: 8.7, r: 2.35, height: 1.25 };
/** Rocks reach down from here at the latest, because the sea starts about 1.8 m below the tower. */
const SHORE_Y = -1.6;

type Shade = (p: Vec) => THREE.Color;
const pick = <T>(list: readonly T[], value: number): T => list[Math.floor(value * list.length) % list.length]!;
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
const smooth = (x: number): number => clamp01(x) ** 2 * (3 - 2 * clamp01(x));

/** Smooth 0..1 noise along a line. */
function noise(x: number, seed = 0): number {
  const i = Math.floor(x);
  return mix(hash(i, seed), hash(i + 1, seed), smooth(x - i));
}

function plain(color: string): Shade {
  const value = new THREE.Color(color);
  return () => value;
}

/** Paint that has weathered: rust and black rain marks run down from a ledge at height top, dirt creeps up from foot. */
function weathered(color: string, top: number, reach: number, foot = -99, rust = 1): Shade {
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
function sheet(m: ModelBuilder, surface: Surface, columns: number, rows: number, at: (s: number, t: number) => Vec, shade: Shade): void {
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
  m.mesh(surface, flat);
}

/**
 * Round part about any axis, from a profile of [radius, distance along the axis]. A profile that turns
 * back towards its start also shows its inside, as in the mouth of a horn.
 */
function revolve(m: ModelBuilder, surface: Surface, shade: Shade, origin: Vec, axis: Vec, profile: ReadonlyArray<readonly [radius: number, along: number]>, sides: number): void {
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

const UP: Vec = [0, 0, 1];

/** Pipe through several points. */
function pipe(m: ModelBuilder, color: string, points: readonly Vec[], radius: number, sides = 5): void {
  for (let i = 0; i < points.length - 1; i += 1) m.bar('paint', color, points[i]!, points[i + 1]!, radius, radius, sides);
}

/** Warning horn: a driver at the back, and a bell that is open at the front. */
function horn(m: ModelBuilder, at: Vec, axis: Vec, size: number, color: string): void {
  const sides = m.detailed ? 10 : 5;
  revolve(m, 'paint', plain(DULL_STEEL), at, axis, [[0, -0.34], [0.13, -0.34], [0.13, -0.08], [0.06, -0.04]], m.detailed ? 7 : 4);
  revolve(m, 'paint', plain(color), at, axis, [[0.05, -0.08], [size * 0.24, 0.1], [size * 0.55, 0.24], [size, 0.36], [size * 0.9, 0.38]], sides);
  revolve(m, 'paint', plain('#5a5f60'), at, axis, [[size * 0.9, 0.38], [size * 0.5, 0.24], [size * 0.2, 0.1]], sides);
  if (m.detailed) revolve(m, 'paint', plain(color), at, axis, [[size * 0.24, 0.1], [size * 0.24, 0.27], [0, 0.3]], 6);
}

/** One wall of the shelter, seen from its own front, with an opening set back into it. */
function shelterWall(m: ModelBuilder, angleDeg: number, pad: number, opening: [x0: number, x1: number, y0: number, y1: number], fill: () => void): void {
  const [x0, x1, y0, y1] = opening;
  const shade = m.detailed ? weathered(PLASTER, ROOF_Y - 0.2, 1.3, pad + 0.25) : plain(PLASTER);
  // Colors belong to the model's frame, so bring each corner back into it.
  const angle = THREE.MathUtils.degToRad(angleDeg);
  const world: Shade = ([u, v, y]) => shade([u * Math.cos(angle) - v * Math.sin(angle), u * Math.sin(angle) + v * Math.cos(angle), y]);
  const part = (a: number, b: number, low: number, high: number) => {
    const [columns, rows] = m.detailed ? [Math.max(1, Math.round((b - a) / 0.35)), Math.max(1, Math.round((high - low) / 0.42))] : [1, 2];
    sheet(m, 'wall', columns, rows, (s, t) => [mix(a, b, s), -SHELTER, mix(low, high, t)], world);
  };
  const top = ROOF_Y - 0.2;
  m.within(0, 0, 0, angleDeg, () => {
    part(-SHELTER, x0, pad, top);
    part(x1, SHELTER, pad, top);
    part(x0, x1, y1, top);
    if (y0 > pad + 0.05) part(x0, x1, pad, y0);
    // The sides of the opening.
    const [f, b] = [-SHELTER, -SHELTER + 0.24];
    const shadow = '#cbc8be';
    m.quad('wall', shadow, [x0, f, y0], [x0, b, y0], [x0, b, y1], [x0, f, y1]);
    m.quad('wall', shadow, [x1, b, y0], [x1, f, y0], [x1, f, y1], [x1, b, y1]);
    m.quad('wall', shadow, [x0, b, y1], [x1, b, y1], [x1, f, y1], [x0, f, y1]);
    m.quad('wall', shadow, [x0, f, y0], [x1, f, y0], [x1, b, y0], [x0, b, y0]);
    fill();
  });
}

/** Steel louvres in a frame. */
function louvres(m: ModelBuilder, x0: number, x1: number, y0: number, y1: number): void {
  const back = -SHELTER + 0.22;
  m.quad('paint', '#20272a', [x0, back, y0], [x1, back, y0], [x1, back, y1], [x0, back, y1]);
  const count = m.detailed ? Math.round((y1 - y0) / 0.13) : 3;
  for (let i = 0; i < count; i += 1) {
    const y = mix(y0, y1, i / count);
    const h = (y1 - y0) / count;
    // Each blade leaves a dark gap above it.
    m.quad('paint', '#868e8b', [x0, back - 0.13, y], [x1, back - 0.13, y], [x1, back - 0.04, y + h * 0.62], [x0, back - 0.04, y + h * 0.62]);
  }
  if (!m.detailed) return;
  const [mid, v] = [(x0 + x1) / 2, -SHELTER - 0.01];
  for (const x of [x0, x1]) m.box(x, v, y0 - 0.05, 0.09, 0.1, y1 - y0 + 0.1, '#dcdad0', 'wall');
  m.box(mid, v, y1, x1 - x0 + 0.09, 0.1, 0.09, '#dcdad0');
  m.box(mid, v - 0.04, y0 - 0.1, x1 - x0 + 0.24, 0.2, 0.1, '#d2cfc4');
}

function shelter(m: ModelBuilder, pad: number): void {
  const fine = m.detailed;
  const window: [number, number, number, number] = [-0.75, 0.75, pad + 1.25, pad + 2.2];
  shelterWall(m, 0, pad, window, () => louvres(m, ...window));
  shelterWall(m, 90, pad, window, () => louvres(m, ...window));
  // The ladder climbs past the west wall, so it only has a small vent.
  const vent: [number, number, number, number] = [0.85, 1.4, pad + 1.9, pad + 2.4];
  shelterWall(m, 270, pad, vent, () => louvres(m, ...vent));

  // North: steel double door towards the walk, with louvres at the foot of one leaf.
  const [d0, d1, sill, head] = [-1.05, 1.05, pad + 0.12, pad + 2.4];
  shelterWall(m, 180, pad, [d0, d1, sill, head], () => {
    const back = -SHELTER + 0.2;
    sheet(m, 'paint', fine ? 4 : 1, fine ? 4 : 1, (s, t) => [mix(d0, d1, s), back, mix(sill, head, t)], weathered('#8499a3', head, 0.9, sill));
    if (!fine) return;
    for (const x of [d0 + 0.04, 0, d1 - 0.04]) m.box(x, back - 0.03, sill, 0.08, 0.06, head - sill, '#76898f', 'paint');
    for (const y of [sill, sill + 0.95, head - 0.08]) m.box(0, back - 0.02, y, d1 - d0, 0.05, 0.08, '#7d9198', 'paint');
    for (let i = 0; i < 5; i += 1) m.box(0.52, back - 0.03, sill + 0.2 + i * 0.12, 0.62, 0.05, 0.05, '#5f7077', 'paint');
    m.box(-0.12, back - 0.06, sill + 1.15, 0.04, 0.07, 0.3, DARK, 'paint');
    m.box(0, back - 0.07, sill + 1.08, 0.12, 0.06, 0.1, '#a88a3c', 'paint');
    for (const y of [0.3, 1.2, 2]) for (const x of [d0 + 0.05, d1 - 0.05]) m.box(x, back - 0.06, sill + y, 0.05, 0.06, 0.16, '#5b6a70', 'paint');
    m.box(0, -SHELTER - 0.03, head, d1 - d0 + 0.24, 0.12, 0.12, '#dedbd1');
  });
  m.box(0, SHELTER + 0.3, pad - 0.1, 2.3, 0.6, 0.2, '#b3ab9b', 'concrete');

  // Plinth, and a roof slab that reaches out over the door.
  const base = rect(-SHELTER - 0.07, SHELTER + 0.07, -SHELTER - 0.07, SHELTER + 0.07);
  for (const ring of [[base[0]!, base[1]!], [base[1]!, base[2]!], [base[3]!, base[0]!]] as Array<[Point, Point]>) {
    const [a, b] = ring;
    const inner = ([u, v]: Point): Point => [Math.sign(u) * (SHELTER - 0.02), Math.sign(v) * (SHELTER - 0.02)];
    m.quad('concrete', '#a9a497', [...a, pad], [...b, pad], [...b, pad + 0.28], [...a, pad + 0.28]);
    m.quad('concrete', '#b9b4a7', [...a, pad + 0.28], [...b, pad + 0.28], [...inner(b), pad + 0.32], [...inner(a), pad + 0.32]);
  }
  const edge = SHELTER + 0.17;
  const slab: Point[] = rect(-edge, edge, -edge, SHELTER + 0.62);
  const rim = weathered('#dedbd1', ROOF_Y, 0.3, -99, 0.7);
  slab.forEach((a, i) => {
    const b = slab[(i + 1) % 4]!;
    sheet(m, 'wall', fine ? 10 : 2, 1, (s, t) => [mix(a[0], b[0], s), mix(a[1], b[1], s), mix(ROOF_Y - 0.2, ROOF_Y, t)], rim);
  });
  m.cap('deck', '#bdb8aa', slab, ROOF_Y);
  m.cap('wall', '#c9c6bc', slab, ROOF_Y - 0.2, false);
  if (!fine) return;
  // Drip edge, meter box with its pipes, and an old lamp by the door.
  m.box(0, SHELTER + 0.56, ROOF_Y - 0.25, edge * 2 - 0.1, 0.06, 0.06, '#b5b1a6');
  m.box(1.42, SHELTER + 0.1, pad + 1.35, 0.42, 0.2, 0.56, '#9aa19f', 'panel');
  m.box(1.42, SHELTER + 0.21, pad + 1.45, 0.34, 0.03, 0.4, '#b1b7b4', 'panel');
  pipe(m, DULL_STEEL, [[1.42, SHELTER + 0.08, pad], [1.42, SHELTER + 0.08, pad + 1.35]], 0.03);
  pipe(m, DULL_STEEL, [[1.5, SHELTER + 0.08, pad + 1.9], [1.5, SHELTER + 0.08, ROOF_Y - 0.2]], 0.03);
  revolve(m, 'paint', plain('#7f8785'), [-1.45, SHELTER + 0.16, pad + 2.15], UP, [[0, 0], [0.15, 0], [0.15, 0.42], [0.11, 0.48], [0, 0.48]], 10);
  m.box(-1.45, SHELTER + 0.03, pad + 2.25, 0.08, 0.2, 0.06, DARK, 'paint');
}

/** Rust that has run down from a bolt or bracket, and spots where the paint has fallen off, on the plaster. */
function scars(m: ModelBuilder, pad: number): void {
  const face = (y: number) => (y > ROOF_Y ? mix(0.78, 0.58, (y - ROOF_Y) / 6.45) : SHELTER) + 0.03;
  const at = (n: Point, across: number, y: number): Vec => [n[0] * face(y) - n[1] * across, n[1] * face(y) + n[0] * across, y];
  const drip = (n: Point, across: number, y: number, length: number) => {
    m.tri('paint', '#a97f5f', at(n, across + 0.035, y), at(n, across - 0.035, y), at(n, across + 0.01, y - length));
    m.tri('paint', '#c4a98e', at(n, across + 0.075, y), at(n, across + 0.045, y), at(n, across + 0.055, y - length * 0.6));
  };
  const [east, north, west, south]: [Point, Point, Point, Point] = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  for (const y of [6.48, 8.48]) for (const a of [-0.24, 0.02, 0.22]) drip(west, a, y, 0.5 + hash(a, y) * 0.7);
  for (const y of [4.38, 5.68, 6.98, 8.38]) for (const a of [-0.2, 0.2]) drip(east, a, y, 0.35 + hash(a, y) * 0.6);
  for (const [n, a, y] of [[south, -0.9, 3.18], [south, 1.3, 3.18], [south, 0.68, pad + 1.12], [south, -0.72, pad + 1.12], [east, -1.2, 3.18], [east, 0.7, pad + 1.12], [west, 0.3, 3.18], [north, -1.4, pad + 1.33]] as Array<[Point, number, number]>) drip(n, a, y, 0.3 + hash(a, y) * 0.5);
  for (const [n, a, y, size] of [[south, 0.3, 4.1, 0.2], [south, -0.34, 7.5, 0.13], [west, 0.35, 5.1, 0.17], [east, -0.4, 4.9, 0.16], [north, -0.38, 6.1, 0.14], [south, -1.35, pad + 0.75, 0.24], [south, 1.42, pad + 2.2, 0.16], [east, 1.3, pad + 0.8, 0.22], [west, -1.1, pad + 0.9, 0.2]] as Array<[Point, number, number, number]>) {
    const rim = Array.from({ length: 9 }, (_, i): Vec => {
      const [angle, r] = [(i / 9) * Math.PI * 2, size * (0.35 + 0.6 * hash(i, size * 90 + a))];
      return at(n, a + Math.cos(angle) * r, y + Math.sin(angle) * r * 1.3);
    });
    for (let i = 1; i < 8; i += 1) m.tri('concrete', '#c4bfb1', rim[0]!, rim[i]!, rim[i + 1]!);
  }
}

/** Square column, the round platform and the roof on four posts. */
function tower(m: ModelBuilder): void {
  const fine = m.detailed;
  const [low, high] = [0.78, 0.58];
  const [y0, y1] = [ROOF_Y, 9.85];
  const shade = weathered(PLASTER, y1, 2.6, y0);
  for (let i = 0; i < 4; i += 1) {
    const corner = (k: number, h: number): Point => circle(h * Math.SQRT2, 4, 0, 0, Math.PI / 4)[k % 4]!;
    sheet(m, 'wall', fine ? 5 : 2, fine ? 13 : 5, (s, t) => {
      const half = mix(low, high, t);
      const [a, b] = [corner(i, half), corner(i + 1, half)];
      return [mix(a[0], b[0], s), mix(a[1], b[1], s), mix(y0, y1, t)];
    }, shade);
  }
  m.block(rect(-0.9, 0.9, -0.9, 0.9), ROOF_Y, ROOF_Y + 0.16, '#d3d0c5', '#d3d0c5', 'concrete');

  const sides = fine ? 28 : 16;
  const edge = weathered('#dcd9cf', 10.62, 0.4, -99, 1);
  revolve(m, 'wall', weathered('#d9d6cc', 10.3, 0.9), [0, 0, 0], UP, [[0.6, 9.72], [0.95, 9.85], [1.5, 10.1], [2.02, 10.28]], sides);
  revolve(m, 'wall', edge, [0, 0, 0], UP, [[2.02, 10.28], [2.14, 10.3], [2.14, 10.5], [2.14, 10.62]], sides);
  revolve(m, 'skin', plain('#c9c5b9'), [0, 0, 0], UP, [[2.14, 10.62], [1.1, 10.65], [0, 10.66]], sides);
  // The rail leaves a gap where the ladder arrives.
  metalRail(m, arc(2.03, -169, 169, fine ? 17 : 10), 10.6, 1.22, '#aab0b0', 3);
  if (fine) for (const [u, v] of arc(2.03, -169, 169, 17)) revolve(m, 'paint', plain('#8f7e6a'), [u, v, 0], UP, [[0.08, 10.65], [0, 10.67]], 5);

  const post = fine ? weathered(PLASTER, 13.26, 0.8, 10.66) : plain(PLASTER);
  for (const [u, v] of rect(-1.18, 1.18, -1.18, 1.18)) {
    revolve(m, 'wall', post, [u, v, 0], UP, fine ? [[0.2, 10.62], [0.2, 10.76], [0.145, 10.8], [0.145, 12.5], [0.145, 13.27]] : [[0.145, 10.6], [0.145, 13.27]], fine ? 10 : 6);
  }
  revolve(m, 'wall', plain('#cfccc2'), [0, 0, 0], UP, [[0, 13.27], [1.1, 13.26], [2.2, 13.25], [2.28, 13.2], [2.44, 13.2]], sides);
  revolve(m, 'wall', weathered('#d2cfc5', 13.74, 0.62, -99, 0.9), [0, 0, 0], UP, [[2.44, 13.2], [2.44, 13.5], [2.44, 13.74]], sides);
  const [clean, damp] = ['#d6d2c6', '#8d897c'].map((c) => new THREE.Color(c)) as [THREE.Color, THREE.Color];
  revolve(m, 'paint', ([u, v]) => clean.clone().lerp(damp, 0.6 * noise(Math.atan2(v, u) * 5, 3) * smooth(Math.hypot(u, v) / 2.3)), [0, 0, 0], UP, [[2.44, 13.74], [2.36, 13.78], [1.9, 13.95], [1.2, 14.13], [0.5, 14.24], [0, 14.27]], sides);
  revolve(m, 'paint', plain(STEEL), [0, 0, 0], UP, [[0.09, 14.22], [0.07, 14.38], [0, 14.4]], 8);
  m.bar('paint', DULL_STEEL, [0, 0, 14.3], [0, 0, 15], 0.025, 0.012, 5);
  if (fine) m.bar('paint', DULL_STEEL, [-0.9, 0.5, 14], [-0.9, 0.5, 14.7], 0.015, 0.01, 4);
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

function ladder(m: ModelBuilder, pad: number): void {
  const fine = m.detailed;
  const u = -2.28;
  for (const v of [-0.23, 0.23]) {
    m.bar('paint', STEEL, [u, v, pad - 0.05], [u, v, 11.75], 0.032, 0.032, fine ? 6 : 4);
    if (fine) pipe(m, STEEL, [[u, v, 11.75], [u + 0.15, v, 11.86], [u + 0.36, v * 1.4, 11.8]], 0.028);
  }
  for (let y = pad + 0.3; y < 10.7; y += fine ? 0.3 : 0.75) m.bar('paint', STEEL, [u, -0.23, y], [u, 0.23, y], 0.02, 0.02, fine ? 5 : 3);
  // Arms that hold the ladder to the shelter, the column and the platform.
  for (const [y, to] of [[ROOF_Y - 0.1, -1.9], [6.6, -0.66], [8.6, -0.6]] as const) {
    for (const v of [-0.2, 0.2]) m.bar('paint', DULL_STEEL, [u, v, y], [to, v, y], 0.03, 0.03, 4);
    if (fine && to > -1) m.box(to - 0.03, 0, y - 0.12, 0.05, 0.6, 0.24, '#8a7059', 'paint');
  }
  // Safety cage: hoops around the climber's back, tied by long bars.
  const hoop = (y: number): Vec[] => arc(0.38, 90, 270, fine ? 6 : 4, u - 0.3).map(([a, b]): Vec => [a, b, y]);
  const levels = [pad + 2.3, 4.05, 5.3, 6.55, 7.8, 9.05, 10.3];
  for (const y of fine ? [...levels, 11.5] : levels.filter((_, i) => i % 2 === 0)) {
    const ring = hoop(y);
    pipe(m, STEEL, [[u, 0.23, y], ...ring, [u, -0.23, y]], 0.024, fine ? 4 : 3);
  }
  const [from, to] = [hoop(pad + 2.3), hoop(11.5)];
  for (let i = 0; i < from.length; i += 2) m.bar('paint', STEEL, from[i]!, to[i]!, 0.018, 0.018, fine ? 4 : 3);
}

/** Rack of warning horns on the east side, more horns under the platform, floodlights and cables. */
function horns(m: ModelBuilder): void {
  const fine = m.detailed;
  const u = 1.5;
  for (const v of [-0.2, 0.2]) m.bar('paint', DULL_STEEL, [u, v, ROOF_Y], [u, v, 9.95], 0.04, 0.04, fine ? 6 : 4);
  for (const y of fine ? [4.4, 5.7, 7, 8.4, 9.75] : [5.7, 9.75]) {
    m.bar('paint', DULL_STEEL, [u, -0.2, y], [0.6, -0.2, y], 0.03, 0.03, 4);
    m.bar('paint', DULL_STEEL, [u, 0.2, y], [0.6, 0.2, y], 0.03, 0.03, 4);
    m.bar('paint', DULL_STEEL, [u, -0.2, y], [u, 0.2, y], 0.03, 0.03, 4);
  }
  if (fine) for (let i = 0; i < 4; i += 1) m.bar('paint', DULL_STEEL, [u, i % 2 ? 0.2 : -0.2, 3.6 + i * 0.62], [u, i % 2 ? -0.2 : 0.2, 4.22 + i * 0.62], 0.018, 0.018, 4);
  for (let i = 0; i < 4; i += 1) {
    const y = 6.2 + i * 1.02;
    horn(m, [u - 0.12, 0.42, y], [-0.22, 1, 0], 0.33, i < 2 ? '#dcdcd4' : '#9aa09d');
    horn(m, [u + 0.02, -0.42, y], [0.25, -1, 0], 0.33, i % 2 ? '#c9cbc4' : '#dcdcd4');
    // Flat square panel that stands on one corner, turned to the east.
    const s = 0.3;
    m.bar('paint', DARK, [u, 0, y], [u + 0.3, 0, y], 0.09, 0.09, fine ? 8 : 4);
    m.extrude('paint', '#d6d8d4', [[u + 0.3, y - 0.05], [u + 0.36, y - 0.05], [u + 0.36, y + 0.05], [u + 0.3, y + 0.05]], -s * 0.9, s * 0.9);
    const diamond: Vec[] = [[u + 0.38, 0, y - s], [u + 0.38, s, y], [u + 0.38, 0, y + s], [u + 0.38, -s, y]];
    const [a, b, c, d] = diamond as [Vec, Vec, Vec, Vec];
    m.quad('paint', '#dfe1dd', a, b, c, d);
    m.quad('paint', '#aeb3b0', d, c, b, a);
  }
  const under: Array<[number, number, string]> = [[62, 0.24, '#6f7676'], [98, 0.27, '#7d8484'], [140, 0.27, '#d9d3bd'], [315, 0.27, '#d9d3bd']];
  for (const [deg, size, color] of fine ? under : under.slice(1, 3)) {
    const [cu, cv] = arc(1, deg, deg, 1)[0]!;
    horn(m, [cu * 1.12, cv * 1.12, 9.72], [cu, cv, -0.5], size, color);
    m.bar('paint', DARK, [cu * 1.05, cv * 1.05, 9.7], [cu * 1.2, cv * 1.2, 10.1], 0.03, 0.03, 4);
  }

  // Floodlights on arms at the corners of the column.
  for (const s of [-1, 1]) {
    const [fu, fv] = [-1.12 * s, 0.62 * s];
    m.bar('paint', DARK, [-0.6 * s, 0.6 * s, 8.15], [fu, fv, 8.2], 0.025, 0.025, 4);
    m.box(fu, fv, 8.12, 0.36, 0.3, 0.1, DARK, 'paint');
    m.cap('lamp', '#fff2d6', rect(fu - 0.14, fu + 0.14, fv - 0.11, fv + 0.11), 8.08, false);
    m.light(fu * 1.2, fv * 1.2, 7.9, 6, 0.8);
  }
  if (!fine) return;
  // Pipe strapped to the column, and loose black cables.
  const face = (y: number, out = 0.03) => mix(0.78, 0.58, (y - ROOF_Y) / 6.45) + out;
  pipe(m, '#a7aba6', [[0.25, face(3.5), 3.5], [0.25, face(6.5), 6.5], [0.25, face(9.8), 9.8]], 0.028);
  for (const y of [4.6, 5.9, 7.2, 8.5]) m.box(0.25, face(y, 0.02), y, 0.16, 0.05, 0.05, '#86724f', 'paint');
  m.box(0.25, face(5.1, 0.07), 5.1, 0.3, 0.14, 0.4, '#a5aca9', 'panel');
  pipe(m, DARK, [[0.4, face(9.7), 9.7], [0.3, face(8.9), 8.9], [0.05, face(8.2), 8.2], [-0.2, face(8.1), 8.12], [-0.57, 0.63, 8.15]], 0.012, 4);
  pipe(m, DARK, [[0.62, 0.3, 9.3], [1, 0.32, 9.02], [1.4, 0.24, 9.2]], 0.014, 4);
  pipe(m, DARK, [[0.7, -0.3, 6], [1.1, -0.3, 5.75], [1.46, -0.24, 5.95]], 0.014, 4);
  pipe(m, DARK, [[u, 0.26, 9.4], [u + 0.03, 0.27, 6.4], [u - 0.02, 0.26, 3.45]], 0.018, 4);
}

/** Fence of round logs, cast in concrete and painted: thick posts with a pale cut top, knots, and rails that are never quite straight. */
function logFence(m: ModelBuilder, line: readonly Vec[], towards: number): void {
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

/** The walk as a surface: s runs along it from the tower in metres, t from its left edge (-1) to its right edge (1). */
interface Walk { length: number; at: (s: number, t: number, lift?: number) => Vec }

function layWalk(m: ModelBuilder, pad: number): Walk {
  const curve = new THREE.CatmullRomCurve3([[-0.5, 3.9], [-1.4, 9], [-2.2, 15], [-3.4, 21], [-3.8, 27], [-3.2, 33.4]].map(([u, v]) => new THREE.Vector3(u, v, 0)));
  const length = curve.getLength();
  const count = m.detailed ? 22 : 11;
  const half = 1.85;
  const rows = curve.getSpacedPoints(count).map((p, i) => {
    const along = curve.getTangentAt(i / count);
    const side: Point = [-along.y, along.x];
    // Level from edge to edge, and never below the ground on either side.
    const ground = Math.max(...[-1, 0, 1].map((t) => m.ground(p.x + side[0] * t * half, p.y + side[1] * t * half))) + 0.16;
    return { u: p.x, v: p.y, side, y: i === 0 ? pad + 0.04 : ground };
  });
  // Spread steps in the ground over the neighbours, only upwards.
  for (let i = 1; i < count; i += 1) rows[i]!.y = Math.max(rows[i]!.y, (rows[i - 1]!.y + rows[i + 1]!.y) / 2);
  const at = (s: number, t: number, lift = 0): Vec => {
    const f = Math.min(count - 1e-6, Math.max(0, (s / length) * count));
    const [a, b] = [rows[Math.floor(f)]!, rows[Math.floor(f) + 1]!];
    const k = f - Math.floor(f);
    const across = (r: typeof a): Point => [r.u + r.side[0] * -t * half, r.v + r.side[1] * -t * half];
    const [p, q] = [across(a), across(b)];
    return [mix(p[0], q[0], k), mix(p[1], q[1], k), mix(a.y, b.y, k) + lift];
  };

  // Every bay was cast on its own day: its own tone, darker and mossy towards the edges.
  const tones = ['#a4957e', '#b0a189', '#998b76', '#ab9c84', '#a09280'].map((c) => new THREE.Color(c));
  const moss = new THREE.Color('#5f5a48');
  for (let i = 0; i < count; i += 1) {
    const [s0, s1] = [(i / count) * length, ((i + 1) / count) * length];
    const tone = pick(tones, hash(Math.floor(i / 2), 3));
    const columns = m.detailed ? 6 : 2;
    sheet(m, 'skin', columns, m.detailed ? 2 : 1, (s, t) => at(mix(s0, s1, t), 2 * s - 1), ([u, v]) => {
      const mid = at(((s0 + s1) / 2), 0);
      const off = Math.hypot(u - mid[0], v - mid[1]);
      return tone.clone().lerp(moss, smooth((off - 1.15) / 0.8) * (0.25 + 0.5 * noise(v * 1.9 + u, 6)));
    });
    for (const t of [-1, 1]) {
      const [a, b] = t > 0 ? [at(s0, t), at(s1, t)] : [at(s1, t), at(s0, t)];
      m.quad('concrete', '#8b7f6c', [a[0], a[1], a[2] - 1.4], [b[0], b[1], b[2] - 1.4], b, a);
    }
  }
  return { length, at };
}

/** Cracks filled with pale mortar, and patches of newer concrete. */
function repairs(m: ModelBuilder, walk: Walk): void {
  const flat = (points: Vec[], color: string) => {
    for (let i = 1; i < points.length - 1; i += 1) {
      const [a, b, c] = [points[0]!, points[i]!, points[i + 1]!];
      const ccw = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0;
      m.tri('skin', color, a, ccw ? b : c, ccw ? c : b);
    }
  };
  for (let i = 0; i < 9; i += 1) {
    const [s, t, ds, dt] = [2.6 + i * 3.1 + hash(i, 1), hash(i, 2) * 1.1 - 0.75, 0.5 + hash(i, 3) * 0.9, 0.2 + hash(i, 4) * 0.35];
    const outline: Array<[number, number]> = [[-1, -0.7], [-0.2, -1], [1, -0.8], [0.85, 0.3], [1, 1], [-0.3, 0.85], [-0.9, 1]];
    flat(outline.map(([a, b]) => walk.at(s + a * ds, Math.max(-0.88, Math.min(0.88, t + b * dt)), 0.03)), pick(['#8d806c', '#bcae96', '#84796a', '#c2b59d'], hash(i, 5)));
  }
  for (let i = 0; i < 24; i += 1) {
    const across = i % 3 !== 0;
    let [s, t] = [1.6 + i * 1.23, across ? -0.92 : hash(i, 4) * 1.4 - 0.7];
    const steps = across ? 4 + Math.floor(hash(i, 6) * 4) : 4;
    let wide = 0.03 + 0.04 * hash(i, 7);
    const color = pick(['#d2c8b2', '#c8bea8', '#dbd2be'], hash(i, 8));
    for (let n = 0; n < steps; n += 1) {
      const next: [number, number] = across ? [s + (hash(i, n + 20) - 0.5) * 0.8, t + 0.2 + 0.1 * hash(n, i)] : [s + 0.35 + 0.3 * hash(n, i), t + (hash(i, n + 40) - 0.5) * 0.5];
      if (Math.abs(next[1]) > 0.93) break;
      const thin = n === steps - 1 ? 0.012 : 0.03 + 0.045 * hash(n, i + 9);
      const [w0, w1]: [Point, Point] = across ? [[wide, 0], [thin, 0]] : [[0, wide / 1.85], [0, thin / 1.85]];
      flat([walk.at(s - w0[0], t - w0[1], 0.06), walk.at(next[0] - w1[0], next[1] - w1[1], 0.06), walk.at(next[0] + w1[0], next[1] + w1[1], 0.06), walk.at(s + w0[0], t + w0[1], 0.06)], color);
      [s, t] = next;
      wide = thin;
    }
  }
}

/** Gate of steel pipe and wire mesh across the start of the walk, with barbed wire on slanted arms. */
function gate(m: ModelBuilder, walk: Walk): void {
  const fine = m.detailed;
  const s = 1.1;
  const at = (t: number, y: number): Vec => walk.at(s, t, y);
  const posts = [-0.9, -0.28, 0.42, 0.9];
  for (const t of posts) {
    m.bar('paint', '#aab0b0', at(t, -0.2), at(t, 2.05), 0.04, 0.04, fine ? 7 : 4);
    const [a, b] = [at(t, 2.02), walk.at(s + 0.32, t, 2.42)];
    m.bar('paint', '#aab0b0', a, b, 0.025, 0.02, 4);
  }
  for (const y of [0.12, 1.02, 1.95]) for (let i = 0; i < 3; i += 1) m.bar('paint', '#aab0b0', at(posts[i]!, y), at(posts[i + 1]!, y), 0.024, 0.024, fine ? 5 : 3);
  if (!fine) return;
  for (let k = 1; k <= 3; k += 1) m.bar('paint', DULL_STEEL, walk.at(s + 0.1 * k, -0.9, 2.04 + 0.12 * k), walk.at(s + 0.1 * k, 0.9, 2.04 + 0.12 * k), 0.008, 0.008, 3);
  // Two sets of slanted wires make the diamonds of the mesh.
  const [w0, w1, y0, y1] = [-0.9 * 1.85, 0.9 * 1.85, 0.12, 1.95];
  const tall = y1 - y0;
  for (let x = w0 - tall; x < w1; x += 0.19) {
    const [a, b] = [Math.max(0, w0 - x), Math.min(tall, w1 - x)];
    if (b - a < 0.05) continue;
    for (const flip of [false, true]) {
      const p = (d: number): Vec => at((flip ? -(x + d) : x + d) / 1.85, y0 + d);
      m.bar('paint', '#a3aaaa', p(a), p(b), 0.007, 0.007, 3);
    }
  }
}

/** Lamp with a white globe on a thin steel pole. */
function globeLamp(m: ModelBuilder, [u, v, y]: Vec, height = 4.3): void {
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

const ROCKS = ['#81796c', '#746c61', '#8a8172', '#7a7164', '#8d8477'].map((c) => new THREE.Color(c));
const WET = new THREE.Color('#3a3833');

/** Rock of broken, tilted layers with sharp edges, that reaches well into the ground. */
function ledgeRock(m: ModelBuilder, u: number, v: number, y: number, size: number, wet: number, deep = 2.4): void {
  const seed = hash(u * 5.3, v * 3.1) * 50;
  const sides = m.detailed ? (size < 0.45 ? 5 : 6 + Math.floor(hash(seed, 1) * 2.5)) : 5;
  const layers = m.detailed ? (size < 0.45 ? 1 : 2 + Math.floor(hash(seed, 2) * 2.6)) : size < 0.9 ? 1 : 2;
  const turn = hash(seed, 3) * 6;
  const [slopeU, slopeV] = [(hash(seed, 4) - 0.5) * 0.7, (hash(seed, 5) - 0.5) * 0.7];
  const long = 1 + hash(seed, 6) * 0.7;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const tall = size * (0.7 + 0.5 * hash(seed, 7));
  // Each layer is a rough polygon that is smaller than the one below and slides a little to one side.
  const ring = (layer: number, h: number, spread: number): Vec[] => Array.from({ length: sides }, (_, i): Vec => {
    const angle = ((i + 0.55 * (hash(seed + i, 8) - 0.5)) / sides) * Math.PI * 2;
    const shrink = (1 - layer * 0.17) * (0.76 + 0.42 * hash(seed + i, 9 + layer * 0.35)) * spread;
    const [a, b] = [Math.cos(angle) * size * long * shrink + layer * size * 0.1, Math.sin(angle) * size * 0.85 * shrink];
    const rough = (hash(seed + i * 1.7, layer + 30) - 0.5) * size * 0.1;
    return [u + a * cos - b * sin, v + a * sin + b * cos, y + h + a * slopeU + b * slopeV + (h > 0 ? rough : 0)];
  });
  const shade = (i: number, layer: number, top: boolean): string => {
    const tone = pick(ROCKS, hash(seed + i * 2.3, layer + (top ? 60 : 50))).clone().multiplyScalar(top ? 1.12 : 0.95);
    return `#${tone.lerp(WET, clamp01(wet * 1.25 - layer * 0.4 - (top ? 0.15 : 0))).getHexString()}`;
  };
  let foot = ring(0, -deep, 1.25);
  for (let layer = 0; layer < layers; layer += 1) {
    const head = ring(layer, tall * ((layer + 0.75 + 0.25 * hash(seed, layer)) / layers), 1);
    const next = layer < layers - 1 ? ring(layer + 1, tall * ((layer + 0.86) / layers), 1.02) : null;
    const mid = head.reduce((sum, p) => [sum[0] + p[0] / sides, sum[1] + p[1] / sides, sum[2] + p[2] / sides] as Vec, [0, 0, 0] as Vec);
    for (let i = 0; i < sides; i += 1) {
      const n = (i + 1) % sides;
      m.quad('skin', shade(i, layer, false), foot[i]!, foot[n]!, head[n]!, head[i]!);
      if (next) m.quad('skin', shade(i, layer, true), head[i]!, head[n]!, next[n]!, next[i]!);
      else m.tri('skin', shade(i, layer, true), head[i]!, head[n]!, mid);
    }
    foot = next ?? foot;
  }
}

/** Slope of bare rock around the seaward side of the pad, and the boulders in front of it. */
function shore(m: ModelBuilder, pad: number): void {
  const fine = m.detailed;
  const deep = (u: number, v: number) => Math.max(SHORE_Y, m.ground(u, v));
  const [columns, rows] = fine ? [28, 5] : [14, 3];
  const [dry, dark] = ['#82786a', '#4b463e'].map((c) => new THREE.Color(c)) as [THREE.Color, THREE.Color];
  sheet(m, 'skin', columns, rows, (s, t) => {
    // s runs from north-west by the south to north-east; t from the foot of the slope up to the pad.
    const angle = THREE.MathUtils.degToRad(mix(-212, 38, s));
    const i = Math.round(s * columns);
    const j = Math.round(t * rows);
    const taper = smooth(Math.min(s, 1 - s) * 7);
    const r = 4.55 + (1 - t) * (1.2 + taper * (2.2 + 2 * hash(i, 11))) + (j % rows ? (hash(i, j + 20) - 0.5) * 0.7 : 0);
    const [u, v] = [Math.cos(angle) * r, Math.sin(angle) * r];
    const base = deep(u, v);
    // Broken into steps, not a smooth cone.
    const step = clamp01(t + (hash(i, j + 5) - 0.5) * 0.34 * (j % rows ? 1 : 0));
    return [u, v, j === 0 ? base - 1.5 : mix(base - 0.1, pad - 0.12, step ** 1.15)];
  }, ([u, v, y]) => {
    const wet = clamp01((Math.hypot(u, v) - 6) / 3.4 - (y - deep(u, v)) * 0.25);
    return dry.clone().lerp(dark, wet * 0.8 + 0.25 * hash(u, v));
  });
  const count = fine ? 28 : 18;
  for (let i = 0; i < count; i += 1) {
    const angle = THREE.MathUtils.degToRad(mix(-205, 28, (i + 0.7 * hash(i, 1)) / count));
    const far = hash(i, 2) ** 1.4;
    const r = 6.7 + far * 5;
    const [u, v] = [Math.cos(angle) * r, Math.sin(angle) * r - 0.4];
    ledgeRock(m, u, v, deep(u, v) - 0.1, mix(0.65, 1.55, hash(i, 3) ** 1.6) * (fine ? 1 : 1.2), 0.25 + far * 0.75);
  }
  if (!fine) return;
  for (let i = 0; i < 18; i += 1) {
    const angle = THREE.MathUtils.degToRad(mix(-215, 38, hash(i, 13)));
    const r = 6.6 + hash(i, 14) * 6;
    const [u, v] = [Math.cos(angle) * r, Math.sin(angle) * r];
    ledgeRock(m, u, v, deep(u, v), 0.14 + 0.24 * hash(i, 15), hash(i, 16), 0.5);
  }
  // Driftwood, bleached by the sun, thrown up between the rocks.
  for (const [u, v, turn, length] of [[-7.6, -4.6, 0.5, 2.9], [5.4, -8.2, 2.4, 2.3], [9.4, -1.6, 1.2, 2.6]] as const) {
    const y = deep(u, v) + 0.55;
    const point = (d: number, side: number, up: number): Vec => [u + Math.cos(turn) * d - Math.sin(turn) * side, v + Math.sin(turn) * d + Math.cos(turn) * side, y + up];
    m.bar('skin', '#b9ad98', point(-length / 2, 0, -0.2), point(0, 0.12, 0.14), 0.11, 0.09, 7);
    m.bar('skin', '#b9ad98', point(0, 0.12, 0.14), point(length / 2, -0.1, 0.3), 0.09, 0.03, 7);
    m.bar('skin', '#aa9e8a', point(0.1, 0.1, 0.16), point(0.75, 0.55, 0.62), 0.05, 0.015, 5);
    m.bar('skin', '#aa9e8a', point(-0.5, 0.05, 0), point(-0.8, -0.4, 0.35), 0.045, 0.012, 5);
  }
}

/** Ipil-ipil, the thin seaside shrub of the photo: bare stems and feather leaves, some with brown pods. */
function ipil(m: ModelBuilder, u: number, v: number, height: number, y = m.ground(u, v)): void {
  const fine = m.detailed;
  const seed = hash(u * 1.9, v * 2.3);
  const stems = fine ? 3 + Math.round(seed) : 2;
  const leaves = fine ? 7 : 4;
  for (let i = 0; i < stems; i += 1) {
    const angle = seed * 6 + (i / stems) * Math.PI * 2;
    const reach = height * (0.2 + 0.28 * hash(i, seed));
    const tall = height * (0.7 + 0.35 * hash(seed, i));
    const along = (t: number): Vec => [u + Math.cos(angle) * reach * t ** 1.4, v + Math.sin(angle) * reach * t ** 1.4, y + tall * t];
    m.bar('skin', '#7a6a55', [u, v, y - 0.4], along(0.5), 0.022 + height * 0.006, 0.02, 4);
    m.bar('skin', '#7a6a55', along(0.5), along(1), 0.02, 0.01, 3);
    for (let n = 0; n < leaves; n += 1) {
      const from = along(0.28 + (0.72 * (n + 1)) / leaves);
      const way = angle + n * 2.4 + seed;
      const length = (0.32 + 0.09 * height) * (0.75 + 0.5 * hash(n, i + seed));
      const dry = hash(n * 3 + i, seed * 5) > 0.93;
      const color = dry ? '#6b5040' : pick(['#46602e', '#546e35', '#3b5428', '#697d41'], hash(n, seed + i));
      const [cos, sin] = [Math.cos(way), Math.sin(way)];
      const droop = dry ? -0.7 : 0.28 - 0.35 * hash(i, n);
      const tip: Vec = [from[0] + cos * length, from[1] + sin * length, from[2] + length * droop];
      const wide = length * 0.3;
      const wing = (s: number, back: Vec, k: number): Vec => [back[0] - sin * wide * s * k, back[1] + cos * wide * s * k, back[2] - wide * 0.25 * k];
      for (const s of [-1, 1]) m.frond(color, from, tip, wing(s, tip, 0.45), wing(s, from, 1), 0, length * 3.2);
    }
  }
}

/** Low seaside bush of broad arching leaves. */
function bush(m: ModelBuilder, u: number, v: number, size: number): void {
  const y = m.ground(u, v);
  const seed = hash(u * 2.9, v * 1.1);
  for (let i = 0; i < 9; i += 1) {
    const angle = seed * 6 + i * 2.4;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const [reach, rise] = [size * (0.6 + 0.6 * hash(i, seed)), size * (0.45 + 0.75 * hash(seed, i))];
    const point = (d: number, side: number, h: number): Vec => [u + cos * d * reach - sin * side, v + sin * d * reach + cos * side, y + h];
    const color = pick(['#3f5a2b', '#4d6b33', '#5e773b', '#6f7c45'], hash(i, seed + 4));
    for (const s of [-1, 1]) m.frond(color, point(0, 0, -0.05), point(1, 0, rise), point(0.95, s * size * 0.2, rise - 0.12), point(0.15, s * size * 0.34, rise * 0.35), 0, size * 2);
  }
}

/** Tuft of stiff coastal grass. */
function grass(m: ModelBuilder, u: number, v: number, y: number, size: number): void {
  const seed = hash(u * 4.1, v * 6.7);
  for (let i = 0; i < 7; i += 1) {
    const angle = seed * 6 + i * 2.4;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const lean = size * (0.25 + 0.6 * hash(i, seed));
    const tip: Vec = [u + cos * lean, v + sin * lean, y + size * (0.7 + 0.5 * hash(seed, i))];
    const [a, b]: [Vec, Vec] = [[u - sin * 0.035, v + cos * 0.035, y - 0.1], [u + sin * 0.035, v - cos * 0.035, y - 0.1]];
    const color = pick(['#7d8a45', '#96904f', '#66793a', '#a89a5c'], hash(i, seed + 2));
    m.tri('paint', color, a, b, tip);
    m.tri('paint', color, b, a, tip);
  }
}

function plants(m: ModelBuilder, walk: Walk): void {
  const fine = m.detailed;
  const nearDrum = (u: number, v: number) => Math.hypot(u - DRUM.u, v - DRUM.v) < DRUM.r + 0.7;
  const count = fine ? 14 : 10;
  for (let i = 0; i < count; i += 1) {
    const side = i % 2 ? 1 : -1;
    const s = mix(3, walk.length - 1, (i + 0.8 * hash(i, 3)) / count);
    const [u, v] = walk.at(s, side * (1.5 + hash(i, 4) * 1.4));
    if (nearDrum(u, v)) continue;
    const y = m.ground(u, v);
    if (fine || i % 3) ipil(m, u, v, 1.3 + hash(i, 6) * 1.7, y);
    const low = walk.at(s + 0.7, side * (1.6 + hash(i, 5) * 1.2));
    if (nearDrum(low[0], low[1])) continue;
    if (fine) bush(m, low[0], low[1], 0.7 + hash(i, 7) * 0.5);
    else clump(m, low[0], low[1], m.ground(low[0], low[1]) - 0.15, 0.45 + hash(i, 7) * 0.4, pick(['#475a33', '#55643b', '#6f6b40'], hash(i, 2)), 0.5);
  }
  // The larger tree to the right of the tower.
  ipil(m, -5.1, 5.6, 4.6);
  ipil(m, -5.9, 4.5, 3.4);
  if (!fine) return;
  for (let i = 0; i < 32; i += 1) {
    const side = i % 2 ? 1 : -1;
    const [u, v] = walk.at(mix(2.5, walk.length, hash(i, 21)), side * (1.12 + hash(i, 22) ** 2 * 1.6));
    if (!nearDrum(u, v)) grass(m, u, v, m.ground(u, v), 0.3 + 0.35 * hash(i, 23));
  }
}

/** Teal machine under a bent white sheet, beside the door. */
function machine(m: ModelBuilder, pad: number): void {
  m.box(1.75, 2.75, pad - 0.05, 1.3, 0.8, 0.12, '#9b9487', 'concrete');
  m.box(1.75, 2.75, pad + 0.07, 1.1, 0.62, 0.72, '#2f7476', 'panel');
  if (m.detailed) {
    for (let i = 0; i < 5; i += 1) m.box(1.75, 3.08, pad + 0.24 + i * 0.09, 0.7, 0.04, 0.03, '#1f5557', 'paint');
    for (const [u, v] of rect(1.15, 2.35, 2.35, 3.15)) m.bar('paint', DULL_STEEL, [u, v, pad], [u, v, pad + 1.08], 0.02, 0.02, 4);
  }
  const [low, high] = [pad + 1.02, pad + 1.22];
  m.quad('sheet', '#e2e2dc', [1, 3.3, low], [2.5, 3.3, low], [2.5, 2.2, high], [1, 2.2, high]);
  m.quad('sheet', '#b9bab4', [1, 2.2, high - 0.03], [2.5, 2.2, high - 0.03], [2.5, 3.3, low - 0.03], [1, 3.3, low - 0.03]);
}

function kalaklan(m: ModelBuilder): void {
  const fine = m.detailed;
  // The pad meets the rising ground on the side of the walk.
  const pad = Math.min(0.95, Math.max(0.4, 0.1 + Math.max(...[-2.5, 0, 2.5].map((u) => m.ground(u, 4)))));
  const sides = fine ? 28 : 18;
  m.turned('stone', '#96836d', [[5, -5], [4.62, pad - 0.14]], sides);
  revolve(m, 'concrete', plain('#a99b85'), [0, 0, 0], UP, [[4.62, pad - 0.14], [PAD_R, pad - 0.12], [PAD_R, pad - 0.02], [PAD_R - 0.05, pad]], sides);
  const [clean, damp] = ['#b0a28b', '#7c715f'].map((c) => new THREE.Color(c)) as [THREE.Color, THREE.Color];
  revolve(m, 'skin', ([u, v]) => clean.clone().lerp(damp, 0.75 * hash(u, v) * smooth((Math.hypot(u, v) - 1) / 3.4)), [0, 0, 0], UP, [[PAD_R - 0.05, pad], [3.4, pad], [0, pad]], sides);

  shelter(m, pad);
  tower(m);
  if (fine) scars(m, pad);
  beacon(m);
  ladder(m, pad);
  horns(m);
  machine(m, pad);

  const walk = layWalk(m, pad);
  if (fine) repairs(m, walk);
  gate(m, walk);

  const drumY = Math.max(m.ground(DRUM.u, DRUM.v), walk.at(4.8, 0)[2] - 0.15);
  const top = drumY + DRUM.height;
  revolve(m, 'stone', weathered('#a08a70', top - 0.08, 1.1, drumY, 0.4), [DRUM.u, DRUM.v, 0], UP, [[DRUM.r, drumY - 3], [DRUM.r, drumY], [DRUM.r, drumY + 0.55], [DRUM.r, top - 0.1]], fine ? 36 : 14);
  revolve(m, 'skin', plain('#8f7d66'), [DRUM.u, DRUM.v, 0], UP, [[DRUM.r, top - 0.1], [DRUM.r + 0.07, top - 0.08], [DRUM.r + 0.07, top - 0.02], [DRUM.r, top], [DRUM.r * 0.5, top + 0.02], [0, top + 0.03]], fine ? 36 : 14);

  // Log fences: around the seaward side of the pad, then along both edges of the walk.
  const bays = fine ? 12 : 10;
  logFence(m, Array.from({ length: bays + 1 }, (_, i): Vec => {
    const angle = THREE.MathUtils.degToRad(-243 + (i * 296) / bays + (hash(i, 31) - 0.5) * 5);
    return [Math.cos(angle) * 4.38, Math.sin(angle) * 4.38, pad];
  }), 1);
  for (const side of [-1, 1]) {
    let run: Vec[] = [];
    for (let s = 1.1, i = 0; s < walk.length; s += (fine ? 2.05 : 2.6) + 0.75 * hash(i, side + 40), i += 1) {
      const p = walk.at(s, side * 0.955, -0.02);
      // The drum itself closes the gap in the fence.
      if (Math.hypot(p[0] - DRUM.u, p[1] - DRUM.v) < DRUM.r + 0.1) {
        if (run.length > 1) logFence(m, run, -side);
        run = [];
      } else run.push(p);
    }
    logFence(m, run, -side);
  }

  globeLamp(m, [-1.3, 3.2, pad], 4.1);
  globeLamp(m, walk.at(12.5, 0.84));
  globeLamp(m, walk.at(24.5, -0.84));
  shore(m, pad);
  plants(m, walk);
}

export const KALAKLAN: LandmarkModel = {
  name: 'Kalaklan Lighthouse',
  height: 15,
  source: `Position, 15 m height and one-storey shelter: ${DIRECTORY}. The column, platform, round roof on four posts, beacon, caged ladder, horns, round drum, wire gate and the walk with its log fence follow a visitor's photo from 2015 on beautyofthephilippines.com.`,
  guessed: 'The side of the tower that faces the sea, the louvred openings, the exact place of cables, stains and patches, the length of the walk, and every rock and plant.',
  build: (m) => kalaklan(m),
};
