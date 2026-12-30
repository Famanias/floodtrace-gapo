import * as THREE from 'three';
import { wallBox, wallPoint } from './facades';
import { circle, FOUNDATION_M, hash, insetRing, rect, type ModelBuilder, type Point, type Surface, type Vec } from './kit';
import { OSM, PHOTO, type LandmarkModel } from './model';
import { car, clump, hedge, jeepney, lampPost, palm, steps } from './props';
import { tinted } from './shape';

const WALL = '#e9d3a0';
const TRIM = '#f8f2e3';
const PLINTH = '#b3a792';
const TILES = ['#a9553a', '#b46044', '#9c4c34', '#bb6a4a', '#93503c'];
const TILE_EDGE = '#94503a';
const LEAD = '#1b1a1c';
const DOOR = '#6b3d1f';
const DOOR_LIGHT = '#8a5530';
const SHELL = '#8fb0bf';
/** Deep by day; at night the panes glow in these colors. */
const [RED, BLUE, GREEN, GOLD, SKY, VIOLET, IVORY] = ['#a01020', '#0d349c', '#0f7040', '#d0800c', '#1a74b4', '#521a86', '#d9b56a'];

/** Middle line of the church, and the wall lines on both sides of it. */
const AXIS = -0.1;
const FRONT = -26.3;
const TOWER = 5.6;
const REAR = 26.6;
const AISLE = 9.7;
const NAVE = 6;
const FLOOR = 0.95;

/** Point on a wall: s along it, y up, out in front of it. */
type At = (s: number, y: number, out: number) => Vec;
type Profile = ReadonlyArray<readonly [out: number, y: number]>;

const CORNICE: Profile = [[0, 0], [0.07, 0], [0.07, 0.12], [0.14, 0.16], [0.14, 0.3], [0.3, 0.42], [0.3, 0.52], [0.42, 0.6], [0.42, 0.7], [0, 0.78]];
const STRING: Profile = [[0, 0], [0.1, 0.06], [0.1, 0.16], [0.18, 0.2], [0.18, 0.28], [0, 0.34]];
const SIMPLE: Profile = [[0, 0], [0.36, 0.5], [0.36, 0.7], [0, 0.78]];

/** Moulding swept around a ring, with mitred corners. */
function mould(m: ModelBuilder, ring: readonly Point[], y: number, profile: Profile, color = TRIM, scale = 1): void {
  const lines = m.detailed ? profile : SIMPLE.map(([out, h]) => [out * (profile === CORNICE ? 1 : 0.45), h * (profile === CORNICE ? 1 : 0.43)] as const);
  for (let i = 0; i < lines.length - 1; i += 1) {
    const [a, b] = [lines[i]!, lines[i + 1]!];
    m.loft('wall', color, insetRing(ring, -a[0] * scale), y + a[1] * scale, insetRing(ring, -b[0] * scale), y + b[1] * scale);
  }
}

/** Flat shape on a wall, with optional holes. Outlines run counter-clockwise seen from outside. */
function face(m: ModelBuilder, surface: Surface, color: string, at: At, outline: readonly Point[], out = 0, holes: Point[][] = []): void {
  const flat = [outline, ...holes].map((ring) => ring.map(([s, y]) => new THREE.Vector2(s, y)));
  const all = [...outline, ...holes.flat()];
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(flat[0]!, flat.slice(1)) as Array<[number, number, number]>) {
    const [a, b, c] = [all[i]!, all[j]!, all[k]!];
    const ccw = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0;
    const [q, r] = ccw ? [b, c] : [c, b];
    m.tri(surface, color, at(...a, out), at(...q, out), at(...r, out));
  }
}

interface Arch { c: number; half: number; y0: number; spring: number }

const arcSteps = (m: ModelBuilder, full = 12) => (m.detailed ? full : 5);

/** Edge of a round-headed opening, from its bottom right over the top to its bottom left. */
function archLine({ c, half, y0, spring }: Arch, count: number, grow = 0): Point[] {
  const r = half + grow;
  const head = Array.from({ length: count + 1 }, (_, i): Point => {
    const angle = (i / count) * Math.PI;
    return [c + Math.cos(angle) * r, spring + Math.sin(angle) * r];
  });
  return [[c + r, y0], ...head, [c - r, y0]];
}

/** Sides of an opening between two depths. */
function reveal(m: ModelBuilder, color: string, at: At, line: readonly Point[], front: number, back: number, surface: Surface = 'wall'): void {
  for (let i = 0; i < line.length - 1; i += 1) {
    const [p, q] = [line[i]!, line[i + 1]!];
    m.quad(surface, color, at(...p, back), at(...p, front), at(...q, front), at(...q, back));
  }
}

/** Raised band between two lines with equally many points. */
function band(m: ModelBuilder, color: string, at: At, inner: readonly Point[], outer: readonly Point[], out: number, back = 0, surface: Surface = 'wall'): void {
  for (let i = 0; i < inner.length - 1; i += 1) {
    const [a, b, c, d] = [inner[i]!, outer[i]!, outer[i + 1]!, inner[i + 1]!];
    m.quad(surface, color, at(...a, out), at(...b, out), at(...c, out), at(...d, out));
    if (m.detailed && out > back) m.quad(surface, color, at(...b, out), at(...b, back), at(...c, back), at(...c, out));
  }
}

/** Wall from s0 to s1 with a round-headed opening, its sill and its sides. */
function archWall(m: ModelBuilder, at: At, s0: number, s1: number, y0: number, y1: number, arch: Arch, depth: number, count: number, color = WALL): void {
  const line = archLine(arch, count);
  if (arch.y0 > y0) m.quad('wall', color, at(s0, y0, 0), at(s1, y0, 0), at(s1, arch.y0, 0), at(s0, arch.y0, 0));
  face(m, 'wall', color, at, [[s0, arch.y0], ...[...line].reverse(), [s1, arch.y0], [s1, y1], [s0, y1]]);
  reveal(m, color, at, line, 0, -depth);
  const [l, r] = [arch.c - arch.half, arch.c + arch.half];
  m.quad('wall', TRIM, at(l, arch.y0, 0), at(r, arch.y0, 0), at(r, arch.y0, -depth), at(l, arch.y0, -depth));
}

/** Rain stains that run down from a ledge at y and fade to a point. */
function streaks(m: ModelBuilder, at: At, s0: number, s1: number, y: number, count: number, length: number): void {
  for (let i = 0; i < count; i += 1) {
    const s = s0 + ((i + 0.2 + 0.6 * hash(i, s0 + y)) * (s1 - s0)) / count;
    if (hash(s, s1) < 0.35) continue;
    const w = 0.025 + 0.04 * hash(s, y);
    m.tri('wall', '#d7be89', at(s + w, y, 0.03), at(s - w, y, 0.03), at(s, y - length * (0.35 + 0.65 * hash(y, s)), 0.03));
  }
}

/** Leaded window: jewelled middle, colored border and rays in the round head. */
function stainedArch(m: ModelBuilder, at: At, arch: Arch, out: number, seed: number): void {
  const { c, half, y0, spring } = arch;
  const count = arcSteps(m, 8);
  face(m, 'paint', LEAD, at, archLine(arch, count), out);
  const glass = out + 0.04;
  const piece = (color: string, ...points: Point[]) => {
    for (let i = 1; i < points.length - 1; i += 1) m.tri('lamp', color, at(...points[0]!, glass), at(...points[i]!, glass), at(...points[i + 1]!, glass));
  };
  const box = (color: string, a: number, b: number, low: number, high: number) => piece(color, [a, low], [b, low], [b, high], [a, high]);
  const rows = m.detailed ? Math.max(2, Math.round((spring - y0) / 0.46)) : 2;
  const lead = 0.028;
  const edge = half * 0.62;
  const [field, jewel, side, other] = seed % 2 ? [BLUE, GOLD, RED, GREEN] : [VIOLET, IVORY, SKY, RED];
  for (let i = 0; i < rows; i += 1) {
    const [low, high] = [y0 + ((spring - y0) * i) / rows + lead, y0 + ((spring - y0) * (i + 1)) / rows - lead];
    const mid = (low + high) / 2;
    for (const k of [-1, 1]) box((i + (k > 0 ? 1 : 0)) % 2 ? side : other, c + (k < 0 ? -half + lead : edge + lead), c + (k < 0 ? -edge - lead : half - lead), low, high);
    if (!m.detailed) {
      box(i % 2 ? field : jewel, c - edge + lead, c + edge - lead, low, high);
      continue;
    }
    const [w, d] = [edge - lead, edge - lead * 2.4];
    piece(i % 2 ? jewel : IVORY, [c, low + lead], [c + d, mid], [c, high - lead], [c - d, mid]);
    piece(field, [c - w, low], [c - lead, low], [c - w, mid - lead]);
    piece(field, [c + lead, low], [c + w, low], [c + w, mid - lead]);
    piece(field, [c + w, mid + lead], [c + w, high], [c + lead, high]);
    piece(field, [c - lead, high], [c - w, high], [c - w, mid + lead]);
  }
  const ray = (angle: number, r: number): Point => [c + Math.cos(angle) * r, spring + lead + Math.sin(angle) * r];
  for (let i = 0; i < count; i += 1) {
    const [a, b] = [(i / count) * Math.PI + 0.03, ((i + 1) / count) * Math.PI - 0.03];
    piece([side, jewel, field, other][i % 4]!, ray(a, half * 0.45), ray(a, half - lead), ray(b, half - lead), ray(b, half * 0.45));
    if (m.detailed) piece(jewel, [c, spring + lead], ray(a, half * 0.36), ray(b, half * 0.36));
  }
}

const ringLine = (c: number, y: number, r: number, count: number, turn = 0): Point[] => {
  const line = circle(r, count, c, y, turn);
  return [...line, line[0]!];
};

/** Rose window: twelve petals between stone spokes, with a round eye and small lobes at the rim. */
function rose(m: ModelBuilder, at: At, y: number, r: number, out: number): void {
  const count = m.detailed ? 48 : 24;
  face(m, 'paint', LEAD, at, circle(r, count, 0, y), out);
  const glass = out + 0.04;
  const p = (angle: number, radius: number): Vec => at(Math.cos(angle) * radius, y + Math.sin(angle) * radius, glass);
  for (let i = 0; i < 12; i += 1) {
    const [a, w] = [(i / 12) * Math.PI * 2, Math.PI / 12];
    const petal = i % 2 ? BLUE : VIOLET;
    m.quad('lamp', petal, p(a, r * 0.3), p(a - w * 0.72, r * 0.62), p(a, r * 0.68), p(a + w * 0.72, r * 0.62));
    if (!m.detailed) {
      m.quad('lamp', i % 2 ? RED : GOLD, p(a - w * 0.8, r * 0.7), p(a - w * 0.8, r * 0.95), p(a + w * 0.8, r * 0.95), p(a + w * 0.8, r * 0.7));
      continue;
    }
    // Round lobe with a jewel in it, and small lights in the corners between two lobes.
    const [cs, cy] = [Math.cos(a) * r * 0.82, y + Math.sin(a) * r * 0.82];
    m.tri('lamp', SKY, p(a + w * 0.86, r * 0.98), p(a + w * 0.72, r * 0.84), p(a + w * 1.28, r * 0.84));
    const lobe = (radius: number, k: number, lift: number): Vec => at(cs + Math.cos(a + k) * radius, cy + Math.sin(a + k) * radius, glass + lift);
    for (let n = 0; n < 8; n += 1) {
      const [k0, k1] = [(n / 8) * Math.PI * 2, ((n + 1) / 8) * Math.PI * 2];
      m.tri('lamp', i % 2 ? RED : GOLD, at(cs, cy, glass + 0.02), lobe(r * 0.13, k0, 0.02), lobe(r * 0.13, k1, 0.02));
      const [o0, o1, i0, i1] = [lobe(r * 0.185, k0, 0.1), lobe(r * 0.185, k1, 0.1), lobe(r * 0.135, k0, 0.1), lobe(r * 0.135, k1, 0.1)];
      m.quad('wall', TRIM, i0, o0, o1, i1);
    }
    // Spoke between two petals.
    const [n0, n1] = [Math.cos(a + w), Math.sin(a + w)];
    m.bar('wall', TRIM, at(n0 * r * 0.24, y + n1 * r * 0.24, out + 0.08), at(n0 * r * 0.98, y + n1 * r * 0.98, out + 0.08), 0.045, 0.045, 5);
  }
  const eye = arcSteps(m, 16);
  band(m, TRIM, at, ringLine(0, y, r * 0.2, eye), ringLine(0, y, r * 0.29, eye), out + 0.16, out);
  circle(r * 0.2, eye, 0, y).forEach((a, i, all) => m.tri('lamp', i % 2 ? GOLD : IVORY, at(0, y, glass), at(...a, glass), at(...all[(i + 1) % eye]!, glass)));
}

/** Small round window in a moulded frame. */
function oculus(m: ModelBuilder, at: At, s: number, y: number, r: number, seed: number): void {
  const count = m.detailed ? 10 : 6;
  band(m, TRIM, at, ringLine(s, y, r, count), ringLine(s, y, r + 0.17, count), 0.12);
  circle(r, count, s, y).forEach((a, i, all) => m.tri('lamp', [[BLUE, GOLD, RED], [GREEN, IVORY, VIOLET]][seed % 2]![i % 3]!, at(s, y, 0.04), at(...a, 0.04), at(...all[(i + 1) % count]!, 0.04)));
}

/** Hollow half-round niche with a shell head. It opens in the wall plane. */
function niche(m: ModelBuilder, at: At, { c, half, y0, spring }: Arch, count: number): void {
  const rows = m.detailed ? 3 : 2;
  const p = (i: number, lat: number): Vec => {
    const a = (i / count) * Math.PI;
    return at(c + Math.cos(a) * Math.cos(lat) * half, spring + Math.sin(lat) * half, -Math.sin(a) * Math.cos(lat) * half);
  };
  for (let i = 0; i < count; i += 1) {
    const foot = (n: number): Vec => at(c + Math.cos((n / count) * Math.PI) * half, y0, -Math.sin((n / count) * Math.PI) * half);
    m.quad('wall', SHELL, foot(i + 1), foot(i), p(i, 0), p(i + 1, 0));
    m.tri('wall', TRIM, at(c, y0, 0), foot(i), foot(i + 1));
    for (let k = 0; k < rows; k += 1) {
      const [l0, l1] = [(k / rows) * (Math.PI / 2), ((k + 1) / rows) * (Math.PI / 2)];
      m.quad('wall', i % 2 ? SHELL : TRIM, p(i + 1, l0), p(i, l0), p(i, l1), p(i + 1, l1));
    }
  }
}

/** Painted statue on y = 0 that looks towards -v. St. Joseph carries the child and a staff with lilies. */
function saint(m: ModelBuilder, u: number, v: number, y: number, h: number, robe: string, mantle: string, joseph: boolean): void {
  const parts: THREE.BufferGeometry[] = [];
  const add = (geometry: THREE.BufferGeometry, color: string, x: number, up: number, z: number) => parts.push(tinted(geometry.translate(x, up, z), color));
  const cloth = (profile: ReadonlyArray<readonly [number, number]>, folds: number, depth: number, start = 0, length = Math.PI * 2, thick = 1) => {
    const geometry = new THREE.LatheGeometry(profile.map(([r, t]) => new THREE.Vector2(r * thick, t)), m.detailed ? (joseph ? 20 : 15) : 6, start, length);
    const position = geometry.getAttribute('position');
    for (let i = 0; i < position.count; i += 1) {
      const [x, t, z] = [position.getX(i), position.getY(i), position.getZ(i)];
      const fold = 1 + folds * Math.max(0, 0.75 - t) * Math.sin(Math.atan2(z, x) * 9 + t * 3);
      position.setXYZ(i, x * fold, t, z * fold * depth);
    }
    geometry.computeVertexNormals();
    return geometry;
  };
  const body = [[0.17, 0], [0.15, 0.1], [0.125, 0.35], [0.105, 0.56], [0.12, 0.68], [0.125, 0.76], [0.07, 0.83], [0.035, 0.85], [0.03, 0.88]] as const;
  add(cloth(body, 0.13, 0.8), robe, 0, 0, 0);
  // The mantle hangs down the back and over both shoulders.
  add(cloth(body.slice(0, 7), 0.1, 0.86, Math.PI * 0.42, Math.PI * 1.16, 1.17), mantle, 0, 0.02, 0);
  const [round, tall] = m.detailed ? [9, 7] : [5, 3];
  add(new THREE.SphereGeometry(0.052, round, tall).scale(0.9, 1.25, 1), '#d9ab86', 0, 0.925, 0.012);
  add(new THREE.SphereGeometry(0.058, round, tall).scale(1, 1.15, 0.95), joseph ? '#4d3524' : mantle, 0, 0.94, -0.012);
  if (joseph) add(new THREE.SphereGeometry(0.036, round, tall).scale(1, 1.2, 0.8), '#4d3524', 0, 0.885, 0.034);
  if (m.detailed) {
    const limb = (a: Vec, b: Vec, r0: number, r1: number, color: string) => {
      const [p, q] = [new THREE.Vector3(...a), new THREE.Vector3(...b)];
      const along = q.clone().sub(p);
      const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.clone().normalize());
      const mid = p.add(q).multiplyScalar(0.5);
      add(new THREE.CylinderGeometry(r1, r0, along.length(), 6, 1).applyQuaternion(turn), color, mid.x, mid.y, mid.z);
    };
    for (const s of [-1, 1]) {
      const hand: Vec = joseph ? [s * 0.09, 0.62, 0.13] : [s * 0.015, 0.71, 0.13];
      limb([s * 0.11, 0.77, 0], [s * 0.15, 0.6, 0.05], 0.036, 0.034, robe);
      limb([s * 0.15, 0.6, 0.05], hand, 0.034, 0.024, robe);
      add(new THREE.SphereGeometry(0.02, 6, 5), '#d9ab86', hand[0], hand[1], hand[2]);
    }
    if (joseph) {
      add(cloth([[0.06, 0], [0.05, 0.12], [0.045, 0.2], [0.012, 0.23]], 0.05, 0.9), '#f3ead2', 0.085, 0.63, 0.11);
      add(new THREE.SphereGeometry(0.036, 8, 7), '#d9ab86', 0.085, 0.885, 0.115);
      limb([-0.15, 0.02, 0.13], [-0.1, 0.98, 0.13], 0.008, 0.008, '#7a5a34');
      for (const [x, t] of [[-0.1, 1], [-0.125, 0.96], [-0.075, 0.95]] as const) add(new THREE.OctahedronGeometry(0.024).scale(1, 1.5, 1), '#fdfbf2', x, t, 0.13);
    }
  }
  for (const part of parts) m.mesh('skin', part.scale(h, h, h).translate(u, y, -v));
}

/** Latin cross with stepped ends, broad side towards -v. */
function cross(m: ModelBuilder, u: number, v: number, y: number, height: number, color = TRIM): void {
  const t = height * 0.1;
  m.box(u, v, y, t, t, height, color);
  m.box(u, v, y + height * 0.6, height * 0.6, t * 0.98, t, color);
  if (!m.detailed) return;
  for (const s of [-1, 1]) m.box(u + s * height * 0.3, v, y + height * 0.6 - t * 0.3, t * 0.6, t * 1.3, t * 1.6, color);
  m.box(u, v, y + height - t * 0.55, t * 1.6, t * 1.3, t * 0.55, color);
}

/** Tiled roof side: overlapping courses in slightly different reds. low and high are [v, y]; the roof faces the low side. */
function tiles(m: ModelBuilder, u0: number, u1: number, low: Point, high: Point, seed: number): void {
  const courses = m.detailed ? Math.round(Math.hypot(high[0] - low[0], high[1] - low[1]) / 0.47) : 3;
  const patches = m.detailed ? Math.round((u1 - u0) / 9) : 2;
  const right = low[0] < high[0];
  const lap = m.detailed ? 0.05 : 0.03;
  const at = (t: number): Point => [low[0] + (high[0] - low[0]) * t, low[1] + (high[1] - low[1]) * t];
  for (let i = 0; i < courses; i += 1) {
    const [p, q] = [at(i / courses), at((i + 1) / courses)];
    for (let n = 0; n < patches; n += 1) {
      // Joints shift from course to course so that no straight seam shows.
      const cut = (k: number) => (k === 0 ? u0 : k === patches ? u1 : u0 + ((u1 - u0) * (k + (hash(i, k + seed) - 0.5) * 0.7)) / patches);
      const [a, b] = right ? [cut(n), cut(n + 1)] : [cut(n + 1), cut(n)];
      const color = TILES[Math.floor(hash(i * 1.7 + seed, n * 3.1) * TILES.length)]!;
      m.quad('sheet', color, [a, p[0], p[1] + lap], [b, p[0], p[1] + lap], [b, ...q], [a, ...q]);
      if (m.detailed) m.quad('sheet', TILE_EDGE, [a, p[0], p[1] - 0.01], [b, p[0], p[1] - 0.01], [b, p[0], p[1] + lap], [a, p[0], p[1] + lap]);
    }
  }
}

/** Round ridge tiles from a to b, each a little wider at one end. */
function ridge(m: ModelBuilder, a: Vec, b: Vec, r = 0.17, step = 1.05): void {
  const count = m.detailed ? Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / step)) : 1;
  const at = (t: number): Vec => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  for (let i = 0; i < count; i += 1) m.bar('sheet', TILES[i % 3]!, at(i / count), at((i + 1) / count), r, r * 0.8, 4);
}

/** Wooden door leaf with raised, carved panels. */
function doorLeaf(m: ModelBuilder, at: At, s0: number, s1: number, y0: number, y1: number, rows: number): void {
  m.quad('wood', DOOR, at(s0, y0, 0), at(s1, y0, 0), at(s1, y1, 0), at(s0, y1, 0));
  if (!m.detailed) return;
  const mid = (s0 + s1) / 2;
  const [w, h] = [(s1 - s0) / 2, (y1 - y0) / rows];
  for (let i = 0; i < rows; i += 1) {
    const y = y0 + (i + 0.5) * h;
    const p = (s: number, t: number, out: number) => at(mid + s * w, y + (t * h) / 2, out);
    // A frame around a pyramid, with a carved boss in the middle.
    for (const [a, b, c, d] of [[[-1, -1], [1, -1], [1, 1], [-1, 1]]] as Array<[Point, Point, Point, Point]>) {
      const corners = [a, b, c, d];
      corners.forEach((from, k) => {
        const to = corners[(k + 1) % 4]!;
        const q = ([s, t]: Point, scale: number, out: number) => p(s * scale, t * scale, out);
        m.quad('wood', DOOR_LIGHT, q(from, 0.95, 0.06), q(to, 0.95, 0.06), q(to, 0.78, 0.06), q(from, 0.78, 0.06));
        m.quad('wood', '#4a2913', q(from, 0.78, 0.06), q(to, 0.78, 0.06), q(to, 0.68, 0.01), q(from, 0.68, 0.01));
        m.tri('wood', DOOR_LIGHT, q(from, 0.6, 0.02), q(to, 0.6, 0.02), p(0, 0, 0.13));
      });
    }
  }
}

/** Double door with a stained half-round light over it. */
function doorway(m: ModelBuilder, at: At, arch: Arch, out: number, rows: number, seed: number): void {
  const shifted: At = (s, y, o) => at(s, y, out + o);
  const { c, half, y0, spring } = arch;
  m.quad('paint', LEAD, shifted(c - 0.05, y0, -0.03), shifted(c + 0.05, y0, -0.03), shifted(c + 0.05, spring, -0.03), shifted(c - 0.05, spring, -0.03));
  doorLeaf(m, shifted, c - half, c - 0.02, y0, spring - 0.12, rows);
  doorLeaf(m, shifted, c + 0.02, c + half, y0, spring - 0.12, rows);
  const [l, r] = [at(c - half, 0, out), at(c + half, 0, out)];
  wallBox(m, [l[0], l[1]], [r[0], r[1]], 0, half * 2, spring - 0.14, spring + 0.06, 0.16, DOOR_LIGHT, 'wood');
  const count = arcSteps(m, 10);
  const fan = { c, half, y0: spring + 0.06, spring: spring + 0.06 };
  face(m, 'paint', LEAD, shifted, archLine(fan, count).slice(1, -1), 0);
  const p = (angle: number, r: number): Vec => shifted(c + Math.cos(angle) * r, fan.spring + 0.02 + Math.sin(angle) * r, 0.04);
  for (let i = 0; i < count; i += 1) {
    const [a, b] = [(i / count) * Math.PI + 0.02, ((i + 1) / count) * Math.PI - 0.02];
    m.quad('lamp', [GOLD, RED, BLUE][(i + seed) % 3]!, p(a, half * 0.4), p(a, half * 0.96), p(b, half * 0.96), p(b, half * 0.4));
    m.tri('lamp', IVORY, p(0, 0), p(a, half * 0.33), p(b, half * 0.33));
  }
  if (!m.detailed) return;
  for (const s of [-1, 1]) m.bar('bronze', '#c79a45', at(c + s * 0.12, y0 + 1, out + 0.17), at(c + s * 0.12, y0 + 1.45, out + 0.17), 0.03, 0.03, 5);
}

/** Round column with base and capital, half sunk in the wall behind it. */
function column(m: ModelBuilder, x: number, z: number, y0: number, y1: number, r: number): void {
  m.box(x, z, y0, r * 3.1, r * 3.1, 0.75, TRIM);
  m.box(x, z, y0 + 0.75, r * 3.4, r * 3.4, 0.1, TRIM);
  const [a, b] = [y0 + 0.85, y1];
  if (m.detailed) m.turned('wall', TRIM, [[r * 1.4, a], [r * 1.4, a + 0.09], [r * 1.12, a + 0.15], [r * 1.22, a + 0.22], [r, a + 0.28], [r * 0.98, a + (b - a) * 0.45], [r * 0.84, b - 0.5], [r * 1, b - 0.46], [r * 0.86, b - 0.42], [r * 1.1, b - 0.25], [r * 1.42, b - 0.14]], 12, x, z);
  else m.loft('wall', TRIM, circle(r, 6, x, z), a, circle(r * 0.9, 6, x, z), b - 0.14);
  m.box(x, z, b - 0.14, r * 3.1, r * 3.1, 0.14, TRIM);
}

/** Flat pilaster on a wall, with base, sunk panel look and capital. */
function pilaster(m: ModelBuilder, a: Point, b: Point, s: number, half: number, y0: number, y1: number, out: number): void {
  wallBox(m, a, b, s - half, s + half, y0, y1, out, TRIM);
  if (!m.detailed) return;
  wallBox(m, a, b, s - half - 0.07, s + half + 0.07, y0, y0 + 0.3, out + 0.07, TRIM);
  wallBox(m, a, b, s - half - 0.05, s + half + 0.05, y1 - 0.42, y1 - 0.32, out + 0.05, TRIM);
  wallBox(m, a, b, s - half - 0.09, s + half + 0.09, y1 - 0.14, y1, out + 0.09, TRIM);
  wallBox(m, a, b, s - half * 0.55, s + half * 0.55, y0 + 0.55, y1 - 0.62, out + 0.035, WALL);
}

/** Middle of the front between the towers. x runs to the viewer's right, z into the building. */
function centre(m: ModelBuilder): void {
  const z = 0.6;
  const half = TOWER + 0.1;
  const [a, b]: [Point, Point] = [[0, z], [1, z]];
  const at: At = wallPoint(a, b);
  const count = arcSteps(m, 14);
  const [low, belt, top] = [FLOOR, 5.55, 10.45];
  m.quad('wall', PLINTH, at(-half, -FOUNDATION_M, 0), at(half, -FOUNDATION_M, 0), at(half, low, 0), at(-half, low, 0));

  // Deep main portal: three arches, each smaller and further back, then the doors.
  const main: Arch = { c: 0, half: 1.95, y0: low, spring: 3.2 };
  archWall(m, at, -2.45, 2.45, low, belt, main, 0.35, count);
  band(m, TRIM, at, archLine(main, count), archLine(main, count, 0.24), 0.14);
  const rings = m.detailed ? 3 : 1;
  for (let i = 0; i < rings; i += 1) {
    const [outer, inner] = [{ ...main, half: main.half - i * 0.2 }, archLine({ ...main, half: main.half - (i + 1) * 0.2 }, count)];
    const out = -0.35 - i * 0.32;
    band(m, i % 2 ? WALL : TRIM, at, inner, archLine(outer, count), out, out);
    reveal(m, i % 2 ? WALL : TRIM, at, inner, out, out - 0.32);
  }
  const inner = main.half - rings * 0.2;
  const deep = -0.35 - rings * 0.32;
  m.quad('pave', '#b9a68a', at(-1.95, low + 0.02, 0), at(1.95, low + 0.02, 0), at(1.95, low + 0.02, deep), at(-1.95, low + 0.02, deep));
  doorway(m, at, { ...main, half: inner }, deep + 0.03, 4, 0);
  // Keystone.
  wallBox(m, a, b, -0.2, 0.2, 5, 5.55, 0.3, TRIM);

  for (const s of [-1, 1]) {
    const door: Arch = { c: s * 4.05, half: 0.62, y0: low, spring: 3 };
    archWall(m, at, s > 0 ? 2.45 : -half, s > 0 ? half : -2.45, low, belt, door, 0.45, arcSteps(m, 10));
    band(m, TRIM, at, archLine(door, arcSteps(m, 10)), archLine(door, arcSteps(m, 10), 0.17), 0.1);
    doorway(m, at, door, -0.42, 3, 1);
    if (m.detailed) {
      wallBox(m, a, b, s * 4.05 - 0.5, s * 4.05 + 0.5, 4.15, 4.95, 0.07, TRIM);
      face(m, 'wall', SHELL, at, [[s * 4.05 - 0.4, 4.25], [s * 4.05 + 0.4, 4.25], [s * 4.05 + 0.4, 4.85], [s * 4.05 - 0.4, 4.85]], 0.11);
      face(m, 'bronze', '#b98a3a', at, rect(s * 4.05 - 0.04, s * 4.05 + 0.04, 4.3, 4.8), 0.15);
      face(m, 'bronze', '#b98a3a', at, rect(s * 4.05 - 0.16, s * 4.05 + 0.16, 4.58, 4.66), 0.18);
      streaks(m, at, s * 4.05 - 0.75, s * 4.05 + 0.75, 7.02, 7, 0.9);
      streaks(m, at, s * 4.05 - 0.7, s * 4.05 + 0.7, top, 6, 0.8);
    }
    for (const x of [2.78, 5.3]) {
      pilaster(m, a, b, s * x, 0.3, low, belt, 0.12);
      column(m, s * x, z - 0.42, low, belt, 0.23);
    }
  }

  // The mouldings step forward over the columns.
  const stepped = (out: number, wide: number): Point[] => {
    const front: Point[] = [];
    for (const x of [-5.3, -2.78, 2.78, 5.3]) front.push([Math.max(-half, x - wide), z], [Math.max(-half, x - wide), z - out], [Math.min(half, x + wide), z - out], [Math.min(half, x + wide), z]);
    const line = front.filter((p, i) => !(i === 0 && p[0] === -half) && !(i === front.length - 1 && p[0] === half));
    return [...line, [half, z + 0.6], [-half, z + 0.6]];
  };
  const lower = m.detailed ? stepped(0.72, 0.4) : rect(-half, half, z - 0.3, z + 0.6);
  m.loft('wall', TRIM, lower, belt, lower, belt + 0.5);
  m.cap('wall', TRIM, lower, belt, false);
  mould(m, lower, belt + 0.45, CORNICE, TRIM, 0.8);
  m.cap('deck', '#cfc4ae', lower, belt + 1.06);
  if (m.detailed) m.sign('ST JOSEPH PARISH', 0, z, belt + 0.1, 0.25, [0, -1], '#7a5526', 'bronze');
  const next = belt + 1.05;

  if (m.detailed) for (const s of [-1, 1]) streaks(m, at, s * 1.75 - 0.6, s * 1.75 + 0.6, top, 6, 1.1);

  // Upper storey: the rose between two niches.
  const hole = { y: 8.42, r: 1.5 };
  const sides = m.detailed ? 32 : 16;
  face(m, 'wall', WALL, at, rect(-2.45, 2.45, belt, top), 0, [circle(hole.r, sides, 0, hole.y).reverse()]);
  reveal(m, TRIM, at, ringLine(0, hole.y, hole.r, sides), 0.2, -0.3);
  band(m, TRIM, at, ringLine(0, hole.y, hole.r, sides), ringLine(0, hole.y, hole.r + 0.14, sides), 0.2);
  if (m.detailed) band(m, WALL, at, ringLine(0, hole.y, hole.r + 0.14, sides), ringLine(0, hole.y, hole.r + 0.24, sides), 0.08);
  band(m, TRIM, at, ringLine(0, hole.y, hole.r + 0.24, sides), ringLine(0, hole.y, hole.r + 0.36, sides), 0.13);
  rose(m, at, hole.y, hole.r, -0.26);
  for (const s of [-1, 1]) {
    const c = s * 4.05;
    const arch: Arch = { c, half: 0.56, y0: 7.25, spring: 8.75 };
    const n = arcSteps(m, 10);
    archWall(m, at, s > 0 ? 2.45 : -half, s > 0 ? half : -2.45, belt, top, arch, 0, n);
    niche(m, at, arch, n);
    band(m, TRIM, at, archLine(arch, n), archLine(arch, n, 0.15), 0.12);
    wallBox(m, a, b, c - 0.8, c + 0.8, 7.03, 7.25, 0.32, TRIM);
    if (m.detailed) wallBox(m, a, b, c - 0.6, c + 0.6, 6.85, 7.03, 0.18, TRIM);
    m.box(c, z + 0.12, 7.25, 0.55, 0.42, 0.16, TRIM);
    saint(m, c, z + 0.1, 7.41, 1.5, s < 0 ? '#e9e4da' : '#efe3c8', s < 0 ? '#3465a4' : '#8d2f2b', false);
    for (const x of [2.78, 5.3]) pilaster(m, a, b, s * x, 0.3, next, top, 0.22);
  }
  const upper = m.detailed ? stepped(0.32, 0.42) : rect(-half, half, z - 0.2, z + 0.6);
  m.loft('wall', TRIM, upper, top, upper, top + 0.3);
  m.cap('wall', TRIM, upper, top, false);
  mould(m, upper, top + 0.12, CORNICE);
  m.cap('deck', '#cfc4ae', upper, top + 0.89);
  if (m.detailed) dentils(m, z - 0.1, 5.1, top + 0.3);

  // Curved gable with scrolls, a deep niche for St. Joseph and a cross.
  const foot = top + 0.88;
  const n = m.detailed ? 8 : 4;
  const right: Point[] = [[half - 0.15, foot], [half - 0.15, foot + 0.34], [half - 0.65, foot + 0.42]];
  for (let i = 0; i <= n; i += 1) {
    const angle = (i / n) * (Math.PI / 2);
    right.push([half - 0.95 - Math.sin(angle) * 2.55, foot + 0.42 + (1 - Math.cos(angle)) * 1.2]);
  }
  right.push([2.2, foot + 1.82]);
  for (let i = 1; i <= n; i += 1) {
    const angle = (i / n) * (Math.PI / 2);
    right.push([Math.cos(angle) * 2.05, foot + 1.82 + Math.sin(angle) * 0.95]);
  }
  const edge: Point[] = [...right, ...right.slice(0, -1).reverse().map(([x, y]): Point => [-x, y])];
  const home: Arch = { c: 0, half: 0.66, y0: foot + 0.22, spring: foot + 1.62 };
  const homeLine = archLine(home, arcSteps(m, 10));
  face(m, 'wall', WALL, at, edge, 0, [[...homeLine].reverse()]);
  niche(m, at, home, arcSteps(m, 10));
  band(m, TRIM, at, homeLine, archLine(home, arcSteps(m, 10), 0.18), 0.14);
  wallBox(m, a, b, -0.95, 0.95, foot + 0.02, foot + 0.22, 0.34, TRIM);
  saint(m, 0, z + 0.12, foot + 0.24, 1.66, '#7b5233', '#d09a3c', true);
  const back = wallPoint([1, z + 0.75], [0, z + 0.75]);
  face(m, 'wall', WALL, back, edge.map(([x, y]): Point => [1 - x, y]).reverse(), 0);
  // Coping that follows the curve.
  for (let i = 0; i < edge.length - 1; i += 1) {
    const [p, q] = [edge[i]!, edge[i + 1]!];
    const under = (r: Point): Point => [r[0] * 0.955, r[1] - 0.17];
    m.quad('stone', '#e4dcc8', [p[0], z - 0.2, p[1] + 0.06], [p[0], z + 0.9, p[1] + 0.06], [q[0], z + 0.9, q[1] + 0.06], [q[0], z - 0.2, q[1] + 0.06]);
    m.quad('wall', TRIM, [under(p)[0], z - 0.2, under(p)[1]], [p[0], z - 0.2, p[1] + 0.06], [q[0], z - 0.2, q[1] + 0.06], [under(q)[0], z - 0.2, under(q)[1]]);
    m.quad('wall', TRIM, [under(q)[0], z, under(q)[1]], [under(p)[0], z, under(p)[1]], [under(p)[0], z - 0.2, under(p)[1]], [under(q)[0], z - 0.2, under(q)[1]]);
  }
  for (const s of [-1, 1]) finial(m, s * (half - 0.45), z + 0.3, foot + 0.4, 0.75);
  const peak = foot + 2.82;
  m.box(0, z + 0.3, peak - 0.15, 0.62, 0.62, 0.35, TRIM);
  cross(m, 0, z + 0.3, peak + 0.2, 1.5);
}

/** Row of small blocks under a cornice, on a wall at z that faces -z. */
function dentils(m: ModelBuilder, z: number, half: number, y: number): void {
  const count = Math.round(half / 0.28);
  for (let i = 0; i < count; i += 1) {
    const x = -half + ((i + 0.5) * half * 2) / count;
    wallBox(m, [x - 0.11, z], [x + 0.11, z], 0, 0.22, y, y + 0.15, 0.26, TRIM);
  }
}

/** Turned urn on a small block. */
function finial(m: ModelBuilder, x: number, z: number, y: number, h: number): void {
  m.box(x, z, y - 0.2, h * 0.42, h * 0.42, 0.2 + h * 0.2, TRIM);
  m.turned('wall', TRIM, [[0.1, 0.25], [0.25, 0.52], [0.1, 0.76], [0.01, 1]].map(([r, t]) => [r! * h, y + t! * h] as const), m.detailed ? 8 : 4, x, z);
}

/** Bell tower around (x, z): window, louvres, open belfry and a tiled dome. */
function tower(m: ModelBuilder, x: number, side: number): void {
  const [body, pier] = [2.62, 2.8];
  m.within(x, pier, 0, 0, () => {
    const square = (r: number) => rect(-r, r, -r, r);
    const plan = square(pier);
    m.loft('stone', PLINTH, square(pier + 0.12), -FOUNDATION_M, square(pier + 0.12), 0.85);
    m.loft('stone', '#cfc4ae', square(pier + 0.12), 0.85, square(pier - 0.05), 1);
    const storeys = [[0.9, 5.55], [6.4, 10.45], [11.2, 14.15]] as const;
    for (const [low, high] of storeys) {
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        const [c, d] = [a * (pier - 0.4), b * (pier - 0.4)];
        m.loft('wall', TRIM, rect(c - 0.4, c + 0.4, d - 0.4, d + 0.4), low, rect(c - 0.4, c + 0.4, d - 0.4, d + 0.4), high);
        if (!m.detailed) continue;
        mould(m, rect(c - 0.4, c + 0.4, d - 0.4, d + 0.4), high - 0.42, [[0, 0], [0.07, 0.05], [0.07, 0.13], [0, 0.16]]);
        if (low < 1) mould(m, rect(c - 0.4, c + 0.4, d - 0.4, d + 0.4), low, [[0.07, 0], [0.07, 0.24], [0, 0.34]], TRIM);
      }
    }
    const s = pier - 0.8;
    for (let k = 0; k < 4; k += 1) {
      // Every side in its own frame: 0 is the street front, 2 the back.
      m.within(0, 0, 0, k * 90, () => {
        const [a, b]: [Point, Point] = [[0, -body], [1, -body]];
        const at = wallPoint(a, b);
        const outer = k === 0 || k === (side > 0 ? 1 : 3);
        if (outer) {
          const window: Arch = { c: 0, half: 0.72, y0: 2, spring: 3.75 };
          archWall(m, at, -s, s, 0.6, 5.6, window, 0.28, arcSteps(m, 8));
          stainedArch(m, at, window, -0.24, k + (side > 0 ? 1 : 0));
          band(m, TRIM, at, archLine(window, arcSteps(m, 8)), archLine(window, arcSteps(m, 8), 0.2), 0.13);
          wallBox(m, a, b, -1.05, 1.05, 1.82, 2, 0.26, TRIM);
          if (m.detailed) streaks(m, at, -1.05, 1.05, 1.82, 8, 0.75);
          if (m.detailed) for (const t of [-0.8, 0.8]) wallBox(m, a, b, t - 0.12, t + 0.12, 1.5, 1.82, 0.18, TRIM);
        }
        // Louvres on the middle floor.
        const slit: Arch = { c: 0, half: 0.8, y0: 7.35, spring: 8.85 };
        if (outer || k === 2) {
          const n = arcSteps(m, 8);
          archWall(m, at, -s, s, 5.5, 10.6, slit, 0.3, n);
          face(m, 'paint', m.detailed ? '#2a2521' : '#5f4e3b', at, archLine(slit, n), -0.28);
          band(m, TRIM, at, archLine(slit, n), archLine(slit, n, 0.2), 0.13);
          wallBox(m, a, b, -1.1, 1.1, 7.15, 7.35, 0.28, TRIM);
          if (m.detailed) {
            streaks(m, at, -1.1, 1.1, 7.15, 8, 0.8);
            streaks(m, at, -1.9, 1.9, 10.45, 9, 0.9);
            wallBox(m, a, b, -0.13, 0.13, 9.6, 10, 0.24, TRIM);
            for (let y = 7.42; y < 9.5; y += 0.19) {
              const w = y > slit.spring ? Math.sqrt(Math.max(0, slit.half ** 2 - (y + 0.08 - slit.spring) ** 2)) : slit.half;
              if (w > 0.15) m.quad('wood', '#7f6a50', at(-w, y, -0.04), at(w, y, -0.04), at(w, y + 0.17, -0.22), at(-w, y + 0.17, -0.22));
            }
          }
        } else m.quad('wall', WALL, at(-s, 5.5, 0), at(s, 5.5, 0), at(s, 10.6, 0), at(-s, 10.6, 0));
        // Open belfry with thick walls and a balustrade.
        const open: Arch = { c: 0, half: 1.08, y0: 11.2, spring: 12.75 };
        const n = arcSteps(m, 12);
        archWall(m, at, -s, s, 11.1, 14.2, open, 0.45, n);
        band(m, TRIM, at, archLine(open, n), archLine(open, n, 0.2), 0.13);
        const inside = wallPoint([0, 0.45 - body], [-1, 0.45 - body]);
        face(m, 'wall', '#cdb98c', inside, [[-s, 11.2], ...archLine(open, n).reverse(), [s, 11.2], [s, 14.2], [-s, 14.2]]);
        if (m.detailed) {
          wallBox(m, a, b, -0.17, 0.17, 13.72, 14.15, 0.24, TRIM);
          m.box(0, 0.22 - body, 11.98, 2.16, 0.26, 0.13, TRIM);
          for (let i = 0; i < 5; i += 1) m.turned('wall', TRIM, [[0.05, 11.2], [0.11, 11.46], [0.045, 11.98]], 5, -0.8 + i * 0.4, 0.22 - body);
        } else m.box(0, 0.22 - body, 11.2, 2.16, 0.2, 0.85, TRIM);
      });
    }
    for (const y of [5.55, 10.45]) {
      m.loft('wall', TRIM, plan, y, plan, y + 0.3);
      mould(m, plan, y + 0.12, CORNICE, TRIM, y > 6 ? 1 : 0.95);
    }
    m.cap('deck', '#a59a85', square(pier - 0.1), 11.2);
    m.cap('wall', '#d8cba8', square(pier - 0.1), 14.15, false);
    // The bell hangs from a beam, with its wheel beside it.
    m.box(0, 0, 13.42, 4.4, 0.24, 0.26, '#5b4128', 'wood');
    m.turned('bronze', '#94713a', [[0.1, 13.42], [0.3, 13.32], [0.36, 13.1], [0.42, 12.72], [0.55, 12.45], [0.66, 12.3], [0.62, 12.28], [0.4, 12.6], [0.05, 13]], m.detailed ? 14 : 6);
    if (m.detailed) {
      m.bar('bronze', '#4c3a22', [0, 0, 12.95], [0, 0, 12.28], 0.03, 0.07, 6);
      m.turned('bronze', '#4c3a22', [[0.02, 12.32], [0.1, 12.24], [0.02, 12.14]], 6);
    }
    m.light(0, 0, 12, 4.5, 0.9);

    // Main cornice, corner urns and the tiled dome with its cross.
    m.loft('wall', TRIM, plan, 14.15, plan, 14.4);
    if (m.detailed) for (const k of [0, side > 0 ? 1 : 3]) m.within(0, 0, 0, k * 90, () => dentils(m, -pier, 2.55, 14.43));
    mould(m, plan, 14.27, CORNICE);
    m.cap('deck', '#a59a85', plan, 15.02);
    for (const a of [-1, 1]) for (const b of [-1, 1]) finial(m, a * 2.42, b * 2.42, 15.15, 0.95);
    const eight = (r: number) => circle(r / Math.cos(Math.PI / 8), 8, 0, 0, Math.PI / 8);
    m.loft('wall', WALL, eight(2.1), 15, eight(2.1), 15.45);
    mould(m, eight(2.1), 15.3, STRING, TRIM, 0.9);
    const rows = m.detailed ? 8 : 3;
    const dome = (t: number): Point => [2.22 * Math.cos(t * Math.PI * 0.5) ** 0.75 * (1 - 0.1 * t) + 0.16 * t, 15.6 + 1.75 * t ** 0.92];
    for (let i = 0; i < rows; i += 1) {
      const [[r0, y0], [r1, y1]] = [dome(i / rows), dome((i + 1) / rows)];
      m.loft('sheet', TILES[(i * 3 + (side > 0 ? 1 : 0)) % 5]!, eight(r0 + 0.05), y0 + 0.04, eight(r1), y1);
      if (m.detailed) m.loft('sheet', TILE_EDGE, eight(r0 + 0.02), y0 - 0.04, eight(r0 + 0.05), y0 + 0.04);
      if (m.detailed && i % 2 === 0) {
        const [r2, y2] = dome((i + 2) / rows);
        eight(r0 + 0.05).forEach((p, k) => m.bar('sheet', '#c07650', [...p, y0 + 0.04], [...eight(r2 + 0.04)[k]!, y2 + 0.03], 0.11, 0.1, 3));
      }
    }
    m.turned('wall', TRIM, [[0.34, 17.25], [0.36, 17.36], [0.14, 17.44], [0.12, 17.5], [0.24, 17.62], [0.24, 17.72], [0.08, 17.86]], m.detailed ? 12 : 5);
    cross(m, 0, 0, 17.8, 1.2);
  });
}

/** Buttress in two stages with sloping stone caps, against the wall a to b. */
function buttress(m: ModelBuilder, a: Point, b: Point, s: number): void {
  const at = wallPoint(a, b);
  const w = 0.36;
  const slope = (y0: number, y1: number, from: number, to: number) => {
    const wide = w + 0.07;
    const [p, q, r, t] = [at(s - wide, y0, from + 0.08), at(s + wide, y0, from + 0.08), at(s + wide, y1, to), at(s - wide, y1, to)];
    m.quad('stone', '#d8ccb4', p, q, r, t);
    if (!m.detailed) return;
    m.quad('stone', '#d8ccb4', at(s - wide, y0 - 0.12, from + 0.08), at(s + wide, y0 - 0.12, from + 0.08), q, p);
    for (const k of [-1, 1]) {
      const side: Vec[] = [at(s + k * wide, y0 - 0.12, 0), at(s + k * wide, y0 - 0.12, from + 0.08), at(s + k * wide, y0, from + 0.08), at(s + k * wide, y1, to), at(s + k * wide, y1, 0)];
      if (k > 0) side.reverse();
      for (let i = 1; i < 4; i += 1) m.tri('stone', '#d8ccb4', side[0]!, side[i]!, side[i + 1]!);
    }
  };
  wallBox(m, a, b, s - w, s + w, -FOUNDATION_M, 2.9, 0.78, TRIM);
  slope(2.9, 3.35, 0.78, 0.42);
  wallBox(m, a, b, s - w, s + w, 2.9, 4.45, 0.42, TRIM);
  slope(4.45, 4.85, 0.42, 0.04);
  if (m.detailed) wallBox(m, a, b, s - w - 0.08, s + w + 0.08, -FOUNDATION_M, 1, 0.86, PLINTH, 'stone');
}

/** Split air conditioner on wall brackets, with its pipes. */
function condenser(m: ModelBuilder, a: Point, b: Point, s: number, y: number): void {
  const at = wallPoint(a, b);
  wallBox(m, a, b, s - 0.45, s + 0.45, y, y + 0.7, 0.5, '#dcdcd4', 'panel');
  if (!m.detailed) return;
  const fan = (r: number, color: string, out: number) => face(m, 'paint', color, at, circle(r, 12, s - 0.1, y + 0.35), out);
  fan(0.29, '#3a3d3f', 0.54);
  fan(0.09, '#b9bbb6', 0.58);
  for (const k of [-0.3, 0.3]) wallBox(m, a, b, s + k - 0.03, s + k + 0.03, y - 0.3, y, 0.46, '#5e5a52', 'paint');
  m.bar('paint', '#ebe7db', at(s + 0.38, y + 0.2, 0.05), at(s + 0.38, y - 1.3, 0.05), 0.04, 0.04, 5);
}

/** Nave, aisles and the plain back. Drawn in the model's own frame, u along the church. */
function hall(m: ModelBuilder): void {
  const start = FRONT + TOWER;
  const length = REAR - start;
  const bays = 10;
  const bay = length / bays;
  const [eaves, lean] = [5.05, 6.95];
  const [naveEaves, crown] = [8.75, 11];

  for (const side of [-1, 1]) {
    // The wall always runs so that it faces away from the nave.
    const line = (half: number): [Point, Point] => (side < 0 ? [[start, AXIS - half], [REAR, AXIS - half]] : [[REAR, AXIS + half], [start, AXIS + half]]);
    const [a, b] = line(AISLE);
    const at = wallPoint(a, b);
    wallBox(m, a, b, 0, length, -FOUNDATION_M, 1, 0.12, PLINTH, 'stone');
    for (let i = 0; i < bays; i += 1) {
      const [s0, s1, c] = [i * bay, (i + 1) * bay, (i + 0.5) * bay];
      const door = i === (side < 0 ? 3 : 6);
      const n = arcSteps(m, 8);
      if (door) {
        const arch: Arch = { c, half: 0.85, y0: 0.7, spring: 2.6 };
        archWall(m, at, s0, s1, 0, eaves, arch, 0.35, n);
        band(m, TRIM, at, archLine(arch, n), archLine(arch, n, 0.2), 0.16);
        doorway(m, at, arch, -0.32, 2, 2);
        for (let k = 0; k < 3; k += 1) wallBox(m, a, b, c - 1.3 - k * 0.12, c + 1.3 + k * 0.12, -1.5, 0.68 - k * 0.2, 0.4 + k * 0.3, '#c4b79f', 'concrete');
        // Small tiled canopy on brackets.
        const p = (s: number, y: number, out: number) => at(c + s, y, out);
        m.quad('sheet', TILES[1]!, p(-1.45, 3.75, 1.05), p(1.45, 3.75, 1.05), p(1.45, 4.3, 0), p(-1.45, 4.3, 0));
        m.quad('wood', '#6e4a2c', p(-1.45, 4.2, 0), p(1.45, 4.2, 0), p(1.45, 3.65, 1.03), p(-1.45, 3.65, 1.03));
        wallBox(m, a, b, c - 1.48, c + 1.48, 3.62, 3.76, 1.08, TRIM);
        if (m.detailed) for (const k of [-1.25, 1.25]) m.bar('wood', '#6e4a2c', p(k, 2.9, 0.05), p(k, 3.65, 0.95), 0.06, 0.06, 5);
      } else {
        const arch: Arch = { c, half: 0.74, y0: 1.75, spring: 3.72 };
        archWall(m, at, s0, s1, 0, eaves, arch, 0.3, n);
        stainedArch(m, at, arch, -0.24, i);
        band(m, TRIM, at, archLine(arch, n), archLine(arch, n, 0.17), 0.12);
        wallBox(m, a, b, c - 1, c + 1, 1.57, 1.75, 0.24, TRIM);
        if (m.detailed) streaks(m, at, c - 0.95, c + 0.95, 1.57, 4, 0.5);
        if (m.detailed) wallBox(m, a, b, c - 0.12, c + 0.12, 4.4, 4.75, 0.2, TRIM);
        if (m.detailed && i % 3 === 1) {
          const [lu, lv] = at(c, 0, 1.6);
          m.light(lu, lv, 1.2, 4.5, 0.55);
        }
      }
    }
    for (let i = 0; i <= bays; i += 1) buttress(m, a, b, Math.min(length - 0.4, Math.max(0.4, i * bay)));
    // Lean-to roof with its gutter and downpipes.
    const v = (half: number) => AXIS + side * half;
    const out = 0.55;
    // The gutters end a little past the back wall and never reach beyond the towers.
    const [g0, g1] = side < 0 ? [0, length + 0.35] : [-0.35, length];
    const drop = ((lean - eaves) / (AISLE - NAVE)) * out;
    wallBox(m, a, b, 0, length, eaves - 0.35, eaves - 0.1, 0.12, TRIM);
    wallBox(m, a, b, 0, length, eaves - 0.12, eaves + 0.06, 0.26, TRIM);
    tiles(m, start - 0.2, REAR + 0.25, [v(AISLE + out), eaves - drop + 0.14], [v(NAVE), lean + 0.1], side * 3 + 5);
    wallBox(m, a, b, g0, g1, eaves - drop - 0.06, eaves - drop + 0.12, out - 0.02, TRIM);
    const pipe = '#e6e0d0';
    m.bar('paint', '#8d8f8a', at(g0, eaves - drop + 0.08, out + 0.08), at(g1, eaves - drop + 0.08, out + 0.08), 0.1, 0.1, m.detailed ? 6 : 3);
    if (m.detailed) {
      for (let i = 1; i < bays; i += 2) {
        const s = i * bay + 0.52;
        m.bar('paint', pipe, at(s, eaves - drop + 0.05, out + 0.06), at(s, eaves - 0.55, 0.16), 0.055, 0.055, 5);
        m.bar('paint', pipe, at(s, eaves - 0.55, 0.16), at(s, 0.2, 0.2), 0.055, 0.055, 6);
        wallBox(m, a, b, s - 0.09, s + 0.09, 2.4, 2.46, 0.27, '#8d8f8a', 'paint');
      }
    }

    // Clerestory over the aisle roof.
    const [c, d] = line(NAVE);
    const high = wallPoint(c, d);
    m.quad('wall', WALL, high(0, lean - 0.6, 0), high(length, lean - 0.6, 0), high(length, naveEaves, 0), high(0, naveEaves, 0));
    wallBox(m, c, d, 0, length, lean + 0.05, lean + 0.24, 0.12, '#8c8172', 'stone');
    wallBox(m, c, d, 0, length, naveEaves - 0.36, naveEaves - 0.16, 0.12, TRIM);
    for (let i = 0; i < bays; i += 1) {
      oculus(m, high, (i + 0.5) * bay, 7.78, 0.4, i);
      if (m.detailed && i) wallBox(m, c, d, i * bay - 0.2, i * bay + 0.2, lean, naveEaves, 0.14, TRIM);
    }
    const fall = ((crown - naveEaves) / NAVE) * out;
    tiles(m, FRONT + 1.2, REAR + 0.35, [v(NAVE + out), naveEaves - fall + 0.14], [v(0), crown + 0.1], side * 7 + 11);
    wallBox(m, c, d, g0, g1, naveEaves - fall - 0.06, naveEaves - fall + 0.12, out - 0.02, TRIM);
    m.bar('paint', '#8d8f8a', high(g0, naveEaves - fall + 0.08, out + 0.08), high(g1, naveEaves - fall + 0.08, out + 0.08), 0.1, 0.1, m.detailed ? 6 : 3);
  }
  ridge(m, [FRONT + 1.2, AXIS, crown + 0.12], [REAR + 0.4, AXIS, crown + 0.12], 0.2);

  // Back wall with raised gable edges, a round window over a long cross, and the machinery of a working parish.
  const [a, b]: [Point, Point] = [[REAR, AXIS - AISLE], [REAR, AXIS + AISLE]];
  const at = wallPoint(a, b);
  const wide = AISLE * 2;
  const [l, r] = [AISLE - NAVE, AISLE + NAVE];
  face(m, 'wall', WALL, at, [[0, -FOUNDATION_M], [wide, -FOUNDATION_M], [wide, eaves], [r, lean], [r, naveEaves], [AISLE, crown], [l, naveEaves], [l, lean], [0, eaves]]);
  wallBox(m, a, b, 0, wide, -FOUNDATION_M, 1.1, 0.1, PLINTH, 'stone');
  for (const [p, q] of [[[wide + 0.5, eaves - 0.26], [r, lean]], [[r + 0.5, naveEaves - 0.19], [AISLE, crown]], [[AISLE, crown], [l - 0.5, naveEaves - 0.19]], [[l, lean], [-0.5, eaves - 0.26]]] as Array<[Point, Point]>) {
    const edge = (n: Point, y: number, out: number) => at(n[0], n[1] + y, out);
    m.quad('wall', TRIM, edge(q, -0.18, 0.4), edge(p, -0.18, 0.4), edge(p, 0.22, 0.4), edge(q, 0.22, 0.4));
    m.quad('wall', TRIM, edge(p, -0.18, 0.4), edge(q, -0.18, 0.4), edge(q, -0.18, 0), edge(p, -0.18, 0));
  }
  wallBox(m, a, b, l, r, 6.5, 6.75, 0.16, TRIM);
  oculus(m, at, AISLE, 8.9, 0.75, 1);
  wallBox(m, a, b, AISLE - 0.14, AISLE + 0.14, 2.6, 6.1, 0.16, TRIM);
  wallBox(m, a, b, AISLE - 1, AISLE + 1, 4.8, 5.08, 0.14, TRIM);
  for (const s of [l, r]) pilaster(m, a, b, s, 0.32, 1.1, 8.3, 0.2);
  for (const s of [AISLE - 2.6, AISLE + 2.6]) {
    const arch: Arch = { c: s, half: 0.55, y0: 2.9, spring: 4.6 };
    stainedArch(m, at, arch, 0.05, 1);
    const n = arcSteps(m, 8);
    band(m, TRIM, at, archLine(arch, n), archLine(arch, n, 0.18), 0.16);
    wallBox(m, a, b, s - 0.8, s + 0.8, 2.72, 2.9, 0.24, TRIM);
  }
  // Sacristy door, on whatever height the ground has there.
  const yard = Math.max(0, m.ground(REAR + 1, AXIS + 7.8));
  const door = AISLE + 7.8;
  wallBox(m, a, b, door - 0.6, door + 0.6, yard, yard + 2.25, 0.13, TRIM);
  m.quad('wood', DOOR, at(door - 0.47, yard + 0.12, 0.17), at(door + 0.47, yard + 0.12, 0.17), at(door + 0.47, yard + 2.12, 0.17), at(door - 0.47, yard + 2.12, 0.17));
  wallBox(m, a, b, door - 0.95, door + 0.95, yard + 2.6, yard + 2.72, 1.05, '#8c4a35', 'sheet');
  wallBox(m, a, b, door - 0.9, door + 0.9, -1, yard + 0.12, 1.2, '#c4b79f', 'concrete');
  for (const [s, y] of [[1.2, 3.3], [2.4, 3.3], [r + 0.95, 4.1]] as const) condenser(m, a, b, s, y);
  if (!m.detailed) return;
  wallBox(m, a, b, l + 0.55, l + 1.05, 2.2, 2.95, 0.22, '#8f9593', 'panel');
  m.bar('paint', '#6d7371', at(l + 0.8, 2.95, 0.12), at(l + 0.8, 6.5, 0.12), 0.04, 0.04, 5);
  for (const s of [0.12, wide - 0.12]) m.bar('paint', '#e6e0d0', at(s, eaves - 0.3, 0.12), at(s, 0.1, 0.18), 0.055, 0.055, 6);
  // Steel water tank on a concrete stand.
  const [tu, tv] = [28.7, AXIS - 6];
  const ty = m.ground(tu, tv);
  m.box(tu, tv, ty - 0.5, 1.7, 1.7, 1.3, '#b3ad9f', 'concrete');
  m.turned('panel', '#c8cdcf', [[0.68, ty + 0.8], [0.7, ty + 1.3], [0.68, ty + 1.32], [0.7, ty + 1.8], [0.68, ty + 1.82], [0.7, ty + 2.4], [0.4, ty + 2.62], [0.02, ty + 2.68]], 16, tu, tv);
}

/** Concrete bench with a back, looking towards -v of its own frame. */
function bench(m: ModelBuilder, u: number, v: number, angleDeg: number): void {
  m.within(u, v, m.ground(u, v) + 0.12, angleDeg, () => {
    m.box(0, 0, 0.38, 1.7, 0.45, 0.08, '#8a5a34', 'wood');
    m.box(0, 0.24, 0.6, 1.7, 0.06, 0.32, '#8a5a34', 'wood');
    for (const s of [-0.65, 0.65]) m.box(s, 0.05, -0.2, 0.12, 0.48, 0.58, '#cfc6b4', 'concrete');
  });
}

/** Steps, forecourt, planted beds and the strips of garden along the church. */
function grounds(m: ModelBuilder): void {
  const near = FRONT - 0.15;
  m.drape('pave', '#c9b79a', rect(-32, near, AXIS - 10.2, AXIS + 10.2), 0.16, 4);
  if (m.detailed) for (const w of [-5.6, 0, 5.6]) m.drape('pave', '#9c5a42', rect(-32, -30, AXIS + w - 0.3, AXIS + w + 0.3), 0.2, 4);
  m.kerb([[-32, AXIS - 10.2], [-32, AXIS + 10.2]], 0.25, 0.26, '#d8d2c4');
  for (const side of [-1, 1]) {
    const v = (d: number) => AXIS + side * d;
    const area = (u0: number, u1: number, d0: number, d1: number) => rect(u0, u1, Math.min(v(d0), v(d1)), Math.max(v(d0), v(d1)));
    // Round planted island in front of each tower.
    const [iu, iv] = [-29.4, v(7.9)];
    const y = m.ground(iu, iv);
    const sides = m.detailed ? 20 : 10;
    m.turned('stone', '#d3c8b2', [[1.75, y - 0.5], [1.75, y + 0.42], [1.68, y + 0.5], [1.5, y + 0.5], [1.48, y + 0.36]], sides, iu, iv);
    m.cap('grass', '#5f7a38', circle(1.5, sides, iu, iv), y + 0.4);
    palm(m, iu, iv, 6.6, y + 0.35);
    const flowers = m.detailed ? 6 : 3;
    for (let i = 0; i < flowers; i += 1) {
      const [pu, pv] = circle(1.08, flowers, iu, iv)[i]!;
      clump(m, pu, pv, y + 0.34, 0.3, i % 3 === 0 ? '#c23a52' : i % 3 === 1 ? '#5a8a3c' : '#d9a02c');
    }
    lampPost(m, -31.3, v(5.6), 4);

    // Garden strip with a hedge along a low wall, as far as the free ground goes.
    m.drape('grass', '#66803d', area(-24.5, 29.4, 11.3, 13.6), 0.15, 6);
    m.drape('pave', '#b9ac95', area(-26, 29.4, 9.8, 11.4), 0.17, 6);
    m.kerb([[-25, v(13.65)], [29.4, v(13.65)]], 0.22, 0.75, '#e2cd9d', 'wall');
    m.kerb([[-25, v(13.65)], [29.4, v(13.65)]], 0.3, 0.84, TRIM, 'wall');
    for (let u = -25; u < 30; u += m.detailed ? 6.8 : 18) {
      const post = m.ground(u, v(13.65));
      m.box(u, v(13.65), post - 1, 0.42, 0.42, 2.15, TRIM);
      m.box(u, v(13.65), post + 1.15, 0.54, 0.54, 0.1, TRIM);
    }
    hedge(m, [[-22, v(12.8)], [-15.5, v(12.8)]], m.ground(-18, v(12.8)) + 0.1, m.detailed ? 0.78 : 0.9, '#4d7d35');
    hedge(m, [[9.5, v(12.8)], [15.5, v(12.8)]], m.ground(12, v(12.8)) + 0.1, m.detailed ? 0.78 : 0.9, '#5a8a3c');
    for (const u of [-9.6, 23]) palm(m, u, v(12.6), 5.4 + hash(u, side) * 2.2);
    if (m.detailed) for (const u of [-4, 1]) bench(m, u, v(12.6), side < 0 ? 180 : 0);
    lampPost(m, 7.4, v(12.4), 3.6);

    // Parking beside the drive, clear of the street.
    m.drape('asphalt', '#77746e', area(-36.4, -26.2, 10.4, 13.8), 0.13, 5);
  }
  m.drape('concrete', '#b9ac95', rect(REAR, 29.4, AXIS - 9.8, AXIS + 9.8), 0.15, 5);
  jeepney(m, -31.6, AXIS + 12.2, 180);
  car(m, -33.9, AXIS - 12.3, 180);
  car(m, -28.7, AXIS - 12, 180);
}

export const ST_JOSEPH: LandmarkModel = {
  name: 'St. Joseph Parish Church',
  height: 19,
  source: `Outline, 5 to 7 m aisles, 10 m nave, 12 m front and two 15 m bell towers on the front corners: ${OSM}. Parish of 1920: GCatholic.org. Feast day March 19 and dedication on August 16, 2010: photo description on ${PHOTO}, which gives another street address.`,
  guessed: 'No photo was available, so the style is a guess: baroque front with columns, rose window, curved gable, statues and lettering, tiled roofs and domes above the 15 m towers, stained glass, buttresses, all colors, the back, the forecourt, garden and vehicles.',
  lookAt: 7,
  build: (m) => {
    hall(m);
    // The front is drawn as seen from the street: x to the right, z into the building.
    m.within(FRONT, AXIS, 0, -90, () => {
      centre(m);
      for (const side of [-1, 1]) tower(m, side * 8.5, side);
      steps(m, -4.75, 4.75, -3.5, 2, FLOOR, 5, '#cbbfa8', 'concrete');
      m.block(rect(-5.7, 5.7, -1.5, 2), -2, FLOOR, '#cbbfa8', '#cbbfa8', 'concrete');
      m.cap('pave', '#c2a884', rect(-5.5, 5.5, -1.35, 0.6), FLOOR + 0.03);
      for (const s of [-1, 1]) {
        m.block(rect(s * 5.1 - 0.35, s * 5.1 + 0.35, -3.6, -1.4), -1.5, 1.15, WALL, WALL);
        m.block(rect(s * 5.1 - 0.43, s * 5.1 + 0.43, -3.68, -1.4), 1.15, 1.28, TRIM, TRIM);
        finial(m, s * 5.1, -3.2, 1.3, 1);
        m.light(s * 4, -5, 1, 11, 0.75);
        m.light(s * 8.5, -4, 1.5, 11, 0.8);
        m.light(s * 3.4, -1.6, 7.2, 7, 0.55);
        if (!m.detailed) continue;
        for (const [a, b] of [[[s * 2.3, -3.3, 0.2], [s * 2.3, -3.3, 1.1]], [[s * 2.3, -1.5, 0.9], [s * 2.3, -1.5, 1.85]], [[s * 2.3, -3.3, 1.1], [s * 2.3, -1.5, 1.85]]] as Array<[Vec, Vec]>) m.bar('panel', '#c8cdcf', a, b, 0.035, 0.035, 6);
      }
      m.light(0, 0.1, 4, 5, 0.8);
      m.light(0, -1.5, 11.6, 5.5, 0.8);
    });
    grounds(m);
  },
};
