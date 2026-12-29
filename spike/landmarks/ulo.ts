import { apoBust, leaves, warrior, wornRing, type Pose } from './head';
import { circle, FOUNDATION_M, hash, type ModelBuilder, type Point, type Vec } from './kit';
import { OSM, PHOTO, type LandmarkModel } from './model';
import { metalRail } from './props';
import { place } from './shape';

const RAD = Math.PI / 180;
/** Looks south-west, at traffic coming up Rizal Avenue. */
const FACING = 225;
const at = (angle: number, radius: number): Point => [Math.cos(angle * RAD) * radius, Math.sin(angle * RAD) * radius];

/** The four warriors, by their direction from the way the head looks. */
const WARRIORS: ReadonlyArray<[offset: number, pose: Pose]> = [
  // Spear across the chest and a log-shaped shield at the side.
  [45, {
    right: [[0.01, 0.635, 0.195], [0.105, 0.665, 0.085]], left: [[-0.01, 0.635, -0.19], [0.06, 0.61, -0.25]],
    spear: [[0.13, 0.03, 0.2], [0.125, 1, 0.012]], shield: { at: [0.085, 0.63, -0.275], turn: 0.3, lean: 0.05, plank: false },
    longHair: true, cloth: '#2f6670', band: '#33656e',
  }],
  [-45, {
    right: [[-0.02, 0.63, 0.18], [0.09, 0.65, 0.12]], left: [[0.02, 0.625, -0.155], [0.16, 0.65, -0.135]],
    spear: [[0.06, 0.03, 0.21], [0.13, 1.08, 0.07]], shield: { at: [0.205, 0.63, -0.13], turn: 0.15, lean: 0.16, plank: true },
    longHair: false, cloth: '#6d3530',
  }],
  [-135, {
    right: [[-0.01, 0.63, 0.18], [0.12, 0.6, 0.12]], left: [[0.02, 0.625, -0.155], [0.165, 0.64, -0.1]],
    spear: [[0.1, 0.03, 0.24], [0.13, 1.06, 0.06]], shield: { at: [0.21, 0.64, -0.08], turn: 0.1, lean: 0.2, plank: true },
    longHair: true, cloth: '#5b4434', band: '#8b8464',
  }],
  // Holds the spear out in front with its point up.
  [135, {
    right: [[0.02, 0.63, 0.175], [0.16, 0.62, 0.13]], left: [[0.01, 0.63, -0.18], [0.12, 0.62, -0.15]],
    spear: [[0.02, 0.3, 0.16], [0.36, 1.06, 0.09]], shield: { at: [0.165, 0.62, -0.17], turn: 0.35, lean: 0.12, plank: true },
    longHair: false, cloth: '#7a3a31',
  }],
];

/** Yellow kerb, green ring with rain stains, and the pale rim that holds the garden. */
function ring(m: ModelBuilder): void {
  const sides = m.detailed ? 72 : 36;
  m.block(circle(6.6, sides / 2), -FOUNDATION_M, 0.02, '#c9962f', '#c9962f', 'paint');
  // Runs start under the rim and fade downwards; tyres and splashes darken the foot.
  const wear = (angle: number, row: number): number => {
    const run = hash(Math.round(angle * 11.46), 7);
    return (row > 5 ? 0.5 : 0.35) * Math.max(0, run - 0.45) * 1.8 + 0.1 * hash(Math.round(angle * 7), row) + (row < 3 ? 0.2 * hash(Math.round(angle * 9), 5) : 0);
  };
  const yellow = wornRing([[6.6, 0, '#a97b25'], [6.6, 0.15, '#dba63a'], [6.42, 0.17, '#c99a3c']], sides, wear);
  const green = wornRing([
    [6.42, 0.17, '#1f5c33'], [6.38, 0.3, '#2c7a41'], [6.14, 0.32, '#256b38'],
    [6.12, 0.46, '#7db540'], [6.04, 0.5, '#8cc64a'], [5.98, 0.62, '#86bf46'], [5.92, 0.64, '#93cd4e'], [5.68, 0.94, '#93cd4e'], [5.45, 1.26, '#84bb48'],
  ], sides, wear);
  for (const strip of yellow) m.mesh('paint', strip);
  for (const strip of green) m.mesh('wall', strip);
  m.turned('concrete', '#c4c6be', [[5.45, 1.25], [5.54, 1.27], [5.54, 1.44], [5.16, 1.47]], sides);
  m.cap('grass', '#4b412e', circle(5.2, sides / 2), 1.45);
  if (!m.detailed) return;
  // Dirty runs under the rim, each a thin wedge down the slope.
  for (let i = 0; i < 44; i += 1) {
    const [angle, wide, long] = [i * 8.18 + hash(i, 1) * 6, 0.12 + 0.4 * hash(i, 2), 0.25 + 0.7 * hash(i, 3)];
    m.tri('paint', i % 3 ? '#6f9a3c' : '#587a35', [...at(angle - wide, 5.47), 1.262], [...at(angle + wide * 0.3, 5.47 + 0.47 * long), 1.262 - 0.62 * long], [...at(angle + wide, 5.47), 1.262]);
  }
  // Joints between the cast panels of the ring and of its rim.
  for (let i = 0; i < 26; i += 1) {
    const angle = (i / 26) * 360;
    const line = (r0: number, y0: number, r1: number, y1: number, color: string, surface: 'paint' | 'concrete') => {
      const [a, b, c, d] = [at(angle - 0.12, r0), at(angle + 0.12, r0), at(angle + 0.12, r1), at(angle - 0.12, r1)];
      m.quad(surface, color, [...a, y0], [...b, y0], [...c, y1], [...d, y1]);
    };
    line(5.945, 0.645, 5.475, 1.262, '#3c5a26', 'paint');
    line(5.555, 1.28, 5.555, 1.43, '#6d6f68', 'concrete');
  }
}

/** Tapering granite plinth with its red line, and the wide pale disc that carries the head. */
function plinth(m: ModelBuilder): void {
  const radius = (y: number) => 2.8 - (y - 1.3) * 0.17;
  const levels = m.detailed ? [1.3, 1.95, 2.6, 3.2, 3.72] : [1.3, 2.6, 3.72];
  m.turned('granite', '#343a40', levels.map((y): [number, number] => [radius(y), y]), 40);
  m.turned('granite', '#642620', [[radius(3.72), 3.72], [radius(3.72) + 0.03, 3.73], [radius(3.88) + 0.03, 3.87], [radius(3.88), 3.88]], 40);
  m.turned('granite', '#343a40', [[radius(3.88), 3.88], [radius(4.3), 4.3], [radius(4.72), 4.72]], 40);
  if (m.detailed) for (let i = 0; i < 14; i += 1) {
    const angle = (i / 14) * 360 + 6;
    m.bar('paint', '#16191c', [...at(angle, radius(1.3)), 1.3], [...at(angle, radius(4.72)), 4.72], 0.022, 0.022, 4);
  }
  m.turned('concrete', '#6f716c', [[radius(4.72), 4.68], [2.32, 4.74]], 40);
  m.turned('concrete', '#8d8f89', [[2.32, 4.74], [2.72, 4.94], [3.02, 5.1]], 56);
  m.turned('concrete', '#c9cbc6', [[3.02, 5.1], [3.08, 5.12], [3.08, 5.21], [3.02, 5.24]], 56);
  m.turned('concrete', '#d3d5d1', [[3.02, 5.24], [2.4, 5.38], [1.7, 5.47], [0, 5.5]], 56);
  if (!m.detailed) return;
  // Seams of the disc's plates, dark with dirt.
  for (let i = 0; i < 24; i += 1) {
    const angle = i * 15 + 4;
    const seam = (r0: number, y0: number, r1: number, y1: number) => m.quad('paint', '#93948c', [...at(angle - 0.22, r0), y0], [...at(angle + 0.22, r0), y0], [...at(angle + 0.22, r1), y1], [...at(angle - 0.22, r1), y1]);
    seam(3.03, 5.25, 2.4, 5.395);
    seam(2.4, 5.395, 1.7, 5.485);
    seam(3.092, 5.13, 3.092, 5.2);
  }
}

/** Black floodlight on a bracket. It tilts up towards the middle of the island, or down when rise is negative. */
function flood(m: ModelBuilder, angle: number, radius: number, y: number, rise: number): void {
  const [cos, sin] = [Math.cos(angle * RAD), Math.sin(angle * RAD)];
  const slope = Math.atan(rise);
  // Points of the lamp's box: across, along its beam, and up from the beam.
  const p = (across: number, along: number, up: number): Vec => {
    const inwards = along * Math.cos(slope) - up * Math.sin(slope);
    return [cos * (radius - inwards) - sin * across, sin * (radius - inwards) + cos * across, y + along * Math.sin(slope) + up * Math.cos(slope)];
  };
  const [w, d, h] = [0.15, 0.06, 0.1];
  const box = [[-w, -d, -h], [w, -d, -h], [w, -d, h], [-w, -d, h], [-w * 1.1, d, -h * 1.15], [w * 1.1, d, -h * 1.15], [w * 1.1, d, h * 1.15], [-w * 1.1, d, h * 1.15]].map(([a, b, c]) => p(a!, b!, c!)) as Vec[];
  for (const [a, b, c, e] of [[0, 1, 2, 3], [1, 5, 6, 2], [0, 3, 7, 4], [3, 2, 6, 7], [0, 4, 5, 1]] as const) m.quad('paint', '#1b1e21', box[a]!, box[b]!, box[c]!, box[e]!);
  m.quad('lamp', '#fff0cf', box[5]!, box[4]!, box[7]!, box[6]!);
  if (m.detailed) for (const s of [-w * 1.25, w * 1.25]) m.bar('paint', '#2b2f33', [cos * radius - sin * s, sin * radius + cos * s, y - 0.2], p(s, 0, 0), 0.014, 0.014, 4);
}

const GREENS = ['#568f2e', '#6aa838', '#80ba44', '#467d29', '#95c650'];

/** Cross-section of the planting, from the rim over the hedge to the plinth. */
const SECTION: ReadonlyArray<readonly [radius: number, y: number]> = [[5.14, 1.44], [5.32, 1.75], [5.28, 2.1], [4.95, 2.36], [4.5, 2.3], [4.05, 2.32], [3.55, 2.55], [3.15, 2.4], [2.85, 1.6]];

/** Point on the bushes' surface, which swells and sinks along the garden. t runs along the cross-section. */
function bush(deg: number, t: number): [radius: number, y: number] {
  const n = Math.min(SECTION.length - 2, Math.floor(t * (SECTION.length - 1)));
  const part = t * (SECTION.length - 1) - n;
  const [a, b] = [SECTION[n]!, SECTION[n + 1]!];
  const swell = 0.9 + 0.13 * Math.sin(deg * 0.31 + t * 4) + 0.1 * Math.sin(deg * 0.83 + 2 - t * 9) + 0.05 * Math.sin(deg * 1.9 + t * 21);
  const [r, y] = [a[0] + (b[0] - a[0]) * part, a[1] + (b[1] - a[1]) * part];
  return [4.2 + (r - 4.2) * (0.93 + 0.08 * swell), 1.44 + (y - 1.44) * swell];
}

/** Untidy hedge in one quarter of the garden: a dark mass, a coat of leaves, and shoots that spill over the railing. */
function garden(m: ModelBuilder, angle: number): void {
  const [from, to] = [angle + 7, angle + 83];
  const [along, across] = m.detailed ? [20, 10] : [10, 6];
  const spot = (i: number, j: number): Vec => {
    const deg = from + 2 + (i / along) * (to - from - 4);
    // Close the ends by pulling them down to the soil.
    const [r, y] = bush(deg, j / across);
    return [...at(deg, r * 0.985), i === 0 || i === along ? 1.4 : y - 0.06];
  };
  for (let i = 0; i < along; i += 1) for (let j = 0; j < across; j += 1) m.quad('grass', (i + j) % 3 ? '#24431a' : '#2e5320', spot(i, j), spot(i + 1, j), spot(i + 1, j + 1), spot(i, j + 1));
  type Blade = Parameters<typeof leaves>[0][number];
  const blades: Blade[] = [];
  const add = (deg: number, r: number, y: number, out: number, up: number, size: number, color: string) => {
    const [u, v] = at(deg, r);
    const [ou, ov] = at(deg, out);
    blades.push({ at: [u, y, -v], out: [ou, up, -ov], size, color });
  };
  const count = m.detailed ? 1010 : 260;
  for (let i = 0; i < count; i += 1) {
    const deg = from - 1 + hash(i, angle) * (to - from + 2);
    // Most leaves go where people see them: on the street side and the top.
    const t = 0.03 + 0.93 * hash(angle * 0.7, i) ** 1.35;
    const [[r, y], [r1, y1]] = [bush(deg, t), bush(deg, t + 0.03)];
    const steep = Math.hypot(r1 - r, y1 - y);
    const lift = 0.02 + 0.13 * hash(i, 9);
    const [out, up] = [(y1 - y) / steep, (r - r1) / steep];
    const tone = Math.floor(hash(i, 13) * (lift > 0.07 && y > 1.8 ? 5 : 4));
    add(deg, r + out * lift, y + up * lift, out, up, (m.detailed ? 0.2 : 0.36) * (0.7 + 0.6 * hash(i, 11)), GREENS[tone]!);
  }
  // Shoots arch out between the posts; a few hang down over the rim.
  const shoots = m.detailed ? 22 : 6;
  for (let i = 0; i < shoots; i += 1) {
    const start = from + 1 + ((i + 0.7 * hash(i, angle + 3)) / shoots) * (to - from - 4);
    const [reach, rise, drift] = [0.35 + 0.35 * hash(i, 21), 0.15 + 0.55 * hash(i, 22), (hash(i, 23) - 0.5) * 7];
    const hang = 0.7 + 1.1 * hash(i, 24);
    const inside = i % 3 === 2;
    const steps = m.detailed ? 9 : 4;
    for (let n = 0; n < steps; n += 1) {
      const t = (n + 1) / steps;
      const r = (inside ? 4.1 : 5.05) + reach * t * (inside ? 0.3 : 1);
      const y = (inside ? 2.45 : 2.2) + rise * t * 1.6 - (inside ? 0.15 : hang) * t * t;
      const red = inside && n > steps - 4 && i % 2 === 0;
      for (const s of m.detailed ? [-1, 1] : [0]) add(start + drift * t + s * 0.6, r, y, 0.7, 0.5, (m.detailed ? 0.16 : 0.34) * (1.1 - 0.35 * t), red ? '#b8452f' : GREENS[2 + ((n + i) % 3)]!);
    }
  }
  m.mesh('leaf', leaves(blades));
}

function ulo(m: ModelBuilder): void {
  ring(m);
  plinth(m);
  // The railing has slim posts and one rail on top.
  metalRail(m, circle(5.36, m.detailed ? 30 : 18), 1.45, 1.02, '#dfe3e2', 1, true);
  place(m, 'skin', apoBust(1.94, m.detailed), FACING, 0, 0, 5.46);
  if (m.detailed) for (const [s, r] of [[-38, 1.12], [62, 1.36], [118, 1.6]] as const) {
    // Weeds have rooted in the cracks of the shoulders.
    const [u, v] = at(FACING + s, r);
    m.mesh('leaf', leaves(Array.from({ length: 14 }, (_, i) => ({ at: [u + (hash(i, s) - 0.5) * 0.22, 5.62 + hash(s, i) * 0.16, -v + (hash(i, r) - 0.5) * 0.22] as [number, number, number], out: [u, 0.8, -v] as [number, number, number], size: 0.11, color: '#6f9a45' }))));
  }
  for (const offset of [-24, 24]) {
    flood(m, FACING + offset, 2.72, 5.5, 0.75);
    m.light(...at(FACING + offset, 2.9), 5.75, 4.8, 1.3);
  }
  m.light(...at(FACING, 3), 7.2, 3.6, 0.5);
  for (const offset of [0, 90, 180, 270]) {
    // Lamps under the disc wash the granite and the warriors' backs.
    flood(m, FACING + offset, 2.72, 4.8, -2.2);
    m.light(...at(FACING + offset, 3.3), 4.3, 4.4, 1.1);
  }
  for (const [offset, pose] of WARRIORS) {
    const angle = FACING + offset;
    m.within(...at(angle, 3.85), 0, angle, () => {
      m.box(0, 0, 1.4, 0.92, 0.86, 0.1, '#a3a49d', 'concrete');
      m.box(0, 0, 1.5, 0.8, 0.74, 0.44, '#c2c3bb', 'concrete');
      m.box(0, 0, 1.94, 0.9, 0.84, 0.1, '#b1b2aa', 'concrete');
    });
    place(m, 'skin', warrior(2.55, pose, m.detailed), angle, ...at(angle, 3.8), 2.04);
    m.light(...at(angle, 5), 2.3, 3.2, 0.7);
    garden(m, angle);
  }
}

export const ULO: LandmarkModel = {
  name: 'Ulo ng Apo',
  height: 8.6,
  source: `Position and island size: the "Apo Rotonda" roundabout in ${OSM}. Shape, colors, headband, ear ornaments, necklace and warriors: photos from 2025 and earlier on ${PHOTO}.`,
  guessed: 'The direction it looks, the back of the head, what the two warriors at the back hold, the exact plants, the pattern of the stains, and how the lamps light it at night. Heights are estimated from a photo.',
  build: ulo,
};
