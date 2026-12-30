import { circle, hash, rect, type ModelBuilder, type Point, type Vec } from './kit';
import { HEIGHTS, OSM, type LandmarkModel } from './model';
import { archRoof, archTruss, bench, gazebo, path, seesaw, slideTower, swings } from './park';
import { arc, clump, flagpole, hedge, lampPost, metalRail, tree } from './props';

const STONE = '#ebe8df';
const BRONZE = '#6d5436';
const LIGHT = '#8a6c46';
const GREEN = '#2f7a4f';

/** The park between Rizal Avenue (south), Arthur Street and West 22nd Place. */
const PARK: Point[] = [[-46, -12.4], [55.4, -13.2], [53.6, 42], [52.6, 58.4], [44.4, 55.2], [14.8, 40.3], [-2.2, 31.4], [-23.8, 16], [-36.5, 8], [-46.6, 2.2], [-49, -4]];
const MONUMENT: Point = [-17, -0.6];

/** Bronze man in a long open coat with books in his left hand. He stands on y and looks towards -v. */
function rizal(m: ModelBuilder, y: number, h: number): void {
  const n = m.detailed ? 16 : 8;
  const ball = (u: number, v: number, at: number, r: number, color: string, tall = 1): void =>
    m.turned('bronze', color, [[0.01, y + (at - r * tall) * h], [r * 0.72 * h, y + (at - r * 0.7 * tall) * h], [r * h, y + at * h], [r * 0.72 * h, y + (at + r * 0.7 * tall) * h], [0.01, y + (at + r * tall) * h]], n, u * h, v * h);
  const limb = (a: Vec, b: Vec, r0: number, r1: number, color = BRONZE): void =>
    m.bar('bronze', color, [a[0] * h, a[1] * h, y + a[2] * h], [b[0] * h, b[1] * h, y + b[2] * h], r0 * h, r1 * h, m.detailed ? 9 : 5);
  for (const s of [-1, 1]) {
    limb([s * 0.045, s * 0.02, 0.02], [s * 0.04, 0, 0.5], 0.036, 0.05, '#5a452d');
    m.box(s * 0.05 * h, (s * 0.02 - 0.03) * h, y, 0.07 * h, 0.14 * h, 0.035 * h, '#4a3825', 'bronze');
  }
  // Coat, open at the front, with wide lapels.
  m.turned('bronze', BRONZE, [[0.135 * h, y + 0.2 * h], [0.128 * h, y + 0.34 * h], [0.108 * h, y + 0.52 * h], [0.112 * h, y + 0.68 * h], [0.122 * h, y + 0.78 * h], [0.07 * h, y + 0.835 * h], [0.04 * h, y + 0.86 * h]], n);
  m.quad('bronze', '#4f3c27', [-0.03 * h, -0.138 * h, y + 0.2 * h], [0.03 * h, -0.138 * h, y + 0.2 * h], [0.022 * h, -0.115 * h, y + 0.66 * h], [-0.022 * h, -0.115 * h, y + 0.66 * h]);
  for (const s of [-1, 1]) {
    const lapel: [Vec, Vec, Vec] = [[0, -0.128 * h, y + 0.6 * h], [s * 0.075 * h, -0.112 * h, y + 0.74 * h], [s * 0.02 * h, -0.09 * h, y + 0.835 * h]];
    m.tri('bronze', LIGHT, ...((s > 0 ? lapel : [lapel[0], lapel[2], lapel[1]]) as [Vec, Vec, Vec]));
  }
  // Right arm hangs down, the left one holds two books against the chest.
  limb([-0.12, 0, 0.78], [-0.155, -0.02, 0.58], 0.042, 0.036);
  limb([-0.155, -0.02, 0.58], [-0.14, -0.07, 0.42], 0.035, 0.028);
  ball(-0.138, -0.08, 0.4, 0.026, LIGHT);
  limb([0.12, 0, 0.78], [0.15, -0.03, 0.6], 0.042, 0.036);
  limb([0.15, -0.03, 0.6], [0.05, -0.14, 0.63], 0.035, 0.028);
  m.box(0.05 * h, -0.16 * h, y + 0.58 * h, 0.13 * h, 0.05 * h, 0.12 * h, LIGHT, 'bronze');
  ball(0, -0.012, 0.925, 0.05, LIGHT, 1.3);
  ball(0, 0.008, 0.955, 0.053, '#4f3c27', 0.95);
  if (!m.detailed) return;
  m.turned('bronze', LIGHT, [[0.012 * h, y + 0.905 * h], [0.012 * h, y + 0.935 * h], [0.004, y + 0.94 * h]], 5, 0, -0.06 * h);
  for (const s of [-1, 1]) m.turned('bronze', '#3d2e1d', [[0.002, y + 0.932 * h], [0.007 * h, y + 0.938 * h], [0.002, y + 0.944 * h]], 5, s * 0.018 * h, -0.056 * h);
}

/** Sitting or kneeling bronze group at the foot of the stone, as on the monument in Manila. */
function group(m: ModelBuilder, u: number, v: number, y: number, angle: number, child: boolean): void {
  m.within(u, v, y, angle, () => {
    const n = m.detailed ? 12 : 6;
    m.turned('bronze', BRONZE, [[0.42, 0], [0.4, 0.3], [0.26, 0.62], [0.2, 0.9], [0.22, 1.05], [0.07, 1.16]], n);
    m.turned('bronze', LIGHT, [[0.05, 1.1], [0.1, 1.17], [0.125, 1.27], [0.12, 1.36], [0.075, 1.44], [0.01, 1.46]], n, 0, -0.03);
    m.bar('bronze', BRONZE, [-0.2, 0, 1.02], [-0.16, -0.34, 0.72], 0.06, 0.05, 5);
    m.bar('bronze', BRONZE, [0.2, 0, 1.02], [0.12, -0.36, 0.76], 0.06, 0.05, 5);
    if (child) {
      m.turned('bronze', LIGHT, [[0.15, 0.5], [0.14, 0.72], [0.09, 0.84]], n, 0, -0.38);
      m.turned('bronze', LIGHT, [[0.04, 0.82], [0.08, 0.89], [0.075, 0.97], [0.01, 1.02]], n, 0, -0.38);
    } else m.box(0, -0.4, 0.68, 0.34, 0.26, 0.05, '#a08358', 'bronze');
  });
}

/** Statue of José Rizal in front of a tall white stone, on round steps with chains, flags and flowers. */
function monument(m: ModelBuilder): void {
  const [cu, cv] = MONUMENT;
  const y = m.ground(cu, cv) + 0.2;
  const n = m.detailed ? 40 : 16;
  m.drape('pave', '#b8a48d', circle(11.2, n, cu, cv), 0.25, 5);
  m.drape('pave', '#d3c8b4', circle(9.4, n, cu, cv), 0.28, 5);
  m.drape('pave', '#a98f78', circle(7.2, n, cu, cv), 0.31, 5);
  [5.2, 4.6, 4].forEach((r, i) => m.block(circle(r, n, cu, cv), y - 1, y + 0.18 * (i + 1), '#cfc9bb', i === 2 ? '#d8d1c1' : '#dedace', 'concrete'));
  m.within(cu, cv, y + 0.54, -90, () => {
    const square = (r: number): Point[] => rect(-r, r, -r, r);
    // Stone of three pieces that gets thinner towards the top, with thin dark joints.
    m.block(square(1.65), 0, 0.5, '#d9d5c9', '#e2dfd4', 'stone');
    m.block(square(1.35), 0.5, 1.25, STONE, '#f2f0e9', 'concrete');
    const width = (h: number): number => 0.84 - 0.045 * (h - 1.25);
    const cuts = [1.25, 3.5, 5.7, 7.9, 10.1];
    cuts.slice(0, -1).forEach((low, i) => {
      const high = cuts[i + 1]!;
      m.loft('concrete', i % 2 ? '#efede6' : '#e8e5dc', square(width(low)), low, square(width(high)), high);
      if (i) m.block(square(width(low) + 0.006), low - 0.03, low + 0.03, '#77736a', '#77736a', 'concrete');
    });
    m.loft('concrete', '#f4f2ec', square(width(10.1)), 10.1, square(0.02), 10.9);
    // Three golden stars near the top.
    for (const [i, h] of [8.4, 8.95, 9.5].entries()) {
      const r = 0.2 - i * 0.02;
      const v = -width(h) - 0.02;
      for (let k = 0; k < 5; k += 1) {
        const p = (a: number, d: number): Vec => [-Math.sin(a) * d, v, h + Math.cos(a) * d];
        const a = (k / 5) * Math.PI * 2;
        m.tri('bronze', '#c9a24a', [0, v, h], p(a + 0.628, r * 0.4), p(a, r));
        m.tri('bronze', '#c9a24a', [0, v, h], p(a, r), p(a - 0.628, r * 0.4));
      }
    }
    m.block(rect(-0.75, 0.75, -2.3, -1.3), 0.5, 1.7, STONE, '#f2f0e9', 'concrete');
    m.quad('bronze', '#4f3c27', [-0.5, -2.32, 0.7], [0.5, -2.32, 0.7], [0.5, -2.32, 1.5], [-0.5, -2.32, 1.5]);
    m.sign('RIZAL', 0, -2.33, 1.02, 0.17, [0, -1], '#d8b86a', 'bronze');
    m.within(0, -1.78, 0, 0, () => rizal(m, 1.7, 2.35));
    group(m, 1.95, -0.1, 0, 90, true);
    group(m, -1.95, -0.1, 0, -90, false);
    group(m, 0, 2, 0, 180, false);
  });
  for (const [a, d] of [[225, 7], [135, 7], [45, 7], [315, 7]] as const) {
    const [lu, lv] = arc(d, a, a, 1, cu, cv)[0]!;
    m.light(lu, lv, y + 0.5, 10, 1.1);
    m.box(lu, lv, y + 0.1, 0.4, 0.4, 0.3, '#2a2d2f', 'paint');
    m.box(lu, lv, y + 0.4, 0.3, 0.3, 0.05, '#fff3d6', 'lamp');
  }
  for (const h of [2.5, 6, 9]) m.light(cu - 4, cv, y + h, 8, 0.8);
  // Posts with chains around the steps, open in front.
  const ring = arc(6, 205, 515, m.detailed ? 16 : 8, cu, cv);
  ring.forEach(([u, v], i) => {
    m.turned('paint', '#f0eee6', [[0.12, y], [0.09, y + 0.7], [0.13, y + 0.78], [0.01, y + 0.9]], 7, u, v);
    const next = ring[i + 1];
    if (!next || !m.detailed) return;
    const mid: Vec = [(u + next[0]) / 2, (v + next[1]) / 2, y + 0.42];
    m.bar('paint', '#3a3f41', [u, v, y + 0.68], mid, 0.025, 0.025, 3);
    m.bar('paint', '#3a3f41', mid, [...next, y + 0.68], 0.025, 0.025, 3);
  });
  for (const v of [-5.6, 0, 5.6]) flagpole(m, cu + 8.4, cv + v, v === 0 ? 10 : 8.6);
  // Flower beds between four walks.
  for (const a of [48, 138, 228, 318]) {
    const bed = [...arc(13.4, a - 26, a + 26, 7, cu, cv), ...arc(11.6, a + 26, a - 26, 7, cu, cv)];
    m.drape('grass', '#64823c', bed, 0.34, 5);
    m.kerb(bed, 0.2, 0.42, '#d8d2c4', 'concrete', true);
    const plants = m.detailed ? 11 : 4;
    for (let i = 0; i < plants; i += 1) {
      const [u, v] = arc(12.5, a - 24 + (48 * i) / (plants - 1), 0, 1, cu, cv)[0]!;
      clump(m, u, v, m.ground(u, v) + 0.36, 0.48, ['#c9427a', '#4d8a3a', '#d9b13a', '#4d8a3a'][i % 4]!);
    }
  }
}

/** Covered court with a high arched roof: seats on both sides and a stage at the far end. */
function court(m: ModelBuilder): void {
  const [u0, u1, v0, v1] = [11.4, 51.8, -9.8, 25.2];
  const mid: Point = [(u0 + u1) / 2, (v0 + v1) / 2];
  const base = m.ground(...mid) + 0.25;
  const [eaves, crown] = [6.6, 11.2];
  m.within(...mid, base, 0, () => {
    const [half, side] = [(u1 - u0) / 2, (v1 - v0) / 2];
    m.block(rect(-half, half, -side, side), -1.6, 0.06, '#b9b3a5', '#b3ad9f', 'concrete');
    // Playing floor, 28 by 15 m, with its lines.
    m.quad('paint', '#b5573f', [-15.6, -9, 0.08], [15.6, -9, 0.08], [15.6, 9, 0.08], [-15.6, 9, 0.08]);
    m.quad('paint', '#2f7fa8', [-14, -7.5, 0.1], [14, -7.5, 0.1], [14, 7.5, 0.1], [-14, 7.5, 0.1]);
    const line = (a: Point, b: Point) => m.bar('paint', '#f1f2ee', [...a, 0.1], [...b, 0.1], 0.05, 0.05, 4);
    const outer = rect(-14, 14, -7.5, 7.5);
    outer.forEach((p, i) => line(p, outer[(i + 1) % 4]!));
    line([0, -7.5], [0, 7.5]);
    const middle = circle(1.8, m.detailed ? 20 : 10);
    middle.forEach((p, i) => line(p, middle[(i + 1) % middle.length]!));
    for (const s of [-1, 1]) {
      const [near, far] = [Math.min(s * 14, s * 8.2), Math.max(s * 14, s * 8.2)];
      m.quad('paint', '#b5573f', [near, -2.45, 0.115], [far, -2.45, 0.115], [far, 2.45, 0.115], [near, 2.45, 0.115]);
      line([s * 8.2, -2.45], [s * 8.2, 2.45]);
      const three = arc(6.75, s > 0 ? 100 : -80, s > 0 ? 260 : 80, m.detailed ? 16 : 8, s * 12.4, 0);
      three.slice(0, -1).forEach((p, i) => line(p, three[i + 1]!));
      // Hoop on a padded stand.
      m.box(s * 15.4, 0, 0, 1.2, 1, 0.7, '#22508a', 'paint');
      m.bar('paint', '#22508a', [s * 15.4, 0, 0.6], [s * 13.2, 0, 3.2], 0.12, 0.1, 6);
      m.box(s * 12.9, 0, 2.9, 0.06, 1.8, 1.05, '#f7f7f4', 'paint');
      const ringAt = circle(0.23, 10, s * 12.6, 0);
      ringAt.forEach((p, i) => m.bar('paint', '#d9542c', [...p, 3.05], [...ringAt[(i + 1) % 10]!, 3.05], 0.02, 0.02, 3));
    }
    // Bleachers in the park's colors on both long sides.
    for (const s of [-1, 1]) for (let i = 0; i < 4; i += 1) {
      const [a, b] = [s * (11 + i * 1.3), s * (16.6)];
      m.block(rect(-16, 16, Math.min(a, b), Math.max(a, b)), 0.06, 0.45 * (i + 1), i % 2 ? '#e8e2d2' : GREEN, ['#3f9a63', '#e3b93c', '#3f9a63', '#e3b93c'][i]!, 'paint');
    }
    // Stage towards West 22nd Place with a green back wall.
    m.block(rect(16.4, half - 0.4, -9.5, 9.5), 0, 1.05, '#d8cfba', '#a5764a', 'wood');
    m.block(rect(half - 0.7, half - 0.3, -11, 11), 0, 5.4, '#e6dcc2');
    m.quad('paint', GREEN, [half - 0.74, 9.4, 1.2], [half - 0.74, -9.4, 1.2], [half - 0.74, -9.4, 5], [half - 0.74, 9.4, 5]);
    m.sign('RIZAL TRIANGLE PARK', half - 0.78, 0, 3.1, 0.8, [-1, 0], '#f3f1e8', 'paint');
    m.sign('OLONGAPO CITY', half - 0.78, 0, 2.1, 0.55, [-1, 0], '#e8c65a', 'paint');
    // Roof on white columns.
    archRoof(m, -half - 0.4, half + 0.4, -side - 0.3, side + 0.3, eaves, crown, '#3b8a5c', '#dbe2dd');
    const frames = m.detailed ? 7 : 3;
    for (let i = 0; i < frames; i += 1) {
      const u = -half + 0.6 + ((2 * half - 1.2) * i) / (frames - 1);
      archTruss(m, u, -side, side, eaves, crown, '#e9ebe6');
      for (const s of [-1, 1]) {
        m.box(u, s * (side - 0.2), -0.5, 0.55, 0.55, 1.6, GREEN, 'paint');
        m.box(u, s * (side - 0.2), 1.1, 0.42, 0.42, eaves - 1, '#f0eee6', 'concrete');
        if (m.detailed) m.bar('paint', '#e9ebe6', [u, s * (side - 0.3), eaves - 1.6], [u, s * (side - 2.6), eaves + 0.5], 0.07, 0.07, 4);
      }
    }
    if (m.detailed) for (const t of [-0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75]) m.bar('paint', '#c9d0cb', [-half, t * side, eaves + (crown - eaves) * (1 - t * t) - 0.2], [half, t * side, eaves + (crown - eaves) * (1 - t * t) - 0.2], 0.05, 0.05, 4);
    // Closed tops of the arched ends, with the name towards the monument.
    const steps = m.detailed ? 16 : 7;
    for (const s of [-1, 1]) for (let i = 0; i < steps; i += 1) {
      const at = (k: number): Point => [-side + (2 * side * k) / steps, eaves + (crown - eaves) * (1 - ((2 * k) / steps - 1) ** 2) - 0.12];
      const [p, q] = [at(i), at(i + 1)];
      const low = (h: number) => Math.min(h, eaves + 1.4);
      const u = s * (half + 0.3);
      const face: [Vec, Vec, Vec, Vec] = [[u, p[0], low(p[1])], [u, q[0], low(q[1])], [u, ...q], [u, ...p]];
      m.quad('paint', '#e9e4d4', ...(s > 0 ? face : [face[1], face[0], face[3], face[2]] as [Vec, Vec, Vec, Vec]));
      m.quad('paint', '#d9d4c4', ...(s < 0 ? face : [face[1], face[0], face[3], face[2]] as [Vec, Vec, Vec, Vec]));
    }
    m.sign('RIZAL TRIANGLE', -half - 0.32, 0, eaves + 2.3, 1.05, [-1, 0], GREEN, 'paint');
    for (const u of [-12, 0, 12]) for (const v of [-6, 6]) {
      m.light(u, v, 6, 14, 0.6);
      m.box(u, v, 7.6, 0.9, 0.5, 0.16, '#fffaf0', 'lamp');
    }
    for (const v of [-12, 12]) m.light(-half - 3, v, 6, 11, 0.6);
  });
}

function triangle(m: ModelBuilder): void {
  m.drape('grass', '#5f8c3c', PARK, 0.16, 7);
  m.drape('pave', '#b5ab9b', [[-46, -12.4], [55.4, -13.2], [55.3, -10.6], [-45, -9.9]], 0.24, 6);
  m.drape('pave', '#b5ab9b', [[5, -11.6], [11.4, -11.6], [11.4, 27.6], [5, 27.6]], 0.235, 6);
  m.drape('pave', '#b5ab9b', [[5, 25.2], [54, 25.2], [53.9, 28], [5, 28]], 0.24, 6);
  monument(m);
  court(m);

  // Name wall in the narrow corner where the two streets meet.
  m.within(-39.5, -3.4, m.ground(-39.5, -3.4) + 0.2, -90, () => {
    m.block(rect(-4.6, 4.6, -0.3, 0.3), -1, 1.9, STONE, '#f2f0e9', 'concrete');
    m.block(rect(-4.75, 4.75, -0.42, 0.42), 1.9, 2.1, GREEN, GREEN, 'paint');
    m.block(rect(-5, 5, -0.55, 0.55), -1, 0.35, '#a99f8d', '#b5ab99', 'stone');
    m.sign('RIZAL TRIANGLE', 0, -0.3, 1.2, 0.56, [0, -1], '#24583a', 'paint');
    m.sign('PARK', 0, -0.3, 0.62, 0.42, [0, -1], '#24583a', 'paint');
    for (const u of [-3, 0, 3]) m.light(u, -1.6, 0.6, 5, 0.9);
    if (m.detailed) hedge(m, [[-4.8, -1.15], [4.8, -1.15]], -0.1, 0.36, '#7d9a3f');
  });

  const grey = '#b8ad9b';
  path(m, [[-43, -9.8], [-34, -4.6], [-28, -1.4]], 2.4, grey);
  path(m, [[-34, 4.6], [-28, 3.4], [-26, 2.6]], 2.2, grey);
  path(m, [[-5.8, -0.6], [0, -0.4], [5.4, 0]], 3, grey);
  path(m, [[-17, 10.6], [-15.6, 15], [-14, 20]], 2.2, grey);
  path(m, [[-14, 20], [-4, 26.4], [10, 34.2], [24, 41], [40, 48.6], [48.6, 50]], 2.4, grey);
  path(m, [[8, 27.8], [9.6, 31], [10, 34.2]], 2, grey);
  path(m, [[48.6, 50], [50.4, 40], [50.2, 28]], 2.2, grey);

  // Playground and shelters on the green strip behind the court.
  m.drape('paint', '#d9b06a', [[20, 30], [40.6, 30], [40.6, 42.4], [33, 42.4], [20, 36.4]], 0.27, 6);
  slideTower(m, 24, 33, 0);
  swings(m, 34.6, 33, 0, '#2f7fb8');
  seesaw(m, 37, 38.6, 20, '#d8402c');
  seesaw(m, 34.4, 39.4, 20, '#3f9a63');
  gazebo(m, 45.4, 36, 2.7, GREEN);
  gazebo(m, -4.6, 17.6, 2.7, GREEN);

  metalRail(m, [[52, 28.6], [51.6, 41.8], [50.8, 55.4]], m.ground(52, 40) + 0.2, 0.95, '#e8e5da', 3);
  for (const line of [[[-22.6, 15.6], [-3, 29.6], [14.6, 38.6], [43.6, 53.2]], [[-44, -9], [-30, -9.2]], [[-8, -9.2], [4, -9.4]]] as Point[][]) hedge(m, line, m.ground(...line[0]!) + 0.1, 0.62, '#4f7f35');
  // Wide old trees, as in the one photo of the stone.
  const trees: Point[] = [[-33, -6.8], [-31, 8.4], [-24.4, 12], [-6, 9.6], [0.4, -6], [1.4, 13], [-2.6, 24], [2, 21], [17, 33.8], [14.4, 37], [29, 40.4], [44.4, 44], [47.6, 31.4], [42, 51.4], [-8, -7.6], [-28, -8]];
  trees.forEach(([u, v], i) => {
    if (!m.detailed && i % 3 === 2) return;
    tree(m, u, v, 8 + 3.4 * hash(u, v), ['#4f8a38', '#5d8f3c', '#7a7f3a'][i % 3]!);
    if (m.detailed) m.kerb(circle(1.1, 9, u, v), 0.24, 0.46, '#e0dacb', 'concrete', true);
  });
  for (const [u, v, angle] of [[-24.6, 6.8, 40], [-9.4, 6.8, 320], [-9.6, -7.8, 215], [-24.6, -7.8, 145], [2.4, 4, 270], [2.4, -3, 270], [6, 35.2, 28], [21, 28.8, 180], [30, 28.8, 180], [38, 28.8, 180]] as const) bench(m, u, v, angle, GREEN);
  for (const [u, v] of [[-42, -8.6], [-27, -10.4], [-6, -10.6], [8, -10.8], [30, -11.8], [52, -12], [-27, 7], [-7.6, 12.6], [3.6, 9], [0, 27], [19, 40], [42, 47], [52.4, 29]] as const) lampPost(m, u, v, 4.4);
}

export const RIZAL_TRIANGLE: LandmarkModel = {
  name: 'Rizal Triangle Park',
  height: 11.75,
  lookAt: 4,
  source: `The three streets and the outline of the large covered court: ${OSM}, with its height from ${HEIGHTS}. The tall white stone with its joints among wide trees: one photo on a travel blog (Vanishing Points).`,
  guessed: 'The statue and the groups, drawn after the Rizal monument in Manila that this one is said to copy, and the exact spot, the inside and colors of the court, the paths, the playground and the name wall. No other photo was available.',
  build: triangle,
};
