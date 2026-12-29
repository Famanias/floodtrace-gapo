/** Turn footprints into walls and roofs. Every shape here is generated; no 3D models are loaded. */
import { BufferAttribute, BufferGeometry, ShapeUtils, Vector2 } from 'three';
import type { Footprint } from './buildingData';
import { WALL_STYLES, chooseStyle, seeded, type BuildingStyle } from './buildingStyle';

/** What a face is made of. The shader reads these numbers. */
export const SURFACE = { wall: 0, metalRoof: 1, concrete: 2, plain: 3 } as const;
/** Texture coordinates are stored as 16-bit integers with this many steps per unit. */
export const UV_STEPS = 64;

const MIN_EAVE_M = 2.2;
const STOREY_M = 3;
const WINDOW_BAY_M = 2.7;
const FOUNDATION_DEPTH_M = 0.5;
/** Walls stop this far below a pitched roof, because surfaces that share an edge flicker. */
const ROOF_GAP_M = 0.06;

export type GroundSampler = (x: number, z: number) => number;
type Vec3 = readonly [number, number, number];
type Vec2 = readonly [number, number];
type Rgb = readonly [number, number, number];
type Quad = readonly [Vec2, Vec2, Vec2, Vec2];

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
function faceNormal(points: readonly Vec3[]): Vec3 {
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

const lerp2 = (a: Vec2, b: Vec2, t: number): Vec2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const distance = (a: Vec2, b: Vec2): number => Math.hypot(b[0] - a[0], b[1] - a[1]);
const direction = (a: Vec2, b: Vec2): Vec2 => {
  const length = distance(a, b) || 1;
  return [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
};
const move = (p: Vec2, d: Vec2, amount: number): Vec2 => [p[0] + d[0] * amount, p[1] + d[1] * amount];
/** Unit vector that points out of the ring from the edge a to b. */
const outward = (a: Vec2, b: Vec2): Vec2 => {
  const [dx, dz] = direction(a, b);
  return [-dz, dx];
};
/** Positive where the ring turns left on a map, so negative at an inside corner. */
const turn = (a: Vec2, b: Vec2, c: Vec2): number => (b[1] - a[1]) * (c[0] - b[0]) - (b[0] - a[0]) * (c[1] - b[1]);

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
function asQuad(ring: readonly Vec2[]): Quad | undefined {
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
function inset(ring: readonly Vec2[], amount: number): Vec2[] | undefined {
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

function onRing(p: Vec2, ring: readonly Vec2[]): boolean {
  return ring.some((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    const length = distance(a, b);
    if (length < 1e-6) return false;
    const [dx, dz] = direction(a, b);
    const along = (p[0] - a[0]) * dx + (p[1] - a[1]) * dz;
    return along > -0.2 && along < length + 0.2 && Math.abs((p[0] - a[0]) * dz - (p[1] - a[1]) * dx) < 0.2;
  });
}

// ---- Walls ----

interface Levels {
  /** Bottom of the foundation. */
  base: number;
  /** Ground floor level. */
  floor: number;
  eave: number;
  storeyM: number;
}

function wall(out: MeshWriter, a: Vec2, b: Vec2, levels: Levels, topA: number, topB: number): void {
  const length = distance(a, b);
  if (length < 0.02) return;
  // Whole bays per wall, so that a corner never cuts through a window.
  const bays = Math.min(500, Math.max(1, Math.round(length / WINDOW_BAY_M)));
  const v = (y: number) => (y - levels.floor) / levels.storeyM;
  out.face(
    [[a[0], levels.base, a[1]], [b[0], levels.base, b[1]], [b[0], topB, b[1]], [a[0], topA, a[1]]],
    [[0, v(levels.base)], [bays, v(levels.base)], [bays, v(topB)], [0, v(topA)]],
  );
}

function box(out: MeshWriter, center: Vec2, along: Vec2, halfLength: number, halfWidth: number, y0: number, y1: number): void {
  const across: Vec2 = [-along[1], along[0]];
  const corner = (s: number, t: number): Vec2 => move(move(center, along, s * halfLength), across, t * halfWidth);
  let ring: Vec2[] = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
  if (ringArea(ring) < 0) ring = ring.reverse();
  prism(out, ring, y0, y1);
}

function prism(out: MeshWriter, ring: readonly Vec2[], y0: number, y1: number): void {
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    out.face([[a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]], []);
  });
  out.face(ring.map(([x, z]) => [x, y1, z]), []);
}

// ---- Roofs ----

/** Turn the quad so that corners 0-1 and 2-3 are its long sides. The ridge runs between the short ones. */
function alongRidge(q: Quad): Quad {
  return distance(q[0], q[1]) + distance(q[2], q[3]) >= distance(q[1], q[2]) + distance(q[3], q[0]) ? q : [q[1], q[2], q[3], q[0]];
}
const ridgeSpan = (q: Quad): number => (distance(q[1], q[2]) + distance(q[3], q[0])) / 2;

interface RoofLook {
  metal: Rgb;
  wall: Rgb;
  seed: number;
}

/** A roof plane. Texture u runs along the eave and v runs down the slope, both in meters. */
function roofPlane(out: MeshWriter, points: readonly Vec3[], along: Vec2): void {
  const o = points[0]!;
  const top = Math.max(...points.map((p) => p[1]));
  const [, ny] = faceNormal(points);
  const sine = Math.sqrt(Math.max(0.0025, 1 - ny * ny));
  out.face(points, points.map((p) => [(p[0] - o[0]) * along[0] + (p[2] - o[2]) * along[1], (top - p[1]) / sine]));
}

interface GableEdges {
  /** Overhang past sides 0-1 and 2-3. */
  sides: readonly [number, number];
  /** Overhang past ends 1-2 and 3-0. Negative infinity marks an end that runs into another roof. */
  ends: readonly [number, number];
}

function gable(out: MeshWriter, q: Quad, eave: number, rise: number, edges: GableEdges, look: RoofLook): void {
  const [p0, p1, p2, p3] = q;
  const m0 = lerp2(p3, p0, 0.5);
  const m1 = lerp2(p1, p2, 0.5);
  const u = direction(m0, m1);
  const span = ridgeSpan(q);
  const slope = rise / (span / 2);
  const joins = edges.ends.map((end) => end === -Infinity);
  const reach = edges.ends.map((end) => Math.max(0, end));
  const back: Vec2 = [-u[0], -u[1]];
  const at = (p: Vec2, y: number): Vec3 => [p[0], y, p[1]];
  const ridge = eave + rise;
  // Where a wing meets a larger roof, its ridge runs on until it reaches that slope.
  const r1 = at(move(m1, u, joins[0] ? span / 2 : reach[0]!), ridge);
  const r0 = at(move(m0, back, joins[1] ? span / 2 : reach[1]!), ridge);
  const nA = outward(p0, p1);
  const nB = outward(p2, p3);
  const [sA, sB] = edges.sides;
  const e0 = at(move(move(p0, nA, sA), back, reach[1]!), eave - sA * slope);
  const e1 = at(move(move(p1, nA, sA), u, reach[0]!), eave - sA * slope);
  const e2 = at(move(move(p2, nB, sB), u, reach[0]!), eave - sB * slope);
  const e3 = at(move(move(p3, nB, sB), back, reach[1]!), eave - sB * slope);

  out.material(SURFACE.metalRoof, look.metal, look.seed);
  roofPlane(out, [e0, e1, r1, r0], u);
  roofPlane(out, [e2, e3, r0, r1], u);

  out.material(SURFACE.plain, look.wall, look.seed);
  const under = eave - ROOF_GAP_M;
  if (!joins[0]) out.face([at(p1, under), at(p2, under), at(m1, ridge - ROOF_GAP_M)], []);
  if (!joins[1]) out.face([at(p3, under), at(p0, under), at(m0, ridge - ROOF_GAP_M)], []);
}

function hip(out: MeshWriter, q: Quad, eave: number, rise: number, overhang: number, look: RoofLook): void {
  const [p0, p1, p2, p3] = q;
  const span = ridgeSpan(q);
  const slope = rise / (span / 2);
  const m0 = lerp2(p3, p0, 0.5);
  const m1 = lerp2(p1, p2, 0.5);
  const back = Math.min(span / 2, distance(m0, m1) / 2 - 0.02);
  const u = direction(m0, m1);
  const r0: Vec3 = [...spread(move(m0, u, back), eave + rise)];
  const r1: Vec3 = [...spread(move(m1, u, -back), eave + rise)];
  const wide = inset(q, -overhang) ?? q;
  const [e0, e1, e2, e3] = wide.map((p) => spread(p, eave - overhang * slope)) as [Vec3, Vec3, Vec3, Vec3];
  out.material(SURFACE.metalRoof, look.metal, look.seed);
  roofPlane(out, [e0, e1, r1, r0], u);
  roofPlane(out, [e1, e2, r1], direction(p1, p2));
  roofPlane(out, [e2, e3, r0, r1], u);
  roofPlane(out, [e3, e0, r0], direction(p3, p0));
}
const spread = (p: Vec2, y: number): Vec3 => [p[0], y, p[1]];

/** A low cone over a round or many-sided shape. */
function cone(out: MeshWriter, ring: readonly Vec2[], eave: number, slope: number, look: RoofLook): void {
  const center = middle(ring);
  const rise = slope * Math.sqrt(Math.abs(ringArea(ring)) / Math.PI);
  out.material(SURFACE.metalRoof, look.metal, look.seed);
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    roofPlane(out, [spread(a, eave), spread(b, eave), spread(center, eave + rise)], direction(a, b));
  });
}

function middle(ring: readonly Vec2[]): Vec2 {
  let x = 0;
  let z = 0;
  for (const p of ring) {
    x += p[0];
    z += p[1];
  }
  return [x / ring.length, z / ring.length];
}

/** A concrete deck behind a low wall, with a stair hut, water tanks or cooling units on some. */
function flatRoof(out: MeshWriter, id: number, ring: readonly Vec2[], holes: readonly Vec2[][], deck: number, storeys: number, style: BuildingStyle, simple: boolean): void {
  const seed = Math.floor(seeded(id, 20) * 256);
  if (simple) {
    out.material(SURFACE.concrete, style.roofColor, seed);
    out.level(ring, holes, deck);
    return;
  }
  const inner = inset(ring, 0.2);
  if (inner) {
    const top = deck + style.parapetM;
    out.material(SURFACE.plain, style.wallColor, seed);
    ring.forEach((a, i) => {
      const k = (i + 1) % ring.length;
      const b = ring[k]!;
      out.face([spread(a, top), spread(b, top), spread(inner[k]!, top), spread(inner[i]!, top)], []);
      out.face([spread(inner[k]!, deck), spread(inner[i]!, deck), spread(inner[i]!, top), spread(inner[k]!, top)], []);
    });
  }
  out.material(SURFACE.concrete, style.roofColor, seed);
  out.level(inner ?? ring, holes, deck);

  if (style.wall === 'blank') return;
  coolingUnits(out, id, ring, deck, seed);

  const quad = asQuad(ring);
  if (!quad) return;
  const q = alongRidge(quad);
  const length = Math.min(distance(q[0], q[1]), distance(q[2], q[3]));
  const width = Math.min(distance(q[1], q[2]), distance(q[3], q[0]));
  const u = direction(q[0], q[1]);
  /** A point on the roof, from 0 to 1 along and across it. */
  const spot = (s: number, t: number): Vec2 => lerp2(lerp2(q[0], q[1], s), lerp2(q[3], q[2], s), t);
  const side = seeded(id, 21) < 0.5 ? 0 : 1;
  if (length > 7 && width > 5 && storeys >= 2 && seeded(id, 22) < 0.45) {
    out.material(SURFACE.plain, style.wallColor, seed);
    const s = 2.2 / length;
    box(out, spot(side ? 1 - s : s, 1.8 / width), u, 1.7, 1.3, deck, deck + 2.3);
  }
  if (length > 5 && width > 4 && seeded(id, 23) < 0.4) {
    const steel: Rgb = seeded(id, 24) < 0.6 ? [140, 146, 150] : [24, 52, 92];
    out.material(SURFACE.plain, steel, seed);
    const center = spot(side ? 1.3 / length : 1 - 1.3 / length, 1 - 1.3 / width);
    const tank: Vec2[] = [];
    for (let k = 0; k < 8; k++) tank.push([center[0] + 0.62 * Math.cos((k * Math.PI) / 4), center[1] - 0.62 * Math.sin((k * Math.PI) / 4)]);
    prism(out, tank, deck, deck + 1.7);
  }
}

/** Cooling units and vents, spread over decks larger than about 700 square meters. */
function coolingUnits(out: MeshWriter, id: number, ring: readonly Vec2[], deck: number, seed: number): void {
  const area = ringArea(ring);
  if (area < 700) return;
  const [minX, maxX] = [Math.min(...ring.map((p) => p[0])), Math.max(...ring.map((p) => p[0]))];
  const [minZ, maxZ] = [Math.min(...ring.map((p) => p[1])), Math.max(...ring.map((p) => p[1]))];
  const along = direction(ring[0]!, ring[1]!);
  const across: Vec2 = [-along[1], along[0]];
  out.material(SURFACE.plain, [150, 152, 150], seed);
  let left = Math.min(24, Math.floor(area / 420));
  for (let k = 0; k < 60 && left > 0; k++) {
    const p: Vec2 = [minX + (maxX - minX) * seeded(id, 100 + 2 * k), minZ + (maxZ - minZ) * seeded(id, 101 + 2 * k)];
    // Keep clear of the edge.
    const clear = [along, across].every((d) => insideRing(move(p, d, 3), ring) && insideRing(move(p, d, -3), ring));
    if (!clear) continue;
    box(out, p, along, 1.2 + seeded(id, 300 + k), 1.1, deck, deck + 1.2 + 0.7 * seeded(id, 400 + k));
    left--;
  }
}

/** A roof on posts, such as a covered court or a filling station. */
function canopy(out: MeshWriter, ring: readonly Vec2[], quad: Quad | undefined, levels: Levels, slope: number, look: RoofLook): void {
  let postTop = levels.eave - ROOF_GAP_M;
  if (quad) {
    const q = alongRidge(quad);
    const rise = Math.min(slope * ridgeSpan(q) / 2, 0.35 * (levels.eave - levels.floor));
    postTop -= rise * 0.5;
    gable(out, q, levels.eave - rise * 0.5, rise, { sides: [0.4, 0.4], ends: [0.4, 0.4] }, look);
  } else {
    out.material(SURFACE.metalRoof, look.metal, look.seed);
    out.level(ring, [], levels.eave);
  }
  out.material(SURFACE.plain, [165, 165, 160], look.seed);
  let posts = 0;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    const length = distance(a, b);
    const steps = Math.max(1, Math.round(length / 8));
    for (let k = 0; k < steps && posts < 24; k++, posts++) {
      box(out, move(lerp2(a, b, k / steps), outward(a, b), -0.2), direction(a, b), 0.14, 0.14, levels.base, postTop);
    }
  });
}

// ---- A whole building ----

/** The middle value ignores the odd sample that falls into a river channel or a ditch. */
function sampleGround(ring: readonly Vec2[], ground: GroundSampler): { low: number; high: number; middle: number } {
  const heights = [ground(...middle(ring))];
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    const steps = Math.max(1, Math.ceil(distance(a, b) / 15));
    for (let k = 0; k < steps; k++) heights.push(ground(...lerp2(a, b, k / steps)));
  });
  heights.sort((a, b) => a - b);
  return { low: heights[0]!, high: heights[heights.length - 1]!, middle: heights[heights.length >> 1]! };
}

const toRing = (flat: Float32Array): Vec2[] => {
  const ring: Vec2[] = [];
  for (let i = 0; i < flat.length; i += 2) ring.push([flat[i]!, flat[i + 1]!]);
  return ring;
};

/**
 * Add one building. Its measured or estimated height is the top of a flat roof, or about three quarters up a pitched one.
 * A simple one leaves out parapets, tanks, stair huts and cooling units, for devices with weak graphics.
 */
export function addBuilding(out: MeshWriter, footprint: Footprint, ground: GroundSampler, simple = false): void {
  const { id, kind, heightM } = footprint;
  const ring = toRing(footprint.outer);
  const holes = footprint.holes.map(toRing);
  const area = ringArea(ring);
  // Shapes that do not divide into plain wings get a flat roof.
  const wings = holes.length === 0 ? splitIntoQuads(ring) : undefined;
  const style = chooseStyle(id, kind, area, heightM, wings !== undefined);
  const seed = Math.floor(seeded(id, 20) * 256);
  const look: RoofLook = { metal: style.roofColor, wall: style.wallColor, seed };

  const { low, high, middle: floor } = sampleGround(ring, ground);
  const top = Math.max(floor + heightM, high + MIN_EAVE_M);
  const levels: Levels = { base: low - FOUNDATION_DEPTH_M, floor, eave: top, storeyM: STOREY_M };

  if (kind === 'canopy') {
    canopy(out, ring, asQuad(ring), levels, style.slope, look);
    return;
  }

  const pieces = style.roof === 'flat' || kind === 'tank' ? undefined : wings;
  let rise = 0;
  if (pieces) {
    const span = Math.max(...pieces.map((q) => ridgeSpan(alongRidge(q)) / spans(alongRidge(q))));
    rise = Math.min((style.slope * span) / 2, 0.42 * heightM);
    if (style.roof === 'shed') rise = Math.min(style.slope * span, 0.35 * heightM);
    levels.eave = Math.max(top - 0.75 * rise, high + MIN_EAVE_M);
  }
  const wallHeight = levels.eave - levels.floor;
  const storeys = Math.min(60, style.wall === 'industrial' ? 1 : Math.max(1, Math.round(wallHeight / STOREY_M)));
  levels.storeyM = wallHeight / storeys;
  const wallStyle = WALL_STYLES.indexOf(style.wall);
  const paintWalls = () => out.material(SURFACE.wall, style.wallColor, seed, storeys, wallStyle);

  // A shed roof is a single plane, so its high side and the two ends reach above the eave.
  const single = pieces?.length === 1 ? alongRidge(pieces[0]!) : undefined;
  if (style.roof === 'shed' && single) {
    const q: Quad = seeded(id, 10) < 0.5 ? single : [single[2], single[3], single[0], single[1]];
    const high = levels.eave + rise;
    const lowWall = levels.eave - ROOF_GAP_M;
    const highWall = high - ROOF_GAP_M;
    const slope = rise / ridgeSpan(q);
    paintWalls();
    wall(out, q[0], q[1], levels, lowWall, lowWall);
    wall(out, q[1], q[2], levels, lowWall, highWall);
    wall(out, q[2], q[3], levels, highWall, highWall);
    wall(out, q[3], q[0], levels, highWall, lowWall);
    const wide = (inset(q, -style.overhangM) ?? q) as Vec2[];
    const drop = style.overhangM * slope;
    out.material(SURFACE.metalRoof, look.metal, seed);
    roofPlane(out, wide.map((p, i) => spread(p, i < 2 ? levels.eave - drop : high + drop)), direction(q[0], q[1]));
    return;
  }

  const wallTop = pieces ? levels.eave - ROOF_GAP_M
    : kind === 'tank' ? levels.eave
    : levels.eave + (!simple && inset(ring, 0.2) ? style.parapetM : 0);
  paintWalls();
  ring.forEach((a, i) => wall(out, a, ring[(i + 1) % ring.length]!, levels, wallTop, wallTop));
  for (const hole of holes) hole.forEach((a, i) => wall(out, a, hole[(i + 1) % hole.length]!, levels, levels.eave, levels.eave));

  if (kind === 'tank') {
    cone(out, ring, levels.eave, style.slope, look);
  } else if (!pieces) {
    flatRoof(out, id, ring, holes, levels.eave, storeys, style, simple);
  } else if (style.roof === 'hip' && single && spans(single) === 1) {
    hip(out, single, levels.eave, rise, style.overhangM, look);
  } else {
    const slope = rise / Math.max(...pieces.map((q) => ridgeSpan(alongRidge(q)) / spans(alongRidge(q)) / 2));
    for (const piece of pieces) {
      const q = alongRidge(piece);
      const count = spans(q);
      const pieceRise = (slope * ridgeSpan(q)) / count / 2;
      const outside = (a: Vec2, b: Vec2) => pieces.length === 1 || onRing(lerp2(a, b, 0.5), ring);
      const over = (a: Vec2, b: Vec2) => (outside(a, b) ? style.overhangM : 0);
      const endOver = (a: Vec2, b: Vec2) => (outside(a, b) ? style.overhangM : count === 1 && meetsSlope(q, a, b, pieces) ? -Infinity : 0);
      for (let k = 0; k < count; k++) {
        const strip: Quad = [
          lerp2(q[0], q[3], k / count), lerp2(q[1], q[2], k / count),
          lerp2(q[1], q[2], (k + 1) / count), lerp2(q[0], q[3], (k + 1) / count),
        ];
        gable(out, strip, levels.eave, pieceRise, {
          sides: [k === 0 ? over(q[0], q[1]) : 0, k === count - 1 ? over(q[2], q[3]) : 0],
          ends: [endOver(q[1], q[2]), endOver(q[3], q[0])],
        }, look);
      }
    }
  }
}

function insideRing(p: Vec2, ring: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function contains(q: Quad, p: Vec2): boolean {
  return q.every((a, i) => turn(a, q[(i + 1) % 4]!, p) >= 0);
}

/** Whether the wing's end a-b runs into the side of another wing at least as wide, so that their slopes can meet. */
function meetsSlope(q: Quad, a: Vec2, b: Vec2, pieces: readonly Quad[]): boolean {
  const beyond = move(lerp2(a, b, 0.5), outward(a, b), 0.3);
  const other = pieces.find((piece) => contains(piece, beyond));
  if (!other) return false;
  const n = alongRidge(other);
  const u = direction(q[0], q[1]);
  const v = direction(n[0], n[1]);
  return Math.abs(u[0] * v[0] + u[1] * v[1]) < 0.5 && spans(n) === 1 && ridgeSpan(q) <= ridgeSpan(n) * 1.05;
}

/** Wide sheds have several ridges side by side. */
function spans(q: Quad): number {
  return Math.max(1, Math.round(ridgeSpan(q) / 28));
}
