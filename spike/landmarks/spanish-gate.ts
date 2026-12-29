import * as THREE from 'three';
import { circle, FOUNDATION_M, hash, insetRing, rect, type ModelBuilder, type Point, type Vec } from './kit';
import { HMDB, OSM, PHOTO, type LandmarkModel } from './model';
import { clump, lampPost, tree } from './props';
import { tinted } from './shape';

const color = (hex: string): THREE.Color => new THREE.Color(hex);
/** Plaster from rain-black to the paler worn edges, with the red-brown of the bricks behind it. */
const [SOOT, PLASTER, WORN, RUST, MOSS, HOLE] = ['#2b2926', '#67625b', '#989083', '#5f4638', '#4d5533', '#0d0c0b'].map(color) as [THREE.Color, THREE.Color, THREE.Color, THREE.Color, THREE.Color, THREE.Color];
const BRICKS = ['#6b453a', '#5c3b31', '#735044', '#523830', '#654a3f'];
const METAL = '#2a2d2f';

const mix = THREE.MathUtils.lerp;
const pick = <T>(list: readonly T[], value: number): T => list[Math.floor(value * list.length) % list.length]!;

/** Smooth 0..1 noise over a plane. */
function noise(x: number, y: number): number {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [s, t] = [THREE.MathUtils.smoothstep(x - i, 0, 1), THREE.MathUtils.smoothstep(y - j, 0, 1)];
  return mix(mix(hash(i, j), hash(i + 1, j), s), mix(hash(i, j + 1), hash(i + 1, j + 1), s), t);
}

/** Cut from..to into steps of about `cell`, with extra cuts at the given places. */
function cuts(from: number, to: number, cell: number, extra: readonly number[] = []): number[] {
  const fixed = [...new Set([from, ...extra.filter((x) => x > from + 0.02 && x < to - 0.02), to])].sort((a, b) => a - b);
  return fixed.flatMap((a, i) => {
    const b = fixed[i + 1];
    if (b === undefined) return [a];
    const count = Math.max(1, Math.round((b - a) / cell));
    return Array.from({ length: count }, (_, n) => a + ((b - a) * n) / count);
  });
}

interface Slab {
  s: number[];
  y: number[];
  /** Place in the wall: along it, up, and from its face (0) to its back (1). */
  at: (s: number, y: number, t: number) => Vec;
  /** False where the wall has a hole or has fallen. */
  solid: (s: number, y: number) => boolean;
  /** Leave the back open to view; otherwise holes end in the dark. */
  open: boolean;
  /** Height of the ledge that the rain runs down from. */
  top: number;
}

/** Old plastered masonry: every wall is a fine grid, so stains, moss and lamplight can vary over it and edges are never quite straight. */
class Masonry {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly color: number[] = [];

  constructor(private readonly m: ModelBuilder) {}

  private get cell(): number {
    return this.m.detailed ? 0.42 : 1.4;
  }

  /** The same corner always moves the same way, so neighbours stay joined. */
  private rough([u, v, y]: Vec): Vec {
    if (!this.m.detailed) return [u, v, y];
    const seed = Math.round(u * 50) * 1.3 + Math.round(v * 50) * 7.1;
    const move = (n: number) => (hash(seed + n, Math.round(y * 50)) - 0.5) * 0.032;
    return [u + move(1), v + move(2), y + move(3)];
  }

  private stain([u, v, y]: Vec, n: Vec, worn: number, top: number): THREE.Color {
    const along = Math.abs(n[0]) > Math.abs(n[1]) ? v + 31 : u;
    const patch = noise(along * 1.1 + 40, y * 1.1 + 9) * 0.6 + noise(along * 2.9, y * 2.9) * 0.4;
    const run = noise(along * 3.3 + 80, y * 0.35);
    const out = SOOT.clone().lerp(PLASTER, THREE.MathUtils.clamp(0.95 * patch + 0.75 * run - 0.32, 0, 1));
    out.lerp(RUST, 0.4 * THREE.MathUtils.smoothstep(noise(along * 0.8 + 17, y * 0.9 + 4), 0.55, 0.85));
    if (n[2] > 0.8) out.lerp(noise(u * 2.3, v * 2.3) > 0.55 ? MOSS : PLASTER, 0.55);
    else {
      // Black under each ledge, green and black again where the wall stands in the wet.
      out.lerp(SOOT, 0.75 * Math.max(0, 1 - Math.max(0, top - y) / (0.35 + run)));
      out.lerp(MOSS, 0.55 * Math.max(0, 1 - y / 0.7) * patch);
    }
    return out.lerp(WORN, worn * (0.35 + 0.65 * noise(along * 4.1, y * 3.7)));
  }

  /** Flat piece that faces `out`, whatever way its corners run. */
  piece(corners: readonly Vec[], out: Vec, worn = 0, top = 99, dark = false): void {
    const points = corners.map((p) => this.rough(p));
    const [a, b, c] = points as [Vec, Vec, Vec];
    const [e, f] = [[b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]] as [Vec, Vec];
    const cross: Vec = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
    const size = Math.hypot(...cross);
    if (size < 1e-6) return;
    const sign = cross[0] * out[0] + cross[1] * out[1] + cross[2] * out[2] < 0 ? -1 : 1;
    const n: Vec = [(sign * cross[0]) / size, (sign * cross[1]) / size, (sign * cross[2]) / size];
    const order = sign < 0 ? [...points].reverse() : points;
    for (let i = 1; i < order.length - 1; i += 1) {
      for (const p of [order[0]!, order[i]!, order[i + 1]!]) {
        this.position.push(p[0], p[2], -p[1]);
        this.normal.push(n[0], n[2], -n[1]);
        (dark ? HOLE : this.stain(p, n, worn, top)).toArray(this.color, this.color.length);
      }
    }
  }

  /** Four-cornered face cut into a grid. */
  face([a, b, c, d]: readonly [Vec, Vec, Vec, Vec], out: Vec, worn = 0, top = 99, rows?: number, columns?: number): void {
    const length = (p: Vec, q: Vec) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    const [nu, nv] = [Math.max(length(a, b), length(d, c)), Math.min(3.2, Math.max(length(a, d), length(b, c)))].map((x) => Math.max(1, Math.round(x / this.cell))) as [number, number];
    const [across, up] = [columns ?? nu, rows ?? nv];
    const at = (i: number, j: number) => [0, 1, 2].map((k) => mix(mix(a[k]!, b[k]!, i / across), mix(d[k]!, c[k]!, i / across), j / up)) as Vec;
    for (let i = 0; i < across; i += 1) for (let j = 0; j < up; j += 1) this.piece([at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)], out, worn, top);
  }

  /** Walls from ring to ring, going up through the given [ring, height] stages, with a lid. Short facets are worn corners. */
  stack(stages: ReadonlyArray<readonly [ring: readonly Point[], y: number]>, { worn = 0, lid = true, top = 99 } = {}): void {
    // Every stage gets the same columns, so no gaps open between them.
    const columns = stages[0]![0].map((_, i) => Math.max(1, Math.round(Math.max(...stages.map(([ring]) => {
      const [a, b] = [ring[i]!, ring[(i + 1) % ring.length]!];
      return Math.hypot(b[0] - a[0], b[1] - a[1]);
    })) / this.cell)));
    for (let k = 0; k < stages.length - 1; k += 1) {
      const [[low, y0], [high, y1]] = [stages[k]!, stages[k + 1]!];
      const middle = low.reduce((sum, p) => [sum[0] + p[0] / low.length, sum[1] + p[1] / low.length] as Point, [0, 0] as Point);
      low.forEach((a, i) => {
        const next = (i + 1) % low.length;
        const [b, c, d] = [low[next]!, high[next]!, high[i]!];
        const [du, dv] = [b[0] - a[0], b[1] - a[1]];
        const wide = Math.max(Math.hypot(du, dv), Math.hypot(c[0] - d[0], c[1] - d[1]));
        if (wide < 1e-4) return;
        // On a nearly level step, "outwards" is up or down.
        const spread = Math.hypot(c[0] - middle[0], c[1] - middle[1]) - Math.hypot(b[0] - middle[0], b[1] - middle[1]);
        const out: Vec = Math.abs(y1 - y0) < 0.02 ? [0, 0, spread > 0 ? -1 : 1] : [dv, -du, 0];
        this.face([[...a, y0], [...b, y0], [...c, y1], [...d, y1]], out, wide < 0.1 ? Math.max(worn, 0.5) : worn, top, undefined, columns[i]);
      });
    }
    if (lid) this.lid(...stages[stages.length - 1]!, worn);
  }

  lid(ring: readonly Point[], y: number, worn = 0): void {
    const middle: Vec = [ring.reduce((sum, p) => sum + p[0], 0) / ring.length, ring.reduce((sum, p) => sum + p[1], 0) / ring.length, y];
    if (ring.length === 4) return this.face([[...ring[0]!, y], [...ring[1]!, y], [...ring[2]!, y], [...ring[3]!, y]], [0, 0, 1], worn);
    ring.forEach((p, i) => this.piece([middle, [...p, y], [...ring[(i + 1) % ring.length]!, y]], [0, 0, 1], worn));
  }

  /** Wall with real holes and broken edges. */
  slab({ s, y, at, solid, open, top }: Slab): void {
    const filled = (i: number, j: number) => i >= 0 && j >= 0 && i < s.length - 1 && j < y.length - 1 && solid((s[i]! + s[i + 1]!) / 2, (y[j]! + y[j + 1]!) / 2);
    const [o, back] = [at(0, 0, 0), at(0, 0, 1)];
    const out: Vec = [o[0] - back[0], o[1] - back[1], 0];
    const inwards: Vec = [-out[0], -out[1], 0];
    const side = at(1, 0, 0);
    const [du, dv] = [side[0] - o[0], side[1] - o[1]];
    for (let i = 0; i < s.length - 1; i += 1) {
      for (let j = 0; j < y.length - 1; j += 1) {
        const [s0, s1, y0, y1] = [s[i]!, s[i + 1]!, y[j]!, y[j + 1]!];
        const across = (t: number): Vec[] => [at(s0, y0, t), at(s1, y0, t), at(s1, y1, t), at(s0, y1, t)];
        if (!filled(i, j)) {
          if (!open) this.piece(across(0.6), out, 0, top, true);
          continue;
        }
        this.piece(across(0), out, 0, top);
        if (open) this.piece(across(1), inwards, 0, top);
        const rim = (p: [number, number], q: [number, number], facing: Vec) => this.piece([at(...p, 0), at(...q, 0), at(...q, 1), at(...p, 1)], facing, 0.08, top);
        if (!filled(i - 1, j)) rim([s0, y0], [s0, y1], [-du, -dv, 0]);
        if (!filled(i + 1, j)) rim([s1, y0], [s1, y1], [du, dv, 0]);
        if (!filled(i, j + 1)) rim([s0, y1], [s1, y1], [0, 0, 1]);
        if (j > 0 && !filled(i, j - 1)) rim([s0, y0], [s1, y0], [0, 0, -1]);
      }
    }
  }

  /** Small irregular lump of plaster or brick. */
  chip(u: number, v: number, y: number, size: number): void {
    if (!this.m.detailed) return;
    const turn = hash(u * 9, v * 7) * 3;
    const ring = (r: number, seed: number) => circle(1, 5, 0, 0, turn).map(([a, b], i): Point => [u + a * r * (0.7 + 0.6 * hash(i, u * 5 + seed)), v + b * r * (0.7 + 0.6 * hash(i + 9, v * 5 + seed))]);
    this.stack([[ring(size, 1), y - 0.03], [ring(size * 0.7, 2), y + size * (0.6 + 0.6 * hash(u, v))]], { worn: 0.3 });
  }

  finish(): void {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.color, 3));
    this.m.mesh('concrete', geometry);
  }
}

/** Box with its corners cut off by `cut`. */
function chamfered(u0: number, u1: number, v0: number, v1: number, cut: number): Point[] {
  return [[u0 + cut, v0], [u1 - cut, v0], [u1, v0 + cut], [u1, v1 - cut], [u1 - cut, v1], [u0 + cut, v1], [u0, v1 - cut], [u0, v0 + cut]];
}

/** Crown of a turret: battlements folded around every corner of the ring, narrower towards the top. */
function crown(w: Masonry, ring: readonly Point[], y0: number, y1: number, thick: number, reach: number, detailed: boolean): void {
  const inner = insetRing(ring, thick);
  ring.forEach((corner, i) => {
    const [before, after] = [ring[(i + ring.length - 1) % ring.length]!, ring[(i + 1) % ring.length]!];
    const [inBefore, inCorner, inAfter] = [inner[(i + ring.length - 1) % ring.length]!, inner[i]!, inner[(i + 1) % ring.length]!];
    const towards = (a: Point, b: Point, d: number): Point => {
      const t = Math.min(0.46, d / Math.hypot(b[0] - a[0], b[1] - a[1]));
      return [mix(a[0], b[0], t), mix(a[1], b[1], t)];
    };
    const stage = (d: number): Point[] => [towards(corner, before, d), corner, towards(corner, after, d), towards(inCorner, inAfter, d), inCorner, towards(inCorner, inBefore, d)];
    const high = y1 - 0.09 * hash(corner[0] * 3, corner[1] * 5);
    w.stack([[stage(reach), y0], ...(detailed ? [[stage(reach * 0.72), mix(y0, high, 0.45)] as const] : []), [stage(reach * 0.55), high]], { worn: 0.12 });
  });
}

/** Battlement of brick courses that get shorter towards the top. */
function stepped(w: Masonry, u: number, v: number, y: number, width: number, height: number, thick: number, courses: number, tip: number, turned = false): void {
  for (let i = 0; i < courses; i += 1) {
    const half = mix(width, tip, i / Math.max(1, courses - 1)) / 2 + (hash(u + i, v) - 0.5) * 0.025;
    const ring = turned ? rect(u - thick / 2, u + thick / 2, v - half, v + half) : rect(u - half, u + half, v - thick / 2, v + thick / 2);
    w.stack([[ring, y + (height * i) / courses - 0.05], [ring, y + (height * (i + 1)) / courses]], { worn: 0.08 + 0.05 * i });
  }
}

/** Leaves that shoot up from one point and arch over. Two colors: at the foot and at the tip. */
function spiky(m: ModelBuilder, u: number, v: number, y: number, length: number, blades: number, width: number, foot: string, tip: string, upright = 0.5, joints = m.detailed ? 3 : 2): void {
  const count = Math.ceil(blades * (m.detailed ? 0.75 : 0.25));
  const [position, normal, colors]: [number[], number[], number[]] = [[], [], []];
  const [low, high] = [color(foot), color(tip)];
  for (let i = 0; i < count; i += 1) {
    const angle = i * 2.4 + hash(u, v) * 6;
    const rise = upright + (1.15 - upright) * hash(i, u * 7);
    const reach = length * (0.75 + 0.4 * hash(v * 3, i));
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const wide = width * (m.detailed ? 1 : 1.9);
    const at = (t: number, side: number): number[] => {
      const out = reach * t * (1.05 - rise * 0.62) + 0.03;
      const half = side * wide * Math.sin(Math.PI * Math.min(1, 0.2 + 0.8 * t)) * 0.5;
      return [u + cos * out - sin * half, y + reach * (rise * t - 0.62 * t * t), -(v + sin * out + cos * half)];
    };
    const tone = (t: number) => low.clone().lerp(high, Math.min(1, t * 1.15)).multiplyScalar(0.72 + 0.5 * hash(i, 5));
    for (let n = 0; n < joints; n += 1) {
      const [t0, t1] = [n / joints, (n + 1) / joints];
      const quad = [[t0, -1], [t0, 1], [t1, 1], [t1, -1]] as const;
      // Both sides of the leaf, lit like the soft ball that the plant forms.
      const order = n === joints - 1 ? [0, 1, 2, 2, 1, 0] : [0, 1, 2, 0, 2, 3, 2, 1, 0, 3, 2, 0];
      for (const k of order) {
        const [t, side] = quad[k]!;
        position.push(...at(t, side));
        normal.push(cos * 0.6, 0.8, -sin * 0.6);
        tone(t).toArray(colors, colors.length);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  m.mesh('skin', geometry);
}

const weed = (m: ModelBuilder, u: number, v: number, y: number, size: number): void => {
  if (m.detailed) spiky(m, u, v, y, size, 6, 0.05, '#4c5a2a', hash(u, v) > 0.5 ? '#9a8a4d' : '#7d9143', 0.45, 2);
};

const croton = (m: ModelBuilder, u: number, v: number, size: number): void => {
  const y = m.ground(u, v) + 0.15;
  spiky(m, u, v, y, size, 18, 0.14, '#8a8a1e', hash(u, v) > 0.3 ? '#f2bd1c' : '#d9d04a', 0.75, 2);
};

/** Bare bricks where the plaster has fallen off a wall that faces n. */
function bricks(m: ModelBuilder, u: number, v: number, y: number, n: Point, rows: number, columns: number): void {
  if (!m.detailed) return;
  const along: Point = [-n[1], n[0]];
  for (let row = 0; row < rows; row += 1) {
    for (let k = 0; k < columns; k += 1) {
      if (hash(row + u, k + y) < 0.22 && (k === 0 || k === columns - 1 || row === 0 || row === rows - 1)) continue;
      const s = (k - columns / 2 + (row % 2) * 0.5) * 0.23;
      const out = 0.028 + 0.016 * hash(k, row);
      const at = (a: number, o: number): Point => [u + along[0] * a + n[0] * o, v + along[1] * a + n[1] * o];
      const [low, high, tint] = [y + row * 0.085, y + row * 0.085 + 0.076, pick(BRICKS, hash(k + 3, row + u))];
      m.quad('concrete', tint, [...at(s, out), low], [...at(s + 0.21, out), low], [...at(s + 0.21, out), high], [...at(s, out), high]);
      m.quad('concrete', tint, [...at(s, out), high], [...at(s + 0.21, out), high], [...at(s + 0.21, -0.03), high], [...at(s, -0.03), high]);
    }
  }
}

function archway(m: ModelBuilder, w: Masonry): void {
  // The arch is part of a circle. x runs to the right for someone who stands in front, z backwards.
  const [half, spring, top] = [1.72, 2.78, 3.8];
  const radius = (half ** 2 + (top - spring) ** 2) / (2 * (top - spring));
  const middle = top - radius;
  const open = Math.asin(half / radius);
  const steps = m.detailed ? 22 : 8;
  const on = (i: number, r = radius): Point => {
    const angle = -open + (i / steps) * 2 * open;
    return [Math.sin(angle) * r, middle + Math.cos(angle) * r];
  };
  const [front, rear, eaves] = [-2.72, -1.56, 4.52];
  for (let i = 0; i < steps; i += 1) {
    const [a, b, c, d] = [on(i), on(i + 1), on(i + 1, radius + 0.33), on(i, radius + 0.33)];
    for (const [z, facing] of [[front, -1], [rear, 1]] as const) {
      const lip = z + facing * 0.06;
      w.face([[a[0], z, a[1]], [b[0], z, b[1]], [b[0], z, eaves], [a[0], z, eaves]], [0, facing, 0], 0, eaves, m.detailed ? 3 : 1);
      w.piece([[a[0], lip, a[1]], [b[0], lip, b[1]], [c[0], lip, c[1]], [d[0], lip, d[1]]], [0, facing, 0], 0.1 + 0.1 * hash(i, 4));
      w.piece([[d[0], lip, d[1]], [c[0], lip, c[1]], [c[0], z, c[1]], [d[0], z, d[1]]], [0, 0, 1], 0.6);
    }
    w.face([[a[0], front - 0.06, a[1]], [b[0], front - 0.06, b[1]], [b[0], rear + 0.06, b[1]], [a[0], rear + 0.06, a[1]]], [-a[0], 0, middle - a[1]], 0.1);
  }
  for (const s of [-1, 1]) for (const [z, facing] of [[front, -1], [rear, 1]] as const) w.face([[s * half, z, spring], [s * 2, z, spring], [s * 2, z, eaves], [s * half, z, eaves]], [0, facing, 0], 0, eaves, m.detailed ? 3 : 1);
  // Three corbelled courses, the parapet and one battlement on each side of the middle.
  const band = (o: number) => rect(-1.95, 1.95, front - o, rear + o);
  w.stack([[band(-0.04), eaves - 0.05], [band(0.05), eaves - 0.02], [band(0.05), 4.62], [band(0.1), 4.622], [band(0.1), 4.71], [band(0.17), 4.712], [band(0.17), 4.82], [band(0.1), 4.822], [band(0.12), 5.05]], { worn: 0.12, top: 4.9 });
  for (const s of [-1, 1]) {
    for (const z of [front + 0.03, rear - 0.03]) {
      const ring = (a: number) => rect(s * 1.06 - a, s * 1.06 + a, z - 0.15, z + 0.15);
      w.stack([[ring(0.25), 5.03], [ring(0.19), 5.24], [ring(0.13), 5.48 - 0.06 * hash(s, z)]], { worn: 0.15 });
    }
  }
  // The small cup-shaped turret on its spreading foot.
  const z = (front + rear) / 2;
  const foot = (a: number, b: number) => chamfered(-a, a, z - b, z + b, 0.05);
  w.stack([[foot(0.74, 0.62), 5.03], [foot(0.66, 0.58), 5.2], [foot(0.42, 0.42), 5.5], [foot(0.36, 0.36), 5.62]], { worn: 0.1 });
  const cup = (r: number) => circle(r, 8, 0, z, 0.2);
  w.stack([[cup(0.3), 5.6], [cup(0.3), 5.72], [cup(0.36), 5.76], [cup(0.38), 5.82], [cup(0.47), 5.95], [cup(0.48), 6.12]], { worn: 0.15 });
  crown(w, circle(0.48, 6, 0, z, 0.35), 6.1, 6.46, 0.17, 0.17, m.detailed);
}

/** One side of the gate: buttress, corner turret, wing and the guardroom behind it. s is -1 on the left and 1 on the right. */
function flank(m: ModelBuilder, w: Masonry, s: -1 | 1): void {
  const cell = m.detailed ? 0.42 : 1.4;
  const span = (a: number, b: number, z0: number, z1: number, cut = 0): Point[] => {
    const [l, r] = [Math.min(s * a, s * b), Math.max(s * a, s * b)];
    return cut ? chamfered(l, r, z0, z1, cut) : rect(l, r, z0, z1);
  };

  // Buttress: leans back a little and has a slit under a small cross-bar.
  const [z0, z1] = [-3.24, -1.12];
  const cut = 0.05;
  w.stack([[span(1.62, 3.3, z0 + 0.03, z1, cut), -FOUNDATION_M], [span(1.62, 3.3, z0 + 0.03, z1, cut), 0], [span(1.68, 3.22, z0 + 0.13, z1 - 0.08, cut), 2.45]], { lid: false, top: 2.5 });
  const slit = (x: number, y: number) => Math.abs(x) < 0.06 ? y > 1.12 && y < 1.72 : Math.abs(x) < 0.17 && y > 1.5 && y < 1.6;
  w.slab({
    s: cuts(-0.56, 0.56, cell, m.detailed ? [-0.17, -0.06, 0.06, 0.17] : [-0.06, 0.06]),
    y: cuts(0.12, 2.32, cell, m.detailed ? [1.12, 1.5, 1.6, 1.72] : [1.12, 1.72]),
    at: (x, y, t) => [s * 2.46 + x, z0 + 0.03 + y * 0.041 - 0.05 + t * 0.046, y],
    solid: (x, y) => !slit(x, y), open: false, top: 2.5,
  });
  const cap = (o: number) => span(1.68 - o, 3.22 + o, z0 + 0.13 - o, z1 - 0.08 + o, cut);
  w.stack([[cap(0.03), 2.43], [cap(0.04), 2.5], [cap(0.13), 2.6], [cap(0.16), 2.62], [cap(0.17), 2.8], [cap(-0.02), 2.95]], { worn: 0.28, top: 2.62 });

  // Corner turret: a long octagon that stands on the buttress, corbelled out under its crown.
  const turret = (o: number) => chamfered(s * 2.42 - 0.6 - o, s * 2.42 + 0.6 + o, -3 - o, -1.28 + o, 0.28 + o * 0.5);
  w.stack([[turret(0), 2.9], [turret(0), 4.5], [turret(0.06), 4.52], [turret(0.06), 4.62], [turret(0.12), 4.64], [turret(0.12), 4.72], [turret(0.19), 4.74], [turret(0.19), 4.84], [turret(0.15), 4.86], [turret(0.2), 5.12]], { worn: 0.05, top: 4.7 });
  crown(w, turret(0.2), 5.1, 5.62, 0.24, 0.27, m.detailed);
  // Stumps of an older parapet on the cap.
  for (const [i, z] of [-2.86, -2.35, -1.9, -1.45].entries()) w.stack([[span(3.0, 3.22, z - 0.15, z + 0.15, 0.03), 2.86], [span(3.02, 3.2, z - 0.13, z + 0.13, 0.03), 3.1 + 0.22 * hash(i, s)]], { worn: 0.3 });
  weed(m, s * 3.14, -3.02, 2.9, 0.42);
  weed(m, s * 1.8, -3.1, 2.88, 0.34);
  weed(m, s * 2.86, -2.9, 4.86, 0.26);

  // Front wall of the wing, with slits that let the sky through.
  const [near, far] = [3, 6.62];
  const slots = [0, 1, 2, 3, 4].map((i) => 3.72 + i * 0.6);
  const inSlot = (x: number, y: number) => y > 3.0 && y < 3.13 && slots.some((c) => Math.abs(x - c) < 0.15);
  w.slab({
    s: cuts(near, far, cell, [...slots.flatMap((c) => [c - 0.15, c + 0.15]), far - 0.06]),
    y: [-FOUNDATION_M, ...cuts(0, 3.42, cell, [3.0, 3.13])],
    at: (x, y, t) => [s * x, -2 + t * 0.48, y],
    solid: (x, y) => !inSlot(x, y), open: true, top: 3.4,
  });
  // End wall: three openings under the ledge, and the back corner has come down in steps.
  const back = 2.48;
  const windows = [-0.75, 0.1, 0.9];
  const broken = (z: number) => z < 1.25 ? 3.42 : z < 2.05 ? 3.42 - (z - 1.25) * 1.25 - 0.25 + 0.16 * hash(Math.round(z * 6), 3) : z < 2.3 ? 2.12 : 2.52;
  w.slab({
    s: cuts(-1.52, back, m.detailed ? 0.3 : 1.3, [...windows.flatMap((c) => [c - 0.22, c + 0.22]), 1.25, 1.41, 1.57, 1.73, 1.89, 2.05, 2.3]),
    y: [-FOUNDATION_M, ...cuts(0, 3.42, cell, [2.12, 2.3, 2.52, 2.67, 2.85, 2.94, 3.18])],
    at: (z, y, t) => [s * (far - t * 0.42), z, y],
    solid: (z, y) => y < broken(z) && !(y > 2.94 && y < 3.18 && windows.some((c) => Math.abs(z - c) < 0.22)), open: true, top: 3.4,
  });
  // Double ledge around both walls, and what is left of the battlements on it.
  const ledge = (o: number, a: number, b: number) => [span(near, far + o, -2 - o, -1.46 + a), span(far - 0.46 - a, far + o, -1.5, b)] as const;
  for (const [o, y0, y1] of [[0.06, 3.38, 3.47], [0.13, 3.47, 3.6]] as const) for (const ring of ledge(o, 0.04, 1.3)) w.stack([[insetRing(ring, 0.09), y0 - 0.03], [ring, y0], [ring, y1]], { worn: 0.2, top: 3.5 });
  if (s > 0) {
    for (const x of [4.22, 4.94, 5.66, 6.32]) stepped(w, s * x, -1.76, 3.6, 0.64, 0.56 + 0.08 * hash(x), 0.4, m.detailed ? 6 : 3, 0.12);
    w.stack([[span(3.05, 3.84, -1.98, -1.5), 3.6], [span(3.05, 3.7, -1.96, -1.55), 3.7]], { worn: 0.2 });
  } else {
    for (const x of [3.42, 4.12, 4.82, 5.52, 6.3]) stepped(w, s * x, -1.76, 3.6, 0.6, 0.5 + 0.06 * hash(x), 0.4, m.detailed ? 4 : 2, 0.3);
  }
  stepped(w, s * 6.4, 0.1, 3.6, 1.15, 0.62, 0.36, m.detailed ? 6 : 2, 0.3, true);
  for (const [a, b, high] of [[-1.5, -1.05, 0.2], [-1.05, -0.62, 0.26], [0.7, 1, 0.24], [1, 1.28, 0.13]] as const) w.stack([[span(6.24, 6.62, a, b), 3.6], [span(6.27, 6.58, a + 0.03, b - 0.02), 3.6 + high]], { worn: 0.25 });
  for (let i = 0; i < 12; i += 1) {
    w.chip(s * (3.3 + 3.2 * hash(i, 2 + s)), -1.95 + 0.4 * hash(i, 7), 3.6, 0.05 + 0.05 * hash(i, 11));
    if (i < 6) w.chip(s * (6.28 + 0.3 * hash(i, 3)), -1.3 + 2.5 * hash(i, 8 + s), 3.62, 0.05 + 0.06 * hash(i, 1));
  }

  // Thicker foot with a sloping top; this is the measured outline.
  const wide = 6.86;
  const low = [[3.9, 4.24], [5.5, 5.84]] as const;
  const footY = [-FOUNDATION_M, ...cuts(0, 1.36, cell, [0.5, 0.6])];
  w.slab({ s: cuts(near, wide, cell, [...low.flat(), wide - 0.06]), y: footY, at: (x, y, t) => [s * x, -2.2 + t * 0.19, y], solid: (x, y) => !(y > 0.5 && y < 0.6 && low.some(([a, b]) => x > a && x < b)), open: false, top: 1.36 });
  const vents = [[0.35, 0.85, 0.42, 0.92], [1.45, 1.75, 0.55, 0.82]] as const;
  w.slab({
    s: cuts(-2.01, back, cell, [...vents.flatMap(([a, b]) => [a, b])]),
    y: [-FOUNDATION_M, ...cuts(0, 1.36, cell, [0.42, 0.55, 0.82, 0.92])],
    at: (z, y, t) => [s * (wide - t * 0.22), z, y],
    solid: (z, y) => !vents.some(([a, b, c, d]) => z > a && z < b && y > c && y < d), open: false, top: 1.36,
  });
  for (const ring of [(o: number) => span(near, wide + o, -2.2 - o, -1.9), (o: number) => span(far - 0.1, wide + o, -1.9, back)]) w.stack([[ring(0), 1.34], [ring(0.03), 1.36], [ring(0.03), 1.45], [ring(-0.2), 1.6]], { worn: 0.3, lid: false });
  for (let i = 0; i < 5; i += 1) weed(m, s * (3.6 + 2.9 * hash(i, s + 5)), -2.12, 1.48, 0.2 + 0.16 * hash(i, 4));
  weed(m, s * 6.78, 1.1, 1.5, 0.36);
  weed(m, s * 6.45, 1.55, 3.0, 0.34);
  weed(m, s * 5.3, -1.7, 3.58, 0.3);

  // Back and inner walls of the guardroom, fallen to an uneven line.
  const fallen = (x: number) => 1.1 + 1.25 * noise(x * 1.7 + s * 5, 3) + 0.35 * hash(Math.round(x * 4), s);
  const rows = [-FOUNDATION_M, ...cuts(0, 2.6, m.detailed ? 0.3 : 1.3)];
  w.slab({ s: cuts(3.3, far - 0.42, m.detailed ? 0.36 : 1.1), y: rows, at: (x, y, t) => [s * x, back - t * 0.4, y], solid: (x, y) => y < fallen(x) && !(x > 4.3 && x < 5.2), open: true, top: 9 });
  w.slab({ s: cuts(-1.14, back, m.detailed ? 0.36 : 1.3), y: rows, at: (z, y, t) => [s * (3.3 - t * 0.38), z, y], solid: (z, y) => y < fallen(z + 20) + 0.2, open: true, top: 9 });
  m.drape('grass', '#6b6a3a', span(3.3, 6.2, -1.5, 2.1), 0.2, 4);
  for (let i = 0; i < 9; i += 1) w.chip(s * (3.6 + 2.4 * hash(i, 21)), -1.2 + 3 * hash(i, 22 + s), m.ground(s * 5, 0) + 0.2, 0.08 + 0.12 * hash(i, 23));
  for (let i = 0; i < 5; i += 1) weed(m, s * (3.7 + 2.3 * hash(i, 31)), -1.1 + 2.8 * hash(i, 32 + s), m.ground(s * 5, 0) + 0.18, 0.5);

  bricks(m, s * 6.62, -1.76, 1.7, [s, 0], 11, 2);
  bricks(m, s * 6.9, -0.2, 1.36, [s, 0], 2, 4);
  bricks(m, s * 3.9, -2.2, 0.72, [0, -1], 5, 4);
}

/** Lamp on a block in the lawn that shines on the front. */
function floodlight(m: ModelBuilder, u: number, v: number, aim: Point): void {
  const y = m.ground(u, v) + 0.2;
  m.block(rect(u - 0.16, u + 0.16, v - 0.13, v + 0.13), y - 0.3, y + 0.16, '#8d887d', undefined, 'concrete');
  const [du, dv] = [aim[0] - u, aim[1] - v].map((d) => d / Math.hypot(aim[0] - u, aim[1] - v)) as Point;
  const along = (d: number, up: number): Vec => [u + du * d, v + dv * d, y + up];
  if (m.detailed) {
    m.bar('paint', METAL, along(0, 0.14), along(0, 0.3), 0.03, 0.03, 5);
    m.bar('paint', '#5c6266', along(-0.08, 0.26), along(0.1, 0.37), 0.05, 0.06, 7);
    m.bar('paint', '#c9cdd0', along(0.1, 0.37), along(0.22, 0.44), 0.06, 0.11, 7);
  }
  m.bar('lamp', '#ffe2b0', along(0.2, 0.43), along(0.235, 0.452), 0.1, 0.02, 7);
}

/** Old naval gun: a plugged barrel that lies with its trunnions on two concrete blocks. Its muzzle points along -v. */
function gun(m: ModelBuilder): void {
  const profile = [[0, -1.5], [0.12, -1.5], [0.15, -1.4], [0.1, -1.3], [0.27, -1.22], [0.335, -1.1], [0.34, -0.55], [0.36, -0.53], [0.36, -0.45], [0.325, -0.43], [0.305, 0.5], [0.325, 0.52], [0.325, 0.58], [0.29, 0.6], [0.225, 2.02], [0.25, 2.04], [0.25, 2.1], [0.225, 2.12], [0.235, 2.3], [0.285, 2.5], [0.285, 2.56], [0.25, 2.585], [0.25, 2.565], [0.19, 2.565], [0.19, 2.59], [0.13, 2.59], [0.13, 2.57], [0, 2.57]] as const;
  const barrel = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), m.detailed ? 22 : 8);
  // Along -v is +z in the mesh; the muzzle is raised.
  m.mesh('paint', tinted(barrel.rotateX(Math.PI / 2 - 0.21).translate(0, 0.72, 0), '#1c1e21'));
  m.bar('paint', '#1c1e21', [-0.58, 0, 0.74], [0.58, 0, 0.74], 0.1, 0.1, 10);
  for (const s of [-1, 1]) {
    m.within(s * 0.46, 0, 0, 90, () => m.extrude('stone', '#a39d90', [[-0.95, -0.4], [0.95, -0.4], [0.95, 0.1], [0.5, 0.66], [-0.5, 0.66], [-0.95, 0.1]], -0.17, 0.17));
    m.disc(s * 0.58, 0, 0.74, 0.1, [s, 0], '#2a2d30', 'paint', 1, 10);
  }
}

/** Bronze plaque on a sloping stone block. The text is only hinted at. */
function marker(m: ModelBuilder, w: Masonry, u: number, v: number): void {
  const y = m.ground(u, v) + 0.18;
  w.stack([[chamfered(u - 0.5, u + 0.5, v - 0.3, v + 0.3, 0.04), y - 0.5], [chamfered(u - 0.5, u + 0.5, v - 0.3, v + 0.3, 0.04), y + 0.12], [chamfered(u - 0.4, u + 0.4, v - 0.2, v + 0.24, 0.04), y + 0.14], [chamfered(u - 0.38, u + 0.38, v - 0.12, v + 0.2, 0.04), y + 1.05]], { worn: 0.35 });
  // The front of the block leans back by 8 cm over its height; the plaque lies along it.
  const at = (x: number, up: number, out: number): Vec => [u + x, v - 0.2 + (up - 0.14) * 0.088 - out, y + up];
  const plate = (x0: number, x1: number, y0: number, y1: number, out: number, tint: string) => {
    m.quad('bronze', tint, at(x0, y0, out), at(x1, y0, out), at(x1, y1, out), at(x0, y1, out));
    if (!m.detailed) return;
    m.quad('bronze', tint, at(x0, y1, out), at(x1, y1, out), at(x1, y1, 0), at(x0, y1, 0));
    m.quad('bronze', tint, at(x1, y0, out), at(x1, y0, 0), at(x1, y1, 0), at(x1, y1, out));
    m.quad('bronze', tint, at(x0, y0, 0), at(x0, y0, out), at(x0, y1, out), at(x0, y1, 0));
  };
  plate(-0.31, 0.31, 0.3, 0.95, 0.035, '#7d6a3c');
  if (!m.detailed) return;
  plate(-0.275, 0.275, 0.335, 0.915, 0.065, '#3f4a3c');
  for (let i = 0; i < 6; i += 1) {
    const half = i === 0 ? 0.2 : 0.17 + 0.07 * hash(i, 3);
    plate(-half, half, 0.82 - i * 0.078, 0.85 - i * 0.078 + (i ? 0 : 0.025), 0.095, '#b89a5a');
  }
}

function grounds(m: ModelBuilder, w: Masonry): void {
  // Worn driveway: slabs of slightly different age, open joints and a few mended places.
  const tones = ['#77746e', '#6d6a65', '#7f7b73', '#726f6b'];
  const ends = [-10.4, -7.4, -4.4, -1.4, 1.6, 4.6, 7.8, 11];
  for (let i = 0; i < ends.length - 1; i += 1) {
    for (const [k, [a, b]] of ([[-1.9, 0], [0, 1.9]] as const).entries()) m.drape('asphalt', pick(tones, hash(i, k + 2)), rect(a, b, ends[i]!, ends[i + 1]!), 0.17, 3.2);
    if (m.detailed) m.drape('asphalt', '#2f2d29', rect(-1.9, 1.9, ends[i]! - 0.016, ends[i]! + 0.016), 0.2, 2);
  }
  if (m.detailed) {
    m.drape('asphalt', '#2f2d29', rect(-0.014, 0.014, -10.4, 11), 0.2, 3.2);
    for (const [u, v, du, dv] of [[0.9, -6, 0.5, 0.35], [-1.1, -3.6, 0.35, 0.5], [-0.8, 3.2, 0.55, 0.4], [1.2, 0.4, 0.3, 0.6]] as const) m.drape('asphalt', '#5d5b57', chamfered(u - du, u + du, v - dv, v + dv, 0.12), 0.21, 3);
    for (let i = 0; i < 9; i += 1) weed(m, (i % 2 ? 1 : -1) * (1.82 - 0.06 * hash(i, 2)), -9 + i * 2.1, m.ground(0, -9 + i * 2.1) + 0.17, 0.16 + 0.12 * hash(i, 6));
  }

  for (const s of [-1, 1] as const) {
    const span = (a: number, b: number, z0: number, z1: number) => rect(Math.min(s * a, s * b), Math.max(s * a, s * b), z0, z1);
    m.drape('grass', '#7d7a40', span(2, 13.2, -8, -2.1), 0.22, 3.8);
    m.drape('grass', '#7d7a40', span(7, 13.2, -2.1, 4), 0.21, 3);
    m.drape('grass', '#6d6f38', span(2, 7, 2.4, 9.6), 0.2, 4);
    m.drape('concrete', '#8f8a7f', span(1.9, 3.4, -1.3, 2.4), 0.16, 4);
    m.drape('concrete', '#8f8a7f', span(1.9, 13.5, -10.2, -8.1), 0.16, 3);
    m.kerb([[s * 2, -3.3], [s * 2, -8.1], [s * 13.3, -8.1]], 0.3, 0.36, '#6a645a');
    m.kerb([[s * 2.4, -10.3], [s * 13.5, -10.3]], 0.24, 0.24, '#d9a72a', 'paint');
    // Bricks on edge along the top of the kerb; some still have white paint.
    if (m.detailed) {
      for (let i = 0; i < 72; i += 1) {
        const x = s * (1.9 + i * 0.116);
        const y = m.ground(x, -8.1) + 0.36 + 0.012 * hash(i, 9);
        const tint = noise(i * 0.13, s + 2) > 0.72 && hash(i, 4) > 0.25 ? '#cdc7bc' : pick(BRICKS, hash(i, s));
        const [a, b] = [Math.min(x, x + s * 0.1), Math.max(x, x + s * 0.1)];
        m.quad('concrete', tint, [a, -8.28, y + 0.07], [b, -8.28, y + 0.07], [b, -7.92, y + 0.07], [a, -7.92, y + 0.07]);
        m.quad('concrete', tint, [a, -8.28, y - 0.02], [b, -8.28, y - 0.02], [b, -8.28, y + 0.07], [a, -8.28, y + 0.07]);
      }
    } else m.kerb([[s * 1.9, -8.1], [s * 13.3, -8.1]], 0.36, 0.43, '#664438');

    // Shrub before each buttress and long-leaved plants at the corner of the wing.
    const at = (u: number, v: number) => m.ground(s * u, v) + 0.18;
    spiky(m, s * 2.75, -3.75, at(2.75, -3.75), 0.85, 34, 0.13, '#4f6a2c', '#9fb04c', 0.85);
    clump(m, s * 2.75, -3.72, at(2.75, -3.75), 0.3, '#5e7434');
    spiky(m, s * 7.75, -2.5, at(7.75, -2.5), 1.75, 56, 0.1, '#6f7f3c', '#8fae48', 0.72);
    spiky(m, s * 8.7, -3.1, at(8.7, -3.1), 1.15, 40, 0.08, '#6f7f3c', '#c3c77a', 0.72);
    for (let i = 0; i < 8; i += 1) weed(m, s * (3.5 + 3.2 * hash(i, 41 + s)), -2.32 - 0.1 * hash(i, 42), at(5, -2.4), 0.22 + 0.2 * hash(i, 43));
    // Reddish cordylines along the foot of the end wall.
    for (let i = 0; i < 5; i += 1) spiky(m, s * 7.2, -0.9 + i * 0.75, at(7.2, 0), 0.5, 14, 0.08, '#4a2b2a', '#7d3b3a', 0.8, 2);

    // Yellow crotons behind a low kerb along the drive, as seen through the arch.
    for (let i = 0; i < 8; i += 1) croton(m, s * (2.55 + 0.25 * (i % 2)), 3.1 + i * 0.76, 0.95 + 0.3 * hash(i, s));
    for (let i = 0; i < 3; i += 1) clump(m, s * 3.6, 3.9 + i * 2, m.ground(s * 3.6, 5) + 0.1, 0.5, '#5d7a35');
    m.kerb([[s * 2.05, 2.7], [s * 2.05, 9]], 0.16, 0.3, '#8d887d');
    // Planter wall of concrete blocks past the end of the wing.
    m.kerb([[s * 8.2, 4], [s * 13.3, 4]], 0.3, 0.75, '#99948a', 'wall');
    for (let i = 0; i < 5; i += 1) croton(m, s * (8.7 + i), 4.6, 1.5);
    lampPost(m, s * 2.1, 9.7, 3.6);
    lampPost(m, s * 8.6, 2.4, 3.6);

    floodlight(m, s * 3.7, -5.2, [s * 2.4, -3]);
    floodlight(m, s * 6.6, -5, [s * 5, -2]);
    // The beams: one on turret and arch, one on the wing, one from the back lawn on the end wall.
    m.light(s * 1.9, -5.4, 1.6, 8, 2.4);
    m.light(s * 5.4, -4.6, 0.9, 6, 2.2);
    m.light(s * 9.2, 0.4, 0.8, 5.5, 1.7);
    m.light(s * 1.2, -2.1, 0.7, 4.6, 1.5);
  }
  marker(m, w, -4.2, -6.3);
  // In the photos the gun lies past the right-hand end wall and points at the road.
  m.within(10.6, -3.4, m.ground(10.6, -3.4) + 0.2, 0, () => gun(m));
  tree(m, -5.6, 8, 5.8);
  tree(m, 6.4, 8.4, 4.5);
}

function gate(m: ModelBuilder): void {
  const w = new Masonry(m);
  archway(m, w);
  flank(m, w, -1);
  flank(m, w, 1);
  grounds(m, w);
  w.finish();
}

export const SPANISH_GATE: LandmarkModel = {
  name: 'Spanish Gate',
  height: 6.45,
  lookAt: 2.6,
  source: `Outline: ${OSM}. West gate of the 1885 arsenal: ${HMDB} (hmdb.org/m.asp?m=68100). The front with its arch, buttresses, turrets, battlements and slits, the right-hand end wall, the gun, the brick kerb and the spotlights follow photos on that page and on ${PHOTO}.`,
  guessed: 'The heights, which are scaled from a photo by the measured width. The left end wall, which copies the right one. The back of the gate and the ruined guardrooms. The bronze marker and its place. Where exactly the plants, lamps and spotlights stand.',
  // The front faces the road on the west.
  build: (m) => m.within(0, 0, 0, -90, () => gate(m)),
};
