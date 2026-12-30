import { wallPoint } from './facades';
import { hash, rect, type ModelBuilder, type Point, type Vec } from './kit';
import type { LandmarkModel } from './model';
import { gazebo } from './park';
import { car, jeepney, lampPost } from './props';

const GREEN = '#2c6b43';
const FRAME = '#8a3b30';
const RUST = ['#74473b', '#7f5243', '#6a4239', '#85604f', '#6f4c42'];
const CLOTH = ['#c94f5f', '#e6d9c6', '#38507f', '#d8a13b', '#6f3f6b', '#2f7d74', '#b0b6bb', '#7d2f35', '#e3b7c0', '#4a4f57'];
const TARPS = ['#8b9089', '#83898a', '#2456b8', '#3f7a52', '#8f8d80', '#a8547f', '#70777a', '#2f5f49'];

/** The market fills the block between 20th and East 21st Street. Its front faces Rizal Avenue, towards +v. */
const [U0, U1, BACK, FRONT] = [-48.5, 65, -36.5, 29.5];
const FASCIA: [number, number] = [4.05, 7.15];
/** Kerb of Rizal Avenue, which is not quite parallel to the front. */
const kerbAt = (u: number): number => 40.9 + ((u + 50) / 116) * 3.6;

const pick = <T>(list: readonly T[], seed: number): T => list[Math.floor(seed * list.length) % list.length]!;

/** Corrugated wall in one color with ribs that catch the light. */
function ribbed(m: ModelBuilder, a: Point, b: Point, y0: number, y1: number, color: string, dark: string): void {
  const at = wallPoint(a, b);
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  m.quad('paint', color, at(0, y0, 0), at(length, y0, 0), at(length, y1, 0), at(0, y1, 0));
  if (!m.detailed) return;
  const ribs = Math.round(length / 0.62);
  for (let i = 0; i < ribs; i += 1) {
    const s = ((i + 0.5) / ribs) * length;
    // Each rib has a lit side and a shaded one.
    m.quad('paint', i % 5 ? color : '#34774c', at(s - 0.1, y0, 0), at(s, y0, 0.06), at(s, y1, 0.06), at(s - 0.1, y1, 0));
    m.quad('paint', dark, at(s, y0, 0.06), at(s + 0.1, y0, 0), at(s + 0.1, y1, 0), at(s, y1, 0.06));
  }
}

/** Fat letters: the same strokes drawn with small shifts. */
function bold(m: ModelBuilder, text: string, u: number, v: number, y: number, height: number, color: string, weight = 0.05): void {
  const shifts: Point[] = m.detailed ? [[0, 0], [weight, weight], [-weight, weight], [0, -weight]] : [[0, 0]];
  shifts.forEach(([du, dy], i) => m.sign(text, u + du, v + i * 0.004, y + dy, height, [0, 1], color, 'paint'));
}

/** Widely spaced letters, one by one. */
function spaced(m: ModelBuilder, text: string, from: number, to: number, v: number, y: number, height: number, color: string, weight: number): void {
  [...text].forEach((letter, i) => {
    if (letter !== ' ') bold(m, letter, from + ((to - from) * i) / (text.length - 1), v, y, height, color, weight);
  });
}

/** Round city seal in white and blue. */
function seal(m: ModelBuilder, u: number, v: number, y: number): void {
  const n = m.detailed ? 28 : 12;
  m.disc(u, v, y, 1.16, [0, 1], '#eef1f3', 'paint', 1, n);
  m.disc(u, v + 0.02, y, 1.06, [0, 1], '#3b6ea5', 'paint', 1, n);
  m.disc(u, v + 0.04, y, 0.98, [0, 1], '#eef1f3', 'paint', 1, n);
  m.disc(u, v + 0.06, y, 0.72, [0, 1], '#4d86b8', 'paint', 1, n);
  if (!m.detailed) return;
  for (let i = 0; i < 20; i += 1) {
    const a = (i / 20) * Math.PI * 2;
    m.disc(u + Math.cos(a) * 0.85, v + 0.06, y + Math.sin(a) * 0.85, 0.05, [0, 1], '#3b6ea5', 'paint', 1, 6);
  }
  // Shield with a red and a blue half, a golden sun and a band of sea.
  const flat = (color: string, points: Point[], out: number) => {
    const at = ([a, h]: Point): Vec => [u - a, v + out, y + h];
    for (let i = 1; i < points.length - 1; i += 1) m.tri('paint', color, at(points[0]!), at(points[i]!), at(points[i + 1]!));
  };
  flat('#f3f4f1', [[0, -0.6], [0.4, -0.24], [0.44, 0.46], [-0.44, 0.46], [-0.4, -0.24]], 0.08);
  flat('#2a7a4a', [[0, -0.52], [0.34, -0.2], [0.36, 0.04], [-0.36, 0.04], [-0.34, -0.2]], 0.09);
  m.disc(u, v + 0.1, y + 0.2, 0.15, [0, 1], '#e2b23a', 'paint', 1, 10);
}

/** Rusty pitched roof with patches of newer and older sheets. The ends slope as well. */
function rustRoof(m: ModelBuilder, u0: number, u1: number, v0: number, v1: number, eaves: number, ridge: number, hip: number): void {
  const mid = (v0 + v1) / 2;
  const parts = m.detailed ? 16 : 6;
  for (let i = 0; i < parts; i += 1) {
    const [a, b] = [u0 + ((u1 - u0) * i) / parts, u0 + ((u1 - u0) * (i + 1)) / parts];
    const inner = (u: number) => Math.min(u1 - hip, Math.max(u0 + hip, u));
    m.quad('sheet', pick(RUST, hash(i, v0)), [b, v1, eaves], [a, v1, eaves], [inner(a), mid, ridge], [inner(b), mid, ridge]);
    m.quad('sheet', pick(RUST, hash(i, v1)), [a, v0, eaves], [b, v0, eaves], [inner(b), mid, ridge], [inner(a), mid, ridge]);
  }
  m.tri('sheet', RUST[0]!, [u0, v1, eaves], [u0, v0, eaves], [u0 + hip, mid, ridge]);
  m.tri('sheet', RUST[2]!, [u1, v0, eaves], [u1, v1, eaves], [u1 - hip, mid, ridge]);
  // Newer sheets here and there.
  if (m.detailed) for (let i = 0; i < 9; i += 1) {
    const u = u0 + hip + 3 + (u1 - u0 - 2 * hip - 9) * hash(i, u0 + v1);
    const t = 0.12 + 0.5 * hash(i, 7);
    const at = (du: number, k: number, side: number): Vec => [u + du, side > 0 ? v1 + (mid - v1) * k : v0 + (mid - v0) * k, eaves + (ridge - eaves) * k + 0.03];
    const color = pick(['#a9a59a', '#b0715a', '#8f8c84', '#5f3a33'], hash(i, 3));
    if (i % 2) m.quad('sheet', color, at(2.4, t, 1), at(0, t, 1), at(0, t + 0.28, 1), at(2.4, t + 0.28, 1));
    else m.quad('sheet', color, at(0, t, -1), at(2.4, t, -1), at(2.4, t + 0.28, -1), at(0, t + 0.28, -1));
  }
}

/** Raised strip along the ridge that lets the hot air out. */
function ventRidge(m: ModelBuilder, u0: number, u1: number, v: number, y: number): void {
  m.block(rect(u0, u1, v - 1.5, v + 1.5), y - 0.9, y + 0.7, '#3a2c28', '#3a2c28', 'paint');
  if (m.detailed) for (let u = u0 + 0.8; u < u1; u += 2.4) for (const s of [-1, 1]) m.box(u, v + s * 1.52, y - 0.7, 0.14, 0.06, 1.4, '#6f4438', 'paint');
  const [low, top, half] = [y + 0.55, y + 1.25, 2.3];
  const [a, b] = [u0 - 0.6, u1 + 0.6];
  m.quad('sheet', '#85503f', [b, v + half, low], [a, v + half, low], [a, v, top], [b, v, top]);
  m.quad('sheet', '#774638', [a, v - half, low], [b, v - half, low], [b, v, top], [a, v, top]);
  m.quad('sheet', '#4b322b', [a, v + half, low - 0.03], [b, v + half, low - 0.03], [b, v, top - 0.03], [a, v, top - 0.03]);
  m.quad('sheet', '#4b322b', [b, v - half, low - 0.03], [a, v - half, low - 0.03], [a, v, top - 0.03], [b, v, top - 0.03]);
  for (const [u, s] of [[a, -1], [b, 1]] as const) m.tri('paint', '#5a382f', [u, v - s * half, low], [u, v + s * half, low], [u, v, top]);
}

/** Old steel frame for billboards along the top of the green front. */
function billboardFrame(m: ModelBuilder, a: Point, b: Point, y: number): void {
  const at = wallPoint(a, b);
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const [height, back] = [2.5, -0.35];
  const count = Math.round(length / (m.detailed ? 2.3 : 6.9));
  const sides = m.detailed ? 4 : 3;
  for (const h of [0.1, 1.35, height]) m.bar('paint', FRAME, at(0, y + h, back), at(length, y + h, back), 0.045, 0.045, sides);
  for (let i = 0; i <= count; i += 1) {
    const s = (length * i) / count;
    const main = !m.detailed || i % 3 === 0;
    m.bar('paint', main ? '#a03c2f' : FRAME, at(s, y - 0.2, back), at(s, y + height + (main ? 0.12 : 0), back), main ? 0.075 : 0.035, main ? 0.075 : 0.035, sides);
    if (!main || !m.detailed) continue;
    m.bar('paint', FRAME, at(s, y + height - 0.1, back), at(s, y - 0.3, back - 1.9), 0.04, 0.04, 4);
    if (i % 2 === 0 && i < count) m.bar('paint', '#3a2f2d', at(s, y + 0.1, back), at(s + (length * 3) / count, y + 1.35, back), 0.025, 0.025, 3);
  }
}

/** Awning of pale old sheets on thin posts, with open stalls behind it and tarps in front. */
function stalls(m: ModelBuilder, a: Point, b: Point, base: number, bays: number, tarps: number): void {
  const at = wallPoint(a, b);
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const bay = length / bays;
  const [top, low, reach, deep] = [FASCIA[0] + 0.05, 3.15, 3.7, -2.6];
  // Dark back of the stalls and their floor.
  m.quad('paint', '#2b2624', at(0, base, deep), at(length, base, deep), at(length, base + top, deep), at(0, base + top, deep));
  m.quad('concrete', '#8f887c', at(0, base + 0.12, 1.6), at(length, base + 0.12, 1.6), at(length, base + 0.12, deep), at(0, base + 0.12, deep));
  m.quad('concrete', '#a59e92', at(0, base - 0.4, 1.6), at(length, base - 0.4, 1.6), at(length, base + 0.12, 1.6), at(0, base + 0.12, 1.6));
  m.quad('paint', '#4a403a', at(length, base + 3.4, 0), at(0, base + 3.4, 0), at(0, base + 3.4, deep), at(length, base + 3.4, deep));
  const roof = (s0: number, s1: number, color: string) => {
    m.quad('sheet', color, at(s0, base + low, reach), at(s1, base + low, reach), at(s1, base + top, 0), at(s0, base + top, 0));
    m.quad('paint', '#8f8468', at(s1, base + low - 0.05, reach), at(s0, base + low - 0.05, reach), at(s0, base + top - 0.05, 0), at(s1, base + top - 0.05, 0));
    m.quad('paint', '#a3946f', at(s0, base + low - 0.07, reach), at(s1, base + low - 0.07, reach), at(s1, base + low + 0.02, reach), at(s0, base + low + 0.02, reach));
  };
  for (let i = 0; i < bays; i += 1) {
    const s = i * bay;
    const seed = (k: number) => hash(a[0] + i * 3.1, a[1] + k);
    roof(s, s + bay, pick(['#c9b98f', '#bfae84', '#d0c29b', '#b8a47a'], seed(1)));
    m.bar('paint', '#6f6a5e', at(s + 0.1, base, reach - 0.4), at(s + 0.1, base + low + 0.1, reach - 0.4), 0.05, 0.05, m.detailed ? 5 : 3);
    m.quad('paint', '#bdb4a0', at(s, base, 0), at(s, base, deep), at(s, base + 3.4, deep), at(s, base + 3.4, 0));
    m.quad('paint', '#bdb4a0', at(s, base, deep), at(s, base, 0), at(s, base + 3.4, 0), at(s, base + 3.4, deep));
    if (i % 2 === 0) m.light(...at(s + bay / 2, base + 2.6, -0.8), 5.5, 0.9);
    // One stall in five is closed with a shutter; the others show their goods.
    if (seed(2) < 0.18) {
      m.quad('sheet', pick(['#9aa3a5', '#5f7f94', '#b1aa99'], seed(3)), at(s + 0.1, base, 0), at(s + bay - 0.1, base, 0), at(s + bay - 0.1, base + 3.2, 0), at(s + 0.1, base + 3.2, 0));
    } else if (seed(2) < 0.72) {
      // Clothes on rails: one row high on the wall, one in front.
      const pieces = m.detailed ? 9 : 4;
      for (const [out, y, tall] of [[-1.6, 1.5, 1.3], [0.9, 0.75, 1.15]] as const) for (let k = 0; k < pieces; k += 1) {
        const w = (bay - 0.6) / pieces;
        const [s0, s1] = [s + 0.3 + k * w, s + 0.3 + (k + 0.86) * w];
        const color = pick(CLOTH, seed(k * 2.7 + out));
        const drop = tall * (0.75 + 0.25 * seed(k + 20));
        m.quad('paint', color, at(s0 - 0.03, base + y + tall - drop, out + 0.05), at(s1 + 0.03, base + y + tall - drop, out + 0.05), at(s1 - 0.05, base + y + tall, out), at(s0 + 0.05, base + y + tall, out));
      }
      if (m.detailed) m.bar('paint', '#b8bcbd', at(s + 0.2, base + 1.92, 0.9), at(s + bay - 0.2, base + 1.92, 0.9), 0.025, 0.025, 4);
    } else {
      // Tables with crates of fruit and vegetables.
      const fruit = ['#d9822b', '#c9352e', '#7fa63a', '#e3c33c', '#5f8f3a', '#8a3f6b'];
      for (const [out, y] of [[0.6, 0.62], [-0.3, 0.95]] as const) {
        const [p, q] = [at(s + 0.3, 0, out), at(s + bay - 0.3, 0, out)];
        m.box((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, base, Math.abs(q[0] - p[0]) || 0.8, Math.abs(q[1] - p[1]) || 0.8, y, '#8a6a48', 'wood');
        const crates = m.detailed ? 6 : 3;
        for (let k = 0; k < crates; k += 1) {
          const [cu, cv] = at(s + 0.3 + ((k + 0.5) * (bay - 0.6)) / crates, 0, out);
          m.box(cu, cv, base + y, 0.52, 0.52, 0.18, pick(fruit, seed(k + 31 + out)), 'leaf');
        }
      }
    }
    // Lit tube and price cards.
    if (m.detailed) {
      const [lu, lv] = at(s + bay / 2, 0, -0.5);
      m.box(lu, lv, base + 3.22, Math.abs(b[0] - a[0]) > 1 ? 1.2 : 0.1, Math.abs(b[0] - a[0]) > 1 ? 0.1 : 1.2, 0.06, '#f4f7ff', 'lamp');
    }
    // Tarps tied to the awning. Some hang straight down as a curtain.
    if (seed(5) > tarps) continue;
    const color = pick(TARPS, seed(6));
    const [t0, t1, out, y] = [s + 0.1, s + bay * (0.85 + 0.15 * seed(8)), reach + 1.5 + 0.7 * seed(7), base + 2.35 + 0.25 * seed(9)];
    const waves = m.detailed ? 4 : 1;
    for (let k = 0; k < waves; k += 1) {
      const [p, q] = [t0 + ((t1 - t0) * k) / waves, t0 + ((t1 - t0) * (k + 1)) / waves];
      const sag = (t: number) => y - 0.16 * Math.sin(((t - t0) / (t1 - t0)) * Math.PI * 2) - 0.08;
      const edge = base + low - 0.12;
      m.quad('paint', color, at(p, sag(p), out), at(q, sag(q), out), at(q, edge, reach - 0.15), at(p, edge, reach - 0.15));
      m.quad('paint', color, at(q, sag(q), out), at(p, sag(p), out), at(p, edge, reach - 0.15), at(q, edge, reach - 0.15));
      m.quad('paint', color, at(p, sag(p) - 0.22, out), at(q, sag(q) - 0.22, out), at(q, sag(q), out), at(p, sag(p), out));
    }
    if (m.detailed) for (const t of [t0, t1]) m.bar('wood', '#8a7352', at(t, base - 0.1, out + 0.15), at(t, y, out), 0.03, 0.03, 4);
    if (seed(10) > 0.8) m.quad('paint', pick(['#2456b8', '#5a6a5f', '#7a3f63', '#3c4240'], seed(11)), at(s + 0.4, base + 0.5, reach - 0.3), at(s + bay * 0.7, base + 0.4, reach - 0.3), at(s + bay * 0.7, base + 3, reach - 0.3), at(s + 0.4, base + 3, reach - 0.3));
  }
}

/** Van with a high square body, the kind that stands in front of the market all day. Nose towards the angle. */
function van(m: ModelBuilder, u: number, v: number, angle: number, color: string): void {
  m.within(u, v, m.ground(u, v) + 0.2, angle, () => {
    const w = 0.92;
    m.extrude('paint', color, [[-2.4, 0.32], [2.2, 0.32], [2.36, 0.7], [2.28, 1.02], [1.5, 1.24], [0.98, 2.06], [-2.3, 2.12], [-2.44, 1.9]], -w, w);
    for (const s of [-1, 1]) {
      const v0 = s * (w + 0.015);
      const window = (a: number, b: number, c: number): void => {
        const corners: Vec[] = [[a, v0, 1.26], [b, v0, 1.26], [c, v0, 1.88], [a, v0, 1.88]];
        const [p, q, r, t] = (s < 0 ? corners : [...corners].reverse()) as [Vec, Vec, Vec, Vec];
        m.glass('glass', '#161c21', p, q, r, t);
      };
      window(-2.2, -0.9, -0.9);
      window(-0.75, 0.3, 0.3);
      window(0.42, 1.36, 1);
      for (const du of [-1.5, 1.5]) {
        m.disc(du, s * (w + 0.02), 0.32, 0.34, [0, s], '#17181a', 'paint', 1, m.detailed ? 12 : 6);
        if (m.detailed) m.disc(du, s * (w + 0.03), 0.32, 0.18, [0, s], '#b5babd', 'paint', 1, 8);
      }
      if (m.detailed) m.pane(-2.46, s * 0.78, 0.8, 0.16, 0.5, [-1, 0], false, 'paint', '#a01c1c');
    }
    m.glass('glass', '#161c21', [1.53, -0.8, 1.3], [1.53, 0.8, 1.3], [1.05, 0.76, 2], [1.05, -0.76, 2]);
    m.glass('glass', '#161c21', [-2.46, 0.76, 1.2], [-2.46, -0.76, 1.2], [-2.42, -0.74, 1.86], [-2.42, 0.74, 1.86]);
    m.pane(-2.47, 0, 0.62, 0.5, 0.18, [-1, 0], false, 'paint', '#e9ece6');
  });
}

/** Yellow steel barriers put together in a cluster. */
function barriers(m: ModelBuilder, u: number, v: number, angle: number, count: number): void {
  m.within(u, v, m.ground(u, v) + 0.2, angle, () => {
    for (let i = 0; i < count; i += 1) {
      const t = i * 0.42;
      for (const h of [0.2, 1.15]) m.bar('paint', '#e2b52a', [-1, t, h], [1, t, h], 0.04, 0.04, 4);
      const bars = m.detailed ? 7 : 3;
      for (let k = 0; k < bars; k += 1) m.bar('paint', '#e2b52a', [-1 + (2 * k) / (bars - 1), t, 0], [-1 + (2 * k) / (bars - 1), t, 1.15], 0.03, 0.03, 4);
    }
  });
}

/** Folding tent with a pointed roof. */
function tent(m: ModelBuilder, u: number, v: number, half: number, color: string): void {
  const y = m.ground(u, v) + 0.2;
  const ring = rect(u - half * 1.5, u + half * 1.5, v - half, v + half);
  for (const [a, b] of ring) m.bar('paint', '#d9dcdc', [a, b, y], [a, b, y + 2.3], 0.04, 0.04, 5);
  const top = rect(u - half * 0.7, u + half * 0.7, v - 0.04, v + 0.04);
  m.loft('paint', color, ring, y + 2.3, top, y + 3.3);
  m.loft('paint', '#dfe9e2', [...ring].reverse(), y + 2.28, [...top].reverse(), y + 3.26);
  m.loft('paint', '#eef2ee', ring, y + 1.98, ring, y + 2.3);
  m.loft('paint', '#cfd6d0', [...ring].reverse(), y + 1.98, [...ring].reverse(), y + 2.3);
}

function publicMarket(m: ModelBuilder): void {
  const base = m.ground(8, 25) + 0.2;
  // Old concrete parking strip along Rizal Avenue with its joints, and the floor of the block.
  m.drape('concrete', '#a7a196', [[U0 - 1.6, BACK - 2], [U1 + 1.4, BACK - 2], [U1 + 1.4, kerbAt(U1)], [U0 - 1.6, kerbAt(U0)]], 0.19, 8);
  if (m.detailed) for (let u = U0; u < U1; u += 3.1) {
    const v = kerbAt(u);
    m.drape('paint', '#7c776d', [[u, v - 7], [u + 0.06, v - 7], [u + 0.06, v], [u, v]], 0.205, 8);
    if (hash(u) > 0.6) m.drape('concrete', '#8f897f', [[u + 0.1, v - 2.4], [u + 3, v - 2.4], [u + 3, v - 0.2], [u + 0.1, v - 0.2]], 0.2, 8);
  }

  // Halls: walls all around, then the green front with its frame and the rusty roofs behind it.
  const [f0, f1] = [base + FASCIA[0], base + FASCIA[1]];
  const inner = rect(U0 + 2.6, U1 - 2.6, BACK + 0.4, FRONT - 2.6);
  m.block(inner, base - 1.5, base + 6.3, '#c9bfa6', '#5a4a44');
  const corners: Point[] = [[U1, BACK], [U1, FRONT], [U0, FRONT], [U0, BACK]];
  const [se, ne, nw, sw] = corners as [Point, Point, Point, Point];
  ribbed(m, ne, nw, f0, f1, GREEN, '#1f5434');
  const wing = 15;
  ribbed(m, [U1, FRONT - wing], ne, f0, f1, GREEN, '#1f5434');
  ribbed(m, nw, [U0, FRONT - wing], f0, f1, GREEN, '#1f5434');
  // Back of the front, seen from above and behind.
  m.block(rect(U0 + 0.02, U1 - 0.02, FRONT - 0.3, FRONT - 0.02), f0, f1 + 0.04, '#5f6a60', '#3c5a47', 'paint');
  m.block(rect(U1 - 0.3, U1 - 0.02, FRONT - wing, FRONT - 0.3), f0, f1 + 0.04, '#5f6a60', '#3c5a47', 'paint');
  m.block(rect(U0 + 0.02, U0 + 0.3, FRONT - wing, FRONT - 0.3), f0, f1 + 0.04, '#5f6a60', '#3c5a47', 'paint');
  billboardFrame(m, ne, nw, f1);
  // Lower cream walls along the side streets and at the back.
  for (const [a, b] of [[se, [U1, FRONT - wing]], [[U0, FRONT - wing], sw]] as [Point, Point][]) {
    const at = wallPoint(a, b);
    const length = Math.abs(b[1] - a[1]);
    m.quad('wall', '#cdbf9c', at(0, f0, 0), at(length, f0, 0), at(length, f0 + 1.7, 0), at(0, f0 + 1.7, 0));
    m.quad('paint', GREEN, at(0, f0 + 1.35, 0.03), at(length, f0 + 1.35, 0.03), at(length, f0 + 1.7, 0.03), at(0, f0 + 1.7, 0.03));
    m.quad('sheet', '#85503f', at(0, f0 + 1.7, 0.4), at(length, f0 + 1.7, 0.4), at(length, f0 + 2.4, -3), at(0, f0 + 2.4, -3));
  }

  // Three long roofs, the first and tallest one with a raised ridge.
  rustRoof(m, U0 + 1.5, U1 - 1.5, 4.4, FRONT - 0.4, base + 6.3, base + 10.1, 15);
  ventRidge(m, U0 + 20, U1 - 20, (4.4 + FRONT - 0.4) / 2, base + 10);
  rustRoof(m, U0 + 1.5, U1 - 1.5, -16.5, 4.4, base + 6.3, base + 9.3, 9);
  ventRidge(m, U0 + 17, U1 - 17, -6.05, base + 9.1);
  rustRoof(m, U0 + 1.5, U1 - 1.5, BACK, -16.5, base + 6, base + 8.9, 8);
  if (m.detailed) for (let i = 0; i < 12; i += 1) {
    const [u, v] = [U0 + 14 + 86 * hash(i, 5), [23, -12, -21, -32][i % 4]!];
    m.turned('paint', '#b9bdbd', [[0.16, base + 6.8], [0.16, base + 8.4], [0.4, base + 8.6], [0.4, base + 8.95], [0, base + 9.1]], 9, u, v);
  }

  stalls(m, ne, nw, base, 26, 0.72);
  stalls(m, se, ne, base, 14, 0.25);
  stalls(m, nw, sw, base, 14, 0.12);
  // The back on Barretto Street: shutters, doors for deliveries and a small roof.
  const rear = wallPoint(sw, se);
  const wide = U1 - U0;
  m.quad('wall', '#cdbf9c', rear(0, base - 1, 0), rear(wide, base - 1, 0), rear(wide, base + 6, 0), rear(0, base + 6, 0));
  m.quad('sheet', '#c0b088', rear(0, base + 3.3, 1.5), rear(wide, base + 3.3, 1.5), rear(wide, base + 3.9, 0), rear(0, base + 3.9, 0));
  m.quad('paint', '#7f7659', rear(wide, base + 3.26, 1.5), rear(0, base + 3.26, 1.5), rear(0, base + 3.86, 0), rear(wide, base + 3.86, 0));
  for (let i = 0; i < 22; i += 1) {
    const s = 1 + (i * (wide - 2)) / 22;
    m.quad('sheet', pick(['#8f999c', '#5c7f8f', '#a39d8d', '#3f6f55'], hash(i, 41)), rear(s + 0.4, base, 0.05), rear(s + 4.3, base, 0.05), rear(s + 4.3, base + 2.9, 0.05), rear(s + 0.4, base + 2.9, 0.05));
    if (i % 4 === 1) m.light(...rear(s + 2, base + 3, 1.6), 7, 0.7);
  }

  // Letters and seals on the green front, from left to right as seen from the road.
  const v = FRONT + 0.06;
  const mark = (s: number): number => U1 - s;
  const white = '#f1f2ee';
  const slogan = (s: number, a: string, b: string, size: number) => {
    bold(m, a, mark(s), v, base + 5.75, size, white, 0.035);
    bold(m, b, mark(s) - 0.4, v, base + 4.8, size, white, 0.035);
  };
  slogan(16.5, 'BAWAL ANG TAMAD', 'SA OLONGAPO', 0.66);
  slogan(28.4, '"AIM HIGH', 'OLONGAPO"', 0.58);
  seal(m, mark(34.8), v + 0.04, base + 5.6);
  spaced(m, 'OLONGAPO CITY PUBLIC MARKET', mark(39), mark(77), v, base + 5.55, 1.14, '#d8bd80', 0.075);
  spaced(m, 'PAMILIHANG BAYAN', mark(50), mark(66), v, base + 4.6, 0.5, white, 0.03);
  seal(m, mark(81.4), v + 0.04, base + 5.6);
  slogan(88.2, '"AIM HIGH', 'OLONGAPO"', 0.58);
  slogan(100, 'BAWAL ANG TAMAD', 'SA OLONGAPO', 0.66);
  for (let s = 6; s < wide; s += 11.5) {
    m.light(mark(s), FRONT + 2.4, base + 6.4, 9, 0.75);
    if (!m.detailed) continue;
    m.bar('paint', '#3a3f41', [mark(s), FRONT, f1 - 0.1], [mark(s), FRONT + 1.3, f1 + 0.35], 0.035, 0.035, 4);
    m.box(mark(s), FRONT + 1.4, f1 + 0.22, 0.5, 0.26, 0.14, '#fff2cf', 'lamp');
  }

  // Pavilion, tent and barriers between the parked cars.
  gazebo(m, 3, 38.4, 3, '#1f5a3e');
  tent(m, -13.6, 37.6, 1.8, '#3f9a63');
  barriers(m, 25.6, 38.4, 12, 5);
  barriers(m, 8, 38.6, 0, 4);
  barriers(m, -19.4, 38.6, -8, 3);
  // Cars stand with their nose to the stalls, a little askew.
  const lamps = [-46.6, -27, 14.5, 45, 64];
  for (let i = 0; i < 39; i += 1) {
    const u = U1 - 1.8 - i * 2.86;
    const seed = hash(i, 77);
    if (Math.abs(u - 3) < 4.6 || Math.abs(u + 13.6) < 4 || Math.abs(u - 25.6) < 2.6 || Math.abs(u - 8) < 2.4 || Math.abs(u + 19.4) < 1.6 || lamps.some((lamp) => Math.abs(u - lamp) < 1.3) || seed > 0.88) continue;
    if (!m.detailed && i % 2) continue;
    const at = kerbAt(u) - 2.9;
    const angle = 262 + 14 * hash(i, 5);
    if (i === 17 || i === 30) jeepney(m, u, at, angle);
    else if (seed < 0.24) van(m, u, at, angle, pick(['#f1f2f0', '#d5d8d9', '#23272b'], hash(i, 9)));
    else car(m, u, at, angle);
  }
  for (const u of lamps) lampPost(m, u, kerbAt(u) - 0.5, 6.4);
}

export const PUBLIC_MARKET: LandmarkModel = {
  name: 'Olongapo City Public Market',
  height: 11.45,
  lookAt: 4.5,
  source: 'The green front with its letters, seals and steel frame, the pale awning, the tarps, the stalls with clothes, the rusty roofs, the pavilion, the tent and the parked cars: two street photos from the project\'s owner, dated April 2024. The block between the streets: OpenStreetMap.',
  guessed: 'All sizes, which come from the cars in the photos and the width of the block, and the sides, the back and the roofs behind the first one, which no photo shows.',
  build: publicMarket,
};
