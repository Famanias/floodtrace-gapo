import { wallBox } from './facades';
import { circle, clipRing, hash, rect, type ModelBuilder, type Point, type Vec } from './kit';
import { HEIGHTS, OSM, type LandmarkModel } from './model';
import { bench, fountain, gazebo, path, seesaw, slideTower, swings } from './park';
import { arc, clump, hedge, lampPost, metalRail, tree } from './props';

const CREAM = '#e4d7b8';
const WHITE = '#f1ede2';
const GREEN = '#2f8f45';
const DARK = '#1f4a3b';
const GOLD = '#d9a83a';
const IRON = '#1e2123';
const MAROON = '#94424a';
const RELIEF = '#e6e4de';

/** The park between Old Hospital Road, Rizal Avenue and the river. */
const PARK: Point[] = [[-20.4, -44], [1, -45.6], [13, -51], [36, -63], [50, -56], [50.5, 0], [50, 60], [46.5, 90], [28, 97.5], [8, 106], [-21, 106]];

/** Person in low relief, in the frame of the mural: s along it, h up. */
function figure(m: ModelBuilder, s: number, h: number, size: number, lean: number, tool: 'hammer' | 'basket' | 'hoe' | 'none'): void {
  const n = m.detailed ? 8 : 5;
  const v = -0.12;
  const at = (a: number, b: number): Vec => [s + (a + lean * b) * size, v, h + b * size];
  m.bar('concrete', RELIEF, at(0, 0), at(0, 0.95), 0.3 * size, 0.22 * size, n);
  m.turned('concrete', RELIEF, [[0.02, h + 1.02 * size], [0.17 * size, h + 1.12 * size], [0.19 * size, h + 1.26 * size], [0.02, h + 1.42 * size]], n, s + lean * 1.2 * size, v);
  m.turned('concrete', RELIEF, [[0.34 * size, h + 1.3 * size], [0.05, h + 1.5 * size]], n, s + lean * 1.2 * size, v);
  const hand = at(0.62, tool === 'hammer' ? 1.35 : 0.62);
  m.bar('concrete', RELIEF, at(0.18, 0.85), hand, 0.09 * size, 0.07 * size, 5);
  m.bar('concrete', RELIEF, at(-0.18, 0.85), at(-0.5, 0.4), 0.09 * size, 0.07 * size, 5);
  if (tool === 'none' || !m.detailed) return;
  if (tool === 'basket') m.turned('concrete', RELIEF, [[0.14 * size, hand[2] - 0.1], [0.3 * size, hand[2] + 0.22 * size], [0.02, hand[2] + 0.3 * size]], 8, hand[0], v);
  else {
    m.bar('concrete', RELIEF, [hand[0] - 0.1, v, hand[2] - 0.5 * size], [hand[0] + 0.1, v, hand[2] + 0.5 * size], 0.035, 0.035, 4);
    m.box(hand[0] + 0.1, v, hand[2] + 0.46 * size, 0.42 * size, 0.12, 0.16 * size, RELIEF, 'concrete');
  }
}

/** The maroon wall for working people: raised white letters over a relief of farms, factories, cranes and the city. */
function mural(m: ModelBuilder): void {
  // It stands beside the gate, faces the road and is 21 m long.
  m.within(-7.4, 73.6, m.ground(-7.4, 62) + 0.15, -90, () => {
    const [length, top] = [21, 4.5];
    const [end, h] = [17.4, 3.5];
    m.box(length / 2, 0.25, -1.4, length, 0.5, top + 1.4, MAROON, 'concrete');
    m.box(length / 2, 0.25, top, length + 0.16, 0.62, 0.12, '#efece4', 'concrete');
    // The panel at the far end has a pale frame, a seal and a plate.
    for (const s of [end, length - 0.1]) m.box(s, -0.04, 0, 0.18, 0.12, top, '#efece4', 'concrete');
    m.disc(19.2, -0.06, 3.1, 0.72, [0, -1], '#6d5233', 'bronze', 1, m.detailed ? 22 : 10);
    m.disc(19.2, -0.09, 3.1, 0.5, [0, -1], '#a08050', 'bronze', 1, m.detailed ? 22 : 10);
    m.quad('bronze', '#6d5233', [18.5, -0.04, 0.7], [19.9, -0.04, 0.7], [19.9, -0.04, 1.8], [18.5, -0.04, 1.8]);
    m.sign('ANG MANGGAGAWA AY BISIG NG BAYAN', 8.6, 0, h + 0.28, 0.44, [0, -1], '#f3f1ea', 'concrete');
    m.quad('paint', '#a9525a', [0.3, -0.015, 0.25], [end - 0.3, -0.015, 0.25], [end - 0.3, -0.015, h], [0.3, -0.015, h]);
    const plate = (color: string, points: Point[], out = 0.09) => m.extrude('concrete', color, points, -out, 0);
    // Cog wheel, sun and plough on the left.
    const wheel = (s: number, y: number, r: number, spokes: number) => {
      const n = m.detailed ? 18 : 9;
      const rim = circle(r, n);
      const inner = circle(r * 0.8, n);
      rim.forEach((p, i) => {
        const k = (i + 1) % n;
        m.quad('concrete', RELIEF, [s + p[0], -0.1, y + p[1]], [s + rim[k]![0], -0.1, y + rim[k]![1]], [s + inner[k]![0], -0.1, y + inner[k]![1]], [s + inner[i]![0], -0.1, y + inner[i]![1]]);
      });
      for (let i = 0; i < spokes; i += 1) {
        const a = (i / spokes) * Math.PI * 2;
        m.bar('concrete', RELIEF, [s, -0.07, y], [s + Math.cos(a) * r, -0.07, y + Math.sin(a) * r], 0.05, 0.05, 4);
      }
    };
    wheel(1.6, 1.6, 1.15, 8);
    wheel(3.2, 2.75, 0.5, 8);
    wheel(8.3, 2.7, 0.55, 10);
    // Fields, waves and a road along the bottom.
    const parts = m.detailed ? 22 : 8;
    for (let i = 0; i < parts; i += 1) {
      const [s0, s1] = [0.4 + ((end - 0.8) * i) / parts, 0.4 + ((end - 0.8) * (i + 1)) / parts];
      const wave = (s: number) => 0.62 + 0.24 * Math.sin(s * 1.1) + 0.1 * Math.sin(s * 2.7);
      plate('#cfccc4', [[s0, 0.25], [s1, 0.25], [s1, wave(s1)], [s0, wave(s0)]], 0.07);
    }
    // Factory with chimneys, a crane, the mall-like city blocks and clouds.
    for (const [s, w, y] of [[10, 1.6, 2], [11.3, 0.9, 2.5]] as const) plate(RELIEF, [[s, 0.6], [s + w, 0.6], [s + w, y], [s, y - 0.2]], 0.1);
    for (const s of [10.3, 10.7, 11.1]) m.bar('concrete', RELIEF, [s, -0.08, 1.9], [s, -0.08, 3], 0.09, 0.07, 6);
    for (const d of [0, 0.32]) m.bar('concrete', RELIEF, [12.6 + d, -0.1, 0.8], [15 + d * 0.3, -0.1, 3.25], 0.05, 0.05, 4);
    for (let i = 0; i < 6 && m.detailed; i += 1) m.bar('concrete', RELIEF, [12.6 + i * 0.4, -0.1, 0.8 + i * 0.41], [12.92 + i * 0.36, -0.1, 0.9 + i * 0.41], 0.03, 0.03, 3);
    m.bar('concrete', RELIEF, [15, -0.1, 3.2], [15, -0.1, 2.2], 0.02, 0.02, 3);
    for (const [s, w, y] of [[14.2, 1.1, 2], [15.1, 1, 3], [16, 0.9, 2.5]] as const) {
      plate(RELIEF, [[s, 0.6], [s + w, 0.6], [s + w - 0.12, y], [s + 0.12, y + 0.14]], 0.12);
      if (m.detailed) for (let k = 0; k < 4; k += 1) m.box(s + 0.2 + k * 0.22, -0.13, 0.8, 0.07, 0.04, y - 1.1, '#a8a59c', 'concrete');
    }
    for (const [s, y] of [[13, 3.2], [16.4, 3.1], [6.6, 3.15]] as const) for (let k = 0; k < 3; k += 1) m.disc(s + k * 0.26, -0.05, y, 0.17, [0, -1], RELIEF, 'concrete', 1, 8);
    // The people.
    for (const [s, y, size, lean, tool] of [
      [4.4, 0.7, 1.35, 0.12, 'hammer'], [5.6, 0.55, 1.5, 0, 'basket'], [6.6, 0.6, 1.3, -0.1, 'none'], [7.4, 0.55, 1.05, 0.2, 'none'],
      [9.3, 0.55, 1.45, 0.14, 'hoe'], [11.9, 0.6, 1.2, -0.12, 'hammer'], [13.4, 0.5, 1.1, 0.1, 'hoe'], [3, 0.5, 1.05, 0.25, 'hoe'],
    ] as const) figure(m, s, y, size, lean, tool);
    for (const s of [3, 8, 13, 18.5]) m.light(s, -2, 0.8, 6.5, 0.9);
    if (m.detailed) hedge(m, [[0.6, -1], [17, -1]], 0, 0.5, '#5d8a45');
  });
}

/** Black iron leaf of a gate, or a piece of fence: pointed bars between two rails. */
function ironwork(m: ModelBuilder, a: Point, b: Point, y: number, height: number): void {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const at = (t: number, h: number): Vec => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, y + h];
  for (const h of [0.12, height * 0.55, height * 0.86]) m.bar('paint', IRON, at(0, h), at(1, h), 0.026, 0.026, 3);
  const count = Math.max(2, Math.round(length / (m.detailed ? 0.24 : 1.2)));
  for (let i = 0; i <= count; i += 1) m.bar('paint', IRON, at(i / count, 0), at(i / count, height + (i % 2 ? 0 : 0.12)), 0.016, 0.004, 3);
}

const post = (m: ModelBuilder, u: number, v: number, height: number): void => {
  const y = m.ground(u, v);
  m.block(rect(u - 0.28, u + 0.28, v - 0.28, v + 0.28), y - 1, y + height, CREAM, CREAM, 'concrete');
  m.loft('concrete', '#f0e8d2', rect(u - 0.38, u + 0.38, v - 0.38, v + 0.38), y + height, rect(u - 0.02, u + 0.02, v - 0.02, v + 0.02), y + height + 0.32);
};

/** Fence on a low wall with cream posts. */
function fence(m: ModelBuilder, line: readonly Point[]): void {
  m.kerb(line, 0.24, 0.5, CREAM);
  for (let i = 0; i < line.length - 1; i += 1) {
    const [a, b] = [line[i]!, line[i + 1]!];
    const count = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / (m.detailed ? 4 : 8)));
    for (let n = 0; n < count; n += 1) {
      const at = (t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      const [p, q] = [at(n / count), at((n + 1) / count)];
      post(m, ...p, 1.75);
      ironwork(m, p, q, (m.ground(...p) + m.ground(...q)) / 2 + 0.48, 1.1);
    }
  }
  post(m, ...line.at(-1)!, 1.75);
}

/** Gate on Old Hospital Road with the plank sign, the stone plate and the clipped hedge in front. */
function entrance(m: ModelBuilder): void {
  const u = -20.6;
  const [v0, v1] = [76, 83];
  const y = m.ground(u, 79);
  m.drape('pave', '#b9b0a0', [[-22.4, 74.6], [-10, 74.6], [-4, 80], [-10, 86], [-22.4, 84.4]], 0.27, 5);
  for (const v of [v0, v1]) {
    post(m, u, v, 2.3);
    m.light(u - 0.6, v, y + 2.6, 7, 0.8);
  }
  // Both leaves stand open.
  ironwork(m, [u, v0], [u + 2, v0 + 2.7], y + 0.2, 2);
  ironwork(m, [u, v1], [u + 2, v1 - 2.7], y + 0.2, 2);
  lampPost(m, u - 0.6, v0 - 1.2, 4.6);
  // Green planks with the name.
  m.within(u - 0.7, 70.4, y + 0.1, -90, () => {
    for (const s of [-2.3, 2.3]) m.bar('wood', '#22382c', [s, 0.08, -0.6], [s, 0.08, 2.5], 0.08, 0.08, 6);
    for (let i = 0; i < 4; i += 1) m.box(0, 0, 0.62 + i * 0.47, 5.2, 0.12, 0.44, i % 2 ? '#1f4d33' : '#235639', 'wood');
    m.sign('MARIKIT PARK', 0, -0.06, 1.72, 0.43, [0, -1], GOLD, 'paint');
    m.sign("YOUTH AND CHILDREN'S PARK", 0, -0.06, 1.0, 0.205, [0, -1], '#f3f1ea', 'paint');
    m.light(0, -1.4, 0.8, 5, 0.9);
    // Clipped hedge in front, then the stone plate.
    if (m.detailed) for (let i = 0; i < 9; i += 1) clump(m, -2.3 + i * 0.58, -0.75, -0.05, 0.42, '#7d9a3f', 0.95);
    m.box(5.2, 0, -0.5, 2.4, 0.9, 1.4, '#9c9c98', 'concrete');
    m.box(5.2, 0, 0.9, 1.9, 0.24, 1.6, '#a3a29c', 'concrete');
    m.quad('paint', '#cfc6b2', [4.4, -0.14, 1.06], [6, -0.14, 1.06], [6, -0.14, 2.36], [4.4, -0.14, 2.36]);
    if (m.detailed) for (let i = 0; i < 5; i += 1) m.box(5.2, -0.16, 1.2 + i * 0.2, [0.9, 1.2, 0.8, 1.1, 0.6][i]!, 0.02, 0.05, '#3a3833', 'paint');
  });
}

/** The covered theater: curved green concrete benches under a dark steel roof, and a stage with green frames. */
function theater(m: ModelBuilder): void {
  const base = m.ground(16, 20) + 0.15;
  const middle: Point = [16.6, 38];
  const outline = [...arc(17, 180, 360, m.detailed ? 20 : 10, 16.6, 15.2), [33.6, 36.4], [-0.4, 36.4]] as Point[];
  m.block(outline.map(([u, v]): Point => [16.6 + (u - 16.6) * 1.03, 20 + (v - 20) * 1.03]), base - 1.5, base + 0.03, '#b7b1a2', '#c3bdae', 'concrete');

  // Benches with high backs, numbered on their white and green ends. A way in the middle and at the sides stays free.
  const rows = m.detailed ? 10 : 5;
  for (let i = 0; i < rows; i += 1) {
    const r = 15 + ((34.4 - 15) * i) / (rows - 1);
    const wide = (Math.asin(Math.min(1, 14.4 / r)) * 180) / Math.PI;
    const y = base + 0.1 * i;
    const parts = m.detailed ? 7 : 3;
    for (const side of [-1, 1]) {
      const [from, to] = side < 0 ? [270 - wide, 270 - 75 / r] : [270 + 75 / r, 270 + wide];
      const ring = (r0: number, r1: number) => [...arc(r1, from, to, parts, ...middle), ...arc(r0, to, from, parts, ...middle)];
      m.block(ring(r - 0.1, r + 1.94), base - 0.2, y + 0.04, '#aba594', '#bab4a4', 'concrete');
      m.block(ring(r, r + 0.62), y, y + 0.46, GREEN, '#38a552', 'paint');
      m.block(ring(r + 0.5, r + 0.68), y + 0.4, y + 0.98, GREEN, '#e9ece4', 'paint');
      if (!m.detailed) continue;
      // White cap and number at the outer end.
      const angle = side < 0 ? from : to;
      const [cu, cv] = arc(r + 0.34, angle, angle, 1, ...middle)[0]!;
      m.within(cu, cv, y, angle, () => {
        m.box(0, side * 0.07, 0, 0.74, 0.16, 0.5, GREEN, 'paint');
        m.box(0.26, side * 0.07, 0.46, 0.24, 0.17, 0.56, '#eceee7', 'paint');
        m.sign(String(i + 1), 0, side * 0.16, 0.12, 0.26, [0, side], '#f5f6f1', 'paint');
      });
    }
  }

  // Steel frames: dark green columns on cream blocks, with braces up to the beams.
  const [eaves, ridge] = [5.9, 8.4];
  const crown = (v: number): number => (v < 15.2 ? ridge - ((15.2 - v) / 17) * (ridge - eaves) : ridge);
  for (const v of m.detailed ? [3, 11.5, 20, 28.5, 36] : [3, 20, 36]) {
    const half = v < 15.2 ? Math.sqrt(17 ** 2 - (15.2 - v) ** 2) - 0.6 : 16.4;
    const height = (u: number) => eaves + (crown(v) - eaves) * (1 - Math.abs(u) / 17.6) - 0.3;
    const at = (u: number, h: number): Vec => [16.6 + u, v, base + h];
    const spots = half > 13 ? [-half, -5.6, 5.6, half] : [-half, half];
    for (const u of spots) {
      m.box(16.6 + u, v, base - 0.6, 0.95, 0.95, 1.5, CREAM, 'concrete');
      m.box(16.6 + u, v, base + 0.9, 0.34, 0.42, height(u) - 0.9, DARK, 'paint');
      if (!m.detailed) continue;
      for (const s of [-1, 1]) if (Math.abs(u + s * 1.6) < half + 0.2) m.bar('paint', DARK, at(u, height(u) - 1.5), at(u + s * 1.6, height(u + s * 1.6) - 0.1), 0.1, 0.1, 4);
    }
    for (const s of [-1, 1]) {
      const [a, b] = [at(s * (half + 0.4), height(half + 0.4)), at(0, height(0))];
      m.bar('paint', DARK, a, b, 0.2, 0.24, 4);
    }
  }
  // Purlins under pale roof sheets, and the green roof itself with its rounded end.
  const roofRing = [...arc(18.2, 180, 360, m.detailed ? 24 : 10, 16.6, 15.2), [34.8, 37.2], [-1.6, 37.2]] as Point[];
  const ridgeRing = roofRing.map(([u, v]): Point => [16.6 + Math.sign(u - 16.6) * 0.04, Math.max(15.2, Math.min(37.2, v))]);
  roofRing.forEach((a, i) => {
    const n = (i + 1) % roofRing.length;
    const [b, c, d] = [roofRing[n]!, ridgeRing[n]!, ridgeRing[i]!];
    if (a[1] > 37 && b[1] > 37) {
      // The straight end towards the stage is an open gable with a green edge.
      m.tri('paint', DARK, [...a, base + eaves - 0.3], [...b, base + eaves - 0.3], [16.6, 37.2, base + ridge]);
      m.tri('paint', DARK, [...b, base + eaves - 0.3], [...a, base + eaves - 0.3], [16.6, 37.2, base + ridge]);
      return;
    }
    m.quad('sheet', '#3f8f63', [...a, base + eaves], [...b, base + eaves], [...c, base + ridge], [...d, base + ridge]);
    m.quad('sheet', '#b9c9c4', [...b, base + eaves - 0.06], [...a, base + eaves - 0.06], [...d, base + ridge - 0.06], [...c, base + ridge - 0.06]);
    m.quad('paint', DARK, [...a, base + eaves - 0.35], [...b, base + eaves - 0.35], [...b, base + eaves + 0.05], [...a, base + eaves + 0.05]);
  });
  if (m.detailed) for (const u of [-14, -11, -8.4, -5.6, -2.8, 2.8, 5.6, 8.4, 11, 14]) {
    const start = 15.2 - Math.sqrt(17.4 ** 2 - u * u);
    const h = (v: number) => base + eaves + (ridge - eaves) * (1 - Math.min(1, Math.hypot(u, Math.max(0, 15.2 - v)) / 18.2)) - 0.16;
    m.bar('paint', DARK, [16.6 + u, start, h(start)], [16.6 + u, 15.2, h(15.2)], 0.06, 0.06, 4);
    m.bar('paint', DARK, [16.6 + u, 15.2, h(15.2)], [16.6 + u, 37, h(37)], 0.06, 0.06, 4);
  }
  for (const u of [6, 16.6, 27]) for (const v of [8, 20, 31]) {
    m.light(u, v, base + 5.4, 12, 0.6);
    if (m.detailed) m.box(u, v, base + eaves + 0.4, 0.8, 0.3, 0.12, '#fff4d8', 'lamp');
  }

  stage(m, base);
}

/** Stage with a round cream canopy, side walls in green frames, and the park's greeting. */
function stage(m: ModelBuilder, base: number): void {
  m.block(rect(3.6, 29.6, 40.6, 51), base - 1.5, base + 1, GREEN, '#b98d5e', 'wood');
  for (let i = 0; i < 3; i += 1) m.block(rect(12.6, 20.6, 39.6 + i * 0.34, 40.7), base - 0.3, base + 0.33 * (i + 1), '#c9c2b0', '#d6cfbd', 'concrete');
  m.block(rect(3.6, 29.6, 50.2, 51), base, base + 5.8, CREAM);
  m.quad('paint', '#e9d9b0', [6, 50.1, base + 1], [27.2, 50.1, base + 1], [27.2, 50.1, base + 5], [6, 50.1, base + 5]);
  // Half-round canopy: a deep band that bows out over the front of the stage.
  const bow = (r: number) => arc(r, 200, 340, m.detailed ? 18 : 8, 16.6, 50.4);
  const front = bow(11.4);
  m.block([...front, [27.4, 51], [5.8, 51]], base + 4.9, base + 7, '#e3c792', '#d9ceb2');
  m.block([...bow(11.7), [27.7, 50.8], [5.5, 50.8]], base + 6.9, base + 7.15, GREEN, GREEN, 'paint');
  for (const s of [-1, 1]) {
    const side = (a: number, b: number) => (s < 0 ? [16.6 - b, 16.6 - a] : [16.6 + a, 16.6 + b]) as [number, number];
    // Wings with green frames and a climbing plant painted between them.
    const [w0, w1] = side(10.6, 15.6);
    m.block(rect(w0, w1, 41.2, 43), base - 1, base + 4.6, CREAM);
    m.block(rect(w0 - 0.12, w1 + 0.12, 41.08, 43.1), base + 4.4, base + 4.72, GREEN, GREEN, 'paint');
    for (const u of [w0, (w0 + w1) / 2, w1]) m.box(u, 41.15, base, 0.36, 0.24, 4.4, GREEN, 'paint');
    if (m.detailed) for (let i = 0; i < 14; i += 1) clump(m, w0 + 1.2 + (i % 2) * 2.5 + 0.5 * hash(i, 1), 41.05, base + 0.7 + (i / 14) * 3.2, 0.2, '#4d8a3a');
    // Outer panel, on the left with the greeting.
    const [p0, p1] = side(15.9, 21.2);
    m.block(rect(p0, p1, 41.6, 42), base - 1, base + 3.4, '#8d8f86', '#8d8f86', 'stone');
    m.band(rect(p0, p1, 41.6, 42), base + 3.2, base + 3.5, GREEN, 0.08);
    for (const u of [p0, p1]) m.box(u, 41.7, base - 0.2, 0.3, 0.6, 3.7, GREEN, 'paint');
    const mid = (p0 + p1) / 2;
    m.disc(mid, 41.54, base + 2.72, 0.34, [0, -1], WHITE, 'paint', 1, 14);
    m.sign('MARIKIT PARK', mid, 41.55, base + 1.86, 0.34, [0, -1], '#7fd07f', 'paint');
    m.sign('GOD BLESS', mid, 41.55, base + 1.3, 0.34, [0, -1], WHITE, 'paint');
    m.sign('OLONGAPO', mid, 41.55, base + 0.76, 0.34, [0, -1], WHITE, 'paint');
    m.light(mid, 39.8, base + 1.4, 6, 0.8);
  }
  for (const u of [9, 16.6, 24]) {
    m.light(u, 43.6, base + 4.4, 9, 0.8);
    if (m.detailed) m.box(u, 44, base + 4.8, 1.2, 0.3, 0.1, '#fff4d8', 'lamp');
  }
  wallBox(m, [29.6, 51], [3.6, 51], 0, 26, base, base + 1, 0.06, GREEN);
}

/** Old sugar mill engine with a painted face, its tender and a black fence. It faces +u. */
function train(m: ModelBuilder, u: number, v: number, angle: number): void {
  const [blue, black, red, yellow, silver] = ['#2f6fc0', '#1d2022', '#a3262b', '#e6bd3f', '#aeb3b5'];
  m.within(u, v, m.ground(u, v) + 0.22, angle, () => {
    const round = m.detailed ? 22 : 10;
    m.block(rect(-13.5, 4.6, -2, 2), -1.2, 0.05, '#8f887c', '#9b948a', 'concrete');
    for (const t of [-0.6, 0.6]) m.box(-4.6, t, 0.05, 17.4, 0.09, 0.13, '#6e5b4e', 'paint');
    const wheel = (s: number, r: number, color: string) => {
      for (const t of [-0.68, 0.68]) {
        m.bar('paint', color, [s, t - 0.08, 0.18 + r], [s, t + 0.08, 0.18 + r], r, r, m.detailed ? 16 : 8);
        if (m.detailed) m.disc(s, t + Math.sign(t) * 0.09, 0.18 + r, r * 0.4, [0, Math.sign(t)], silver, 'paint', 1, 8);
      }
    };
    for (const s of [-0.4, -1.8, -3.2]) wheel(s, 0.52, '#7d4a40');
    for (const s of [-8, -9.2, -11.2, -12.2]) wheel(s, 0.38, '#7d4a40');
    // Cylinders and rods.
    for (const t of [-1.12, 1.12]) {
      m.box(1.7, t * 0.94, 0.42, 1.7, 0.7, 0.95, blue, 'paint');
      m.disc(2.57, t * 0.94, 0.86, 0.36, [1, 0], silver, 'paint', 1, 14);
      m.bar('paint', silver, [0.9, t * 0.86, 0.72], [-1.8, t * 0.86, 0.66], 0.05, 0.05, 5);
      m.box(-1.8, t * 0.84, 0.62, 3, 0.08, 0.14, silver, 'paint');
    }
    // Buffer beam in yellow, red and yellow.
    m.box(3.1, 0, 0.35, 0.3, 2.5, 1, red, 'paint');
    for (const t of [-0.9, 0.9]) m.box(3.12, t, 0.33, 0.32, 0.72, 1.04, yellow, 'paint');
    m.box(3.3, 0, 0.66, 0.3, 0.5, 0.3, black, 'paint');
    for (const t of [-1.05, 1.05]) m.bar('paint', silver, [3.2, t, 0.86], [3.42, t, 0.86], 0.25, 0.25, 12);
    m.box(1.4, 0, 1.32, 3.8, 2.3, 0.12, black, 'paint');
    // Boiler between long side tanks.
    m.bar('paint', black, [-3.2, 0, 2.35], [2.6, 0, 2.35], 0.98, 0.98, round);
    for (const t of [-1, 1]) m.block(rect(-3.4, 1.7, Math.min(t * 0.8, t * 1.28), Math.max(t * 0.8, t * 1.28)), 1.42, 2.75, blue, blue, 'paint');
    m.box(2.2, 0, 1.44, 1, 2, 0.9, blue, 'paint');
    for (const t of [-1, 1]) for (const [s, w] of [[0.7, 0.9], [-1.1, 1.1], [-2.7, 0.7]] as const) {
      // Yellow frames painted on the tanks.
      for (const h of [1.6, 2.5]) m.box(s, t * 1.29, h, w, 0.03, 0.07, yellow, 'paint');
      for (const e of [-1, 1]) m.box(s + (e * w) / 2, t * 1.29, 1.6, 0.07, 0.03, 0.97, yellow, 'paint');
    }
    // The face: a silver disc with eyes, nose, cheeks and a smile.
    m.bar('paint', '#3b6fb0', [2.6, 0, 2.35], [2.84, 0, 2.35], 1.06, 1.06, round);
    m.disc(2.86, 0, 2.35, 0.94, [1, 0], silver, 'paint', 1, round);
    const f = 2.88;
    for (const t of [-0.33, 0.33]) {
      m.disc(f, t, 2.6, 0.21, [1, 0], '#fbfbf8', 'paint', 1, 14);
      m.disc(f + 0.02, t * 0.82, 2.58, 0.1, [1, 0], '#15171a', 'paint', 1, 10);
      m.quad('paint', '#15171a', [f, t - 0.2, 2.9], [f, t + 0.2, 2.9 + (t > 0 ? -0.05 : 0.05)], [f, t + 0.2, 2.95 + (t > 0 ? -0.05 : 0.05)], [f, t - 0.2, 2.95]);
      m.disc(f, t * 1.75, 2.18, 0.12, [1, 0], '#c9ced0', 'paint', 1, 10);
    }
    m.turned('paint', '#8f9699', [[0.02, 2.24], [0.13, 2.32], [0.13, 2.42], [0.02, 2.5]], 10, f + 0.04, 0);
    for (let i = 0; i < 6; i += 1) {
      const p = (k: number): Vec => [f + 0.01, -0.42 + 0.14 * k, 1.9 + 0.17 * ((k - 3) / 3) ** 2];
      const [a, b] = [p(i), p(i + 1)];
      m.quad('paint', '#15171a', a, b, [b[0], b[1], b[2] + 0.05], [a[0], a[1], a[2] + 0.05]);
    }
    // Wide black chimney with yellow rings, lamp, domes and cab.
    m.turned('paint', black, [[0.34, 3.2], [0.36, 3.5], [0.86, 4.42]], round, 1.75);
    m.turned('paint', yellow, [[0.86, 4.42], [0.92, 4.46], [0.92, 4.64], [0.8, 4.7]], round, 1.75);
    m.turned('paint', black, [[0.8, 4.7], [0.5, 4.96]], round, 1.75);
    m.turned('paint', yellow, [[0.5, 4.96], [0.66, 5.02], [0.68, 5.28], [0.5, 5.28], [0.45, 5.1], [0, 5.1]], round, 1.75);
    m.box(2.7, 0, 3.32, 0.36, 0.4, 0.42, '#e9ecec', 'paint');
    m.disc(2.89, 0, 3.53, 0.15, [1, 0], '#fff3cf', 'lamp', 1, 10);
    m.turned('paint', blue, [[0.5, 3.1], [0.5, 3.72], [0.4, 3.8]], 14, 0.2);
    m.turned('paint', yellow, [[0.54, 3.72], [0.42, 3.94], [0, 4.02]], 14, 0.2);
    m.box(-1.5, 0, 3.2, 1, 0.9, 0.62, blue, 'paint');
    m.block(rect(-5, -3.3, -1.28, 1.28), 1.3, 2.5, blue, black, 'paint');
    for (const s of [-4.94, -3.36]) for (const t of [-1.2, 1.2]) m.box(s, t, 2.5, 0.14, 0.14, 1.2, blue, 'paint');
    m.block(rect(-3.44, -3.3, -1.26, 1.26), 2.5, 3.7, blue, blue, 'paint');
    archTop(m, -5.3, -3, 1.46, 3.68, 4.05, black);
    // Tender with the name of the sugar mill.
    m.block(rect(-13, -6, -1.22, 1.22), 1.05, 2.72, blue, '#33363a', 'paint');
    m.block(rect(-13.04, -5.96, -1.26, 1.26), 1.05, 1.2, yellow, yellow, 'paint');
    m.block(rect(-13.04, -5.96, -1.26, 1.26), 2.62, 2.74, '#2a5c9e', '#33363a', 'paint');
    for (const t of [-1, 1]) m.sign('VICTORIAS MILLING COMPANY', -9.5, t * 1.2, 1.78, 0.36, [0, t], yellow, 'paint');
    // Fence of black bars on a green kerb.
    const ring: Point[] = [[-14, -2.6], [3.4, -2.6], [5, -1.6], [5.6, 0], [5, 1.6], [3.4, 2.6], [-14, 2.6]];
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]!;
      const count = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 6));
      for (let n = 0; n < count; n += 1) {
        const at = (t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        ironwork(m, at(n / count), at((n + 1) / count), 0.2, 1);
      }
    });
    m.kerb(ring, 0.26, 0.24, GREEN, 'paint', true);
    // Rail crossing sign.
    m.bar('paint', '#d2402f', [6.6, 2.9, -0.4], [6.6, 2.9, 3.1], 0.07, 0.07, 6);
    for (const s of [-1, 1]) m.bar('paint', s > 0 ? '#23262a' : '#2c3034', [6.7, 2.9 - 0.62, 2.75 - s * 0.42], [6.7, 2.9 + 0.62, 2.75 + s * 0.42], 0.13, 0.13, 4);
    for (const t of [-0.34, 0.34]) m.disc(6.72, 2.9 + t, 1.95, 0.17, [1, 0], '#c9302c', 'lamp', 1, 10);
    m.light(4.6, 0, 1.2, 7, 0.9);
  });
}

/** Slightly arched sheet over a cab. */
function archTop(m: ModelBuilder, u0: number, u1: number, half: number, y: number, crown: number, color: string): void {
  const steps = 6;
  const at = (i: number): Point => [-half + (2 * half * i) / steps, y + (crown - y) * (1 - ((2 * i) / steps - 1) ** 2)];
  for (let i = 0; i < steps; i += 1) {
    const [p, q] = [at(i), at(i + 1)];
    m.quad('paint', color, [u0, ...p], [u1, ...p], [u1, ...q], [u0, ...q]);
    m.quad('paint', color, [u1, p[0], p[1] - 0.08], [u0, p[0], p[1] - 0.08], [u0, q[0], q[1] - 0.08], [u1, q[0], q[1] - 0.08]);
    m.quad('paint', color, [u1, p[0], p[1] - 0.08], [u1, q[0], q[1] - 0.08], [u1, ...q], [u1, ...p]);
    m.quad('paint', color, [u0, q[0], q[1] - 0.08], [u0, p[0], p[1] - 0.08], [u0, ...p], [u0, ...q]);
  }
}

function playground(m: ModelBuilder): void {
  const ring = rect(38.6, 49.4, 15, 49);
  m.drape('paint', '#d9b98a', ring, 0.24, 6);
  m.kerb(ring, 0.24, 0.42, '#e2dccd', 'concrete', true);
  // Soft colored floor under the equipment.
  for (const [u, v, r, color] of [[44, 42.5, 4.6, '#4f9dc4'], [44, 32, 4.4, '#e39a3c'], [44, 21.5, 4.4, '#6fae5b']] as const) m.drape('paint', color, circle(r, m.detailed ? 20 : 10, u, v), 0.29, 9);
  slideTower(m, 43, 42.6, -90);
  slideTower(m, 47, 41.6, -90);
  swings(m, 44, 32, 90, '#d8402c');
  seesaw(m, 42.2, 21, 80, '#2f7fb8');
  seesaw(m, 45.8, 22, 95, '#d8402c');
  // Roundabout.
  const y = m.ground(44, 26.4) + 0.25;
  m.turned('paint', '#2f7fb8', [[1.1, y + 0.15], [1.1, y + 0.26], [0, y + 0.27]], 14, 44, 26.6);
  for (const [a, b] of circle(0.95, 6, 44, 26.6)) m.bar('paint', '#f0b429', [a, b, y + 0.25], [44, 26.6, y + 1.05], 0.03, 0.03, 4);
}

/** Small shop with a striped awning. */
function kiosk(m: ModelBuilder, u: number, v: number, angle: number, sign: string, roof: string): void {
  m.within(u, v, m.ground(u, v) + 0.2, angle, () => {
    const ring = rect(-4.4, 4.4, -2.4, 2.4);
    m.block(ring, -1.2, 3, WHITE);
    m.band(ring, 0, 0.9, roof, 0.05);
    m.quad('paint', '#2b2f31', [-3.6, -2.46, 1], [3.6, -2.46, 1], [3.6, -2.46, 2.4], [-3.6, -2.46, 2.4]);
    for (let i = 0; i < 9; i += 1) if (m.detailed) m.box(-3.2 + i * 0.8, -2.52, 1.1 + 0.4 * (i % 2), 0.5, 0.1, 0.36, ['#d8402c', '#f0b429', '#2f7fb8', '#6fae5b'][i % 4]!, 'paint');
    m.box(0, -2.75, 0.92, 7.6, 0.6, 0.08, '#8a5a35', 'wood');
    for (let i = 0; i < 10; i += 1) m.quad('paint', i % 2 ? '#f4f1e6' : roof, [-4 + i * 0.8, -4, 2.3], [-3.2 + i * 0.8, -4, 2.3], [-3.2 + i * 0.8, -2.4, 2.8], [-4 + i * 0.8, -2.4, 2.8]);
    m.gable(-4.4, 4.4, -2.4, 2.4, 3, 4.4, roof, WHITE, 0.6);
    m.sign(sign, 0, -4.02, 2.42, 0.32, [0, -1], '#ffffff', 'paint');
    m.light(0, -3, 2.2, 6, 0.8);
  });
}

function marikit(m: ModelBuilder): void {
  m.drape('grass', '#5d8a3b', PARK, 0.16, 8);
  entrance(m);
  mural(m);
  theater(m);
  train(m, -14.6, 40.5, 90);
  playground(m);
  slideTower(m, -16.6, 52, 0);
  kiosk(m, 44.4, 5, 180, 'SOUVENIRS', '#b5432e');
  kiosk(m, -5.4, -28, 90, 'SNACKS', '#2f7a55');

  // Winding paths that join the gate, the train, the stage, the playground and the fountain.
  const wide = 2.8;
  const grey = '#b5ab9b';
  path(m, [[-10, 80], [-10.6, 72], [-10.6, 58], [-9.4, 46], [-8.6, 30], [-9, 14], [-6, 2], [0, -6], [10, -9], [20, -11]], wide, grey);
  path(m, [[-8, 84], [2, 91], [16, 92], [28, 89], [34.6, 80], [36.8, 66], [37.2, 48], [36.8, 28], [36.8, 12], [33, 0], [27, -8], [23, -15]], wide, grey);
  path(m, [[13, -27], [4, -22], [-2, -12], [-6, 2]], 2, grey);
  path(m, [[33, -27], [42, -22], [46, -10], [42, -2]], 2, grey);
  path(m, [[23, -36], [17, -42], [8, -44.6]], 2.2, grey);
  m.drape('pave', '#b5ab9b', [[-8, 37.6], [38, 37.6], [38, 41], [-8, 41]], 0.23, 6);
  const plaza: Point = [23, -26];
  m.drape('pave', '#b9a794', circle(10.4, m.detailed ? 28 : 14, ...plaza), 0.27, 6);
  m.drape('pave', '#cfc3ae', circle(7.6, m.detailed ? 28 : 14, ...plaza), 0.3, 6);
  fountain(m, ...plaza, 4.2);
  for (let i = 0; i < 8; i += 1) {
    const angle = i * 45 + 22;
    const [u, v] = arc(8.9, angle, angle, 1, ...plaza)[0]!;
    if (i % 2) bench(m, u, v, angle - 90);
    else {
      m.turned('concrete', '#e2dccd', [[0.5, m.ground(u, v)], [0.62, m.ground(u, v) + 0.9], [0.4, m.ground(u, v) + 0.9]], 10, u, v);
      clump(m, u, v, m.ground(u, v) + 0.75, 0.6, ['#c9427a', '#d98a1f', '#c9427a', '#d9c13a'][i / 2]!);
    }
  }
  gazebo(m, 41, -36, 3, '#2f7a55');
  gazebo(m, 7, -36, 3, '#2f7a55');
  gazebo(m, 44, 70, 2.8, '#2f7a55');

  for (const line of [
    [[1, -45.4], [-20.2, -43.8], [-20.4, 63.2]], [[-20.6, 83], [-20.8, 105.6], [7.6, 105.6], [27.6, 97.2], [46.2, 89.8]], [[11, -49.8], [35, -62.2], [49.6, -55.6]],
  ] as Point[][]) fence(m, line);

  // Big old trees, planters, benches and lamps along the paths.
  const trees: Point[] = [[-15, 97], [-4, 98], [12, 99], [25, 94], [42, 80], [41, 58], [-15.4, 18], [-15, 4], [-15, -10], [-14.4, -24], [-14, -38], [6, -16.5], [46.4, -14], [32, -46], [22, -52], [34, -13], [-3.4, 88], [-1, 46]];
  trees.forEach(([u, v], i) => {
    if (!m.detailed && i % 3 === 2) return;
    tree(m, u, v, 10 + 4 * hash(u, v));
    if (m.detailed) m.kerb(circle(1.2, 9, u, v), 0.24, 0.5, GREEN, 'paint', true);
  });
  for (const [u, v, angle] of [[-6.4, 27, 270], [-6.6, 14, 270], [-5.8, 40, 270], [40, 84, 300], [40, 62, 270], [39.8, 12.6, 270], [28, -46, 20], [-12, 92, 200]] as const) bench(m, u, v, angle, '#2f7a45');
  for (const [u, v] of [[-12.6, 66], [-6.6, 34], [-11.4, 8], [-9, -8], [39.4, 74], [39.4, 52], [39.2, 14], [36, -5], [13.6, -20], [32.6, -32], [16, -44], [4, 88], [22, 88]] as const) lampPost(m, u, v, 4.2);
  if (m.detailed) for (let i = 0; i < 34; i += 1) {
    const [u, v] = i < 24 ? [-18 + 66 * hash(i, 1), -40 + 34 * hash(i, 2)] : [-18 + 4 * hash(i, 1), 58 + 14 * hash(i, 2)];
    if (Math.hypot(u - plaza[0], v - plaza[1]) > 12.5 && !(u > -12 && u < 1)) clump(m, u, v, m.ground(u, v) + 0.12, 0.35 + 0.3 * hash(i, 3), ['#b8643a', '#c9427a', '#4f7d33', '#7d9a3f'][i % 4]!);
  }
}

export const MARIKIT_PARK: LandmarkModel = {
  name: 'Marikit Park',
  height: 13.6,
  lookAt: 3,
  source: `Outlines of the covered theater and its stage: ${OSM}, with heights from ${HEIGHTS}. The maroon mural with its words, the green plank sign, the stone plate, the black gate and fence with cream posts, the blue engine with a face and its tender, the green benches with numbers, the steel roof and the stage: photos from the project's owner, dated 2015 to 2026.`,
  guessed: 'Where in the park the gate, mural, train and playground stand, the paths and fountain, and the scenes on the mural, which follow the photos only roughly.',
  build: marikit,
};
