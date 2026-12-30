import { robedWoman } from './figure';
import { circle, FOUNDATION_M, hash, rect, type ModelBuilder, type Point, type Vec } from './kit';
import { HMDB, type LandmarkModel } from './model';
import { arc, clump, foliage, hedge, lampPost, metalRail, palm, rock, tree } from './props';
import { place } from './shape';

const RAD = Math.PI / 180;

/**
 * The strip of park along Waterfront Road that both seaside monuments stand on. u runs north-west along the
 * shore and v towards the sea. The ground data puts the shoreline on the road, so the strip carries its own soil.
 * inner is the edge towards the road.
 */
function waterfront(m: ModelBuilder, from: number, to: number, inner: number, deck: number): void {
  const outer = 15;
  m.block(rect(from, to, inner, outer), -FOUNDATION_M - 3, deck, '#8f897c', '#8f897c', 'stone');
  m.cap('grass', '#6c7a3c', rect(from, to, -6.2, outer - 0.8), deck + 0.03);
  m.cap('pave', '#b9b2a4', rect(from, to, inner, -6.2), deck + 0.05);
  m.block(rect(from, to, outer - 0.6, outer), deck - 1, deck + 0.75, '#e6e3da', '#e6e3da', 'wall');
  m.block(rect(from, to, outer - 0.72, outer + 0.12), deck + 0.75, deck + 0.87, '#e6e3da', '#e6e3da', 'wall');
  const step = m.detailed ? 1.7 : 4;
  for (let u = from + 0.8; u < to; u += step) {
    for (let row = 0; row < 3; row += 1) rock(m, u + hash(u, row) * 0.9, outer + 0.9 + row * 1.15, deck - 0.9 - row * 0.85, 0.85 + hash(row, u) * 0.6, '#8b8376');
  }
}

function hellships(m: ModelBuilder): void {
  const deck = 0.3;
  waterfront(m, -26, 31, -11.7, deck);
  m.turned('pave', '#d9d8d3', [[7.2, deck], [7.2, deck + 0.14], [0, deck + 0.14]], 48);
  for (const [outer, inner] of [[7.2, 6.9], [4.5, 4.35], [4.15, 4.05]] as const) {
    for (const [a, b] of circle(outer, 48).map((p, i, all) => [i, (i + 1) % all.length] as const)) {
      const [big, small] = [circle(outer, 48), circle(inner, 48)];
      const y = deck + 0.16;
      m.quad('granite', '#26282b', [...small[a]!, y], [...big[a]!, y], [...big[b]!, y], [...small[b]!, y]);
    }
  }
  const floor = deck + 0.14;
  // Four polished black slabs in a slight arc, for the ships that carried the prisoners.
  for (const [i, u] of [-3.1, -1.05, 1.05, 3.1].entries()) {
    const v = 5 - Math.abs(u) * 0.16;
    m.within(u, v, floor, (1.5 - i) * -4, () => {
      m.block(rect(-0.62, 0.62, -0.36, 0.36), 0, 0.08, '#3a3d40', '#3a3d40', 'granite');
      m.block(rect(-0.52, 0.52, -0.26, 0.26), 0.08, 2.72, '#15171a', '#15171a', 'granite');
      if (!m.detailed) return;
      for (let row = 0; row < 7; row += 1) m.box((hash(i, row) - 0.5) * 0.08, -0.265, 2.28 - row * 0.13, 0.6 - hash(row, i) * 0.22, 0.012, 0.035, '#8b9094', 'paint');
    });
  }
  // Lectern with a bronze plaque.
  m.box(0, 1.6, floor, 0.42, 0.3, 0.98, '#1b1d20', 'granite');
  m.loft('granite', '#1b1d20', rect(-0.52, 0.52, 1.25, 1.95), floor + 0.98, rect(-0.52, 0.52, 1.25, 1.95), floor + 1.06);
  m.quad('bronze', '#7d6034', [-0.46, 1.27, floor + 1.09], [0.46, 1.27, floor + 1.09], [0.46, 1.93, floor + 1.36], [-0.46, 1.93, floor + 1.36]);
  m.quad('granite', '#1b1d20', [0.5, 1.95, floor + 1], [-0.5, 1.95, floor + 1], [-0.5, 1.95, floor + 1.36], [0.5, 1.95, floor + 1.36]);
  // Curved low walls on both sides, with sloping tops that carry the story in pictures.
  for (const s of [-1, 1]) {
    const angles = Array.from({ length: 7 }, (_, i) => 90 - s * (52 + i * 11));
    for (let i = 0; i < 6; i += 1) {
      const at = (angle: number, r: number): Point => [Math.cos(angle * RAD) * r, Math.sin(angle * RAD) * r];
      const [a, b] = s > 0 ? [angles[i + 1]!, angles[i]!] : [angles[i]!, angles[i + 1]!];
      const [ia, ib, oa, ob] = [at(a, 5.7), at(b, 5.7), at(a, 6.5), at(b, 6.5)];
      const [low, high] = [floor + 0.92, floor + 1.14];
      m.quad('granite', '#191b1e', [...ib, floor], [...ia, floor], [...ia, low], [...ib, low]);
      m.quad('granite', '#191b1e', [...oa, floor], [...ob, floor], [...ob, high], [...oa, high]);
      m.quad('granite', '#2a2d30', [...ia, low], [...oa, high], [...ob, high], [...ib, low]);
      const mix = (p: Point, q: Point, t: number): Point => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
      const corner = (t: number, r: number): Vec => [...mix(mix(ia, ib, t), mix(oa, ob, t), r), low + (high - low) * r + 0.015];
      m.quad('paint', i % 2 ? '#b9bcb8' : '#a5a79f', corner(0.12, 0.15), corner(0.12, 0.85), corner(0.88, 0.85), corner(0.88, 0.15));
      if (i === 0 || i === 5) {
        const [p, q] = (i === 0) === s > 0 ? [ib, ob] : [ia, oa];
        const order: Vec[] = [[...p, floor], [...q, floor], [...q, high], [...p, low]];
        if ((i === 0) === s > 0) order.reverse();
        m.quad('granite', '#191b1e', order[3]!, order[2]!, order[1]!, order[0]!);
        m.quad('granite', '#191b1e', order[0]!, order[1]!, order[2]!, order[3]!);
      }
    }
  }
  m.cap('pave', '#c9c3b6', rect(-1.6, 1.6, -5.5, -6.9 + 0.2).map(([u, v]): Point => [u, v]).reverse(), deck + 0.07);
  for (const [u, v, h] of [[-9, 9.5, 8.5], [-4.2, 10.4, 9.5], [8.2, 9.8, 9], [14.5, 8, 8], [-15, 7.5, 8.8], [22, 9, 9.4], [-21, 9.5, 8.2]] as const) palm(m, u, v, h, deck);
  for (const u of [-9.5, 9.5, 21, -20]) lampPost(m, u, u % 2 ? 6 : 4, 4.2, false, deck);
  flag(m, 11.5, 3.5, deck);
}

function flag(m: ModelBuilder, u: number, v: number, y: number): void {
  m.bar('paint', '#dfe3e3', [u, v, y], [u, v, y + 8], 0.06, 0.035, 6);
  for (const [low, color] of [[0.75, '#0038a8'], [0, '#ce1126']] as const) {
    const at = (s: number, h: number): Vec => [u + s, v + Math.sin(s * 2.2) * 0.12, y + 6.2 + h];
    for (let i = 0; i < 5; i += 1) {
      const [a, b] = [i * 0.55, (i + 1) * 0.55];
      m.quad('paint', color, at(a, low), at(b, low), at(b, low + 0.75), at(a, low + 0.75));
      m.quad('paint', color, at(b, low), at(a, low), at(a, low + 0.75), at(b, low + 0.75));
    }
  }
  // White triangle at the pole with the golden sun, a little in front of the cloth on both sides.
  for (const side of [-1, 1]) {
    const at = (s: number, h: number, off = 0.05): Vec => [u + s, v + Math.sin(s * 2.2) * 0.12 + side * off, y + 6.2 + h];
    const face = (color: string, points: Vec[]) => m.tri('paint', color, points[0]!, points[side < 0 ? 1 : 2]!, points[side < 0 ? 2 : 1]!);
    for (const [s0, s1] of [[0, 0.45], [0.45, 0.9], [0.9, 1.3]] as const) {
      const [h0, h1] = [0.75 * (1 - s0 / 1.3), 0.75 * (1 - s1 / 1.3)];
      face('#f7f7f2', [at(s0, 0.75 - h0), at(s1, 0.75 - h1), at(s1, 0.75 + h1)]);
      face('#f7f7f2', [at(s0, 0.75 - h0), at(s1, 0.75 + h1), at(s0, 0.75 + h0)]);
    }
    for (let i = 0; i < 8; i += 1) {
      const point = (angle: number, r: number): Vec => at(0.43 + Math.cos(angle) * r, 0.75 + Math.sin(angle) * r, 0.07);
      const angle = (i * Math.PI) / 4;
      face('#fcd116', [at(0.43, 0.75, 0.07), point(angle - 0.39, 0.13), point(angle + 0.39, 0.13)]);
      face('#fcd116', [point(angle - 0.16, 0.12), point(angle, 0.24), point(angle + 0.16, 0.12)]);
    }
  }
}

function inang(m: ModelBuilder): void {
  const deck = 0.3;
  waterfront(m, -31, 30, -10.4, deck);
  const oval = (scale: number): Point[] => circle(1, m.detailed ? 48 : 24).map(([a, b]) => [a * 7.4 * scale, b * 4.9 * scale - 0.6]);
  m.block(oval(1), deck - 0.5, deck + 0.2, '#a4463c', '#a4463c', 'pave');
  m.cap('pave', '#e9e8e4', oval(0.955), deck + 0.22);
  const floor = deck + 0.2;
  // The long tiled table on one foot, with the plaques leaning on it.
  m.loft('pave', '#cfcabb', rect(-0.85, 0.85, 0.75, 1.65), floor, rect(-0.85, 0.85, 0.75, 1.65), floor + 0.62);
  m.loft('pave', '#cfcabb', rect(-0.85, 0.85, 0.75, 1.65), floor + 0.62, rect(-1.2, 1.2, 0.7, 1.75), floor + 0.8);
  m.block(rect(-4.4, 4.4, 0.55, 1.9), floor + 0.8, floor + 1.42, '#d8d3c4', '#d8d3c4', 'pave');
  for (let i = -6; i <= 6; i += 1) {
    const u = i * 0.645;
    const [color, edge] = i === 0 ? ['#17191b', '#2d3032'] : ['#b28a3f', '#8a6526'];
    const [v0, v1, y0, y1] = [0.62, 1.02, floor + 1.44, floor + 1.84];
    m.quad('bronze', color, [u - 0.29, v0, y0], [u + 0.29, v0, y0], [u + 0.29, v1, y1], [u - 0.29, v1, y1]);
    m.quad('bronze', edge, [u + 0.29, v1, y0], [u - 0.29, v1, y0], [u - 0.29, v1, y1], [u + 0.29, v1, y1]);
    m.tri('bronze', edge, [u - 0.29, v1, y0], [u - 0.29, v0, y0], [u - 0.29, v1, y1]);
    m.tri('bronze', edge, [u + 0.29, v0, y0], [u + 0.29, v1, y0], [u + 0.29, v1, y1]);
    if (i === 0 || !m.detailed) continue;
    // A pair of hands cast in relief.
    const on = (s: number, t: number): Vec => [u + s, v0 + (v1 - v0) * t - 0.03, y0 + (y1 - y0) * t + 0.03];
    for (const s of [-1, 1]) for (let f = 0; f < 4; f += 1) m.bar('bronze', '#d3ab5c', on(s * 0.07 + (f - 1.5) * 0.034 * s, 0.32), on(s * 0.09 + (f - 1.5) * 0.045 * s, 0.82 - 0.06 * Math.abs(f - 1.2)), 0.017, 0.012, 4);
  }
  m.block(rect(-0.8, 0.8, 1.3, 2.7), floor, floor + 1.9, '#c8b58c', '#c8b58c', 'stone');
  m.block(rect(-0.62, 0.62, 1.45, 2.55), floor + 1.9, floor + 2.12, '#a98e5a', '#a98e5a', 'stone');
  place(m, 'bronze', robedWoman(4.1, m.detailed), -90, 0, 2, floor + 2.1);
  // The floodlights meet on the figure, the plaques and the slabs.
  m.light(0, -2.6, 4.2, 10, 1.6);
  for (const s of [-1, 1]) {
    lampPost(m, s * 6.8, 3.6, 4.4, false, deck);
    lampPost(m, s * 19, 2, 4.4, false, deck);
    // Floodlights at the front edge.
    m.box(s * 3.9, -5.1, deck, 0.5, 0.3, 0.35, '#1e2124', 'paint');
    m.box(s * 3.9, -5.02, deck + 0.35, 0.34, 0.08, 0.24, '#fff0cf', 'lamp');
    hedge(m, [[s * 9, -4], [s * 16, -4]], deck, 0.6);
  }
  for (const [u, v, h] of [[-6.5, 7.6, 9.5], [9.4, 9, 8], [-15, 8, 8.6], [21, 8.5, 9], [-24, 7, 7.5]] as const) {
    // The seaside trees here are feathery beach pines, darker than the street trees.
    m.within(u, v, deck, 0, () => seaTree(m, h));
  }
  for (const [u, v, h] of [[14.5, 10, 8.8], [26, 9.6, 9.2], [-19.5, 10.2, 8.4], [-28, 9.8, 9]] as const) palm(m, u, v, h, deck);
}

function seaTree(m: ModelBuilder, height: number): void {
  const color = '#3f5b36';
  m.bar('wood', '#5d4d3d', [0, 0, -0.4], [0.3, 0.1, height * 0.62], 0.26, 0.14, m.detailed ? 8 : 4);
  const count = m.detailed ? 7 : 5;
  for (let i = 0; i < count; i += 1) {
    const [angle, up] = [i * 2.4, 0.34 + (0.6 * i) / count];
    const reach = height * (0.32 - 0.24 * (up - 0.34));
    const [u, v, y] = [Math.cos(angle) * reach, Math.sin(angle) * reach, height * up];
    if (m.detailed) m.bar('wood', '#5d4d3d', [0.2 * up, 0, y - 0.4], [u, v, y + 0.3], 0.07, 0.03, 4);
    foliage(m, u, v, y - 0.3, height * (0.15 + 0.05 * hash(i, height)), color, 0.62);
  }
  foliage(m, 0.3, 0.1, height * 0.82, height * 0.13, color, 0.9);
}

/** Loft through cross-sections along u. Each is a ring of (v, y) points, listed counter-clockwise seen from the nose. */
function hull(m: ModelBuilder, sections: ReadonlyArray<readonly [u: number, half: number, low: number, high: number, square: number]>, sides: number, color: (y: number, up: number) => string): void {
  const ring = ([u, half, low, high, square]: readonly [number, number, number, number, number]): Vec[] =>
    Array.from({ length: sides }, (_, i): Vec => {
      const angle = (i / sides) * Math.PI * 2;
      const soft = (value: number) => Math.sign(value) * Math.abs(value) ** (1 - square * 0.62);
      return [u, soft(Math.cos(angle)) * half, (low + high) / 2 + (soft(Math.sin(angle)) * (high - low)) / 2];
    });
  for (let n = 0; n < sections.length - 1; n += 1) {
    const [a, b] = [ring(sections[n]!), ring(sections[n + 1]!)];
    for (let i = 0; i < sides; i += 1) {
      const j = (i + 1) % sides;
      const angle = ((i + 0.5) / sides) * Math.PI * 2;
      m.quad('panel', color((a[i]![2] + a[j]![2]) / 2, Math.sin(angle)), a[i]!, a[j]!, b[j]!, b[i]!);
    }
  }
}

/** Thin wing or fin between a root and a tip. Each end is given as front, back and height; the tip lies at `reach`. */
function surface(m: ModelBuilder, top: string, under: string, at: (chord: number, span: number, side: number) => Vec, root: Point, tip: Point, thick: number): void {
  const [a, b, c, d] = [[root[0], 0], [root[1], 0], [tip[1], 1], [tip[0], 1]] as const;
  const corner = ([chord, span]: readonly [number, number], side: number) => at(chord, span, side * thick * (1 - 0.65 * span));
  const ridge = (span: number, side: number): Vec => {
    const [front, back] = [root[0] + (tip[0] - root[0]) * span, root[1] + (tip[1] - root[1]) * span];
    return at(front + (back - front) * 0.4, span, side * thick * (1 - 0.6 * span));
  };
  for (const side of [-1, 1]) {
    const color = side > 0 ? top : under;
    const faces: Vec[][] = [
      [corner(a, 0), ridge(0, side), ridge(1, side), corner(d, 0)],
      [ridge(0, side), corner(b, 0), corner(c, 0), ridge(1, side)],
    ];
    // Both windings are drawn, so the same code serves left and right wings.
    for (const [p, q, r, s] of faces as Array<[Vec, Vec, Vec, Vec]>) {
      m.quad('panel', color, p, q, r, s);
      m.quad('panel', color, s, r, q, p);
    }
  }
}

function jet(m: ModelBuilder): void {
  const [grey, white, dark] = ['#a9b1b6', '#eef0ee', '#33383c'];
  // The jet stands high on two pillars, over a bed of plants with a green kerb.
  m.drape('pave', '#b8b0a2', rect(-16.5, 16.5, -11.5, 11.5), 0.25, 6);
  const bed: Point[] = [[-10.5, -3], [9, -3], [12, 0], [9, 3], [-10.5, 3]];
  m.drape('grass', '#6f8040', bed, 0.32, 6);
  m.kerb(bed, 0.24, 0.5, '#3a8f56', 'concrete', true);
  const y = 4; // Belly height above the ground.
  pillars(m, y);
  const paint = (h: number, up: number) => (up > -0.25 && h > y + 0.75 ? grey : white);
  const sides = m.detailed ? 20 : 10;
  // Nose at +u. The body is a slim needle that grows into a wide, flat box between the two engines.
  hull(m, [[11.6, 0.02, y + 0.86, y + 0.9, 0], [10.6, 0.3, y + 0.56, y + 1.14, 0], [9.2, 0.58, y + 0.28, y + 1.42, 0], [7.4, 0.78, y + 0.12, y + 1.72, 0.1], [5, 0.86, y + 0.04, y + 1.86, 0.2], [2.4, 0.95, y, y + 1.9, 0.35], [-3, 1.05, y, y + 1.9, 0.6], [-7.5, 1, y + 0.1, y + 1.85, 0.6], [-10.6, 0.85, y + 0.35, y + 1.6, 0.5]], sides, paint);
  m.bar('paint', '#c9b44a', [11.55, 0, y + 0.88], [12.5, 0, y + 0.9], 0.035, 0.015, 5);
  for (const s of [-1, 1]) {
    // Engine box on each side. Its mouth is raked: the upper lip reaches further forward than the lower one.
    type Box = [Vec, Vec, Vec, Vec];
    const box = (low: number, high: number, v0: number, v1: number, y0: number, y1: number): Box => [[low, s * v0, y0], [low, s * v1, y0], [high, s * v1, y1], [high, s * v0, y1]];
    const face = (surface: 'panel' | 'paint', color: string, [p, q, r, t]: Box) => (s > 0 ? m.quad(surface, color, p, q, r, t) : m.quad(surface, color, t, r, q, p));
    const joined = (p: Box, q: Box, color?: string) => {
      for (let i = 0; i < 4; i += 1) {
        const j = (i + 1) % 4;
        face(color ? 'paint' : 'panel', color ?? (i === 2 ? grey : white), [p[i]!, p[j]!, q[j]!, q[i]!]);
      }
    };
    const lip = box(2.7, 4.5, 1.02, 1.98, y + 0.12, y + 1.62);
    const throat = box(1.5, 2.9, 1.1, 1.9, y + 0.22, y + 1.52);
    joined(lip, box(0.6, 0.6, 0.9, 2.15, y + 0.05, y + 1.74));
    joined(box(0.6, 0.6, 0.9, 2.15, y + 0.05, y + 1.74), box(-9.6, -9.6, 0.7, 1.9, y + 0.2, y + 1.66));
    joined([lip[3], lip[2], lip[1], lip[0]].reverse() as Box, throat, '#3a3f43');
    joined(throat, lip, '#24282b');
    face('paint', '#08090a', throat);
    m.bar('paint', dark, [-9.4, s * 1.25, y + 0.92], [-11.3, s * 1.2, y + 0.92], 0.62, 0.5, m.detailed ? 16 : 8);
    m.disc(-11.28, s * 1.2, y + 0.92, 0.42, [-1, 0], '#0d0e10', 'paint', 1, 12);
    // High swept wing, tailplane and the national star.
    const wing = (chord: number, span: number, side: number): Vec => [chord, s * (1 + span * 7.1), y + 1.72 - span * 0.12 + side];
    surface(m, grey, white, wing, [3.4, -4.6], [-3.6, -6], 0.13);
    const plane = (chord: number, span: number, side: number): Vec => [chord, s * (1.1 + span * 3.5), y + 1.05 - span * 0.1 + side];
    surface(m, grey, white, plane, [-7.6, -11.2], [-10.8, -12.2], 0.08);
    star(m, [-2.5, s * 5, y + 1.86], s);
    m.sign('NAVY', -4.6, s * 2.1, y + 0.66, 0.62, [0, s], '#23282d', 'paint');
    m.sign('WST', 8.6, s * 0.74, y + 1.02, 0.26, [0, s], '#23282d', 'paint');
    m.sign('853', 8.6, s * 0.74, y + 0.68, 0.26, [0, s], '#23282d', 'paint');
    m.sign('147858', -8.2, s * 1.92, y + 0.62, 0.2, [0, s], '#23282d', 'paint');
    // Star with bars behind the cockpit, and the red warning in front of the air intake.
    noseStar(m, 5.9, s * 0.98, y + 1.02, s);
    const warn: [Vec, Vec, Vec] = [[4.45, s * 2.02, y + 1.62], [2.9, s * 2.04, y + 0.34], [0.7, s * 2.2, y + 1.05]];
    m.tri('paint', '#c23b32', ...((s < 0 ? warn : [warn[0], warn[2], warn[1]]) as [Vec, Vec, Vec]));
  }
  // Fin with a red triangle and two cockpits.
  const fin = (chord: number, span: number, side: number): Vec => [chord, side, y + 1.75 + span * 2.9];
  surface(m, white, white, fin, [-5.6, -10.4], [-9.4, -11.6], 0.09);
  for (const s of [-1, 1]) {
    const flash: [Vec, Vec, Vec] = [[-9.6, s * 0.12, y + 1.9], [-11.2, s * 0.12, y + 1.9], [-11.4, s * 0.12, y + 4.2]];
    m.tri('paint', '#c23b32', ...((s > 0 ? flash : [flash[0], flash[2], flash[1]]) as [Vec, Vec, Vec]));
  }
  for (const [front, back, tall] of [[8.3, 6.1, 0.52], [5.7, 4.3, 0.36]] as const) {
    const base = y + 1.42;
    const top: Vec[] = [[front - 1.05, -0.2, base + tall + 0.14], [back + 0.25, -0.24, base + tall + 0.2], [back + 0.25, 0.24, base + tall + 0.2], [front - 1.05, 0.2, base + tall + 0.14]];
    const low: Vec[] = [[front, -0.36, base], [back, -0.52, base + 0.15], [back, 0.52, base + 0.15], [front, 0.36, base]];
    for (let i = 0; i < 4; i += 1) m.glass('glass', '#1b2a33', low[(i + 1) % 4]!, low[i]!, top[i]!, top[(i + 1) % 4]!);
    m.glass('glass', '#1b2a33', top[0]!, top[3]!, top[2]!, top[1]!);
  }
  // White strings of lights along the front edges of the wings.
  for (const s of [-1, 1]) m.bar('lamp', '#fffbe6', [3.45, s * 1.1, y + 1.78], [-3.5, s * 8.1, y + 1.62], 0.035, 0.035, 4);
  for (const [u, v] of [[-14, -8.6], [14, -8.6], [-14, 8.6], [14, 8.6]] as const) lampPost(m, u, v, 4.2);
  for (const u of [-6, 0, 5]) m.light(u, 0, 1, 9, 0.6);
  for (let i = 0; i < 14; i += 1) {
    const [u, v] = [-9.6 + i * 1.35, 1.7 * Math.sin(i * 2.4)];
    clump(m, u, v, 0.4, 0.5 + 0.3 * hash(i, 2), ['#4d8a3a', '#7a9a3c', '#b8643a', '#3f7a35'][i % 4]!);
  }
  for (const [u, v] of [[-8, -8], [-1, -8.4], [7, -8], [-6, 8.2], [3, 8.4]] as const) {
    m.turned('concrete', '#a9583c', [[0.34, 0.2], [0.5, 0.85], [0.42, 0.85]], 9, u, v);
    clump(m, u, v, 0.72, 0.55, '#4f8a3a');
  }
}

/** The two supports: a slim one in front and a wide one behind, painted with the park's name and big leaves. */
function pillars(m: ModelBuilder, y: number): void {
  m.block(rect(4.6, 6, -0.5, 0.5), -FOUNDATION_M, y + 0.1, '#e6e7e3', '#e6e7e3', 'concrete');
  const wide = rect(-6.6, -3.4, -1, 1);
  m.block(wide, -FOUNDATION_M, y + 0.15, '#dfe4e0', '#dfe4e0', 'concrete');
  for (const s of [-1, 1]) {
    const v = s * 1.02;
    const face = (color: string, u0: number, u1: number, y0: number, y1: number, out: number) => {
      const [a, b] = s > 0 ? [u1, u0] : [u0, u1];
      m.quad('paint', color, [a, v + s * out, y0], [b, v + s * out, y0], [b, v + s * out, y1], [a, v + s * out, y1]);
    };
    face('#8fc3dd', -6.5, -3.5, 0.5, y - 0.1, 0.01);
    face('#2b6f9c', -6.5, -3.5, 0.5, 1.5, 0.02);
    face('#cfe4ec', -6.5, -3.5, 1.5, 1.62, 0.03);
    // A small grey jet over the sea.
    m.tri('paint', '#d5dadd', ...((s > 0 ? [[-3.9, v + 0.04, 2.7], [-6, v + 0.04, 2.95], [-6, v + 0.04, 2.6]] : [[-3.9, v - 0.04, 2.7], [-6, v - 0.04, 2.6], [-6, v - 0.04, 2.95]]) as [Vec, Vec, Vec]));
    m.sign('MARIKIT PARK', -5, v, 1.9, 0.26, [0, s], '#2f7a55', 'paint');
  }
  // Big split leaves on the ends.
  for (const s of [-1, 1]) {
    for (let i = 0; i < (m.detailed ? 9 : 4); i += 1) {
      const [v, h] = [-0.55 + 1.1 * hash(i, 1), 0.8 + (i * (y - 1.4)) / 8];
      m.disc(-5 + s * 1.63, v, h, 0.36, [s, 0], i % 2 ? '#2f7a45' : '#8db24a', 'paint', 1, 7);
    }
  }
}

/** Star with side bars on the nose, facing sideways. */
function noseStar(m: ModelBuilder, u: number, v: number, y: number, s: number): void {
  const flat = (color: string, points: Point[], out: number) => {
    const at = ([a, h]: Point): Vec => [u + a * s * -1, v + s * out, y + h];
    for (let i = 1; i < points.length - 1; i += 1) m.tri('paint', color, at(points[0]!), at(points[i]!), at(points[i + 1]!));
  };
  flat('#f1f1ee', rect(-0.86, 0.86, -0.18, 0.18), 0.01);
  flat('#b3322c', rect(-0.86, 0.86, -0.05, 0.05), 0.02);
  m.disc(u, v + s * 0.03, y, 0.46, [0, s], '#233f73', 'paint', 1, 18);
  for (let i = 0; i < 5; i += 1) {
    const point = (angle: number, r: number): Point => [Math.sin(angle) * r, Math.cos(angle) * r];
    const turn = (i / 5) * Math.PI * 2;
    flat('#f7f7f4', [[0, 0], point(turn + 0.628, 0.17), point(turn, 0.43), point(turn - 0.628, 0.17)], 0.045);
  }
}

/** White star in a blue circle with side bars, flat on top of a wing. */
function star(m: ModelBuilder, [u, v, y]: Vec, s: number): void {
  if (s < 0) return; // It was painted on the left wing only.
  m.cap('paint', '#1f3a6b', circle(0.75, 20, u, v), y + 0.02);
  m.cap('paint', '#1f3a6b', rect(u - 0.28, u + 0.28, v - 1.5, v + 1.5), y + 0.02);
  m.cap('paint', '#f3f3ef', rect(u - 0.18, u + 0.18, v - 1.4, v - 0.66), y + 0.035);
  m.cap('paint', '#f3f3ef', rect(u - 0.18, u + 0.18, v + 0.66, v + 1.4), y + 0.035);
  m.cap('paint', '#f3f3ef', Array.from({ length: 10 }, (_, i): Point => {
    const r = i % 2 ? 0.27 : 0.7;
    return [u + Math.cos((i / 10) * Math.PI * 2) * r, v + Math.sin((i / 10) * Math.PI * 2) * r];
  }), y + 0.04);
}

export const HELLSHIPS: LandmarkModel = {
  name: 'Hellships Memorial',
  height: 8.9,
  lookAt: 1.6,
  source: `Position, four black granite slabs, curved side walls, lectern, ringed white floor and sea wall: ${HMDB} (hmdb.org) and its photos.`,
  guessed: 'Exact sizes, the width of the park strip and the planting. It is drawn 3 m closer to the sea than the published position, so it clears the road.',
  // Level with Waterfront Road, which crosses a dip in the ground data here.
  level: 1.5,
  build: (m) => m.within(0, 3, 0, 0, () => hellships(m)),
};

export const INANG: LandmarkModel = {
  name: 'Hands That Freed the Nation',
  height: 10.2,
  lookAt: 2.6,
  source: `Position, the Inang Laya figure with raised arms, the long table with twelve cast hands and the oval floor: ${HMDB} (hmdb.org) and its photos.`,
  guessed: 'Exact sizes, the back of the figure and the planting. It is drawn 3 m closer to the sea than the published position, so it clears the road.',
  // Level with the pavement of Waterfront Road.
  level: 2.85,
  build: (m) => m.within(0, 3, 0, 0, () => inang(m)),
};

export const JET: LandmarkModel = {
  name: 'Marikit Park Vigilante jet',
  height: 8.7,
  lookAt: 4.4,
  source: 'Place in the park and the RA-5C Vigilante: Atlas Obscura text. The two pillars, the direction of the nose, the markings, the star, the red flashes and the strings of lights: photos from the project\'s owner. Size of the aircraft (23.3 m long, 16.2 m span, 5.9 m high): published dimensions of the type.',
  guessed: 'The exact spot, the height of the pillars and the plants below.',
  build: jet,
};
