/** Collects generated faces into one mesh, plus the plan geometry that every part of a building uses. */
import { BufferAttribute, BufferGeometry, ShapeUtils, Vector2 } from 'three';

/**
 * What a face is made of. The shader reads this number from info.x.
 * Walls store 128 + their door bay instead, see wallMaterial.
 */
export const SURFACE = {
  wall: 0,
  /** Roof sheets. uv in meters along the eave and down the slope. info.w is the roof finish. */
  metalRoof: 1,
  /** Bare concrete, such as decks, slabs, steps and posts. */
  concrete: 2,
  /** Painted plaster in the given color. */
  plain: 3,
  /** Painted wood or metal: window casings, fascia boards, doors. Edges chip. */
  trim: 4,
  /** Bare or galvanized metal that rusts: gutters, pipes, tanks, machine housings. */
  metal: 5,
  /** Thin sheet with holes cut by the shader. info.w is a CUTOUT pattern, uv in meters. */
  cutout: 6,
  /** Shop sign. info.w is the number of the sign in the atlas, uv from 0 to 1 across it. */
  sign: 7,
  glass: 8,
  /** Hollow block or plastered fence wall. uv in meters. info.w: 0 plaster, 1 bare block, 2 stone. */
  masonry: 9,
  /** Boards. uv in meters, boards run along u. */
  wood: 10,
  /** Awnings, tarpaulins and laundry. uv in meters. info.w: 0 plain, 1 stripes along v. */
  cloth: 11,
  /** Potted plants and vines. */
  leaf: 12,
} as const;
export const CUTOUT = { bars: 0, grille: 1, mesh: 2, balusters: 3, leaves: 4 } as const;
/** Added to the door bay in info.x of a wall. */
export const WALL_FLAG = 128;
/** Texture coordinates are stored as 16-bit integers with this many steps per unit. */
export const UV_STEPS = 64;

export type GroundSampler = (x: number, z: number) => number;
export type Vec3 = readonly [number, number, number];
export type Vec2 = readonly [number, number];
export type Rgb = readonly [number, number, number];
export type Quad = readonly [Vec2, Vec2, Vec2, Vec2];

/** Collects faces into typed arrays that grow as needed. */
export class MeshWriter {
  vertices = 0;
  indices = 0;
  private position = new Float32Array(3 << 12);
  private normal = new Int8Array(4 << 12);
  private color = new Uint8Array(4 << 12);
  private uv = new Int16Array(2 << 12);
  private info = new Uint8Array(4 << 12);
  private index = new Uint32Array(3 << 12);
  private rgb: Rgb = [255, 255, 255];
  private surface: number = SURFACE.plain;
  private seed = 0;
  private storeys = 1;
  private style = 0;

  /** Set the material for the faces that follow. */
  material(surface: number, rgb: Rgb, seed = 0, storeys = 1, style = 0): void {
    this.surface = surface;
    this.rgb = rgb;
    this.seed = seed;
    this.storeys = storeys;
    this.style = style;
  }

  /** Set the material of a wall whose windows and doors the shader draws. See buildingOpenings.ts for the numbers. */
  wallMaterial(rgb: Rgb, seed: number, storeys: number, finish: number, style: number, wall: number, front: boolean, doorBay: number): void {
    this.material(WALL_FLAG + doorBay, rgb, seed, storeys + 32 * finish, style + 8 * (wall & 15) + (front ? 128 : 0));
  }

  /** Add a flat convex face. Its front is the side from which the points run counterclockwise. */
  face(points: readonly Vec3[], uvs: readonly Vec2[]): void {
    const [nx, ny, nz] = faceNormal(points);
    const first = this.vertices;
    this.reserve(points.length, (points.length - 2) * 3);
    points.forEach((p, i) => this.vertex(p, uvs[i] ?? [0, 0], nx, ny, nz));
    for (let i = 1; i < points.length - 1; i++) this.triangle(first, first + i, first + i + 1);
  }

  /** Add a level polygon that faces up. */
  level(outer: readonly Vec2[], holes: readonly (readonly Vec2[])[], y: number): void {
    const toVector = (ring: readonly Vec2[]) => ring.map(([x, z]) => new Vector2(x, z));
    const triangles = ShapeUtils.triangulateShape(toVector(outer), holes.map(toVector));
    const points = [...outer, ...holes.flat()];
    const [ox, oz] = points[0]!;
    const first = this.vertices;
    this.reserve(points.length, triangles.length * 3);
    for (const [x, z] of points) this.vertex([x, y, z], [x - ox, z - oz], 0, 1, 0);
    for (const [a, b, c] of triangles as [number, number, number][]) {
      const p = points[a]!;
      const q = points[b]!;
      const r = points[c]!;
      const up = (q[1] - p[1]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[1] - p[1]) > 0;
      this.triangle(first + a, first + (up ? b : c), first + (up ? c : b));
    }
  }

  build(): BufferGeometry {
    const geometry = new BufferGeometry();
    const n = this.vertices;
    geometry.setAttribute('position', new BufferAttribute(this.position.slice(0, n * 3), 3));
    geometry.setAttribute('normal', new BufferAttribute(this.normal.slice(0, n * 4), 4, true));
    geometry.setAttribute('color', new BufferAttribute(this.color.slice(0, n * 4), 4, true));
    geometry.setAttribute('uv', new BufferAttribute(this.uv.slice(0, n * 2), 2));
    geometry.setAttribute('info', new BufferAttribute(this.info.slice(0, n * 4), 4));
    geometry.setIndex(new BufferAttribute(n < 65536 ? Uint16Array.from(this.index.subarray(0, this.indices)) : this.index.slice(0, this.indices), 1));
    geometry.computeBoundingSphere();
    return geometry;
  }

  private vertex(p: Vec3, uv: Vec2, nx: number, ny: number, nz: number): void {
    const i = this.vertices++;
    this.position.set(p, i * 3);
    const n = i * 4;
    this.normal[n] = Math.round(nx * 127);
    this.normal[n + 1] = Math.round(ny * 127);
    this.normal[n + 2] = Math.round(nz * 127);
    this.color[n] = this.rgb[0];
    this.color[n + 1] = this.rgb[1];
    this.color[n + 2] = this.rgb[2];
    this.color[n + 3] = 255;
    this.uv[i * 2] = clampUv(uv[0]);
    this.uv[i * 2 + 1] = clampUv(uv[1]);
    this.info[n] = this.surface;
    this.info[n + 1] = this.seed;
    this.info[n + 2] = this.storeys;
    this.info[n + 3] = this.style;
  }

  private triangle(a: number, b: number, c: number): void {
    this.index[this.indices++] = a;
    this.index[this.indices++] = b;
    this.index[this.indices++] = c;
  }

  private reserve(vertices: number, indices: number): void {
    const wanted = this.vertices + vertices;
    if (wanted * 3 > this.position.length) {
      const size = Math.max(wanted, (this.position.length / 3) * 2);
      const grow = <T extends Float32Array | Int8Array | Uint8Array | Int16Array | Uint32Array>(from: T, to: T): T => {
        to.set(from);
        return to;
      };
      this.position = grow(this.position, new Float32Array(size * 3));
      this.normal = grow(this.normal, new Int8Array(size * 4));
      this.color = grow(this.color, new Uint8Array(size * 4));
      this.uv = grow(this.uv, new Int16Array(size * 2));
      this.info = grow(this.info, new Uint8Array(size * 4));
    }
    if (this.indices + indices > this.index.length) {
      const next = new Uint32Array(Math.max(this.indices + indices, this.index.length * 2));
      next.set(this.index);
      this.index = next;
    }
  }
}

function clampUv(value: number): number {
  return Math.max(-32768, Math.min(32767, Math.round(value * UV_STEPS)));
}

/** Measured from the first point, because coordinates far from the origin would lose precision. */
export function faceNormal(points: readonly Vec3[]): Vec3 {
  const o = points[0]!;
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const ax = a[0] - o[0], ay = a[1] - o[1], az = a[2] - o[2];
    const bx = b[0] - o[0], by = b[1] - o[1], bz = b[2] - o[2];
    nx += ay * bz - az * by;
    ny += az * bx - ax * bz;
    nz += ax * by - ay * bx;
  }
  const length = Math.hypot(nx, ny, nz);
  return length > 0 ? [nx / length, ny / length, nz / length] : [0, 1, 0];
}

// ---- Plan geometry. Rings run counterclockwise on a map with north up, which is clockwise in (x, z). ----

export const lerp2 = (a: Vec2, b: Vec2, t: number): Vec2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
export const distance = (a: Vec2, b: Vec2): number => Math.hypot(b[0] - a[0], b[1] - a[1]);
export const direction = (a: Vec2, b: Vec2): Vec2 => {
  const length = distance(a, b) || 1;
  return [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
};
export const move = (p: Vec2, d: Vec2, amount: number): Vec2 => [p[0] + d[0] * amount, p[1] + d[1] * amount];
/** Unit vector that points out of the ring from the edge a to b. */
export const outward = (a: Vec2, b: Vec2): Vec2 => {
  const [dx, dz] = direction(a, b);
  return [-dz, dx];
};
/** Positive where the ring turns left on a map, so negative at an inside corner. */
export const turn = (a: Vec2, b: Vec2, c: Vec2): number => (b[1] - a[1]) * (c[0] - b[0]) - (b[0] - a[0]) * (c[1] - b[1]);

export function ringArea(ring: readonly Vec2[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    sum += a[1] * b[0] - a[0] * b[1];
  }
  return sum / 2;
}

/** The four corners when the ring is a plain four-sided shape, or undefined. */
export function asQuad(ring: readonly Vec2[]): Quad | undefined {
  const corners = ring.filter((b, i) => {
    const a = ring[(i + ring.length - 1) % ring.length]!;
    const c = ring[(i + 1) % ring.length]!;
    // Skip points that bend the wall by less than about 8 degrees.
    return Math.abs(turn(a, b, c)) > 0.14 * distance(a, b) * distance(b, c);
  });
  if (corners.length !== 4) return undefined;
  for (let i = 0; i < 4; i++) {
    const a = corners[i]!, b = corners[(i + 1) % 4]!, c = corners[(i + 2) % 4]!;
    // Every corner must turn outward by at least about 45 degrees for the roof planes to look right.
    if (turn(a, b, c) < 0.7 * distance(a, b) * distance(b, c)) return undefined;
  }
  return corners as unknown as Quad;
}

/** Cut an L, T or U shape along its inside corners into four-sided pieces, or give up with undefined. */
export function splitIntoQuads(ring: readonly Vec2[], depth = 0): Quad[] | undefined {
  const quad = asQuad(ring);
  if (quad) return [quad];
  if (depth > 5 || ring.length > 16 || ring.length < 5) return undefined;
  const n = ring.length;
  let best: { length: number; first: Vec2[]; second: Vec2[] } | undefined;
  for (let i = 0; i < n; i++) {
    const a = ring[(i + n - 1) % n]!, b = ring[i]!, c = ring[(i + 1) % n]!;
    if (turn(a, b, c) > -0.14 * distance(a, b) * distance(b, c)) continue;
    // Extend either wall that meets at this inside corner until it reaches the far side.
    for (const d of [direction(a, b), direction(c, b)]) {
      let hit: { t: number; edge: number } | undefined;
      for (let k = 0; k < n; k++) {
        if (k === i || (k + 1) % n === i) continue;
        const p = ring[k]!, q = ring[(k + 1) % n]!;
        const ex = q[0] - p[0], ez = q[1] - p[1];
        const cross = d[0] * ez - d[1] * ex;
        if (Math.abs(cross) < 1e-9) continue;
        const t = ((p[0] - b[0]) * ez - (p[1] - b[1]) * ex) / cross;
        const s = ((p[0] - b[0]) * d[1] - (p[1] - b[1]) * d[0]) / cross;
        if (t > 0.05 && s >= -1e-6 && s <= 1 + 1e-6 && (!hit || t < hit.t)) hit = { t, edge: k };
      }
      if (!hit || (best && hit.t >= best.length)) continue;
      const end = move(b, d, hit.t);
      const first: Vec2[] = [];
      for (let k = i; ; k = (k + 1) % n) {
        first.push(ring[k]!);
        if (k === hit.edge) break;
      }
      const second: Vec2[] = [];
      for (let k = (hit.edge + 1) % n; ; k = (k + 1) % n) {
        second.push(ring[k]!);
        if (k === i) break;
      }
      const clean = (points: Vec2[]) => points.filter((p, k) => distance(p, points[(k + 1) % points.length]!) > 0.05);
      best = { length: hit.t, first: clean([...first, end]), second: clean([...second, end]) };
    }
  }
  if (!best) return undefined;
  const first = splitIntoQuads(best.first, depth + 1);
  const second = first && splitIntoQuads(best.second, depth + 1);
  return first && second ? [...first, ...second] : undefined;
}

/** Move every wall inward by the same amount. Undefined when the shape is too tight for it. */
export function inset(ring: readonly Vec2[], amount: number): Vec2[] | undefined {
  const result: Vec2[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[(i + ring.length - 1) % ring.length]!, b = ring[i]!, c = ring[(i + 1) % ring.length]!;
    if (distance(b, c) < amount * 3) return undefined;
    const n1 = outward(a, b), n2 = outward(b, c);
    const scale = 1 + n1[0] * n2[0] + n1[1] * n2[1];
    if (scale < 0.35) return undefined;
    result.push([b[0] - ((n1[0] + n2[0]) / scale) * amount, b[1] - ((n1[1] + n2[1]) / scale) * amount]);
  }
  return ringArea(result) > 0 ? result : undefined;
}

export function onRing(p: Vec2, ring: readonly Vec2[]): boolean {
  return ring.some((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    const length = distance(a, b);
    if (length < 1e-6) return false;
    const [dx, dz] = direction(a, b);
    const along = (p[0] - a[0]) * dx + (p[1] - a[1]) * dz;
    return along > -0.2 && along < length + 0.2 && Math.abs((p[0] - a[0]) * dz - (p[1] - a[1]) * dx) < 0.2;
  });
}


export function middle(ring: readonly Vec2[]): Vec2 {
  let x = 0;
  let z = 0;
  for (const p of ring) {
    x += p[0];
    z += p[1];
  }
  return [x / ring.length, z / ring.length];
}

export function insideRing(p: Vec2, ring: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** Turn the quad so that corners 0-1 and 2-3 are its long sides. The ridge runs between the short ones. */
export function alongRidge(q: Quad): Quad {
  return distance(q[0], q[1]) + distance(q[2], q[3]) >= distance(q[1], q[2]) + distance(q[3], q[0]) ? q : [q[1], q[2], q[3], q[0]];
}
export const ridgeSpan = (q: Quad): number => (distance(q[1], q[2]) + distance(q[3], q[0])) / 2;

/** Wide sheds have several ridges side by side. */
export function spans(q: Quad): number {
  return Math.max(1, Math.round(ridgeSpan(q) / 28));
}

// ---- Parts in the frame of a wall ----

/** A place on a wall: `along` runs left to right as seen from outside, `out` points away from the building. */
export interface WallFrame {
  a: Vec2;
  /** Height that y counts from. */
  y: number;
  along: Vec2;
  out: Vec2;
}

/** The scene position at x meters along the wall, y above the frame and d out from the wall. */
export function onWall(f: WallFrame, x: number, y: number, d: number): Vec3 {
  return [f.a[0] + f.along[0] * x + f.out[0] * d, f.y + y, f.a[1] + f.along[1] * x + f.out[1] * d];
}

/** Which sides of a block to leave out because nobody can see them. The back always is, unless asked for. */
export interface Sides {
  back?: boolean;
  front?: boolean;
  left?: boolean;
  right?: boolean;
  top?: boolean;
  bottom?: boolean;
}

/** A block on a wall, from x0 to x1 along it, y0 to y1 up and d0 to d1 outward. Texture coordinates are in meters. */
export function block(out: MeshWriter, f: WallFrame, x0: number, x1: number, y0: number, y1: number, d0: number, d1: number, sides: Sides = {}): void {
  const p = (x: number, y: number, d: number) => onWall(f, x, y, d);
  const flat: Vec2[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  if (sides.front !== false) out.face([p(x0, y0, d1), p(x1, y0, d1), p(x1, y1, d1), p(x0, y1, d1)], flat);
  if (sides.back) out.face([p(x1, y0, d0), p(x0, y0, d0), p(x0, y1, d0), p(x1, y1, d0)], [flat[1]!, flat[0]!, flat[3]!, flat[2]!]);
  if (sides.left !== false) out.face([p(x0, y0, d0), p(x0, y0, d1), p(x0, y1, d1), p(x0, y1, d0)], [[d0, y0], [d1, y0], [d1, y1], [d0, y1]]);
  if (sides.right !== false) out.face([p(x1, y0, d1), p(x1, y0, d0), p(x1, y1, d0), p(x1, y1, d1)], [[d1, y0], [d0, y0], [d0, y1], [d1, y1]]);
  if (sides.top !== false) out.face([p(x0, y1, d1), p(x1, y1, d1), p(x1, y1, d0), p(x0, y1, d0)], [[x0, d1], [x1, d1], [x1, d0], [x0, d0]]);
  if (sides.bottom !== false) out.face([p(x0, y0, d0), p(x1, y0, d0), p(x1, y0, d1), p(x0, y0, d1)], [[x0, d0], [x1, d0], [x1, d1], [x0, d1]]);
}

/** A straight bar between two points, w wide and h high, without end caps unless asked for. */
export function bar(out: MeshWriter, p: Vec3, q: Vec3, w: number, h = w, caps = false): void {
  const d: Vec3 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
  const length = Math.hypot(...d);
  if (length < 1e-4) return;
  const flat = Math.hypot(d[0], d[2]);
  const side: Vec3 = flat > 1e-4 ? [-d[2] / flat, 0, d[0] / flat] : [1, 0, 0];
  const up: Vec3 = [
    (side[1] * d[2] - side[2] * d[1]) / length, (side[2] * d[0] - side[0] * d[2]) / length, (side[0] * d[1] - side[1] * d[0]) / length,
  ];
  const at = (o: Vec3, s: number, t: number): Vec3 => [
    o[0] + side[0] * s * w / 2 + up[0] * t * h / 2, o[1] + side[1] * s * w / 2 + up[1] * t * h / 2, o[2] + side[2] * s * w / 2 + up[2] * t * h / 2,
  ];
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;
  corners.forEach(([s0, t0], i) => {
    const [s1, t1] = corners[(i + 1) % 4]!;
    const size = i % 2 ? h : w;
    out.face([at(p, s0, t0), at(p, s1, t1), at(q, s1, t1), at(q, s0, t0)], [[0, 0], [0, size], [length, size], [length, 0]]);
  });
  if (caps) {
    out.face([at(p, -1, 1), at(p, 1, 1), at(p, 1, -1), at(p, -1, -1)], [[0, h], [w, h], [w, 0], [0, 0]]);
    out.face([at(q, -1, -1), at(q, 1, -1), at(q, 1, 1), at(q, -1, 1)], [[0, 0], [w, 0], [w, h], [0, h]]);
  }
}

/** An upright cylinder with a flat top. */
export function drum(out: MeshWriter, x: number, z: number, y0: number, y1: number, radius: number, sides = 8, topRadius = radius): void {
  const ring = (r: number, y: number) => Array.from({ length: sides }, (_, k): Vec3 => {
    const angle = (-k / sides) * Math.PI * 2;
    return [x + r * Math.cos(angle), y, z + r * Math.sin(angle)];
  });
  const low = ring(radius, y0);
  const high = ring(topRadius, y1);
  const step = (2 * Math.PI * radius) / sides;
  for (let k = 0; k < sides; k++) {
    const n = (k + 1) % sides;
    out.face([low[k]!, low[n]!, high[n]!, high[k]!], [[k * step, 0], [(k + 1) * step, 0], [(k + 1) * step, y1 - y0], [k * step, y1 - y0]]);
  }
  out.face(high, high.map(([px, , pz]) => [px - x, pz - z]));
}
