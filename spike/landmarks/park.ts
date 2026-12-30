/** Things that stand in the city's parks: winding paths, benches, shelters and playground equipment. */
import { circle, rect, type ModelBuilder, type Point, type Surface, type Vec } from './kit';

/** Points of a smooth curve through the given ones. */
export function curve(points: readonly Point[], steps: number): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const [a, b, c, d] = [points[Math.max(0, i - 1)]!, points[i]!, points[i + 1]!, points[Math.min(points.length - 1, i + 2)]!];
    for (let n = 0; n < steps; n += 1) {
      const t = n / steps;
      const at = (k: 0 | 1) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t * t * t);
      out.push([at(0), at(1)]);
    }
  }
  return [...out, points.at(-1)!];
}

/** Points on both sides of a line, `half` away from it. */
function sides(line: readonly Point[], half: number): [left: Point[], right: Point[]] {
  const [left, right]: [Point[], Point[]] = [[], []];
  line.forEach(([u, v], i) => {
    const [a, b] = [line[Math.max(0, i - 1)]!, line[Math.min(line.length - 1, i + 1)]!];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const [nu, nv] = [(-(b[1] - a[1]) / length) * half, ((b[0] - a[0]) / length) * half];
    left.push([u + nu, v + nv]);
    right.push([u - nu, v - nv]);
  });
  return [left, right];
}

/** Paved path with a pale kerb on both sides that follows the ground. */
export function path(m: ModelBuilder, through: readonly Point[], width: number, color = '#c9b79a', edge = '#e2dccd', lift = 0.24): void {
  const line = curve(through, m.detailed ? 6 : 3);
  const strip = (outer: number, tone: string, surface: Surface, up: number): void => {
    const [left, right] = sides(line, outer);
    const at = ([u, v]: Point): Vec => [u, v, m.ground(u, v) + up];
    for (let i = 0; i < line.length - 1; i += 1) m.quad(surface, tone, at(right[i]!), at(right[i + 1]!), at(left[i + 1]!), at(left[i]!));
  };
  strip(width / 2 + 0.16, edge, 'concrete', lift - 0.03);
  strip(width / 2, color, 'pave', lift + 0.01);
}

/** Bench with a back rest. In its own frame people look towards -v. */
export function bench(m: ModelBuilder, u: number, v: number, angle: number, color = '#8a5a35'): void {
  m.within(u, v, m.ground(u, v) + 0.2, angle, () => {
    for (const s of [-0.7, 0.7]) m.box(s, 0, -0.2, 0.12, 0.46, 0.6, '#d3cdbf', 'concrete');
    m.box(0, 0, 0.4, 1.8, 0.46, 0.06, color, 'wood');
    m.box(0, 0.24, 0.55, 1.8, 0.05, 0.36, color, 'wood');
  });
}

/** Open shelter with a pointed roof, a low wall and a table. */
export function gazebo(m: ModelBuilder, u: number, v: number, radius: number, roof: string, posts = 6): void {
  const y = m.ground(u, v);
  m.block(circle(radius, posts, u, v), y - 1, y + 0.35, '#cfc6b3', '#c4a888', 'pave');
  for (const [a, b] of circle(radius * 0.86, posts, u, v)) m.bar('wood', '#6b4a31', [a, b, y + 0.35], [a, b, y + 2.9], 0.11, 0.11, m.detailed ? 7 : 4);
  const [low, mid] = [circle(radius * 1.18, posts, u, v), circle(radius * 0.42, posts, u, v)];
  m.loft('sheet', roof, low, y + 2.75, mid, y + 4.1);
  m.loft('sheet', '#4f3a2a', [...low].reverse(), y + 2.72, [...mid].reverse(), y + 4.05);
  m.loft('sheet', roof, circle(radius * 0.52, posts, u, v), y + 4.3, circle(0.05, posts, u, v), y + 5.2);
  m.light(u, v, y + 2.6, radius * 2.4, 0.7);
  if (!m.detailed) return;
  m.turned('concrete', '#d9d2c3', [[0.3, y + 0.35], [0.18, y + 0.5], [0.18, y + 1], [0.7, y + 1.02], [0.7, y + 1.1], [0, y + 1.1]], 12, u, v);
  m.box(u, v, y + 2.62, 0.4, 0.4, 0.1, '#fff0cc', 'lamp');
  for (const [a, b] of circle(1.25, 5, u, v)) m.turned('concrete', '#d9d2c3', [[0.24, y + 0.35], [0.22, y + 0.8], [0, y + 0.8]], 8, a, b);
}

/** Roof with an arched section over open ground. It runs along u and is seen from both sides. */
export function archRoof(m: ModelBuilder, u0: number, u1: number, v0: number, v1: number, eaves: number, crown: number, color: string, under = '#dfe3e0'): void {
  const steps = m.detailed ? 16 : 7;
  const at = (i: number, drop = 0): [number, number] => {
    const t = i / steps;
    return [v0 + (v1 - v0) * t, eaves + (crown - eaves) * (1 - (2 * t - 1) ** 2) - drop];
  };
  for (let i = 0; i < steps; i += 1) {
    const [p, q, r, s] = [at(i), at(i + 1), at(i, 0.12), at(i + 1, 0.12)];
    m.quad('sheet', color, [u0, ...p], [u1, ...p], [u1, ...q], [u0, ...q]);
    m.quad('sheet', under, [u1, ...r], [u0, ...r], [u0, ...s], [u1, ...s]);
    for (const [u, flip] of [[u0, true], [u1, false]] as const) {
      const [a, b, c, d]: [Vec, Vec, Vec, Vec] = [[u, r[0], r[1] - 0.35], [u, s[0], s[1] - 0.35], [u, ...q], [u, ...p]];
      if (flip) m.quad('paint', '#f3f2ec', b, a, d, c);
      else m.quad('paint', '#f3f2ec', a, b, c, d);
    }
  }
}

/** Steel truss that follows the arch above. */
export function archTruss(m: ModelBuilder, u: number, v0: number, v1: number, eaves: number, crown: number, color = '#f0efe9'): void {
  const count = m.detailed ? 12 : 6;
  const at = (i: number, drop: number): Vec => [u, v0 + ((v1 - v0) * i) / count, eaves + (crown - eaves) * (1 - ((2 * i) / count - 1) ** 2) - drop];
  for (let i = 0; i < count; i += 1) {
    m.bar('paint', color, at(i, 0.2), at(i + 1, 0.2), 0.07, 0.07, 4);
    m.bar('paint', color, at(i, 0.95), at(i + 1, 0.95), 0.07, 0.07, 4);
    if (m.detailed) m.bar('paint', color, at(i, i % 2 ? 0.2 : 0.95), at(i + 1, i % 2 ? 0.95 : 0.2), 0.04, 0.04, 3);
  }
}

export function swings(m: ModelBuilder, u: number, v: number, angle: number, color: string): void {
  m.within(u, v, m.ground(u, v) + 0.2, angle, () => {
    for (const s of [-2.6, 2.6]) for (const t of [-1, 1]) m.bar('paint', color, [s, t, -0.4], [s, 0, 2.5], 0.06, 0.06, 5);
    m.bar('paint', color, [-2.7, 0, 2.5], [2.7, 0, 2.5], 0.07, 0.07, 6);
    [-1.7, -0.4, 0.9].forEach((s, i) => {
      const swing = [0.35, -0.1, 0.05][i]!;
      for (const d of [0, 0.5]) m.bar('paint', '#8d9496', [s + d, 0, 2.45], [s + d, swing, 0.62], 0.015, 0.015, 3);
      m.box(s + 0.25, swing, 0.55, 0.56, 0.24, 0.06, ['#d8402c', '#2f7fb8', '#f0b429'][i]!, 'paint');
    });
  });
}

/** Tower with a pointed roof, a slide, a ladder and a climbing arch. */
export function slideTower(m: ModelBuilder, u: number, v: number, angle: number): void {
  m.within(u, v, m.ground(u, v) + 0.2, angle, () => {
    for (const a of [-0.8, 0.8]) for (const b of [-0.8, 0.8]) m.bar('paint', '#2f7fb8', [a, b, -0.4], [a, b, 3.2], 0.08, 0.08, 6);
    m.block(rect(-0.9, 0.9, -0.9, 0.9), 1.4, 1.55, '#f0b429', '#e8c98a', 'paint');
    m.loft('paint', '#d8402c', rect(-1.15, 1.15, -1.15, 1.15), 3.1, rect(-0.05, 0.05, -0.05, 0.05), 4.3);
    m.cap('paint', '#a83222', rect(-1.15, 1.15, -1.15, 1.15), 3.1, false);
    for (const [a, b] of [[0, 0.9], [0, -0.9]] as const) m.box(a, b, 1.55, 1.7, 0.06, 0.75, '#4fa35a', 'paint');
    // Slide towards +u, with raised sides.
    const slope = (t: number, w: number, up: number): Vec => [0.9 + t * 3.4, w, 1.55 * (1 - t) ** 1.25 + 0.12 + up];
    const parts = m.detailed ? 6 : 3;
    for (let i = 0; i < parts; i += 1) {
      const [t0, t1] = [i / parts, (i + 1) / parts];
      m.quad('paint', '#f0b429', slope(t0, -0.4, 0), slope(t1, -0.4, 0), slope(t1, 0.4, 0), slope(t0, 0.4, 0));
      for (const w of [-0.4, 0.4]) {
        m.quad('paint', '#e08f1f', slope(t0, w, 0), slope(t1, w, 0), slope(t1, w, 0.26), slope(t0, w, 0.26));
        m.quad('paint', '#e08f1f', slope(t0, w, 0.26), slope(t1, w, 0.26), slope(t1, w, 0), slope(t0, w, 0));
      }
    }
    for (const w of [-0.35, 0.35]) m.bar('paint', '#d8402c', [-2, w, -0.3], [-0.9, w, 1.55], 0.045, 0.045, 5);
    for (let i = 1; i < 6; i += 1) m.bar('paint', '#d8402c', [-2 + i * 0.19, -0.35, -0.3 + i * 0.32], [-2 + i * 0.19, 0.35, -0.3 + i * 0.32], 0.03, 0.03, 4);
  });
}

export function seesaw(m: ModelBuilder, u: number, v: number, angle: number, color: string): void {
  m.within(u, v, m.ground(u, v) + 0.2, angle, () => {
    m.block(circle(0.22, 6), -0.2, 0.55, '#8d9496', '#8d9496', 'paint');
    m.bar('paint', color, [-1.7, 0, 0.25], [1.7, 0, 0.9], 0.09, 0.09, 6);
    for (const [s, y] of [[-1.5, 0.35], [1.5, 0.95]] as const) m.box(s, 0, y, 0.36, 0.36, 0.06, '#f0b429', 'paint');
  });
}

/** Round basin with a tiered fountain and jets of water. */
export function fountain(m: ModelBuilder, u: number, v: number, radius: number): void {
  const y = m.ground(u, v) + 0.2;
  const n = m.detailed ? 24 : 12;
  const outer = circle(radius, n, u, v);
  m.block(outer, y - 1, y + 0.55, '#ded6c4', '#e6dfd0', 'concrete');
  m.cap('glass', '#3f8fa3', circle(radius - 0.35, n, u, v), y + 0.58);
  m.turned('concrete', '#e6dfd0', [[0.55, y + 0.4], [0.35, y + 0.9], [0.3, y + 1.4], [radius * 0.42, y + 1.62], [radius * 0.42, y + 1.74], [0.24, y + 1.66], [0.2, y + 2.4], [radius * 0.22, y + 2.55], [radius * 0.22, y + 2.65], [0, y + 2.6]], n, u, v);
  const jets = m.detailed ? 10 : 5;
  for (let i = 0; i < jets; i += 1) {
    const angle = (i / jets) * Math.PI * 2;
    const at = (t: number): Vec => [u + Math.cos(angle) * radius * (0.82 - 0.5 * t), v + Math.sin(angle) * radius * (0.82 - 0.5 * t), y + 0.55 + 4.2 * t * (1 - t) * 1.4 + 0.5 * t];
    for (let k = 0; k < 4; k += 1) m.bar('paint', '#e4f3f6', at(k / 4), at((k + 1) / 4), 0.045, 0.035, 4);
  }
  for (let i = 0; i < 4; i += 1) m.light(u + Math.cos(i * 1.57) * radius * 0.7, v + Math.sin(i * 1.57) * radius * 0.7, y + 0.8, 6, 0.8);
}

/** Straw beach umbrella. */
export function umbrella(m: ModelBuilder, u: number, v: number): void {
  const y = m.ground(u, v);
  m.bar('wood', '#7a5f42', [u, v, y - 0.4], [u, v, y + 2.4], 0.07, 0.06, 5);
  const n = m.detailed ? 12 : 6;
  m.loft('wood', '#a98f62', circle(1.7, n, u, v), y + 2, circle(0.12, n, u, v), y + 3);
  m.loft('wood', '#6b5538', circle(1.7, n, u, v).reverse(), y + 1.98, circle(0.12, n, u, v).reverse(), y + 2.9);
}
