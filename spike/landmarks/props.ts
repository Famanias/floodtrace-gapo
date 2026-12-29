/** Small things that stand around the landmarks: plants, lamps, vehicles, railings and roof machinery. */
import * as THREE from 'three';
import { circle, hash, insetRing, rect, type ModelBuilder, type Point, type Surface, type Vec } from './kit';
import { tinted } from './shape';

const LEAVES = ['#3f6b2c', '#4d7d35', '#345d29', '#5a8a3c'];
const pick = <T>(list: readonly T[], value: number): T => list[Math.floor(value * list.length) % list.length]!;

/** Lumpy ball of leaves. */
export function clump(m: ModelBuilder, u: number, v: number, y: number, radius: number, color?: string, flat = 0.85): void {
  const seed = hash(u * 3.1, v * 2.7 + y);
  const geometry = new THREE.IcosahedronGeometry(1, m.detailed ? (radius > 1.7 ? 2 : 1) : 0);
  const position = geometry.getAttribute('position');
  const p = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 1) {
    p.fromBufferAttribute(position, i);
    const lump = 1 + 0.2 * Math.sin(p.x * 5.1 + seed * 20) * Math.sin(p.y * 4.3 + seed * 9) + 0.15 * Math.sin(p.z * 7.7 + p.x * 3 + seed * 31);
    p.multiplyScalar(lump * radius * (m.detailed ? 1.08 : 1));
    position.setXYZ(i, p.x, p.y * flat, p.z);
  }
  // Soft shading: every normal simply points away from the middle.
  const normal = geometry.getAttribute('normal');
  for (let i = 0; i < position.count; i += 1) {
    p.fromBufferAttribute(position, i).normalize();
    normal.setXYZ(i, p.x, p.y, p.z);
  }
  m.mesh('leaf', tinted(geometry.translate(u, y + radius * flat * 0.6, -v), color ?? pick(LEAVES, seed)));
}

/** A dark clump covered in single leaves, for crowns that are seen against the sky. */
export function foliage(m: ModelBuilder, u: number, v: number, y: number, radius: number, color?: string, flat = 0.85): void {
  const seed = hash(u * 3.1, v * 2.7 + y);
  const base = color ?? pick(LEAVES, seed);
  if (!m.detailed) {
    clump(m, u, v, y, radius, base, flat);
    return;
  }
  const middle = y + radius * flat * 0.6;
  const core = new THREE.IcosahedronGeometry(radius * 0.82, 0);
  core.scale(1, flat, 1);
  m.mesh('sprig', tinted(core.translate(u, middle, -v), `#${new THREE.Color(base).multiplyScalar(0.55).getHexString()}`));
  const count = Math.round(24 + 22 * radius * radius);
  const [position, normal, tints] = [[] as number[], [] as number[], [] as number[]];
  const [out, along, side, tip] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const tint = new THREE.Color();
  for (let i = 0; i < count; i += 1) {
    // Even spread over the ball, each leaf hanging a little outwards and down.
    const h = 1 - (2 * (i + 0.5)) / count;
    const ring = Math.sqrt(1 - h * h);
    const angle = i * 2.39996 + seed * 6;
    out.set(Math.cos(angle) * ring, h, Math.sin(angle) * ring);
    const roll = hash(i, seed) * Math.PI * 2;
    side.set(-out.z, 0, out.x).normalize();
    along.crossVectors(out, side).multiplyScalar(Math.sin(roll)).addScaledVector(side, Math.cos(roll)).addScaledVector(out, 0.4).addScaledVector(THREE.Object3D.DEFAULT_UP, -0.3).normalize();
    side.crossVectors(along, out).normalize();
    const [length, width] = [(0.38 + 0.32 * hash(seed, i)) * Math.min(1.5, 0.7 + radius * 0.35), 0.19 + 0.1 * hash(i, 3)];
    const start = radius * (0.72 + 0.22 * hash(i, seed * 7));
    const root = out.clone().multiplyScalar(start);
    root.y *= flat;
    tip.copy(root).addScaledVector(along, length * 1.7);
    const waist = root.clone().addScaledVector(along, length * 0.9);
    const left = waist.clone().addScaledVector(side, width * (1 + radius * 0.3));
    const right = waist.addScaledVector(side, -width * (1 + radius * 0.3));
    tint.set(base).multiplyScalar(0.75 + 0.55 * hash(i, 9 + seed) + 0.25 * h);
    for (const p of [root, tip, right, root, left, tip]) {
      position.push(u + p.x, middle + p.y, -v + p.z);
      normal.push(out.x, out.y, out.z);
      tints.push(tint.r, tint.g, tint.b);
    }
  }
  const leaves = new THREE.BufferGeometry();
  for (const [name, values] of [['position', position], ['normal', normal], ['color', tints]] as const) leaves.setAttribute(name, new THREE.Float32BufferAttribute(values, 3));
  m.mesh('sprig', leaves);
}

/** Leafy clumps along a line. */
export function hedge(m: ModelBuilder, line: readonly Point[], y: number, size: number, color?: string): void {
  for (let i = 0; i < line.length - 1; i += 1) {
    const [a, b] = [line[i]!, line[i + 1]!];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const count = Math.max(1, Math.round(length / (size * (m.detailed ? 1.05 : 1.7))));
    for (let n = 0; n < count; n += 1) {
      const t = (n + 0.5) / count;
      const [u, v] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      clump(m, u, v, y, size * (m.detailed ? 0.8 : 1.1) * (1 + 0.35 * hash(u, v)), color);
    }
  }
}

export function arc(radius: number, from: number, to: number, steps: number, u = 0, v = 0): Point[] {
  return Array.from({ length: steps + 1 }, (_, i): Point => {
    const angle = ((from + ((to - from) * i) / steps) * Math.PI) / 180;
    return [u + Math.cos(angle) * radius, v + Math.sin(angle) * radius];
  });
}

export function tree(m: ModelBuilder, u: number, v: number, height: number, color?: string): void {
  const y = m.ground(u, v);
  const lean = (hash(u, v) - 0.5) * 0.12 * height;
  const crown = height * 0.3;
  m.bar('wood', '#6e5c48', [u, v, y - 0.5], [u + lean, v, y + height * 0.55], height * 0.032, height * 0.02, m.detailed ? 7 : 4);
  if (!m.detailed) {
    clump(m, u + lean, v, y + height * 0.5, crown * 1.25, color, 0.95);
    return;
  }
  const turn = hash(v, u) * 6;
  for (let i = 0; i < 4; i += 1) {
    const angle = turn + i * 1.75;
    const [cu, cv, cy] = [u + lean + Math.cos(angle) * crown * 0.62, v + Math.sin(angle) * crown * 0.62, y + height * (0.5 + 0.09 * (i % 2))];
    m.bar('wood', '#6e5c48', [u + lean * 0.8, v, y + height * 0.4], [cu, cv, cy + crown * 0.3], height * 0.014, height * 0.008, 5);
    foliage(m, cu, cv, cy, crown * (0.68 + 0.2 * hash(i, u)), color);
  }
  foliage(m, u + lean, v, y + height * 0.68, crown * 0.72, color);
}

/** Coconut or royal palm: a ringed trunk and arching feather leaves. */
export function palm(m: ModelBuilder, u: number, v: number, height: number, y = m.ground(u, v)): void {
  const seed = hash(u, v);
  const lean = (seed - 0.5) * 0.16 * height;
  const top: Vec = [u + lean, v + lean * 0.4, y + height * 0.82];
  const mid: Vec = [u + lean * 0.35, v + lean * 0.12, y + height * 0.42];
  const sides = m.detailed ? 7 : 4;
  const thick = 0.1 + height * 0.012;
  m.bar('wood', '#8b7d69', [u, v, y - 0.5], mid, thick * 1.3, thick, sides);
  m.bar('wood', '#8b7d69', [mid[0] - lean * 0.02, mid[1], mid[2] - thick * 0.6], top, thick * 1.06, thick * 0.8, sides);
  const fronds = m.detailed ? 13 : 7;
  const steps = m.detailed ? 3 : 2;
  const reach = Math.min(3.4, height * 0.42);
  for (let i = 0; i < fronds; i += 1) {
    const angle = seed * 7 + (i / fronds) * Math.PI * 2 * 1.62;
    const rise = 0.25 + 0.95 * hash(i, seed * 9);
    const length = reach * (0.8 + 0.3 * hash(seed * 5, i));
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const color = pick(['#4b7a33', '#5b8a3a', '#6f9440', '#3d6a2c'], hash(i, u));
    // Each leaf arches up and then hangs, with both halves folded down from the midrib.
    const at = (t: number, side: number): Vec => {
      const out = length * (t - 0.12 * t * t);
      const wide = side * length * 0.17 * Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.93)) ;
      return [top[0] + cos * out - sin * wide, top[1] + sin * out + cos * wide, top[2] + length * (rise * t - 1.25 * t * t) - Math.abs(wide) * 0.7];
    };
    for (let n = 0; n < steps; n += 1) {
      const [t0, t1] = [n / steps, (n + 1) / steps];
      for (const side of [-1, 1]) {
        const [a, b, c, d] = [at(t0, 0), at(t1, 0), at(t1, side), at(t0, side)];
        m.frond(color, a, b, c, d, t0 * length, t1 * length);
      }
    }
  }
}

/** Old-fashioned street lamp with a lantern, or a globe on a plain post. */
export function lampPost(m: ModelBuilder, u: number, v: number, height = 4.2, globe = false, y = m.ground(u, v)): void {
  const color = globe ? '#e8e8e4' : '#23272a';
  const sides = m.detailed ? 8 : 4;
  m.light(u, v, y + height, 11);
  m.block(circle(globe ? 0.16 : 0.24, sides, u, v), y - 0.3, y + 0.5, color, color, 'paint');
  m.bar('paint', color, [u, v, y + 0.4], [u, v, y + height - 0.4], 0.07, 0.05, sides);
  if (globe) {
    m.turned('lamp', '#f6f1e2', [[0.05, height - 0.42], [0.2, height - 0.25], [0.2, height - 0.1], [0.02, height + 0.06]].map(([r, h]): [number, number] => [r!, y + h!]), sides, u, v);
    return;
  }
  m.loft('lamp', '#ffe9bd', circle(0.13, 6, u, v), y + height - 0.4, circle(0.2, 6, u, v), y + height);
  m.loft('paint', color, circle(0.26, 6, u, v), y + height, circle(0.04, 6, u, v), y + height + 0.24);
}

const CAR_COLORS = ['#e9e9e6', '#c9cccf', '#2a2d31', '#8d1f22', '#26466d', '#5c6166', '#f2f2ef', '#a9a294', '#1f3b33'];

/** Parked car, about 4.3 m long, with its nose towards the given angle. */
export function car(m: ModelBuilder, u: number, v: number, angleDeg: number, y = m.ground(u, v) + 0.16): void {
  const seed = hash(u * 1.7, v * 1.3);
  const color = pick(CAR_COLORS, seed);
  const tall = hash(v, u) > 0.45; // Sport utility vehicles and vans are common here.
  m.within(u, v, y, angleDeg, () => {
    const [belt, roof] = tall ? [1.02, 1.78] : [0.86, 1.42];
    const w = 0.88;
    m.extrude('paint', color, [[-2.15, 0.28], [2.1, 0.28], [2.2, 0.62], [1.95, belt - 0.14], [1.05, belt], [-2.05, belt], [-2.2, 0.7]], -w, w);
    const [back, front] = tall ? [-2, 1] : [-1.75, 0.95];
    const low = [[back, -w + 0.04], [front, -w + 0.04], [front, w - 0.04], [back, w - 0.04]] as Point[];
    const high = [[back + (tall ? 0.18 : 0.6), -w + 0.18], [front - 0.72, -w + 0.18], [front - 0.72, w - 0.18], [back + (tall ? 0.18 : 0.6), w - 0.18]] as Point[];
    low.forEach((a, i) => {
      const n = (i + 1) % 4;
      m.glass('glass', '#151b20', [...a, belt], [...low[n]!, belt], [...high[n]!, roof - 0.06], [...high[i]!, roof - 0.06]);
    });
    m.block(high, roof - 0.06, roof, color, color, 'paint');
    if (!m.detailed) return;
    for (const du of [-1.35, 1.35]) {
      for (const s of [-1, 1]) {
        m.disc(du, s * (w + 0.02), 0.32, 0.33, [0, s], '#17181a', 'paint', 1, 10);
        m.disc(du, s * (w + 0.03), 0.32, 0.17, [0, s], '#9da2a6', 'paint', 1, 6);
      }
    }
    for (const s of [-1, 1]) {
      m.pane(2.12, s * 0.62, 0.56, 0.32, 0.16, [1, 0], false, 'paint', '#e8ecef');
      m.pane(-2.1, s * 0.64, 0.62, 0.22, 0.24, [-1, 0], false, 'paint', '#a01c1c');
    }
  });
}

/** Jeepney: long bright body, open windows and a chrome grille. */
export function jeepney(m: ModelBuilder, u: number, v: number, angleDeg: number, y = m.ground(u, v) + 0.16): void {
  const seed = hash(u, v * 1.9);
  const color = pick(['#c02a2a', '#2657a8', '#e0a31f', '#2e7d4b', '#d8dadb'], seed);
  const trim = pick(['#f2d24a', '#f4f1e6', '#d8402c'], hash(v, u));
  m.within(u, v, y, angleDeg, () => {
    m.block(rect(-3.1, 1.35, -0.95, 0.95), 0.45, 1.22, color, color, 'paint');
    m.block(rect(-3.12, 1.4, -0.98, 0.98), 0.84, 0.96, trim, trim, 'paint');
    m.block(rect(-3, 1, -0.84, 0.84), 1.22, 1.86, '#17191b', '#17191b', 'paint');
    m.block(rect(-3.2, 1.2, -1.02, 1.02), 1.86, 2.04, color, '#cfd3d5', 'paint');
    // Long bright bonnet with a chrome nose, as on the army jeeps they come from.
    m.extrude('paint', '#ccd1d4', [[1.35, 0.5], [2.75, 0.5], [2.78, 1.02], [2.6, 1.14], [1.35, 1.24]], -0.6, 0.6);
    if (!m.detailed) return;
    m.glass('glass', '#1a2328', [1.36, -0.82, 1.24], [1.36, 0.82, 1.24], [1.12, 0.82, 1.84], [1.12, -0.82, 1.84]);
    for (const s of [-1, 1]) {
      for (let n = 0; n <= 6; n += 1) m.box(-2.95 + n * 0.68, s * 0.92, 1.22, 0.07, 0.06, 0.64, color, 'paint');
      for (const du of [-2.1, 2.05]) {
        m.bar('paint', '#17181a', [du, s * 0.72, 0.4], [du, s * 0.99, 0.4], 0.4, 0.4, 12);
        m.disc(du, s, 0.4, 0.39, [0, s], '#17181a', 'paint', 1, 12);
        m.disc(du, s * 1.01, 0.4, 0.2, [0, s], '#c9cdd0', 'paint', 1, 8);
      }
      m.extrude('paint', color, [[1.5, 0.62], [2.62, 0.62], [2.5, 0.88], [1.62, 0.88]], Math.min(s * 0.6, s * 0.95), Math.max(s * 0.6, s * 0.95));
      m.disc(2.8, s * 0.42, 0.92, 0.13, [1, 0], '#f7f3e2', 'lamp', 1, 10);
      m.pane(-3.12, s * 0.72, 0.62, 0.2, 0.16, [-1, 0], false, 'paint', '#a01c1c');
      m.box(1.25, s * 1.08, 1.32, 0.05, 0.16, 0.22, '#d5d9db', 'paint');
    }
    for (let n = -2; n <= 2; n += 1) m.box(2.8, n * 0.13, 0.6, 0.04, 0.05, 0.42, '#6b7175', 'paint');
    m.box(2.88, 0, 0.42, 0.12, 1.7, 0.14, '#d5d9db', 'paint');
    m.box(1.28, 0, 2.04, 0.1, 1.5, 0.24, trim, 'paint');
    m.box(-1, 0, 2.04, 2.6, 1.3, 0.05, '#8d9294', 'paint');
    m.pane(-3.03, 0, 0.5, 0.8, 1.3, [-1, 0], false, 'paint', '#101214');
  });
}

/** A row of parking bays with white lines and some cars. The bays open towards +v of the row's own frame. */
export function parkingRow(m: ModelBuilder, u: number, v: number, angleDeg: number, bays: number, full = 0.7): void {
  const angle = (angleDeg * Math.PI) / 180;
  const at = (s: number, t: number): Point => [u + Math.cos(angle) * s - Math.sin(angle) * t, v + Math.sin(angle) * s + Math.cos(angle) * t];
  for (let n = 0; n <= bays; n += 1) {
    if (m.detailed) m.drape('paint', '#dcdcd4', [at(n * 2.6 - 0.06, 0), at(n * 2.6 + 0.06, 0), at(n * 2.6 + 0.06, 5), at(n * 2.6 - 0.06, 5)], 0.18, 5.2);
    if (n === bays || hash(u + n * 1.31, v - n) > full || (!m.detailed && n % 2)) continue;
    const [cu, cv] = at((n + 0.5) * 2.6, 2.5);
    car(m, cu, cv, angleDeg + (hash(n, u) > 0.5 ? 90 : 270));
  }
}

const inside = (ring: readonly Point[], u: number, v: number): boolean => {
  let odd = false;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    if (a[1] > v !== b[1] > v && u < ((b[0] - a[0]) * (v - a[1])) / (b[1] - a[1]) + a[0]) odd = !odd;
  });
  return odd;
};

/** Air conditioning on a flat roof: chillers with fans, small units in rows, and ducts. */
export function roofMachines(m: ModelBuilder, ring: readonly Point[], y: number, step: number): void {
  const zone = insetRing(ring, 2.5);
  const us = zone.map((p) => p[0]);
  const vs = zone.map((p) => p[1]);
  const fits = (u: number, v: number, du: number, dv: number) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([a, b]) => inside(zone, u + a! * du, v + b! * dv));
  for (let u = Math.min(...us) + 3; u < Math.max(...us); u += step) {
    for (let v = Math.min(...vs) + 3; v < Math.max(...vs); v += step) {
      const kind = hash(u * 1.3, v * 0.7);
      if (kind < 0.42 || !fits(u, v, 3.4, 2)) continue;
      if (kind > 0.8) {
        // Chiller: a long cabinet on legs with round fans on top.
        m.box(u, v, y + 0.25, 6, 2.2, 1.9, '#c7cac9', 'panel');
        m.box(u, v, y, 5.6, 1.9, 0.25, '#5a5d5f', 'paint');
        if (m.detailed) for (let n = -1; n <= 1; n += 1) m.cap('paint', '#2b2e30', circle(0.8, 10, u + n * 1.95, v), y + 2.17);
      } else if (kind > 0.6) {
        for (let n = -1; n <= 1; n += 1) {
          m.box(u + n * 2, v, y, 1.2, 1.1, 1.35, '#d6d8d5', 'panel');
          if (m.detailed) m.cap('paint', '#34383a', circle(0.42, 8, u + n * 2, v), y + 1.37);
        }
      } else {
        m.box(u, v, y + 0.4, 6.4, 0.9, 0.8, '#b4b8b9', 'panel');
        m.box(u - 2.8, v, y, 0.9, 0.9, 1.6, '#b4b8b9', 'panel');
        m.box(u + 2.8, v + 1, y + 0.4, 0.8, 2, 0.8, '#b4b8b9', 'panel');
      }
    }
  }
}

/** Philippine flag on a white pole. */
export function flagpole(m: ModelBuilder, u: number, v: number, height: number): void {
  const y = m.ground(u, v);
  m.block(circle(0.7, 8, u, v), y - 0.5, y + 0.45, '#cfcac0', '#cfcac0', 'concrete');
  m.bar('paint', '#e4e6e6', [u, v, y], [u, v, y + height], 0.08, 0.045, 8);
  const top = y + height - 0.3;
  const at = (s: number, h: number): Vec => [u + 0.06 + s, v + Math.sin(s * 1.9 + h * 0.5) * 0.16 * Math.min(1, s), top - 1.8 + h - 0.06 * s];
  const steps = m.detailed ? 9 : 4;
  const both = (color: string, a: Vec, b: Vec, c: Vec, d: Vec) => {
    m.quad('paint', color, a, b, c, d);
    m.quad('paint', color, d, c, b, a);
  };
  for (let i = 0; i < steps; i += 1) {
    const [a, b] = [(i * 3.6) / steps, ((i + 1) * 3.6) / steps];
    both('#0038a8', at(a, 0.9), at(b, 0.9), at(b, 1.8), at(a, 1.8));
    both('#ce1126', at(a, 0), at(b, 0), at(b, 0.9), at(a, 0.9));
  }
  for (const s of [-0.025, 0.025]) {
    const [a, b, c] = [at(0, 0), at(1.55, 0.9), at(0, 1.8)].map(([p, q, r]): Vec => [p, q + s, r]) as [Vec, Vec, Vec];
    if (s < 0) m.tri('paint', '#ffffff', a, b, c);
    else m.tri('paint', '#ffffff', c, b, a);
  }
}

/** Fence of round logs, as used along the walk to the Kalaklan lighthouse. */
export function logFence(m: ModelBuilder, line: readonly Point[], height = 1.05): void {
  const color = '#9a4527';
  const point = (p: Point, y: number): Vec => [p[0], p[1], m.ground(p[0], p[1]) + y];
  const sides = m.detailed ? 7 : 4;
  for (let i = 0; i < line.length; i += 1) {
    const a = line[i]!;
    m.bar('wood', color, point(a, -0.4), point(a, height + 0.2), 0.13, 0.13, sides);
    m.cap('wood', '#c98a56', circle(0.13, sides, ...a), point(a, height + 0.2)[2]);
    const b = line[i + 1];
    if (!b) continue;
    for (const y of [height * 0.9, height * 0.18]) m.bar('wood', color, point(a, y), point(b, y), 0.085, 0.085, sides);
    if (!m.detailed) continue;
    for (let n = 1; n < 5; n += 1) {
      const q: Point = [a[0] + ((b[0] - a[0]) * n) / 5, a[1] + ((b[1] - a[1]) * n) / 5];
      const y0 = point(a, 0)[2] + ((point(b, 0)[2] - point(a, 0)[2]) * n) / 5;
      m.bar('wood', color, [...q, y0 + height * 0.18], [...q, y0 + height * 0.9], 0.06, 0.06, 5);
    }
  }
}

/** Handrail with thin posts and level bars. */
export function metalRail(m: ModelBuilder, line: readonly Point[], y: number, height: number, color: string, bars = 3, closed = false, surface: Surface = 'paint'): void {
  const count = closed ? line.length : line.length - 1;
  line.forEach((a, i) => {
    m.bar(surface, color, [...a, y], [...a, y + height], 0.035, 0.035, m.detailed ? 6 : 3);
    if (i >= count) return;
    const b = line[(i + 1) % line.length]!;
    for (let n = 0; n < (m.detailed ? bars : 1); n += 1) {
      const h = y + height * (1 - n / bars);
      m.bar(surface, color, [...a, h], [...b, h], n ? 0.02 : 0.035, n ? 0.02 : 0.035, m.detailed ? 5 : 3);
    }
  });
}

/** Wide steps climbing towards +v, from v0 at the bottom. */
export function steps(m: ModelBuilder, u0: number, u1: number, v0: number, depth: number, height: number, count: number, color: string, surface: Surface = 'concrete'): void {
  for (let i = 0; i < count; i += 1) {
    m.block(rect(u0, u1, v0 + (depth * i) / count, v0 + depth), i === 0 ? -1.5 : (height * i) / count, (height * (i + 1)) / count, color, color, surface);
  }
}

/** Rows of boulders on a planted island. */
export function rock(m: ModelBuilder, u: number, v: number, y: number, size: number, color = '#b8ab92'): void {
  const geometry = new THREE.DodecahedronGeometry(size, m.detailed && size > 1.3 ? 1 : 0).scale(1.4, 0.6, 0.9).rotateY(hash(u, v) * 6);
  geometry.computeVertexNormals();
  m.mesh('stone', tinted(geometry.translate(u, y + size * 0.25, -v), color));
}
