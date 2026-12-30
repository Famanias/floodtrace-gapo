import { LEAF_CELL, type LeafCell } from './leafAtlas';
import { add, cross, dot, mix, PlantWriter, tint, unit, type Tint, type Vec3 } from './plantWriter';
import { createRandom } from './random';

/**
 * Every plant in the city, modelled in code after the trees that grow around Olongapo. Sizes are metres at scale 1.
 *
 * Each plant has a detailed model for close up and a plain one for further away. Beyond that, plants are flat pictures
 * taken from the detailed models (impostors.ts), and a whole patch of forest is one picture.
 */
export const PLANT = {
  /** Lauan and apitong: tall straight trunks that stand out above the forest. */
  lauan: 0,
  /** The two common shapes of the forest canopy. */
  canopyRound: 1,
  canopyOpen: 2,
  rainTree: 3,
  mango: 4,
  talisay: 5,
  flameTree: 6,
  coconut: 7,
  banana: 8,
  bamboo: 9,
  mangrove: 10,
  shrub: 11,
  bougainvillea: 12,
  /** Patches of several trees, for far away. */
  forestPatch: 13,
  forestPatchTall: 14,
  mangrovePatch: 15,
} as const;
export type PlantKind = (typeof PLANT)[keyof typeof PLANT];
export const PLANT_KINDS = 16;
/** Kinds from this one on are patches of several trees and are only ever drawn as pictures. */
export const FIRST_PATCH: number = PLANT.forestPatch;

/** Small plants close to the camera. They have no pictures for far away. */
export const GROUND_PLANT = { grass: 0, cogon: 1, taro: 2 } as const;
export type GroundPlant = (typeof GROUND_PLANT)[keyof typeof GROUND_PLANT];

export type Detail = 'near' | 'mid';

interface Leaves {
  cell: LeafCell;
  /** Cell for the plain model, whose fewer cards each stand for more leaves. */
  midCell?: LeafCell;
  dark: Tint;
  light: Tint;
  /** Half the size of one card. */
  size: number;
  count: number;
  midCount: number;
}

interface Blob {
  center: Vec3;
  radii: Vec3;
}

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const scale3 = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const shade = (color: Tint, by: number): Tint => [color[0] * by, color[1] * by, color[2] * by];

/**
 * Fill a crown made of rounded blobs with leaf cards. The shading follows the crown as a whole, darker inside and
 * below, so that hundreds of flat cards read as one full tree.
 */
function leafCrown(w: PlantWriter, blobs: readonly Blob[], leaves: Leaves, detail: Detail, random: () => number, sway = 0.12): void {
  const near = detail === 'near';
  let low = Infinity;
  let high = -Infinity;
  let middle: Vec3 = [0, 0, 0];
  let volume = 0;
  for (const { center, radii } of blobs) {
    low = Math.min(low, center[1] - radii[1]);
    high = Math.max(high, center[1] + radii[1]);
    const share = radii[0] * radii[1] * radii[2];
    middle = add(middle, center, share);
    volume += share;
  }
  middle = scale3(middle, 1 / volume);
  const size = near ? leaves.size : leaves.size * 1.8;
  const cell = near ? leaves.cell : (leaves.midCell ?? LEAF_CELL.mass);
  const areas = blobs.map(({ radii }) => radii[0] * radii[1] + radii[1] * radii[2] + radii[0] * radii[2]);
  const total = areas.reduce((sum, area) => sum + area, 0);

  for (const [index, { center, radii }] of blobs.entries()) {
    const count = Math.round(((near ? leaves.count : leaves.midCount) * areas[index]!) / total);
    for (let i = 0; i < count; i++) {
      // Evenly spread directions, with few cards on the underside, which is seldom seen.
      const y = 1 - (i + 0.5) * (1.62 / count);
      const ring = Math.sqrt(Math.max(0, 1 - y * y));
      const turn = i * GOLDEN + index * 1.7;
      const d: Vec3 = [Math.cos(turn) * ring, y, Math.sin(turn) * ring];
      // Most twigs are on the outside, and some fill the inside.
      const reach = i % 4 === 3 ? 0.35 + random() * 0.3 : 0.8 + random() * 0.24;
      const position: Vec3 = [center[0] + d[0] * radii[0] * reach, center[1] + d[1] * radii[1] * reach, center[2] + d[2] * radii[2] * reach];
      const facing = unit([d[0] + (random() - 0.5) * 1.1, d[1] + 0.25 + (random() - 0.5) * 0.9, d[2] + (random() - 0.5) * 1.1]);
      // Twigs grow outwards and hang a little.
      const wish: Vec3 = [d[0] + (random() - 0.5) * 0.9, d[1] - 0.25, d[2] + (random() - 0.5) * 0.9];
      const up = unit(add(wish, facing, -dot(wish, facing)));
      const right = cross(up, facing);
      const s = size * (0.78 + random() * 0.44);
      const tone = 0.93 + random() * 0.14;
      w.card(
        position, scale3(right, s), scale3(up, s), cell,
        (corner) => unit(add(add(add(unit(sub3(corner, middle)), d, 0.7), facing, 0.18), [0, 0.3, 0])),
        (corner) => {
          const height = Math.max(0, Math.min(1, (corner[1] - low) / (high - low)));
          const outer = Math.min(1.1, Math.hypot((corner[0] - center[0]) / radii[0], (corner[1] - center[1]) / radii[1], (corner[2] - center[2]) / radii[2]));
          const lit = Math.max(0, Math.min(1, height * 0.7 + (outer - 0.6) * 0.5 + d[1] * 0.18)) ** 1.2;
          return shade(mix(leaves.dark, leaves.light, lit), tone * (0.5 + 0.55 * outer) * 1.12);
        },
        sway * (0.7 + random() * 0.6), 1,
      );
    }
  }
}

function sub3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function trunk(w: PlantWriter, path: readonly Vec3[], radii: readonly number[], sides: number, color: Tint): void {
  w.tube(path, radii, sides, (t) => shade(color, 0.72 + 0.35 * t));
}

/** Limbs from the trunk into each blob of the crown. */
function limbs(w: PlantWriter, from: Vec3, blobs: readonly Blob[], radius: number, color: Tint): void {
  for (const { center } of blobs) {
    if (Math.hypot(center[0] - from[0], center[2] - from[2]) < 0.4) continue;
    const bend = add(mix(from, center, 0.5), [0, -0.12 * Math.hypot(center[0] - from[0], center[2] - from[2]), 0]);
    w.tube([from, bend, center], [radius, radius * 0.7, radius * 0.3], 4, () => shade(color, 0.8));
  }
}

function lauan(w: PlantWriter, detail: Detail): void {
  const near = detail === 'near';
  const random = createRandom(101);
  const bark = tint('#8d8172');
  trunk(w, near ? [[0, -0.5, 0], [0, 1.6, 0], [0.15, 9, 0.1], [0.1, 18.5, 0.2]] : [[0, -0.5, 0], [0.1, 18.5, 0.2]], near ? [1.05, 0.6, 0.45, 0.3] : [0.65, 0.3], near ? 7 : 4, bark);
  const blobs: Blob[] = [
    { center: [0, 23.2, 0], radii: [4, 2.9, 3.8] },
    { center: [3.5, 20.6, 1.1], radii: [3, 2.1, 2.8] },
    { center: [-2.6, 20.9, 2.7], radii: [2.9, 2.1, 3] },
    { center: [-1.6, 20.1, -3.2], radii: [3.1, 2.1, 2.7] },
    { center: [2.4, 17.6, -2.2], radii: [2.1, 1.4, 2] },
  ];
  if (near) limbs(w, [0.1, 16.5, 0.1], blobs, 0.22, bark);
  leafCrown(w, blobs, { cell: LEAF_CELL.sprig, dark: tint('#1d3318'), light: tint('#527433'), size: 1.15, count: 230, midCount: 64 }, detail, random, 0.22);
}

function canopyRound(w: PlantWriter, detail: Detail): void {
  const near = detail === 'near';
  const random = createRandom(202);
  const bark = tint('#6a5a49');
  trunk(w, near ? [[0, -0.5, 0], [0.1, 3, 0], [0.35, 8, -0.2]] : [[0, -0.5, 0], [0.3, 8, -0.2]], near ? [0.62, 0.38, 0.26] : [0.45, 0.25], near ? 6 : 4, bark);
  const blobs: Blob[] = [
    { center: [0.2, 11.4, 0], radii: [3.3, 2.6, 3.2] },
    { center: [2.7, 9.5, 0.9], radii: [2.6, 2, 2.5] },
    { center: [-2, 9.8, 1.9], radii: [2.6, 2.1, 2.5] },
    { center: [-0.8, 9.1, -2.6], radii: [2.7, 2, 2.4] },
  ];
  if (near) limbs(w, [0.2, 6, -0.1], blobs, 0.17, bark);
  leafCrown(w, blobs, { cell: LEAF_CELL.sprig, dark: tint('#1b3416'), light: tint('#547a33'), size: 0.98, count: 190, midCount: 56 }, detail, random);
}

function canopyOpen(w: PlantWriter, detail: Detail): void {
  const near = detail === 'near';
  const random = createRandom(303);
  const bark = tint('#857662');
  trunk(w, near ? [[0, -0.5, 0], [-0.25, 4, 0.2], [0.2, 9.5, 0.1]] : [[0, -0.5, 0], [0.2, 9.5, 0.1]], near ? [0.48, 0.3, 0.2] : [0.36, 0.2], near ? 6 : 4, bark);
  const blobs: Blob[] = [
    { center: [0.3, 12.8, 0.3], radii: [2.4, 1.8, 2.3] },
    { center: [2.5, 10.6, -0.7], radii: [2.2, 1.5, 2.1] },
    { center: [-2.4, 10.9, -0.3], radii: [2.1, 1.5, 2.1] },
    { center: [0.2, 9.4, 2.4], radii: [2.2, 1.4, 1.9] },
    { center: [-0.7, 8.1, -2], radii: [1.9, 1.2, 1.8] },
  ];
  if (near) limbs(w, [0, 6.5, 0.1], blobs, 0.14, bark);
  leafCrown(w, blobs, { cell: LEAF_CELL.sprig, dark: tint('#263d18'), light: tint('#6b873a'), size: 0.86, count: 180, midCount: 54 }, detail, random);
}

/** A broad flat umbrella on a short trunk with wide-reaching limbs. */
function umbrella(w: PlantWriter, detail: Detail, leaves: Leaves, bark: Tint, height: number, reach: number, seed: number): void {
  const near = detail === 'near';
  const random = createRandom(seed);
  const fork = height * 0.32;
  trunk(w, near ? [[0, -0.4, 0], [0.1, fork * 0.5, 0], [0, fork, 0]] : [[0, -0.4, 0], [0, fork * 1.6, 0]], near ? [height * 0.06, height * 0.044, height * 0.036] : [height * 0.05, height * 0.03], near ? 7 : 4, bark);
  const blobs: Blob[] = [{ center: [0, height * 0.86, 0], radii: [reach * 0.52, height * 0.14, reach * 0.52] }];
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2 + random() * 0.5;
    const out = reach * (0.55 + random() * 0.1);
    blobs.push({ center: [Math.cos(angle) * out, height * (0.72 + random() * 0.07), Math.sin(angle) * out], radii: [reach * 0.38, height * 0.12, reach * 0.38] });
  }
  if (near) limbs(w, [0, fork * 0.95, 0], blobs, height * 0.024, bark);
  leafCrown(w, blobs, leaves, detail, random);
}

function rainTree(w: PlantWriter, detail: Detail): void {
  umbrella(w, detail, { cell: LEAF_CELL.feather, dark: tint('#253f1a'), light: tint('#607f38'), size: 1.05, count: 200, midCount: 56 }, tint('#5b4e42'), 12.5, 8.6, 404);
}

function flameTree(w: PlantWriter, detail: Detail): void {
  umbrella(w, detail, { cell: LEAF_CELL.feather, dark: tint('#2b431c'), light: tint('#658337'), size: 0.95, count: 88, midCount: 26 }, tint('#8a7d6c'), 8, 5.4, 707);
  // Red-orange flowers over the top of the crown.
  const random = createRandom(708);
  const count = detail === 'near' ? 54 : 18;
  const size = detail === 'near' ? 0.7 : 1.25;
  for (let i = 0; i < count; i++) {
    const angle = i * GOLDEN;
    const r = Math.sqrt((i + 0.5) / count) * 5.2;
    const tilt = unit([(random() - 0.5) * 0.9, 1, (random() - 0.5) * 0.9]);
    const right = unit(cross([Math.sin(angle), 0, Math.cos(angle)], tilt));
    w.card(
      [Math.cos(angle) * r, 7.55 - (r / 5.2) ** 2 * 1.15 + random() * 0.35, Math.sin(angle) * r],
      scale3(right, size), scale3(cross(tilt, right), size), LEAF_CELL.flowers,
      () => unit(add(tilt, [Math.cos(angle), 0, Math.sin(angle)], 0.3 * r / 5)), () => tint('#dd4a1c', 0.8 + random() * 0.5), 0.12, 0.8,
    );
  }
}

function mango(w: PlantWriter, detail: Detail): void {
  const near = detail === 'near';
  const random = createRandom(505);
  const bark = tint('#544638');
  trunk(w, near ? [[0, -0.4, 0], [0, 1.4, 0], [0.1, 3.6, 0]] : [[0, -0.4, 0], [0.1, 3.8, 0]], near ? [0.62, 0.46, 0.36] : [0.52, 0.34], near ? 7 : 4, bark);
  const blobs: Blob[] = [
    { center: [0, 7.6, 0], radii: [3.6, 2.7, 3.5] },
    { center: [2.4, 5.7, 1.1], radii: [2.7, 2.1, 2.7] },
    { center: [-2.3, 5.9, 1.4], radii: [2.7, 2.1, 2.6] },
    { center: [0.1, 5.6, -2.5], radii: [2.8, 2.1, 2.6] },
  ];
  if (near) limbs(w, [0.1, 3, 0], blobs, 0.22, bark);
  leafCrown(w, blobs, { cell: LEAF_CELL.sprig, dark: tint('#16290f'), light: tint('#3e6126'), size: 0.96, count: 220, midCount: 62 }, detail, random, 0.08);
}

/** Flat tiers of big leaves, like a pagoda. */
function talisay(w: PlantWriter, detail: Detail): void {
  const near = detail === 'near';
  const random = createRandom(606);
  const bark = tint('#75685a');
  trunk(w, near ? [[0, -0.4, 0], [0.1, 5, 0.1], [0, 10.4, 0]] : [[0, -0.4, 0], [0, 10.4, 0]], near ? [0.44, 0.28, 0.1] : [0.38, 0.1], near ? 6 : 4, bark);
  const tiers: Array<[number, number]> = [[4.2, 4.3], [6.3, 3.7], [8.3, 2.8], [10, 1.7]];
  for (const [tier, [y, reach]] of tiers.entries()) {
    const spokes = 5;
    for (let i = 0; near && i < spokes; i++) {
      const angle = (i / spokes) * Math.PI * 2 + tier * 0.7;
      w.tube([[0, y - 0.3, 0], [Math.cos(angle) * reach * 0.8, y, Math.sin(angle) * reach * 0.8]], [0.09, 0.03], 3, () => shade(bark, 0.8));
    }
    const count = Math.round((near ? 26 : 8) * (reach / 4.3) + 3);
    const size = near ? 0.95 : 1.6;
    for (let i = 0; i < count; i++) {
      const angle = i * GOLDEN + tier;
      const r = Math.sqrt((i + 0.4) / count) * reach;
      const facing = unit([Math.cos(angle) * 0.25 + (random() - 0.5) * 0.7, 1, Math.sin(angle) * 0.25 + (random() - 0.5) * 0.7]);
      const right = unit(cross([Math.sin(angle), 0, Math.cos(angle)], facing));
      const tone = 0.85 + random() * 0.3;
      const rusty = random() < 0.03;
      w.card(
        [Math.cos(angle) * r, y + (random() - 0.5) * 0.5 + (r / reach) * 0.25, Math.sin(angle) * r],
        scale3(right, size), scale3(cross(facing, right), size), LEAF_CELL.rosette,
        () => unit(add(facing, [Math.cos(angle), 0, Math.sin(angle)], 0.6 * (r / reach))),
        () => shade(rusty ? tint('#96502a') : mix(tint('#28461c'), tint('#648536'), 0.3 + 0.5 * (r / reach) + tier * 0.06), tone), 0.12, 1,
      );
    }
  }
}

function coconut(w: PlantWriter, detail: Detail): void {
  const near = detail === 'near';
  const random = createRandom(808);
  const height = 13;
  const lean = (t: number): Vec3 => [1.9 * t * t, height * t - 0.3, 0.35 * Math.sin(t * 2.6)];
  const steps = near ? 6 : 3;
  const path = Array.from({ length: steps + 1 }, (_, i) => lean(i / steps));
  w.tube(path, path.map((_, i) => (i === 0 ? 0.36 : 0.23 - 0.07 * (i / steps))), near ? 6 : 4, (t) => shade(tint('#8b7d6b'), 0.75 + 0.3 * t), (t) => 0.3 * t * t);
  const top = lean(1);
  const crown: Vec3 = [top[0], top[1] + 0.15, top[2]];
  const fronds = near ? 19 : 11;
  const parts = near ? 6 : 3;
  for (let i = 0; i < fronds; i++) {
    const age = i / (fronds - 1);
    const angle = i * GOLDEN;
    // Young fronds stand up, old ones hang.
    const rise = 1.15 - age * 1.55;
    const length = 4.5 + random() * 0.8 - Math.abs(age - 0.5) * 0.6;
    const droop = 1.2 + age * 1.0 + random() * 0.3;
    const line: Vec3[] = [];
    let at = crown;
    for (let k = 0; k <= parts; k++) {
      line.push(at);
      const pitch = rise - droop * ((k + 0.5) / parts) ** 1.25;
      const step = length / parts;
      at = add(at, [Math.cos(angle) * Math.cos(pitch), Math.sin(pitch), Math.sin(angle) * Math.cos(pitch)], step);
    }
    const color = age > 0.93 ? tint('#8f7a42') : mix(tint('#7d9a3c'), tint('#33571f'), age);
    w.ribbon(line, line.map(() => (near ? 0.92 : 1.05)), near ? 0.55 : 0.35, LEAF_CELL.frond, (t) => shade(color, 0.72 + 0.4 * t), (t) => 0.3 + 0.35 * t, 1);
  }
  for (let i = 0; i < (near ? 7 : 0); i++) {
    const angle = i * 2.4;
    w.ball([crown[0] + Math.cos(angle) * 0.34, crown[1] - 0.42 - (i % 2) * 0.22, crown[2] + Math.sin(angle) * 0.34], [0.16, 0.19, 0.16], 0, () => tint(i % 3 === 0 ? '#b98a3c' : '#6f8a35'), 0.3);
  }
}

function banana(w: PlantWriter, detail: Detail): void {
  const near = detail === 'near';
  const random = createRandom(909);
  const stems: Array<[number, number, number]> = near ? [[0, 0, 1], [0.95, 0.5, 0.78], [-0.6, 0.8, 0.6]] : [[0, 0, 1], [0.9, 0.5, 0.75]];
  for (const [x, z, s] of stems) {
    const height = 2.5 * s;
    w.tube([[x, -0.2, z], [x + 0.05, height, z]], [0.2 * s, 0.1 * s], near ? 5 : 4, (t) => mix(tint('#7a6a45'), tint('#8b9a52'), t));
    const count = near ? 8 : 5;
    const parts = near ? 5 : 3;
    for (let i = 0; i < count; i++) {
      const age = i / (count - 1);
      const angle = i * GOLDEN + x * 3;
      const rise = 1.4 - age * 0.95;
      const length = (2.3 + random() * 0.5) * s;
      const line: Vec3[] = [];
      let at: Vec3 = [x + 0.05, height - 0.1, z];
      for (let k = 0; k <= parts; k++) {
        line.push(at);
        const pitch = rise - (1 + age * 0.8) * ((k + 0.5) / parts) ** 1.3;
        at = add(at, [Math.cos(angle) * Math.cos(pitch), Math.sin(pitch), Math.sin(angle) * Math.cos(pitch)], length / parts);
      }
      const color = age > 0.9 && random() < 0.6 ? tint('#8d7a3f') : mix(tint('#8fb048'), tint('#4d7a2c'), age);
      w.ribbon(line, line.map(() => 0.42 * s), 0.3, LEAF_CELL.banana, (t) => shade(color, 0.8 + 0.25 * t), (t) => 0.05 + 0.2 * t, 1.3);
    }
  }
}

function bamboo(w: PlantWriter, detail: Detail): void {
  const near = detail === 'near';
  const random = createRandom(1010);
  const culms = near ? 17 : 8;
  for (let i = 0; i < culms; i++) {
    const angle = i * GOLDEN;
    const r = Math.sqrt((i + 0.5) / culms) * 1.15;
    const height = 8.5 + random() * 3.2 - r * 1.1;
    const arch = 1.3 + r * 1.9 + random();
    const at = (t: number): Vec3 => [Math.cos(angle) * (r + arch * t ** 2.4), height * (t - 0.13 * t ** 5) - 0.2, Math.sin(angle) * (r + arch * t ** 2.4)];
    const steps = near ? 4 : 2;
    const path = Array.from({ length: steps + 1 }, (_, k) => at(k / steps));
    w.tube(path, path.map((_, k) => (near ? 0.075 : 0.1) * (1 - 0.7 * (k / steps))), 3, (t) => mix(tint('#8a8a42'), tint('#6b8a3a'), t), (t) => 0.5 * t * t);
    const cards = near ? 9 : 5;
    const size = near ? 0.95 : 1.5;
    for (let k = 0; k < cards; k++) {
      const t = 0.32 + 0.7 * ((k + random() * 0.6) / cards);
      const p = at(Math.min(1.02, t));
      const turn = angle + (random() - 0.5) * 3;
      const facing = unit([Math.cos(turn), 0.55, Math.sin(turn)]);
      const right = unit(cross([0, 1, 0], facing));
      const up = cross(facing, right);
      const tone = 0.8 + random() * 0.35;
      w.card(
        add(add(p, up, -size * 0.55), facing, 0.15), scale3(right, size), scale3(up, size), LEAF_CELL.bamboo,
        (corner) => unit([corner[0], 0.9 + corner[1] * 0.12, corner[2]]),
        (corner) => shade(mix(tint('#34501f'), tint('#8a9f48'), Math.max(0, Math.min(1, corner[1] / 11))), tone), 0.5 * t * t, 1.2,
      );
    }
  }
}

function mangrove(w: PlantWriter, detail: Detail): void {
  const near = detail === 'near';
  const random = createRandom(1111);
  const bark = tint('#6b5847');
  trunk(w, [[0, 1.2, 0], [0.1, 3.6, 0]], [0.17, 0.12], near ? 5 : 4, bark);
  const roots = near ? 9 : 4;
  for (let i = 0; i < roots; i++) {
    const angle = i * GOLDEN;
    const reach = 0.9 + random() * 0.9;
    const top = 1.2 + random() * 0.7;
    w.tube([[0, top, 0], [Math.cos(angle) * reach * 0.6, top * 0.85, Math.sin(angle) * reach * 0.6], [Math.cos(angle) * reach, -0.4, Math.sin(angle) * reach]], [0.07, 0.055, 0.045], 3, () => shade(bark, 0.75));
  }
  const blobs: Blob[] = [
    { center: [0, 5.2, 0], radii: [2.1, 1.5, 2] },
    { center: [1.5, 3.9, 0.7], radii: [1.7, 1.2, 1.7] },
    { center: [-1.3, 4, 0.9], radii: [1.7, 1.2, 1.6] },
    { center: [-0.1, 3.8, -1.6], radii: [1.8, 1.2, 1.6] },
  ];
  leafCrown(w, blobs, { cell: LEAF_CELL.sprig, dark: tint('#1a2f16'), light: tint('#4b6b2d'), size: 0.64, count: 140, midCount: 40 }, detail, random, 0.06);
}

function shrub(w: PlantWriter, detail: Detail): void {
  const random = createRandom(1212);
  const blobs: Blob[] = [
    { center: [0, 1.15, 0], radii: [1.15, 0.95, 1.1] },
    { center: [0.95, 0.6, 0.35], radii: [0.95, 0.75, 0.9] },
    { center: [-0.65, 0.55, -0.75], radii: [1, 0.72, 0.95] },
  ];
  leafCrown(w, blobs, { cell: LEAF_CELL.sprig, dark: tint('#213617'), light: tint('#5f7c35'), size: 0.52, count: 46, midCount: 18 }, detail, random, 0.05);
}

function bougainvillea(w: PlantWriter, detail: Detail): void {
  const random = createRandom(1313);
  const blobs: Blob[] = [
    { center: [0, 1.35, 0], radii: [1.1, 1, 1.05] },
    { center: [0.85, 0.65, 0.4], radii: [0.9, 0.8, 0.85] },
    { center: [-0.7, 0.6, -0.5], radii: [0.95, 0.8, 0.9] },
  ];
  leafCrown(w, blobs, { cell: LEAF_CELL.flowers, midCell: LEAF_CELL.flowers, dark: tint('#8c1f58'), light: tint('#e2559c'), size: 0.5, count: 44, midCount: 18 }, detail, random, 0.05);
}

type Builder = (w: PlantWriter, detail: Detail) => void;
const BUILDERS: Record<number, Builder> = {
  [PLANT.lauan]: lauan,
  [PLANT.canopyRound]: canopyRound,
  [PLANT.canopyOpen]: canopyOpen,
  [PLANT.rainTree]: rainTree,
  [PLANT.mango]: mango,
  [PLANT.talisay]: talisay,
  [PLANT.flameTree]: flameTree,
  [PLANT.coconut]: coconut,
  [PLANT.banana]: banana,
  [PLANT.bamboo]: bamboo,
  [PLANT.mangrove]: mangrove,
  [PLANT.shrub]: shrub,
  [PLANT.bougainvillea]: bougainvillea,
};

/** One tree near the main one: how far away and which way, its kind and its size. */
export interface Companion {
  distance: number;
  angle: number;
  kind: PlantKind;
  scale: number;
}

/**
 * The land cover data places one tree on every 20 m or so of forest. These grow around each of them to close the canopy.
 * A patch seen from afar is a picture of exactly this group, so coming closer only makes it sharper.
 */
export const COMPANIONS: Readonly<Record<number, readonly Companion[]>> = {
  [PLANT.forestPatch]: [
    { distance: 6.6, angle: 0.3, kind: PLANT.canopyOpen, scale: 0.92 },
    { distance: 7.4, angle: 1.35, kind: PLANT.canopyRound, scale: 0.84 },
    { distance: 6.2, angle: 2.5, kind: PLANT.canopyRound, scale: 0.98 },
    { distance: 7.8, angle: 3.55, kind: PLANT.canopyOpen, scale: 0.82 },
    { distance: 6.4, angle: 4.5, kind: PLANT.canopyRound, scale: 0.78 },
    { distance: 7.3, angle: 5.5, kind: PLANT.canopyOpen, scale: 1 },
    { distance: 9.8, angle: 0.8, kind: PLANT.shrub, scale: 1.5 },
    { distance: 10.6, angle: 1.9, kind: PLANT.shrub, scale: 1.25 },
    { distance: 9.6, angle: 3.05, kind: PLANT.shrub, scale: 1.6 },
    { distance: 10.4, angle: 4.05, kind: PLANT.shrub, scale: 1.3 },
    { distance: 9.9, angle: 5, kind: PLANT.shrub, scale: 1.45 },
    { distance: 3.6, angle: 2, kind: PLANT.shrub, scale: 1.2 },
  ],
  [PLANT.forestPatchTall]: [
    { distance: 7, angle: 0.1, kind: PLANT.canopyRound, scale: 1.05 },
    { distance: 6.4, angle: 1.2, kind: PLANT.canopyOpen, scale: 0.95 },
    { distance: 7.6, angle: 2.2, kind: PLANT.canopyRound, scale: 0.9 },
    { distance: 6.6, angle: 3.3, kind: PLANT.canopyRound, scale: 1.08 },
    { distance: 7.5, angle: 4.3, kind: PLANT.canopyOpen, scale: 0.88 },
    { distance: 6.8, angle: 5.35, kind: PLANT.canopyRound, scale: 0.94 },
    { distance: 10, angle: 0.6, kind: PLANT.shrub, scale: 1.4 },
    { distance: 10.8, angle: 1.7, kind: PLANT.shrub, scale: 1.55 },
    { distance: 9.9, angle: 2.8, kind: PLANT.shrub, scale: 1.2 },
    { distance: 10.5, angle: 3.8, kind: PLANT.shrub, scale: 1.5 },
    { distance: 9.7, angle: 4.8, kind: PLANT.shrub, scale: 1.3 },
    { distance: 3.8, angle: 2.6, kind: PLANT.shrub, scale: 1.3 },
  ],
  [PLANT.mangrovePatch]: [
    { distance: 4, angle: 0.4, kind: PLANT.mangrove, scale: 0.9 },
    { distance: 4.6, angle: 1.6, kind: PLANT.mangrove, scale: 1.05 },
    { distance: 3.8, angle: 2.8, kind: PLANT.mangrove, scale: 0.82 },
    { distance: 4.8, angle: 4, kind: PLANT.mangrove, scale: 1 },
    { distance: 4.2, angle: 5.3, kind: PLANT.mangrove, scale: 0.92 },
  ],
};
/** The kind in the middle of each patch. */
export const PATCH_CENTER: Readonly<Record<number, PlantKind>> = {
  [PLANT.forestPatch]: PLANT.canopyRound,
  [PLANT.forestPatchTall]: PLANT.lauan,
  [PLANT.mangrovePatch]: PLANT.mangrove,
};

export function writePlant(kind: PlantKind, detail: Detail): PlantWriter {
  const w = new PlantWriter();
  const companions = COMPANIONS[kind];
  if (!companions) {
    BUILDERS[kind]!(w, detail);
    return w;
  }
  w.include(writePlant(PATCH_CENTER[kind]!, detail), [0, 0, 0], 0, 1);
  for (const { distance, angle, kind: other, scale } of companions) {
    w.include(writePlant(other, detail), [Math.cos(angle) * distance, 0, Math.sin(angle) * distance], angle * 2.3, scale);
  }
  return w;
}

export function writeGroundPlant(kind: GroundPlant): PlantWriter {
  const w = new PlantWriter();
  const random = createRandom(2000 + kind);
  const [cell, height, width, dark, light] = (
    {
      [GROUND_PLANT.grass]: [LEAF_CELL.grass, 0.62, 0.85, '#3a5220', '#93a552'],
      [GROUND_PLANT.cogon]: [LEAF_CELL.cogon, 1.55, 1.25, '#4a5c28', '#a9a860'],
      [GROUND_PLANT.taro]: [LEAF_CELL.taro, 1.05, 1.2, '#2a4a1c', '#547a33'],
    } as const
  )[kind];
  for (let i = 0; i < 3; i++) {
    const angle = (i / 3) * Math.PI + random() * 0.4;
    const right: Vec3 = [Math.cos(angle) * width * 0.5, 0, Math.sin(angle) * width * 0.5];
    const lean: Vec3 = [Math.sin(angle) * height * 0.12, height * 0.5, -Math.cos(angle) * height * 0.12];
    w.card(add([0, -0.06, 0], lean), right, lean, cell, () => [0, 1, 0], (corner) => mix(tint(dark), tint(light), Math.max(0, Math.min(1, corner[1] / height))), 0.08, 1);
  }
  return w;
}
