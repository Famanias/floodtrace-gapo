import * as THREE from 'three';
import { layerOf, SOLIDS, type Layer, type Solid, type Surface } from './surfaces';

export type { Surface } from './surfaces';

/**
 * Shape kit for landmark models. A model is drawn in its own frame, in metres:
 * u runs along the building's long axis, v to the left of it, and y up from the ground.
 */
export type Point = [u: number, v: number];
export type Vec = [u: number, v: number, y: number];

/** How far foundations reach below the ground point, so no gap shows on a slope. */
export const FOUNDATION_M = 4;
const GLASS = '#26343f';
/** Glass panes sit this far in front of the wall. */
const PANE_OFFSET_M = 0.12;

export interface Bounds { u0?: number; u1?: number; v0?: number; v1?: number }
export interface WindowGrid {
  /** Height of the first floor line and of the top of the last floor. */
  from: number;
  to: number;
  floors: number;
  /** Distance between window centres along the wall. */
  bay: number;
  /** Share of the bay and of the floor height that is glass. */
  width?: number;
  height?: number;
  /** Walls shorter than this stay blank. */
  minWall?: number;
  /** Color of a ledge below and above each window. Left out on phones. */
  sill?: string;
  /** Return false to leave a wall blank. n is the wall's outward direction. */
  wall?: (a: Point, b: Point, n: Point) => boolean;
}

/** Cut a ring down to a box. Good for splitting an outline into parts with different heights. */
export function clipRing(ring: readonly Point[], box: Bounds): Point[] {
  let out = ring.map((p): Point => [p[0], p[1]]);
  const cuts: Array<[axis: 0 | 1, limit: number | undefined, sign: 1 | -1]> = [
    [0, box.u0, 1], [0, box.u1, -1], [1, box.v0, 1], [1, box.v1, -1],
  ];
  for (const [axis, limit, sign] of cuts) {
    if (limit === undefined) continue;
    const inside = (p: Point) => (p[axis] - limit) * sign >= 0;
    const next: Point[] = [];
    out.forEach((a, i) => {
      const b = out[(i + 1) % out.length]!;
      if (inside(a)) next.push(a);
      if (inside(a) !== inside(b)) {
        const t = (limit - a[axis]) / (b[axis] - a[axis]);
        next.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    });
    out = next;
  }
  return out.filter((p, i) => {
    const q = out[(i + 1) % out.length]!;
    return Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.02;
  });
}

export function rect(u0: number, u1: number, v0: number, v1: number): Point[] {
  return [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
}

export function circle(radius: number, sides: number, u = 0, v = 0, turn = 0): Point[] {
  return Array.from({ length: sides }, (_, i): Point => {
    const angle = turn + (i / sides) * Math.PI * 2;
    return [u + Math.cos(angle) * radius, v + Math.sin(angle) * radius];
  });
}

/** Block capitals as strokes on a grid 4 wide and 6 high. */
const LETTERS: Record<string, ReadonlyArray<readonly [number, number, number, number]>> = {
  A: [[0, 0, 2, 6], [2, 6, 4, 0], [0.8, 2.2, 3.2, 2.2]],
  B: [[0, 0, 0, 6], [0, 6, 3, 6], [3, 6, 3.6, 4.6], [3.6, 4.6, 3, 3.2], [0, 3.2, 3, 3.2], [3, 3.2, 4, 1.6], [4, 1.6, 3, 0], [3, 0, 0, 0]],
  C: [[4, 5, 3, 6], [3, 6, 1, 6], [1, 6, 0, 5], [0, 5, 0, 1], [0, 1, 1, 0], [1, 0, 3, 0], [3, 0, 4, 1]],
  D: [[0, 0, 0, 6], [0, 6, 2.6, 6], [2.6, 6, 4, 4.4], [4, 4.4, 4, 1.6], [4, 1.6, 2.6, 0], [2.6, 0, 0, 0]],
  E: [[0, 0, 0, 6], [0, 6, 3.6, 6], [0, 3.1, 3, 3.1], [0, 0, 3.6, 0]],
  F: [[0, 0, 0, 6], [0, 6, 3.6, 6], [0, 3.1, 3, 3.1]],
  J: [[3.4, 6, 3.4, 1], [3.4, 1, 2.4, 0], [2.4, 0, 1, 0], [1, 0, 0, 1.2]],
  K: [[0, 0, 0, 6], [0, 2.2, 4, 6], [1.5, 3.6, 4, 0]],
  Q: [[1, 0, 3, 0], [3, 0, 4, 1], [4, 1, 4, 5], [4, 5, 3, 6], [3, 6, 1, 6], [1, 6, 0, 5], [0, 5, 0, 1], [0, 1, 1, 0], [2.4, 1.6, 4.2, -0.4]],
  Z: [[0, 6, 4, 6], [4, 6, 0, 0], [0, 0, 4, 0]],
  0: [[1, 0, 3, 0], [3, 0, 4, 1], [4, 1, 4, 5], [4, 5, 3, 6], [3, 6, 1, 6], [1, 6, 0, 5], [0, 5, 0, 1], [0, 1, 1, 0]],
  1: [[2, 0, 2, 6], [2, 6, 0.8, 4.8]],
  2: [[0, 4.8, 1, 6], [1, 6, 3, 6], [3, 6, 4, 5], [4, 5, 4, 3.8], [4, 3.8, 0, 0], [0, 0, 4, 0]],
  3: [[0, 5.2, 1, 6], [1, 6, 3, 6], [3, 6, 4, 5], [4, 5, 4, 4], [4, 4, 3, 3.1], [1.4, 3.1, 3, 3.1], [3, 3.1, 4, 2.1], [4, 2.1, 4, 1], [4, 1, 3, 0], [3, 0, 1, 0], [1, 0, 0, 0.9]],
  4: [[3, 0, 3, 6], [3, 6, 0, 2], [0, 2, 4, 2]],
  5: [[4, 6, 0.4, 6], [0.4, 6, 0.2, 3.4], [0.2, 3.4, 3, 3.6], [3, 3.6, 4, 2.6], [4, 2.6, 4, 1], [4, 1, 3, 0], [3, 0, 0, 0.4]],
  6: [[3.6, 6, 1, 5], [1, 5, 0, 3], [0, 3, 0, 1], [0, 1, 1, 0], [1, 0, 3, 0], [3, 0, 4, 1], [4, 1, 4, 2.4], [4, 2.4, 3, 3.3], [3, 3.3, 0, 2.6]],
  7: [[0, 6, 4, 6], [4, 6, 1.4, 0]],
  8: [[1, 0, 3, 0], [3, 0, 4, 1], [4, 1, 4, 2.2], [4, 2.2, 3, 3.1], [3, 3.1, 1, 3.1], [1, 3.1, 0, 2.2], [0, 2.2, 0, 1], [0, 1, 1, 0], [3, 3.1, 3.8, 4], [3.8, 4, 3.8, 5.1], [3.8, 5.1, 3, 6], [3, 6, 1, 6], [1, 6, 0.2, 5.1], [0.2, 5.1, 0.2, 4], [0.2, 4, 1, 3.1]],
  9: [[0.4, 0, 3, 1], [3, 1, 4, 3], [4, 3, 4, 5], [4, 5, 3, 6], [3, 6, 1, 6], [1, 6, 0, 5], [0, 5, 0, 3.6], [0, 3.6, 1, 2.7], [1, 2.7, 4, 3.4]],
  G: [[4, 5, 3, 6], [3, 6, 1, 6], [1, 6, 0, 5], [0, 5, 0, 1], [0, 1, 1, 0], [1, 0, 3, 0], [3, 0, 4, 1], [4, 1, 4, 2.8], [4, 2.8, 2.2, 2.8]],
  H: [[0, 0, 0, 6], [4, 0, 4, 6], [0, 3, 4, 3]],
  I: [[2, 0, 2, 6]],
  L: [[0, 6, 0, 0], [0, 0, 3.6, 0]],
  M: [[0, 0, 0, 6], [0, 6, 2, 2.4], [2, 2.4, 4, 6], [4, 6, 4, 0]],
  N: [[0, 0, 0, 6], [0, 6, 4, 0], [4, 0, 4, 6]],
  O: [[1, 0, 3, 0], [3, 0, 4, 1], [4, 1, 4, 5], [4, 5, 3, 6], [3, 6, 1, 6], [1, 6, 0, 5], [0, 5, 0, 1], [0, 1, 1, 0]],
  P: [[0, 0, 0, 6], [0, 6, 3, 6], [3, 6, 4, 5], [4, 5, 4, 3.8], [4, 3.8, 3, 2.8], [3, 2.8, 0, 2.8]],
  R: [[0, 0, 0, 6], [0, 6, 3, 6], [3, 6, 4, 5], [4, 5, 4, 3.8], [4, 3.8, 3, 2.8], [3, 2.8, 0, 2.8], [2, 2.8, 4, 0]],
  S: [[4, 5, 3, 6], [3, 6, 1, 6], [1, 6, 0, 5], [0, 5, 0, 4], [0, 4, 4, 2.2], [4, 2.2, 4, 1], [4, 1, 3, 0], [3, 0, 1, 0], [1, 0, 0, 1]],
  T: [[2, 0, 2, 6], [0, 6, 4, 6]],
  U: [[0, 6, 0, 1], [0, 1, 1, 0], [1, 0, 3, 0], [3, 0, 4, 1], [4, 1, 4, 6]],
  V: [[0, 6, 2, 0], [2, 0, 4, 6]],
  W: [[0, 6, 1, 0], [1, 0, 2, 3.6], [2, 3.6, 3, 0], [3, 0, 4, 6]],
  X: [[0, 0, 4, 6], [0, 6, 4, 0]],
  Y: [[0, 6, 2, 3], [4, 6, 2, 3], [2, 3, 2, 0]],
  "'": [[2, 4.6, 2, 6]],
  '"': [[1.3, 4.6, 1.3, 6], [2.7, 4.6, 2.7, 6]],
  '-': [[0.8, 3, 3.2, 3]],
  '&': [[4, 0, 0.8, 4.4], [0.8, 4.4, 1.2, 5.8], [1.2, 5.8, 2.4, 5.6], [2.4, 5.6, 2.4, 4.4], [2.4, 4.4, 0.2, 2], [0.2, 2, 0.6, 0.3], [0.6, 0.3, 2, 0], [2, 0, 4, 2.4]],
};

/** Repeatable 0..1 noise, so windows are lit the same way on every load. */
export function hash(a: number, b = 0): number {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

interface Buffer { position: number[]; normal: number[]; color: number[]; facade: number[] }
type Facade = [s: number, t: number, a: number, b: number];

export interface BuilderOptions {
  /** Height of the ground at (u, v), relative to the ground the model stands on. */
  ground?: (u: number, v: number) => number;
  /** False leaves out what a phone screen hardly shows. */
  detailed?: boolean;
}

export class ModelBuilder {
  /** False on phones: leave out small parts and use fewer sides. */
  readonly detailed: boolean;
  private readonly terrain: (u: number, v: number) => number;
  private readonly buffers = new Map<Layer, Buffer>();
  private readonly colors = new Map<string, THREE.Color>();
  private readonly lights: Array<{ x: number; y: number; z: number; range: number; strength: number }> = [];
  /** Where nested parts are drawn: shift in u, v, y and a turn. */
  private place = { u: 0, v: 0, y: 0, cos: 1, sin: 0 };

  constructor({ ground = () => 0, detailed = true }: BuilderOptions = {}) {
    this.terrain = ground;
    this.detailed = detailed;
  }

  /** Height of the ground at (u, v) in the frame that is being drawn in. */
  ground(u: number, v: number): number {
    const { place } = this;
    return this.terrain(place.u + u * place.cos - v * place.sin, place.v + u * place.sin + v * place.cos) - place.y;
  }

  /** Light that falls on everything nearby at night. It has no lamp of its own. */
  light(u: number, v: number, y: number, range = 9, strength = 1): void {
    const { place } = this;
    this.lights.push({ x: place.u + u * place.cos - v * place.sin, y: place.y + y, z: -(place.v + u * place.sin + v * place.cos), range, strength });
  }

  /** How strongly the lights reach each corner, from 0 to 1. */
  private glow({ position, normal }: Buffer): number[] {
    return Array.from({ length: position.length / 3 }, (_, i) => {
      const [x, y, z] = [position[i * 3]!, position[i * 3 + 1]!, position[i * 3 + 2]!];
      const [nx, ny, nz] = [normal[i * 3]!, normal[i * 3 + 1]!, normal[i * 3 + 2]!];
      let sum = 0;
      for (const light of this.lights) {
        const [dx, dy, dz] = [light.x - x, light.y - y, light.z - z];
        const squared = dx * dx + dy * dy + dz * dz;
        if (squared > light.range * light.range) continue;
        const distance = Math.sqrt(squared) || 1e-3;
        const facing = (nx * dx + ny * dy + nz * dz) / distance;
        sum += light.strength * (1 - distance / light.range) ** 2 * Math.max(0, 0.25 + 0.75 * facing);
      }
      return Math.min(1, sum);
    });
  }

  /** Draw a part in its own frame, turned by angleDeg and moved to (u, v, y). */
  within(u: number, v: number, y: number, angleDeg: number, draw: () => void): void {
    const outer = this.place;
    const angle = THREE.MathUtils.degToRad(angleDeg);
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    this.place = {
      u: outer.u + u * outer.cos - v * outer.sin,
      v: outer.v + u * outer.sin + v * outer.cos,
      y: outer.y + y,
      cos: outer.cos * cos - outer.sin * sin,
      sin: outer.sin * cos + outer.cos * sin,
    };
    draw();
    this.place = outer;
  }

  private buffer(surface: Surface): Buffer {
    const layer = layerOf(surface);
    let buffer = this.buffers.get(layer);
    if (!buffer) this.buffers.set(layer, (buffer = { position: [], normal: [], color: [], facade: [] }));
    return buffer;
  }

  private rgb(color: string): THREE.Color {
    let value = this.colors.get(color);
    if (!value) this.colors.set(color, (value = new THREE.Color(color)));
    return value;
  }

  /** Add one corner. n is its normal as (u, v, y). */
  private corner(buffer: Buffer, [u, v, y]: Vec, [nu, nv, ny]: Vec, { r, g, b }: THREE.Color, facade: Facade): void {
    const { place } = this;
    buffer.position.push(place.u + u * place.cos - v * place.sin, place.y + y, -(place.v + u * place.sin + v * place.cos));
    buffer.normal.push(nu * place.cos - nv * place.sin, ny, -(nu * place.sin + nv * place.cos));
    buffer.color.push(r, g, b);
    buffer.facade.push(...facade);
  }

  /** Corners run counter-clockwise when seen from outside. Without facades, the pattern follows the surface. */
  private emit(surface: Surface, color: string, points: readonly Vec[], normals?: readonly Vec[], facades?: readonly Facade[]): void {
    const [a, b, c] = points as [Vec, Vec, Vec];
    const [e, f] = [[b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]] as [Vec, Vec];
    const normal: Vec = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
    const size = Math.hypot(...normal);
    if (size < 1e-5) return;
    const n: Vec = [normal[0] / size, normal[1] / size, normal[2] / size];
    const level = Math.hypot(n[0], n[1]);
    const buffer = this.buffer(surface);
    const tint = this.rgb(color);
    points.forEach((point, i) => {
      let facade = facades?.[i];
      if (!facade) {
        // Along the wall, and up it; on level ground simply the plan.
        const [s, t] = level > 0.04
          ? [(-n[1] * point[0] + n[0] * point[1]) / level, n[2] > -0.2 && n[2] < 0.2 ? point[2] : point[2] / Math.max(level, 0.2)]
          : [point[0], point[1]];
        facade = surface in SOLIDS ? [s, t, SOLIDS[surface as Solid], Math.abs(n[2])] : [s + 5000, t + 5000, surface === 'glass' ? -10000 : 10000, 10000];
      }
      this.corner(buffer, point, normals?.[i] ?? n, tint, facade);
    });
  }

  /** Flat triangle. Corners run counter-clockwise when seen from outside. */
  tri(surface: Surface, color: string, a: Vec, b: Vec, c: Vec): void {
    this.emit(surface, color, [a, b, c]);
  }

  quad(surface: Surface, color: string, a: Vec, b: Vec, c: Vec, d: Vec): void {
    this.emit(surface, color, [a, b, c]);
    this.emit(surface, color, [a, c, d]);
  }

  /** Pane of glass with its own frame. Corners start at the bottom left. */
  glass(surface: 'glass' | 'litGlass', color: string, a: Vec, b: Vec, c: Vec, d: Vec): void {
    const width = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const height = Math.hypot(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
    const [w, h] = [surface === 'glass' ? -width : width, height];
    this.emit(surface, color, [a, b, c], undefined, [[0, 0, w, h], [width, 0, w, h], [width, height, w, h]]);
    this.emit(surface, color, [a, c, d], undefined, [[0, 0, w, h], [width, height, w, h], [0, height, w, h]]);
  }

  /** One half of a feather leaf, seen from both sides: a and b on the midrib at t0 and t1, c and d on the edge. */
  frond(color: string, a: Vec, b: Vec, c: Vec, d: Vec, t0: number, t1: number): void {
    const kind = SOLIDS.frond;
    const [fa, fb, fc, fd]: Facade[] = [[t0, 0, kind, 1], [t1, 0, kind, 1], [t1, 1, kind, 1], [t0, 1, kind, 1]];
    for (const [corners, facades] of [[[a, b, c], [fa, fb, fc]], [[a, c, d], [fa, fc, fd]], [[c, b, a], [fc, fb, fa]], [[d, c, a], [fd, fc, fa]]] as Array<[Vec[], Facade[]]>) this.emit('frond', color, corners, undefined, facades);
  }

  /** Level cap over a ring. */
  cap(surface: Surface, color: string, ring: readonly Point[], y: number, up = true): void {
    const flat = ring.map(([u, v]) => new THREE.Vector2(u, v));
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(flat, []) as Array<[number, number, number]>) {
      const [a, b, c] = [ring[i]!, ring[j]!, ring[k]!];
      const ccw = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0;
      const [second, third] = ccw === up ? [b, c] : [c, b];
      this.tri(surface, color, [...a, y], [...second, y], [...third, y]);
    }
  }

  /** Walls between two rings with the same number of corners; a smaller top ring tapers them. */
  loft(surface: Surface, color: string, low: readonly Point[], y0: number, high: readonly Point[], y1: number): void {
    low.forEach((a, i) => {
      const next = (i + 1) % low.length;
      this.quad(surface, color, [...a, y0], [...low[next]!, y0], [...high[next]!, y1], [...high[i]!, y1]);
    });
  }

  /** Upright block over a counter-clockwise ring. */
  block(ring: readonly Point[], y0: number, y1: number, wall: string, top = wall, surface: Surface = 'wall'): void {
    this.loft(surface, wall, ring, y0, ring, y1);
    this.cap(top === wall ? surface : 'deck', top, ring, y1);
    if (y0 > 0.5) this.cap(surface, wall, ring, y0, false);
  }

  box(u: number, v: number, y0: number, du: number, dv: number, dy: number, color: string, surface: Surface = 'wall'): void {
    const ring = rect(u - du / 2, u + du / 2, v - dv / 2, v + dv / 2);
    this.loft(surface, color, ring, y0, ring, y0 + dy);
    this.cap(surface, color, ring, y0 + dy);
    this.cap(surface, color, ring, y0, false);
  }

  /** Block with foundations and a parapet around its flat roof. */
  building(ring: readonly Point[], height: number, wall: string, roof: string, parapet = 1, surface: Surface = 'wall'): void {
    this.loft(surface, wall, ring, -FOUNDATION_M, ring, height);
    const inner = insetRing(ring, 0.4);
    this.cap('deck', roof, inner, height - parapet);
    this.loft('wall', wall, [...inner].reverse(), height - parapet, [...inner].reverse(), height);
    ring.forEach((a, i) => {
      const next = (i + 1) % ring.length;
      this.quad('wall', wall, [...a, height], [...ring[next]!, height], [...inner[next]!, height], [...inner[i]!, height]);
    });
  }

  /** Coloured strip that stands slightly proud of the walls. */
  band(ring: readonly Point[], y0: number, y1: number, color: string, out = 0.15): void {
    const outer = insetRing(ring, -out);
    this.loft('wall', color, outer, y0, outer, y1);
    ring.forEach((a, i) => {
      const next = (i + 1) % ring.length;
      this.quad('wall', color, [...outer[i]!, y1], [...outer[next]!, y1], [...ring[next]!, y1], [...a, y1]);
      this.quad('wall', color, [...a, y0], [...ring[next]!, y0], [...outer[next]!, y0], [...outer[i]!, y0]);
    });
  }

  /** Rows of windows on every wall of a ring. Some of them light up at night. */
  windows(ring: readonly Point[], grid: WindowGrid): void {
    const floor = (grid.to - grid.from) / grid.floors;
    const paneH = floor * (grid.height ?? 0.5);
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]!;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < (grid.minWall ?? grid.bay)) return;
      const along: Point = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
      const out: Point = [along[1], -along[0]];
      if (grid.wall && !grid.wall(a, b, out)) return;
      const bays = Math.max(1, Math.floor((length - 0.6) / grid.bay));
      const step = length / bays;
      const half = Math.min(step * (grid.width ?? 0.6), step - 0.2) / 2;
      const at = (s: number, y: number): Vec => [a[0] + along[0] * s + out[0] * PANE_OFFSET_M, a[1] + along[1] * s + out[1] * PANE_OFFSET_M, y];
      for (let f = 0; f < grid.floors; f += 1) {
        const y0 = grid.from + f * floor + (floor - paneH) * 0.55;
        for (let n = 0; n < bays; n += 1) {
          const s = (n + 0.5) * step;
          const lit = hash(a[0] + n * 3.7, a[1] + f * 9.1) > 0.45;
          this.glass(lit ? 'litGlass' : 'glass', GLASS, at(s - half, y0), at(s + half, y0), at(s + half, y0 + paneH), at(s - half, y0 + paneH));
          if (grid.sill && this.detailed) {
            const out3 = (x: number, y: number, o: number): Vec => [a[0] + along[0] * x + out[0] * o, a[1] + along[1] * x + out[1] * o, y];
            for (const [low, high, o] of [[y0 - 0.16, y0, 0.24], [y0 + paneH, y0 + paneH + 0.14, 0.3]] as const) {
              const [l, r] = [s - half - 0.1, s + half + 0.1];
              this.quad('wall', grid.sill, out3(l, low, o), out3(r, low, o), out3(r, high, o), out3(l, high, o));
              this.quad('wall', grid.sill, out3(l, high, o), out3(r, high, o), out3(r, high, 0), out3(l, high, 0));
              this.quad('wall', grid.sill, out3(l, low, 0), out3(r, low, 0), out3(r, low, o), out3(l, low, o));
            }
          }
        }
      }
    });
  }

  /** Shallow piers that break up long blank walls. */
  pilasters(ring: readonly Point[], y0: number, y1: number, spacing: number, color: string): void {
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]!;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const count = Math.floor(length / spacing);
      if (count < 2) return;
      const [du, dv] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
      for (let n = 0; n <= count; n += 1) {
        const s = THREE.MathUtils.clamp((n / count) * length, 0.4, length - 0.4);
        const at = (along: number, out: number): Point => [a[0] + du * along + dv * out, a[1] + dv * along - du * out];
        this.block([at(s - 0.4, -0.1), at(s - 0.4, 0.4), at(s + 0.4, 0.4), at(s + 0.4, -0.1)], y0, y1, color);
      }
    });
  }

  /** Upright pane facing (nu, nv), with an optional round head. */
  pane(u: number, v: number, y0: number, width: number, height: number, n: Point, arched = false, surface: Surface = 'litGlass', color = GLASS): void {
    const along: Point = [-n[1], n[0]];
    const at = (s: number, y: number): Vec => [u + along[0] * s + n[0] * PANE_OFFSET_M, v + along[1] * s + n[1] * PANE_OFFSET_M, y];
    const half = width / 2;
    const spring = arched ? y0 + height - half : y0 + height;
    if (!arched) {
      if (surface === 'glass' || surface === 'litGlass') this.glass(surface, color, at(-half, y0), at(half, y0), at(half, spring), at(-half, spring));
      else this.quad(surface, color, at(-half, y0), at(half, y0), at(half, spring), at(-half, spring));
      return;
    }
    // The whole arch is one pane, so its bars run through the round head too.
    const outline: Point[] = [[-half, y0], [half, y0]];
    for (let i = 0; i <= 12; i += 1) outline.push([Math.cos((i / 12) * Math.PI) * half, spring + Math.sin((i / 12) * Math.PI) * half]);
    const facade = ([s, y]: Point): Facade | undefined =>
      surface === 'glass' || surface === 'litGlass' ? [s + half, y - y0, surface === 'glass' ? -width : width, height] : undefined;
    for (let i = 1; i < outline.length - 1; i += 1) {
      const corners = [outline[0]!, outline[i]!, outline[i + 1]!];
      const facades = corners.map(facade);
      this.emit(surface, color, corners.map(([s, y]) => at(s, y)), undefined, facades[0] ? (facades as Facade[]) : undefined);
    }
  }

  /** Flat round plate facing n. A part of 0.5 draws only the upper half. */
  disc(u: number, v: number, y: number, radius: number, n: Point, color: string, surface: Surface = 'wall', part = 1, steps = 28): void {
    const at = (angle: number): Vec => [u - n[1] * Math.cos(angle) * radius, v + n[0] * Math.cos(angle) * radius, y + Math.sin(angle) * radius];
    for (let i = 0; i < steps; i += 1) this.tri(surface, color, [u, v, y], at((i / steps) * Math.PI * 2 * part), at(((i + 1) / steps) * Math.PI * 2 * part));
  }

  /** Raised capitals on a wall that faces n, centred on (u, v) with their feet at y. */
  sign(text: string, u: number, v: number, y: number, height: number, n: Point, color: string, surface: Surface = 'wall'): void {
    const scale = height / 6;
    const along: Point = [-n[1], n[0]];
    const at = (s: number, h: number): Vec => [u + along[0] * s * scale + n[0] * 0.08, v + along[1] * s * scale + n[1] * 0.08, y + h * scale];
    const start = -(text.length * 5.6 - 1.6) / 2;
    [...text].forEach((letter, i) => {
      for (const [x0, y0, x1, y1] of LETTERS[letter] ?? []) {
        const length = Math.hypot(x1 - x0, y1 - y0);
        const [dx, dy] = [((x1 - x0) / length) * 0.42, ((y1 - y0) / length) * 0.42];
        const [a, b] = [start + i * 5.6 + x0 - dx, start + i * 5.6 + x1 + dx];
        const [c, d] = [y0 - dy, y1 + dy];
        this.quad(surface, color, at(a + dy, c - dx), at(b + dy, d - dx), at(b - dy, d + dx), at(a - dy, c + dx));
      }
    });
  }

  /** Pitched roof with its ridge along u. The gable ends are closed in the wall colour. */
  gable(u0: number, u1: number, v0: number, v1: number, eaves: number, ridge: number, roof: string, wall: string, overhang = 0.5): void {
    const mid = (v0 + v1) / 2;
    const drop = (ridge - eaves) / ((v1 - v0) / 2) * overhang;
    const [a, b] = [u0 - overhang, u1 + overhang];
    const low = eaves - drop;
    this.quad('sheet', roof, [a, v0 - overhang, low], [b, v0 - overhang, low], [b, mid, ridge], [a, mid, ridge]);
    this.quad('sheet', roof, [b, v1 + overhang, low], [a, v1 + overhang, low], [a, mid, ridge], [b, mid, ridge]);
    this.quad('wall', wall, [b, v0 - overhang, low], [a, v0 - overhang, low], [a, mid, ridge - 0.05], [b, mid, ridge - 0.05]);
    this.quad('wall', wall, [a, v1 + overhang, low], [b, v1 + overhang, low], [b, mid, ridge - 0.05], [a, mid, ridge - 0.05]);
    this.tri('wall', wall, [u0, v1, eaves], [u0, v0, eaves], [u0, mid, ridge]);
    this.tri('wall', wall, [u1, v0, eaves], [u1, v1, eaves], [u1, mid, ridge]);
  }

  /** Curved roof whose crown runs along u, with closed ends. */
  vault(u0: number, u1: number, v0: number, v1: number, eaves: number, crown: number, roof: string, wall: string, steps = 14): void {
    const profile = Array.from({ length: steps + 1 }, (_, i): Point => {
      const t = i / steps;
      return [v0 + (v1 - v0) * t, eaves + (crown - eaves) * (1 - (2 * t - 1) ** 2)];
    });
    for (let i = 0; i < steps; i += 1) {
      const [p, q] = [profile[i]!, profile[i + 1]!];
      this.quad('sheet', roof, [u0, ...p], [u1, ...p], [u1, ...q], [u0, ...q]);
      this.quad('wall', wall, [u1, p[0], eaves], [u1, q[0], eaves], [u1, ...q], [u1, ...p]);
      this.quad('wall', wall, [u0, q[0], eaves], [u0, p[0], eaves], [u0, ...p], [u0, ...q]);
    }
  }

  /** Dome or bulb: a profile of [radius, y] turned around a vertical axis. Many sides make it look round, few keep it faceted. */
  turned(surface: Surface, color: string, profile: ReadonlyArray<readonly [radius: number, y: number]>, sides: number, u = 0, v = 0, turn = 0): void {
    const steps = this.detailed || sides < 20 ? sides : Math.ceil(sides / 2);
    for (let i = 0; i < profile.length - 1; i += 1) {
      const [r0, y0] = profile[i]!;
      const [r1, y1] = profile[i + 1]!;
      if (steps < 12) {
        this.loft(surface, color, circle(r0, steps, u, v, turn), y0, circle(r1, steps, u, v, turn), y1);
        continue;
      }
      const length = Math.hypot(r1 - r0, y1 - y0) || 1;
      const [out, up] = [(y1 - y0) / length, (r0 - r1) / length];
      const radius = Math.max(r0, r1);
      const solid = surface in SOLIDS;
      const at = (n: number, r: number, y: number): [Vec, Vec, Facade] => {
        const angle = turn + (n / steps) * Math.PI * 2;
        const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
        const along = angle * radius;
        // On a nearly level ring the pattern follows the plan instead of the rim.
        const [s, t] = Math.abs(up) > 0.8 ? [cos * r, sin * r] : [along, y];
        return [[u + cos * r, v + sin * r, y], [cos * out, sin * out, up], solid ? [s, t, SOLIDS[surface as Solid], Math.abs(up)] : [s + 5000, t + 5000, surface === 'glass' ? -10000 : 10000, 10000]];
      };
      for (let n = 0; n < steps; n += 1) {
        const [a, b, c, d] = [at(n, r0, y0), at(n + 1, r0, y0), at(n + 1, r1, y1), at(n, r1, y1)];
        for (const corners of [[a, b, c], [a, c, d]]) this.emit(surface, color, corners.map((k) => k[0]), corners.map((k) => k[1]), corners.map((k) => k[2]));
      }
    }
  }

  /** Round bar from a to b. */
  bar(surface: Surface, color: string, a: Vec, b: Vec, r0: number, r1 = r0, sides = 8): void {
    const axis = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    const side = new THREE.Vector3(...(Math.abs(axis.z) > 0.9 ? [1, 0, 0] : [0, 0, 1]) as Vec).cross(axis).normalize();
    const other = axis.clone().cross(side);
    const at = (n: number, end: Vec, r: number): [Vec, Vec] => {
      const angle = (n / sides) * Math.PI * 2;
      const out = side.clone().multiplyScalar(Math.cos(angle)).addScaledVector(other, Math.sin(angle));
      return [[end[0] + out.x * r, end[1] + out.y * r, end[2] + out.z * r], [out.x, out.y, out.z]];
    };
    for (let n = 0; n < sides; n += 1) {
      const [p, q, r, s] = [at(n, a, r0), at(n + 1, a, r0), at(n + 1, b, r1), at(n, b, r1)];
      for (const corners of [[p, q, r], [p, r, s]]) this.emit(surface, color, corners.map((k) => k[0]), corners.map((k) => k[1]));
    }
  }

  /** Push an outline drawn in the (along u, up) plane sideways, from v0 to v1. Corners run counter-clockwise seen from -v. */
  extrude(surface: Surface, color: string, outline: readonly Point[], v0: number, v1: number): void {
    outline.forEach((a, i) => {
      const b = outline[(i + 1) % outline.length]!;
      this.quad(surface, color, [a[0], v0, a[1]], [a[0], v1, a[1]], [b[0], v1, b[1]], [b[0], v0, b[1]]);
    });
    const flat = outline.map(([u, y]) => new THREE.Vector2(u, y));
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(flat, []) as Array<[number, number, number]>) {
      const [a, b, c] = [outline[i]!, outline[j]!, outline[k]!];
      const ccw = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0;
      const [q, r] = ccw ? [b, c] : [c, b];
      this.tri(surface, color, [a[0], v0, a[1]], [q[0], v0, q[1]], [r[0], v0, r[1]]);
      this.tri(surface, color, [a[0], v1, a[1]], [r[0], v1, r[1]], [q[0], v1, q[1]]);
    }
  }

  /** Thin floor over a ring that follows the ground, with a kerb-high edge. */
  slab(surface: Surface, color: string, ring: readonly Point[], height = 0.12, edge = '#b9b6ad'): void {
    const top = Math.max(...ring.map(([u, v]) => this.ground(u, v))) + height;
    this.loft('concrete', edge, ring, top - 1.6, ring, top);
    this.cap(surface, color, ring, top);
  }

  /** Thin floor that follows the ground, such as a lawn or a car park. */
  drape(surface: Surface, color: string, ring: readonly Point[], lift = 0.14, step = 6): void {
    const us = ring.map((p) => p[0]);
    const vs = ring.map((p) => p[1]);
    const cell = this.detailed ? step : step * 2;
    for (let u = Math.min(...us); u < Math.max(...us); u += cell) {
      for (let v = Math.min(...vs); v < Math.max(...vs); v += cell) {
        const piece = clipRing(ring, { u0: u, u1: u + cell, v0: v, v1: v + cell });
        if (piece.length < 3) continue;
        const at = (p: Point): Vec => [p[0], p[1], this.ground(p[0], p[1]) + lift];
        for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(piece.map((p) => new THREE.Vector2(p[0], p[1])), []) as Array<[number, number, number]>) {
          const [a, b, c] = [piece[i]!, piece[j]!, piece[k]!];
          const ccw = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0;
          this.tri(surface, color, at(a), at(ccw ? b : c), at(ccw ? c : b));
        }
      }
    }
  }

  /** Low kerb or wall along a line that follows the ground. */
  kerb(line: readonly Point[], width: number, height: number, color: string, surface: Surface = 'concrete', closed = false): void {
    const last = closed ? line.length : line.length - 1;
    for (let i = 0; i < last; i += 1) {
      const [a, b] = [line[i]!, line[(i + 1) % line.length]!];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 0.01) continue;
      const side: Point = [(-(b[1] - a[1]) / length) * (width / 2), ((b[0] - a[0]) / length) * (width / 2)];
      const pieces = Math.max(1, Math.round(length / 8));
      const at = (t: number, s: number, y: number): Vec => {
        const [u, v] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        return [u + side[0] * s, v + side[1] * s, this.ground(u, v) + y];
      };
      for (let n = 0; n < pieces; n += 1) {
        const [t0, t1] = [n / pieces, (n + 1) / pieces];
        this.quad(surface, color, at(t0, 1, height), at(t0, -1, height), at(t1, -1, height), at(t1, 1, height));
        this.quad(surface, color, at(t0, -1, -0.5), at(t1, -1, -0.5), at(t1, -1, height), at(t0, -1, height));
        this.quad(surface, color, at(t1, 1, -0.5), at(t0, 1, -0.5), at(t0, 1, height), at(t1, 1, height));
        if (n === 0) this.quad(surface, color, at(0, 1, -0.5), at(0, -1, -0.5), at(0, -1, height), at(0, 1, height));
        if (n === pieces - 1) this.quad(surface, color, at(1, -1, -0.5), at(1, 1, -0.5), at(1, 1, height), at(1, -1, height));
      }
    }
  }

  /** Posts and one rail along a ring. */
  railing(ring: readonly Point[], y: number, height: number, color: string): void {
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]!;
      this.box(a[0], a[1], y, 0.09, 0.09, height, color);
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const side: Point = [(-(b[1] - a[1]) / length) * 0.04, ((b[0] - a[0]) / length) * 0.04];
      for (const top of [height, height * 0.5]) {
        this.block([[a[0] - side[0], a[1] - side[1]], [a[0] + side[0], a[1] + side[1]], [b[0] + side[0], b[1] + side[1]], [b[0] - side[0], b[1] - side[1]]].reverse() as Point[], y + top - 0.08, y + top, color);
      }
    });
  }

  /** Add a smooth-shaded mesh that already has positions (in u, y, -v), normals and colors. With plan, the pattern lies flat on the ground. */
  mesh(surface: Surface, geometry: THREE.BufferGeometry, plan = false): void {
    const [position, normal, color] = (['position', 'normal', 'color'] as const).map((name) => geometry.getAttribute(name)) as [THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute];
    const buffer = this.buffer(surface);
    const kind = surface in SOLIDS ? SOLIDS[surface as Solid] : 10000;
    const count = geometry.index?.count ?? position.count;
    const tint = new THREE.Color();
    for (let n = 0; n < count; n += 1) {
      const i = geometry.index ? geometry.index.getX(n) : n;
      const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
      tint.setRGB(color.getX(i), color.getY(i), color.getZ(i));
      this.corner(buffer, [x, -z, y], [normal.getX(i), -normal.getZ(i), normal.getY(i)], tint, [plan ? x : x - z, plan ? -z : y, kind, Math.abs(normal.getY(i))]);
    }
  }

  build(): Map<Layer, THREE.BufferGeometry> {
    const out = new Map<Layer, THREE.BufferGeometry>();
    for (const [layer, buffer] of this.buffers) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(buffer.position, 3));
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(buffer.normal, 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(buffer.color, 3));
      geometry.setAttribute('facade', new THREE.Float32BufferAttribute(buffer.facade, 4));
      geometry.setAttribute('glow', new THREE.Float32BufferAttribute(this.glow(buffer), 1));
      out.set(layer, geometry);
    }
    return out;
  }
}

/** Move every wall of a counter-clockwise ring inwards by d metres (outwards when d is negative). */
export function insetRing(ring: readonly Point[], d: number): Point[] {
  const count = ring.length;
  return ring.map((p, i): Point => {
    const before = ring[(i + count - 1) % count]!;
    const after = ring[(i + 1) % count]!;
    const normal = (a: Point, b: Point): Point => {
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
    };
    const [m, n] = [normal(before, p), normal(p, after)];
    // Limit the mitre so sharp corners do not shoot out.
    const scale = d / Math.max(0.35, 1 + m[0] * n[0] + m[1] * n[1]);
    return [p[0] + (m[0] + n[0]) * scale, p[1] + (m[1] + n[1]) * scale];
  });
}
