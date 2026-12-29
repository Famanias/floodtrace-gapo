import * as THREE from 'three';

/**
 * Shape kit for landmark models. A model is drawn in its own frame, in metres:
 * u runs along the building's long axis, v to the left of it, and y up from the ground.
 */
export type Surface = 'wall' | 'stone' | 'roof' | 'glass' | 'litGlass' | 'lamp';
export type Point = [u: number, v: number];
type Vec = [u: number, v: number, y: number];

export const SURFACES: readonly Surface[] = ['wall', 'stone', 'roof', 'glass', 'litGlass', 'lamp'];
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

/** Block capitals as strokes on a grid 4 wide and 6 high. Only the letters that signs use. */
const LETTERS: Record<string, ReadonlyArray<readonly [number, number, number, number]>> = {
  A: [[0, 0, 2, 6], [2, 6, 4, 0], [0.8, 2.2, 3.2, 2.2]],
  B: [[0, 0, 0, 6], [0, 6, 3, 6], [3, 6, 3.6, 4.6], [3.6, 4.6, 3, 3.2], [0, 3.2, 3, 3.2], [3, 3.2, 4, 1.6], [4, 1.6, 3, 0], [3, 0, 0, 0]],
  C: [[4, 5, 3, 6], [3, 6, 1, 6], [1, 6, 0, 5], [0, 5, 0, 1], [0, 1, 1, 0], [1, 0, 3, 0], [3, 0, 4, 1]],
  G: [[4, 5, 3, 6], [3, 6, 1, 6], [1, 6, 0, 5], [0, 5, 0, 1], [0, 1, 1, 0], [1, 0, 3, 0], [3, 0, 4, 1], [4, 1, 4, 2.8], [4, 2.8, 2.2, 2.8]],
  H: [[0, 0, 0, 6], [4, 0, 4, 6], [0, 3, 4, 3]],
  I: [[2, 0, 2, 6]],
  L: [[0, 6, 0, 0], [0, 0, 3.6, 0]],
  N: [[0, 0, 0, 6], [0, 6, 4, 0], [4, 0, 4, 6]],
  O: [[1, 0, 3, 0], [3, 0, 4, 1], [4, 1, 4, 5], [4, 5, 3, 6], [3, 6, 1, 6], [1, 6, 0, 5], [0, 5, 0, 1], [0, 1, 1, 0]],
  P: [[0, 0, 0, 6], [0, 6, 3, 6], [3, 6, 4, 5], [4, 5, 4, 3.8], [4, 3.8, 3, 2.8], [3, 2.8, 0, 2.8]],
  R: [[0, 0, 0, 6], [0, 6, 3, 6], [3, 6, 4, 5], [4, 5, 4, 3.8], [4, 3.8, 3, 2.8], [3, 2.8, 0, 2.8], [2, 2.8, 4, 0]],
  T: [[2, 0, 2, 6], [0, 6, 4, 6]],
  Y: [[0, 6, 2, 3], [4, 6, 2, 3], [2, 3, 2, 0]],
};

/** Repeatable 0..1 noise, so windows are lit the same way on every load. */
export function hash(a: number, b = 0): number {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

interface Buffer { position: number[]; normal: number[]; color: number[] }

export class ModelBuilder {
  private readonly buffers = new Map<Surface, Buffer>();
  private readonly colors = new Map<string, THREE.Color>();

  private buffer(surface: Surface): Buffer {
    let buffer = this.buffers.get(surface);
    if (!buffer) this.buffers.set(surface, (buffer = { position: [], normal: [], color: [] }));
    return buffer;
  }

  private rgb(color: string): THREE.Color {
    let value = this.colors.get(color);
    if (!value) this.colors.set(color, (value = new THREE.Color(color)));
    return value;
  }

  /** Flat triangle. Corners run counter-clockwise when seen from outside. */
  tri(surface: Surface, color: string, a: Vec, b: Vec, c: Vec): void {
    const p = [a, b, c].map(([u, v, y]) => new THREE.Vector3(u, y, -v));
    const normal = new THREE.Vector3().subVectors(p[1]!, p[0]!).cross(new THREE.Vector3().subVectors(p[2]!, p[0]!));
    if (normal.lengthSq() < 1e-10) return;
    normal.normalize();
    const { r, g, b: blue } = this.rgb(color);
    const buffer = this.buffer(surface);
    for (const q of p) {
      buffer.position.push(q.x, q.y, q.z);
      buffer.normal.push(normal.x, normal.y, normal.z);
      buffer.color.push(r, g, blue);
    }
  }

  quad(surface: Surface, color: string, a: Vec, b: Vec, c: Vec, d: Vec): void {
    this.tri(surface, color, a, b, c);
    this.tri(surface, color, a, c, d);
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
    this.cap(top === wall ? surface : 'roof', top, ring, y1);
    if (y0 > 0.5) this.cap(surface, wall, ring, y0, false);
  }

  box(u: number, v: number, y0: number, du: number, dv: number, dy: number, color: string, surface: Surface = 'wall'): void {
    const ring = rect(u - du / 2, u + du / 2, v - dv / 2, v + dv / 2);
    this.loft(surface, color, ring, y0, ring, y0 + dy);
    this.cap(surface, color, ring, y0 + dy);
    this.cap(surface, color, ring, y0, false);
  }

  /** Block with foundations and a parapet around its flat roof. */
  building(ring: readonly Point[], height: number, wall: string, roof: string, parapet = 1): void {
    this.loft('wall', wall, ring, -FOUNDATION_M, ring, height);
    const inner = insetRing(ring, 0.4);
    this.cap('roof', roof, inner, height - parapet);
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
          this.quad(lit ? 'litGlass' : 'glass', GLASS, at(s - half, y0), at(s + half, y0), at(s + half, y0 + paneH), at(s - half, y0 + paneH));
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
    this.quad(surface, color, at(-half, y0), at(half, y0), at(half, spring), at(-half, spring));
    if (!arched) return;
    for (let i = 0; i < 10; i += 1) {
      const [p, q] = [(i / 10) * Math.PI, ((i + 1) / 10) * Math.PI];
      this.tri(surface, color, at(0, spring), at(Math.cos(p) * half, spring + Math.sin(p) * half), at(Math.cos(q) * half, spring + Math.sin(q) * half));
    }
  }

  /** Flat round plate facing n. A part of 0.5 draws only the upper half. */
  disc(u: number, v: number, y: number, radius: number, n: Point, color: string, surface: Surface = 'wall', part = 1): void {
    const at = (angle: number): Vec => [u - n[1] * Math.cos(angle) * radius, v + n[0] * Math.cos(angle) * radius, y + Math.sin(angle) * radius];
    const steps = 28;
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
    this.quad('roof', roof, [a, v0 - overhang, low], [b, v0 - overhang, low], [b, mid, ridge], [a, mid, ridge]);
    this.quad('roof', roof, [b, v1 + overhang, low], [a, v1 + overhang, low], [a, mid, ridge], [b, mid, ridge]);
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
      this.quad('roof', roof, [u0, ...p], [u1, ...p], [u1, ...q], [u0, ...q]);
      this.quad('wall', wall, [u1, p[0], eaves], [u1, q[0], eaves], [u1, ...q], [u1, ...p]);
      this.quad('wall', wall, [u0, q[0], eaves], [u0, p[0], eaves], [u0, ...p], [u0, ...q]);
    }
  }

  /** Dome or bulb: a profile of [radius, y] turned around a vertical axis. */
  turned(surface: Surface, color: string, profile: ReadonlyArray<[radius: number, y: number]>, sides: number, u = 0, v = 0, turn = 0): void {
    for (let i = 0; i < profile.length - 1; i += 1) {
      const [r0, y0] = profile[i]!;
      const [r1, y1] = profile[i + 1]!;
      this.loft(surface, color, circle(r0, sides, u, v, turn), y0, circle(r1, sides, u, v, turn), y1);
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

  /** Add a smooth-shaded mesh that already has positions (in u, y, -v), normals and colours. */
  mesh(surface: Surface, geometry: THREE.BufferGeometry): void {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    const buffer = this.buffer(surface);
    for (const name of ['position', 'normal', 'color'] as const) {
      const attribute = flat.getAttribute(name);
      for (let i = 0; i < attribute.count; i += 1) buffer[name].push(attribute.getX(i), attribute.getY(i), attribute.getZ(i));
    }
  }

  build(): Map<Surface, THREE.BufferGeometry> {
    const out = new Map<Surface, THREE.BufferGeometry>();
    for (const [surface, buffer] of this.buffers) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(buffer.position, 3));
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(buffer.normal, 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(buffer.color, 3));
      out.set(surface, geometry);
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
