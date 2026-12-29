import * as THREE from 'three';
import { hash } from './kit';
import { joinSeam } from './shape';

const RAD = Math.PI / 180;
type Triple = [x: number, y: number, z: number];
type Table = ReadonlyArray<readonly [at: number, value: number]>;

/** Smooth hill that is 1 in the middle and fades out over about two widths. */
const hill = (distance: number, width: number): number => Math.exp(-((distance / width) ** 2));

/** Smooth step from 0 at `from` to 1 at `to`. Unlike THREE's, it also works downwards. */
function smooth(from: number, to: number, value: number): number {
  const t = THREE.MathUtils.clamp((value - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Value between the rows of a table that is sorted by its first column. */
function lookUp(table: Table, at: number): number {
  const next = table.findIndex(([key]) => key > at);
  if (next === 0) return table[0]![1];
  if (next < 0) return table[table.length - 1]![1];
  const [a, b] = [table[next - 1]!, table[next]!];
  return THREE.MathUtils.lerp(a[1], b[1], (at - a[0]) / (b[0] - a[0]));
}

/** The same with its corners rounded off. */
const soft = (table: Table, at: number, by = 0.022): number => (lookUp(table, at - by) + lookUp(table, at) * 2 + lookUp(table, at + by)) / 4;

/** Cloudy variation from about 0 to 1, for stains. */
const cloudy = (x: number, y: number, z: number): number =>
  0.5 + 0.2 * Math.sin(x * 9.1 + Math.sin(y * 7.3 + 1) * 2) + 0.17 * Math.sin(y * 13.7 + z * 5.1 + Math.sin(x * 11) * 1.6) + 0.13 * Math.sin(z * 21.3 + y * 17.9 + x * 6.7);

/** Skin over a grid of points. Columns run around the front from right to left as seen from outside, rows run up. */
function grid(columns: number, rows: number, at: (i: number, j: number) => { p: Triple; color: THREE.Color }, closed = true): THREE.BufferGeometry {
  const [position, colors, index]: number[][] = [[], [], []];
  for (let j = 0; j <= rows; j += 1) {
    for (let i = 0; i <= columns; i += 1) {
      const { p, color } = at(i, j);
      position!.push(...p);
      colors!.push(color.r, color.g, color.b);
      if (i === columns || j === rows) continue;
      const a = j * (columns + 1) + i;
      index!.push(a, a + columns + 1, a + 1, a + 1, a + columns + 1, a + columns + 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position!, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors!, 3));
  geometry.setIndex(index!);
  geometry.computeVertexNormals();
  if (closed) joinSeam(geometry, columns + 1, rows + 1);
  return geometry;
}

/** Bent round tube through points that each have their own radius: limbs, tusks, eyelids. */
function tube(path: ReadonlyArray<readonly [...Triple, number]>, color: string, sides: number, squash = 1): THREE.BufferGeometry {
  const points = path.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const whole = points[points.length - 1]!.clone().sub(points[0]!).normalize();
  const front = Math.abs(whole.x) > 0.8 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
  const tint = new THREE.Color(color);
  const rings = points.map((point, j) => {
    const along = points[Math.min(j + 1, points.length - 1)]!.clone().sub(points[Math.max(j - 1, 0)]!).normalize();
    const s = front.clone().addScaledVector(along, -front.dot(along)).normalize();
    return { point, s, t: s.clone().cross(along), r: path[j]![3] };
  });
  return grid(sides, points.length - 1, (i, j) => {
    const { point, s, t, r } = rings[j]!;
    const angle = (i / sides) * Math.PI * 2;
    return { p: point.clone().addScaledVector(s, Math.cos(angle) * r * squash).addScaledVector(t, Math.sin(angle) * r).toArray(), color: tint };
  });
}

/*
 * The head is measured in its own height: y = 0 is the chin, 1 the crown. It looks along +x and its right side is +z.
 * The outline of the profile was read off a photo taken from the side.
 */
const FRONT: Table = [[-0.6, 0.2], [-0.2, 0.165], [-0.08, 0.19], [-0.045, 0.27], [-0.01, 0.345], [0.04, 0.372], [0.2, 0.362], [0.36, 0.345], [0.5, 0.335], [0.65, 0.325], [0.76, 0.336], [0.86, 0.325], [0.93, 0.285], [0.98, 0.2], [1, 0.1]];
const BACK: Table = [[-0.6, 0.2], [0, 0.2], [0.2, 0.28], [0.4, 0.35], [0.6, 0.375], [0.84, 0.36], [0.92, 0.3], [0.98, 0.2], [1, 0.1]];
const SIDE: Table = [[-0.6, 0.25], [-0.15, 0.2], [-0.07, 0.21], [-0.02, 0.25], [0.05, 0.288], [0.16, 0.316], [0.34, 0.326], [0.5, 0.336], [0.65, 0.32], [0.8, 0.32], [0.88, 0.285], [0.94, 0.24], [0.98, 0.17], [1, 0.09]];
const EYE = { lon: 23, y: 0.618, wide: 12, high: 0.039 };

/** Height of the brow's ridge: it dips over the nose, arches, and drops towards the temple. */
const browLine = (side: number): number => 0.688 + 0.045 * hill(side - 30, 19) - 0.03 * smooth(38, 58, side);

/** 1 where the scalp is covered by hair, 0 on the face. */
const hairCover = (side: number, y: number): number => Math.max(smooth(0.79, 0.81, y), smooth(66, 74, side) * smooth(0.1, 0.2, y));

/** What the sculptor added to the plain head: how far it stands out, and how much light the hollows lose. */
function carve(lon: number, y: number): { out: number; shade: number } {
  const side = Math.abs(lon);
  let out = 0;
  let shade = 0;
  // Narrow cut with a soft lip, which reads as an old wrinkle.
  const cut = (depth: number, distance: number, width: number, along = 1) => {
    const groove = hill(distance, width) * along;
    out -= depth * groove;
    out += depth * 0.45 * hill(Math.abs(distance) - width * 2.1, width) * along;
    shade += groove * Math.min(0.6, depth * 42);
  };
  // Heavy brow over deep sockets.
  out += 0.058 * hill(y - browLine(side), 0.027) * hill(side - 24, 25);
  out -= 0.062 * hill(side - 22, 13) * hill(y - 0.622, 0.044);
  shade += 0.55 * hill(side - 21, 12) * hill(y - 0.652, 0.024);
  // Bags under the eyes.
  out += 0.016 * hill(side - 24, 12) * hill(y - 0.565 - 0.0001 * (side - 24) ** 2, 0.014);
  cut(0.011, y - 0.538 - 0.00013 * (side - 26) ** 2, 0.008, hill(side - 24, 13));
  // Frown, forehead lines, and crow's feet.
  for (const at of [3.5, 9]) cut(0.013, side - at - (y - 0.69) * 30, 1.7, smooth(0.655, 0.68, y) * smooth(0.765, 0.735, y));
  for (const at of [0.748, 0.775]) cut(0.007, y - at - 0.008 * Math.sin(side * 0.11), 0.006, smooth(48, 36, side));
  for (const slope of [-0.0042, -0.0012, 0.002]) cut(0.009, y - 0.612 - slope * (side - 34), 0.0065, smooth(35, 40, side) * smooth(64, 54, side));
  // Broad nose with a high bridge and wide wings.
  const down = smooth(0.66, 0.43, y);
  const tip = smooth(0.375, 0.402, y);
  out += (0.03 + 0.1 * down) * hill(side, 5.5 + 5 * down) * smooth(0.7, 0.63, y) * tip;
  out += 0.026 * hill(side, 7) * hill(y - 0.438, 0.032) * tip;
  out += 0.062 * hill(side - 12, 4.6) * hill(y - 0.418, 0.027) * smooth(0.37, 0.395, y);
  cut(0.012, Math.hypot((side - 14) / 5, (y - 0.425) / 0.036) - 1.05, 0.2, smooth(12, 15, side));
  shade += 0.8 * hill(side - 6.5, 3.6) * hill(y - 0.385, 0.011);
  // The mouth sits on a forward muzzle; its corners turn down.
  out += 0.042 * hill(side, 27) * hill(y - 0.21, 0.13);
  const lips = y + (side / 21) ** 2 * 0.02;
  out += 0.036 * hill(side, 17) * hill(lips - 0.268 + 0.012 * hill(side, 3), 0.02);
  out += 0.042 * hill(side, 15) * hill(lips - 0.175, 0.024);
  out -= 0.05 * hill(side, 17) * hill(lips - 0.222, 0.0115);
  shade += 0.95 * hill(side / 20, 0.8) * hill(lips - 0.222, 0.01) + 0.25 * hill(side, 17) * hill(lips - 0.222, 0.05);
  out -= 0.022 * hill(side, 16) * hill(y - 0.118, 0.018);
  out -= 0.01 * hill(side, 2.2) * hill(y - 0.32, 0.03);
  out += 0.034 * hill(side, 17) * hill(y - 0.06, 0.042);
  // Folds from the nose past the mouth, and creased hollow cheeks under high cheekbones.
  const fold = smooth(0.13, 0.2, y) * smooth(0.45, 0.41, y);
  cut(0.022, side - 17 - (0.43 - y) * 56, 2.6, fold);
  out += 0.014 * hill(side - 26 - (0.43 - y) * 50, 6) * fold;
  out += 0.04 * hill(side - 44, 15) * hill(y - 0.505, 0.05);
  out -= 0.034 * hill(side - 53, 13) * hill(y - 0.29, 0.1);
  for (const [at, bend, low, high] of [[39, 38, 0.2, 0.44], [48, 30, 0.12, 0.4], [57, 24, 0.16, 0.46]] as const) {
    cut(0.0095, side - at - (0.32 - y) * bend + 2 * Math.sin(y * 40), 1.7, smooth(low, low + 0.06, y) * smooth(high, high - 0.06, y));
  }
  out += 0.02 * hill(side - 62, 12) * hill(y - 0.1, 0.06); // corner of the jaw
  // Cords of the neck.
  out += 0.02 * hill(side - 33 - (y + 0.1) * 50, 9) * smooth(-0.07, -0.13, y);
  return { out, shade: Math.min(shade, 1) };
}

/** Point on the head for a direction and a height. */
function surface(lon: number, y: number, extra = 0): Triple {
  const [cos, sin] = [Math.cos(lon * RAD), Math.sin(lon * RAD)];
  const [depth, width] = [soft(cos > 0 ? FRONT : BACK, y), soft(SIDE, y)];
  // A little squarer than an ellipse, as faces are.
  const r = (Math.abs(cos / depth) ** 2.35 + Math.abs(sin / width) ** 2.35) ** (-1 / 2.35) * Math.sqrt(Math.min(1, (1 - y) * 28));
  const cover = hairCover(Math.abs(lon), y);
  const locks = 0.55 * Math.sin(lon * 0.34 + Math.sin(y * 9) * 1.4) + 0.45 * Math.sin(lon * 0.79 + y * 6);
  const reach = r + carve(lon, y).out * (1 - cover) + cover * (0.016 + 0.007 * locks) * smooth(1, 0.95, y) + extra;
  return [cos * reach, y, sin * reach];
}

interface HeadColors { skin: string; hair: string; band?: string }

/** Face, scalp and neck in one skin. Most of the grid goes into the face. */
function face(columns: number, rows: number, { skin, hair, band }: HeadColors): THREE.BufferGeometry {
  const [flesh, dark, ink, dust, red, cloth] = [skin, hair, '#120d0c', '#9a8374', '#75443a', band ?? hair].map((c) => new THREE.Color(c));
  const lonAt: Table = [[0, -180], [0.09, -78], [0.24, -36], [0.5, 0], [0.76, 36], [0.91, 78], [1, 180]];
  const heightAt: Table = [[0, -0.6], [0.09, -0.04], [0.83, 0.78], [0.94, 0.94], [1, 1]];
  return grid(columns, rows, (i, j) => {
    const lon = lookUp(lonAt, i / columns);
    const y = lookUp(heightAt, j / rows);
    const side = Math.abs(lon);
    const p = surface(lon, y);
    const { out, shade } = carve(lon, y);
    const stain = cloudy(p[0] * 2.2, y * 2.2, p[2] * 2.2);
    const color = flesh!.clone().multiplyScalar((0.66 + 0.6 * stain) * THREE.MathUtils.clamp(1 + out * 5, 0.6, 1.35));
    color.lerp(red!, 0.4 * hill(side, 34) * hill(y - 0.72, 0.07) + 0.25 * smooth(0.6, 0.9, stain));
    // Paint has rubbed off where the carving stands out; rain leaves dark runs.
    color.lerp(dust!, 0.5 * smooth(0.028, 0.075, out) * smooth(0.3, 0.7, cloudy(p[2] * 5, y * 4, p[0] * 5)));
    color.multiplyScalar(1 - 0.32 * smooth(0.35, 0.95, Math.sin(lon * 0.52 + 1) * Math.sin(lon * 0.21 + 2)) * smooth(0.7, 0.4, y));
    color.lerp(ink!, shade * 0.85);
    // Painted eyebrows, thick in the middle, and the shadow under the jaw.
    color.lerp(ink!, 0.93 * smooth(0.024, 0.012, Math.abs(y - browLine(side) + 0.002) * (1 + 0.5 * smooth(30, 52, side))) * smooth(5, 9, side) * smooth(56, 48, side));
    color.lerp(ink!, 0.55 * hill(y + 0.07, 0.06));
    color.lerp(dark!, hairCover(side, y));
    if (band && y > 0.775 && y < 0.875) color.copy(cloth!);
    return { p, color };
  });
}

/** One eye as an almond with its lids. */
function eye(sign: 1 | -1, detailed: boolean): THREE.BufferGeometry[] {
  const [white, iris, rim] = ['#a08d78', '#17100d', '#2a1c17'].map((c) => new THREE.Color(c));
  const [columns, rows] = detailed ? [18, 8] : [8, 4];
  const lid = (s: number) => EYE.high * Math.max(0, 1 - s * s) ** 0.75;
  // Both lids hang towards the outer corner, which makes the look tired and stern.
  const at = (s: number, t: number, extra: number): Triple =>
    surface(sign * EYE.lon + s * EYE.wide, EYE.y - 0.008 * s * sign + (t > 0 ? 0.62 : 0.6) * t * lid(s), extra + 0.028 * Math.sqrt(Math.max(0, 1 - s * s * 0.8)));
  const ball = grid(columns, rows, (i, j) => {
    const [s, t] = [(i / columns) * 2 - 1, (j / rows) * 2 - 1];
    const pupil = Math.hypot(s * 1.95, t * 0.62 - 0.12) < 0.72;
    return { p: at(s, t, 0), color: pupil ? iris! : Math.abs(t) > 0.85 || Math.abs(s) > 0.9 ? rim! : white! };
  }, false);
  if (!detailed) return [ball];
  const edge = (t: number, r: number, color: string) => tube(Array.from({ length: 10 }, (_, i): [...Triple, number] => {
    const s = (i / 9) * 2.1 - 1.05;
    return [...at(s, t, 0.004), r * (1 - 0.6 * s * s)];
  }), color, 5);
  return [ball, edge(1.12, 0.0135, '#4a342b'), edge(-1.12, 0.0085, '#5d4438')];
}

/** Long hair that falls behind the ears onto the shoulders in heavy locks, as one closed shell. */
function longHair(steps: number, rows: number, hair: string): THREE.BufferGeometry {
  const deep: Table = [[-0.3, 0.55], [-0.05, 0.56], [0.1, 0.525], [0.4, 0.455], [0.68, 0.405], [0.86, 0.36]];
  const wide: Table = [[-0.3, 0.53], [0, 0.5], [0.3, 0.445], [0.6, 0.39], [0.86, 0.335]];
  const color = new THREE.Color(hair);
  const [from, to] = [74, 286];
  return grid(steps * 2 + 2, rows, (i, j) => {
    const outer = i <= steps;
    const s = outer ? i / steps : i > steps * 2 + 1 ? 0 : 1 - (i - steps - 1) / steps;
    const lon = from + (to - from) * s;
    const t = j / rows;
    // The locks end at different lengths.
    const low = -0.17 - 0.05 * Math.sin(lon * 0.31) - 0.03 * Math.sin(lon * 0.83);
    const y = THREE.MathUtils.lerp(low, 0.86, t);
    const wave = Math.sin(y * 7 + 1) * 1.3;
    const lock = 0.6 * Math.abs(Math.sin(lon * 0.155 + wave)) + 0.4 * Math.abs(Math.sin(lon * 0.36 - wave * 0.7));
    const edge = smooth(0, 0.07, Math.min(s, 1 - s));
    const k = (outer ? 0.93 + 0.1 * lock * smooth(1, 0.8, t) : 0.6) * (outer ? 0.84 + 0.16 * edge : 1);
    const p: Triple = [Math.cos(lon * RAD) * soft(deep, y) * k, y, Math.sin(lon * RAD) * soft(wide, y) * k];
    return { p, color: color.clone().multiplyScalar(outer ? 0.55 + 0.95 * lock * (0.7 + 0.5 * cloudy(p[0] * 3, y, p[2] * 3)) : 0.35) };
  });
}

/** Pale woven headband. It sits high over the brow and lower at the back. */
function headband(columns: number): THREE.BufferGeometry {
  const [pale, worn, stitch] = ['#c9bd92', '#8f8560', '#4b4229'].map((c) => new THREE.Color(c));
  const profile = [[0, 0.003], [0.02, 0.028], [0.3, 0.032], [0.5, 0.024], [0.7, 0.032], [0.98, 0.028], [1, 0.003]] as const;
  return grid(columns, profile.length - 1, (i, j) => {
    const lon = (i / columns) * 360 - 180;
    const [t, out] = profile[j]!;
    const y = 0.778 + 0.098 * t - 0.085 * (1 - Math.cos(lon * RAD)) / 2;
    const [cos, sin] = [Math.cos(lon * RAD), Math.sin(lon * RAD)];
    const [depth, width] = [Math.max(soft(cos > 0 ? FRONT : BACK, y), 0.31), Math.max(soft(SIDE, y), 0.29)];
    const r = (Math.abs(cos / depth) ** 2.35 + Math.abs(sin / width) ** 2.35) ** (-1 / 2.35) + out + 0.014 + 0.02 * smooth(60, 85, Math.abs(lon));
    const color = pale!.clone().lerp(worn!, smooth(0.35, 0.8, cloudy(lon * 0.05, t, i)));
    if (j > 1 && j < 5 && (i + Math.abs(j - 3) * 2) % 4 === 0) color.lerp(stitch!, 0.75);
    if (j === 0 || j === 6) color.copy(stitch!);
    return { p: [cos * r, y, sin * r], color };
  });
}

/** Round ear ornament with a boss, rings of dots and a raised rim. It faces +z for side 1 and -z for side -1. */
function earDisc(radius: number, side: 1 | -1, detailed: boolean): THREE.BufferGeometry {
  const [pale, dark, grey] = ['#c6bfa2', '#2f2a22', '#8f8a74'].map((c) => new THREE.Color(c));
  const profile = [[0, -0.16], [1, -0.16], [1.02, 0.08], [0.95, 0.16], [0.86, 0.1], [0.72, 0.1], [0.58, 0.1], [0.5, 0.18], [0.4, 0.18], [0.34, 0.1], [0.24, 0.12], [0.16, 0.24], [0, 0.26]] as const;
  const columns = detailed ? 40 : 14;
  const disc = grid(columns, profile.length - 1, (i, j) => {
    const [r, h] = profile[j]!;
    const angle = (i / columns) * Math.PI * 2;
    const dots = (j === 5 || j === 6) && i % 4 < 2;
    const color = dots || j === 9 ? dark! : j === 4 || j === 10 ? grey! : pale!;
    return { p: [Math.cos(angle) * r * radius, h * radius, Math.sin(angle) * r * radius], color: color.clone().multiplyScalar(0.8 + 0.3 * hash(i * 0.7, j)) };
  });
  return disc.rotateX((side * Math.PI) / 2);
}

/** Point on the necklace, which hangs from the back of the neck down over the chest. */
const collar = (angle: number): Triple => [-0.075 + 0.52 * Math.cos(angle), -0.335 - 0.185 * Math.cos(angle), 0.585 * Math.sin(angle)];

function necklace(detailed: boolean): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  const count = detailed ? 54 : 20;
  const [bones, tint] = [['#cfc8ae', '#b3ab92', '#dcd6c0', '#968e78'], new THREE.Color('#4a4238')];
  parts.push(grid(count, 6, (i, j) => {
    const [x, y, z] = collar((i / count) * Math.PI * 2);
    const [angle, turn] = [(i / count) * Math.PI * 2, (j / 6) * Math.PI * 2];
    return { p: [x + Math.cos(angle) * Math.sin(turn) * 0.04, y + 0.004 - Math.cos(turn) * 0.04, z + Math.sin(angle) * Math.sin(turn) * 0.04], color: tint };
  }));
  for (let i = 0; i < count; i += 1) {
    // Tusks lie over the cord like the strands of a rope, alternately from above and below.
    const angle = ((i + 0.5) / count) * Math.PI * 2;
    const step = (Math.PI * 2) / count;
    const [a, b] = [collar(angle - step * 0.55), collar(angle + step * 0.75)];
    const [cos, sin, up] = [Math.cos(angle), Math.sin(angle), i % 2 ? 1 : 0.55];
    const long = 0.066 + 0.026 * hash(i, 3);
    const mid = collar(angle + step * 0.1);
    parts.push(tube([
      [a[0] + cos * 0.02, a[1] + long * up, a[2] + sin * 0.02, 0.01],
      [mid[0] + cos * 0.052, mid[1] + 0.012, mid[2] + sin * 0.052, 0.032],
      [b[0] + cos * 0.05, b[1] - long, b[2] + sin * 0.05, 0.003],
    ], bones[i % 4]!, detailed ? 5 : 3));
  }
  // Two large round shells hang at the front.
  if (detailed) for (const s of [-0.16, 0.13]) {
    const [x, y, z] = collar(s);
    parts.push(earDisc(0.062, 1, false).rotateY(Math.PI / 2).rotateZ(0.5).translate(x + 0.055, y - 0.012, z));
  }
  return parts;
}

/** Shoulders cast in broad flat facets, with cracks in the red paint. */
function shoulders(detailed: boolean): THREE.BufferGeometry {
  const rings = [[-0.62, 0.74, 0.84, -0.22, 0], [-0.54, 0.72, 0.81, -0.21, 0], [-0.43, 0.62, 0.7, -0.17, 0.07], [-0.34, 0.51, 0.585, -0.12, 0.13], [-0.25, 0.34, 0.38, -0.07, 0.14], [-0.16, 0.21, 0.23, -0.02, 0.13], [-0.13, 0.1, 0.1, 0, 0.13]] as const;
  const [red, dark, skin] = ['#b06c62', '#4a302a', '#5e463c'].map((c) => new THREE.Color(c));
  const columns = detailed ? 40 : 14;
  const body = grid(columns, rings.length - 1, (i, j) => {
    // The upper rings tilt, because the neck leans forward out of the back.
    const [level, depth, width, shift, tilt] = rings[j]!;
    const angle = (i / columns) * Math.PI * 2;
    // Pull the circle towards a polygon with fourteen corners.
    const corner = Math.PI / 7;
    const flat = Math.cos(corner / 2) / Math.cos((((angle % corner) + corner) % corner) - corner / 2);
    const y = level - tilt * Math.cos(angle);
    const p: Triple = [shift + Math.cos(angle) * depth * flat, y + (j > 0 && j < 4 ? 0.02 * (hash(Math.round(angle / corner), j) - 0.5) : 0), Math.sin(angle) * width * flat];
    const color = red!.clone().multiplyScalar(0.72 + 0.5 * cloudy(p[0] * 3, y * 6, p[2] * 3)).lerp(dark!, hash(i * 1.7, j * 2.3) > 0.82 ? 0.55 : 0);
    // Bare skin inside the necklace.
    return { p, color: y > -0.335 - 0.185 * Math.cos(angle) ? color.lerp(skin!, 0.85) : color };
  }).toNonIndexed();
  body.computeVertexNormals();
  return body;
}

/** Knotted end of the headband behind the right ear, as a photo from that side shows. */
function knot(): THREE.BufferGeometry[] {
  const parts = [tube([[0.08, 0.8, 0.36, 0.02], [0.0, 0.79, 0.405, 0.05], [-0.09, 0.735, 0.41, 0.045], [-0.15, 0.7, 0.38, 0.01]], '#a89c74', 7)];
  for (const [x, low, tint] of [[-0.02, 0.16, '#3a302b'], [-0.11, 0.3, '#463a33']] as const) {
    parts.push(tube([[x, 0.77, 0.395, 0.03], [x - 0.015, 0.6, 0.42, 0.05], [x - 0.03, (0.6 + low) / 2, 0.435, 0.062], [x - 0.05, low + 0.02, 0.45, 0.075], [x - 0.05, low, 0.45, 0.01]], tint, 8, 0.8));
  }
  return parts;
}

/**
 * The Ulo ng Apo bust: long black hair, woven headband, round ear ornaments and a necklace of tusks.
 * It stands on y = 0, looks along +x, and its crown is at y = 1.62 * size, where size is chin to crown.
 */
export function apoBust(size: number, detailed = true): THREE.BufferGeometry[] {
  const hair = '#1f1a19';
  const parts = [
    face(detailed ? 84 : 44, detailed ? 78 : 38, { skin: '#6a5146', hair }), headband(detailed ? 72 : 30),
    longHair(detailed ? 44 : 18, detailed ? 15 : 6, hair), shoulders(detailed), ...necklace(detailed),
  ];
  for (const side of [1, -1] as const) {
    parts.push(...eye(side, detailed));
    parts.push(earDisc(0.172, side, detailed).rotateY(side * 0.42).translate(0.12, 0.125, side * 0.455));
    // Stretched ear lobe above the ornament.
    parts.push(tube([[0.05, 0.56, side * 0.31, 0.012], [0.045, 0.5, side * 0.335, 0.045], [0.05, 0.4, side * 0.335, 0.036], [0.06, 0.24, side * 0.335, 0.03]], '#523a31', detailed ? 8 : 5, 0.9));
  }
  if (detailed) parts.push(...knot());
  return parts.map((part) => part.scale(size, size, size).translate(0, 0.62 * size, 0));
}

export interface Pose {
  /** Elbow and hand of the right (+z) and left (-z) arm, in body heights. */
  right: [elbow: Triple, hand: Triple];
  left: [elbow: Triple, hand: Triple];
  spear: [butt: Triple, tip: Triple];
  shield: { at: Triple; turn: number; lean: number; plank: boolean };
  longHair: boolean;
  cloth: string;
  band?: string;
}

/** Bare torso with chest, ribs, belly and spine carved in. */
function torso(columns: number, rows: number, skin: string): THREE.BufferGeometry {
  const depth: Table = [[0.44, 0.06], [0.52, 0.058], [0.58, 0.052], [0.65, 0.058], [0.71, 0.066], [0.76, 0.068], [0.795, 0.055], [0.82, 0.036], [0.88, 0.03]];
  const width: Table = [[0.44, 0.086], [0.52, 0.08], [0.58, 0.073], [0.65, 0.085], [0.71, 0.102], [0.76, 0.118], [0.79, 0.112], [0.815, 0.068], [0.84, 0.034], [0.88, 0.031]];
  const [flesh, dark] = [new THREE.Color(skin), new THREE.Color('#24140f')];
  return grid(columns, rows, (i, j) => {
    const lon = (i / columns) * 360 - 180;
    const y = 0.46 + (j / rows) * 0.42;
    const side = Math.abs(lon);
    const hollow = 0.9 * hill(y - 0.708, 0.011) * hill(side - 32, 26) + 0.7 * hill(side, 7) * smooth(0.79, 0.74, y) * smooth(0.5, 0.54, y)
      + 0.5 * Math.max(...[0.585, 0.625, 0.665].map((at) => hill(y - at, 0.008))) * smooth(34, 20, side) + 0.8 * hill(180 - side, 10) * smooth(0.8, 0.76, y)
      + 0.4 * hill(Math.sin(y * 150), 0.4) * hill(side - 62, 16) * hill(y - 0.67, 0.04) + 0.6 * hill(y - 0.8, 0.007) * hill(side - 40, 30);
    const out = 0.013 * hill(side - 30, 22) * hill(y - 0.742, 0.026) + 0.01 * hill(side - 145, 18) * hill(y - 0.74, 0.04) + 0.004 * hill(side - 16, 9) * hill(y - 0.62, 0.07) - 0.007 * hollow;
    const [cos, sin] = [Math.cos(lon * RAD), Math.sin(lon * RAD)];
    const r = 1 / Math.hypot(cos / soft(depth, y, 0.012), sin / soft(width, y, 0.012)) + out;
    return { p: [cos * r, y, sin * r], color: flesh!.clone().multiplyScalar(0.8 + 0.35 * cloudy(cos * 2, y * 7, sin * 2)).lerp(dark!, Math.min(0.8, hollow * 0.8)) };
  });
}

/** An Aeta warrior in a wrapped cloth with a spear and a tall shield, standing on y = 0 and looking along +x. */
export function warrior(height: number, pose: Pose, detailed = true): THREE.BufferGeometry[] {
  const [skin, sides] = ['#6f4a3d', detailed ? 9 : 5];
  const parts = [torso(detailed ? 20 : 9, detailed ? 20 : 8, skin)];
  const size = 0.142;
  const head = [face(detailed ? 26 : 14, detailed ? 22 : 12, { skin, hair: '#201a19', band: pose.band })];
  if (detailed) head.push(...eye(1, false), ...eye(-1, false));
  if (pose.longHair) head.push(longHair(detailed ? 12 : 6, detailed ? 6 : 3, '#201a19'));
  for (const part of head) parts.push(part.scale(size, size, size).rotateZ(0.02).translate(0.012, 0.862, 0));
  // One leg carries the weight, the other steps forward.
  for (const [s, step] of [[1, 0.055], [-1, -0.03]] as const) {
    const z = s * 0.052;
    const [knee, ankle] = [step * 1.1 + 0.02, step - 0.012];
    parts.push(tube([
      [ankle, 0.025, z * 1.35, 0.021], [ankle, 0.075, z * 1.33, 0.0205], [ankle - 0.004, 0.14, z * 1.3, 0.031], [ankle - 0.004, 0.19, z * 1.28, 0.037], [(ankle + knee) / 2, 0.245, z * 1.25, 0.031],
      [knee, 0.28, z * 1.22, 0.035], [knee - 0.004, 0.32, z * 1.18, 0.037], [knee * 0.6, 0.39, z * 1.1, 0.05], [knee * 0.2, 0.48, z, 0.05],
    ], skin, sides));
    parts.push(tube([[ankle - 0.032, 0.018, z * 1.3, 0.008], [ankle - 0.02, 0.02, z * 1.32, 0.021], [ankle + 0.03, 0.022, z * 1.45, 0.024], [ankle + 0.075, 0.013, z * 1.6, 0.027], [ankle + 0.1, 0.01, z * 1.65, 0.006]], skin, sides - 2));
  }
  // Wrapped cloth: pleats gather at one hip, and the hem hangs lower there.
  const [cloth, columns] = [new THREE.Color(pose.cloth), detailed ? 30 : 12];
  parts.push(grid(columns, detailed ? 4 : 2, (i, j) => {
    const angle = (i / columns) * Math.PI * 2;
    const t = j / (detailed ? 4 : 2);
    const pleat = Math.sin(angle * 9 + t * 2.5) * 0.5 + Math.sin(angle * 5 - t * 4) * 0.5;
    const flare = 1 + 0.4 * (1 - t) + 0.09 * pleat * (1 - t * 0.7);
    const y = THREE.MathUtils.lerp(0.335 + 0.035 * Math.cos(angle * 1 + 0.9), 0.545, t);
    return { p: [Math.cos(angle) * 0.08 * flare + 0.012 * (1 - t), y, Math.sin(angle) * 0.102 * flare], color: cloth.clone().multiplyScalar(0.72 + 0.42 * pleat) };
  }));
  if (detailed) parts.push(tube(Array.from({ length: 13 }, (_, i): [...Triple, number] => {
    const angle = (i / 12) * Math.PI * 2;
    return [Math.cos(angle) * 0.079, 0.543 + 0.006 * Math.sin(angle * 3), Math.sin(angle) * 0.1, 0.012];
  }), '#2f2723', 5));
  for (const [s, [elbow, hand]] of [[1, pose.right], [-1, pose.left]] as const) {
    const start: Triple = [0, 0.768, s * 0.118];
    const between = (a: Triple, b: Triple, t: number, r: number): [...Triple, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, r];
    parts.push(tube([
      [0, 0.77, s * 0.065, 0.026], [0, 0.778, s * 0.098, 0.037], between(start, elbow, 0.16, 0.04), between(start, elbow, 0.5, 0.0335), between(start, elbow, 0.85, 0.0265), between(start, elbow, 1, 0.0275),
      between(elbow, hand, 0.22, 0.03), between(elbow, hand, 0.55, 0.0245), between(elbow, hand, 0.84, 0.0175), between(elbow, hand, 0.95, 0.025), between(elbow, hand, 1.08, 0.0245), between(elbow, hand, 1.17, 0.008),
    ], skin, sides));
  }
  const [butt, tip] = pose.spear;
  const along = new THREE.Vector3(...tip).sub(new THREE.Vector3(...butt)).normalize();
  const beyond = (d: number, r: number): [...Triple, number] => [tip[0] + along.x * d, tip[1] + along.y * d, tip[2] + along.z * d, r];
  parts.push(tube([[...butt, 0.0085], [...tip, 0.0075]], '#3b2a22', 5));
  parts.push(tube([beyond(-0.01, 0.009), beyond(0.012, 0.024), beyond(0.09, 0.002)], '#b7b4aa', 4, 0.45));
  const { at, turn, lean, plank } = pose.shield;
  const shape: ReadonlyArray<readonly [y: number, half: number]> = plank
    ? [[-0.25, 0.002], [-0.235, 0.045], [-0.17, 0.058], [0, 0.063], [0.17, 0.058], [0.235, 0.045], [0.25, 0.002]]
    : [[-0.25, 0.004], [-0.238, 0.034], [-0.2, 0.052], [-0.1, 0.046], [0, 0.05], [0.1, 0.056], [0.19, 0.056], [0.238, 0.036], [0.25, 0.004]];
  const [wood, grain] = [new THREE.Color(plank ? '#8a6152' : '#8b6552'), detailed ? 12 : 6];
  parts.push(grid(grain, shape.length - 1, (i, j) => {
    const angle = (i / grain) * Math.PI * 2;
    const [y, half] = shape[j]!;
    // Bulges outwards like a hollowed log.
    return { p: [Math.cos(angle) * half * (plank ? 0.24 : 0.42) - 0.35 * y * y, y, Math.sin(angle) * half], color: wood.clone().multiplyScalar(0.7 + 0.55 * hash(i * 1.3, j * 2.1)) };
  }).rotateZ(lean).rotateY(turn).translate(...at));
  return parts.map((part) => part.scale(height, height, height));
}

/** Loose leaves around a line of points: each is a small folded blade that faces away from the bush. */
export function leaves(blades: ReadonlyArray<{ at: Triple; out: Triple; size: number; color: string }>): THREE.BufferGeometry {
  const [position, normal, colors]: number[][] = [[], [], []];
  const [tangent, up, face3, tint] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Color()];
  blades.forEach(({ at, out, size, color }, i) => {
    face3.set(out[0] + (hash(i, 1) - 0.5) * 1.1, out[1] + 0.25 + (hash(i, 2) - 0.5) * 0.9, out[2] + (hash(i, 3) - 0.5) * 1.1).normalize();
    tangent.set(face3.z, 0, -face3.x).normalize();
    up.copy(face3).cross(tangent);
    // The tip hangs down and to one side.
    const angle = Math.PI + (hash(i, 4) - 0.5) * 2.4;
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    const corner = (along: number, across: number, lift: number) => {
      const [a, b] = [across * c + along * s, along * c - across * s];
      position!.push(at[0] + (tangent.x * a + up.x * b + face3.x * lift) * size, at[1] + (up.y * b + face3.y * lift) * size, at[2] + (tangent.z * a + up.z * b + face3.z * lift) * size);
      normal!.push(face3.x, face3.y, face3.z);
      tint.set(color).multiplyScalar(0.75 + 0.5 * hash(i, 5));
      colors!.push(tint.r, tint.g, tint.b);
    };
    const [foot, right, tip, left] = [[0, 0, 0], [0.45, 0.27, 0.1], [1, 0, -0.12], [0.45, -0.27, 0.1]] as const;
    for (const [along, across, lift] of [foot, right, tip, foot, tip, left]) corner(along, across, lift);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position!, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal!, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors!, 3));
  return geometry;
}

/** Turned ring whose paint is stained: every corner of the profile has its own color, and wear darkens it along the rim. */
export function wornRing(profile: ReadonlyArray<readonly [radius: number, y: number, color: string]>, sides: number, wear: (angle: number, row: number) => number): THREE.BufferGeometry[] {
  const grime = new THREE.Color('#2e2d20');
  return profile.slice(1).map((_, n) => {
    // Each step is its own strip, so the edges between them stay crisp.
    const strip = [profile[n]!, profile[n + 1]!];
    return grid(sides, 1, (i, j) => {
      const angle = (i / sides) * Math.PI * 2;
      const [r, y, color] = strip[j]!;
      return { p: [Math.cos(angle) * r, y, Math.sin(angle) * r], color: new THREE.Color(color).lerp(grime, THREE.MathUtils.clamp(wear(angle, n + j), 0, 0.85)) };
    });
  });
}
