import { circle, FOUNDATION_M, hash, insetRing, rect, type ModelBuilder, type Point, type Surface, type Vec } from './kit';
import { HEIGHTS, OSM, type LandmarkModel } from './model';
import { car, clump, jeepney, lampPost, metalRail, palm, tree } from './props';

const WHITE = '#f3f3ef';
const PALE = '#dfe2e2';
const GREY = '#a9afb2';
const SLATE = '#59626a';
const DARK = '#2c3237';
const BLUE = '#1450b8';
const GLASS = '#2c5166';
const CONCRETE = '#b3b3ac';

/** The street floor ends here and the storeys above lean out over it. */
const UPPER = 6.2;
const FLOORS = [UPPER, 10.7, 15.2, 19.7, 24.2, 28.7] as const;
const TALL = 34;
/** The three open parking decks. */
const DECKS = [10.7, 14.6, 18.5] as const;
const DECK_DEPTH = 4.6;
/** The river walk takes its level from the ground this far inside the wall, plus the paving. */
const INNER = 2.4;
const PAVING = 0.15;

// --- Lines: open runs of wall, walked so that the outside is on the right. They may bend around a corner. ---

const between = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const distance = (a: Point, b: Point): number => Math.hypot(b[0] - a[0], b[1] - a[1]);
const lengthOf = (line: readonly Point[]): number => line.reduce((sum, p, i) => (i ? sum + distance(line[i - 1]!, p) : 0), 0);

/** Replace a corner by a quarter-round of straight pieces, which start and end `cut` metres away from it. */
function rounded(before: Point, corner: Point, after: Point, cut: number, steps: number): Point[] {
  const a = between(corner, before, cut / distance(corner, before));
  const b = between(corner, after, cut / distance(corner, after));
  return Array.from({ length: steps + 1 }, (_, i): Point => {
    const t = i / steps;
    // A conic with this weight is a circle at a right angle.
    const w = Math.SQRT1_2 * 2 * t * (1 - t);
    const [p, q] = [(1 - t) ** 2, t ** 2];
    const sum = p + w + q;
    return [(a[0] * p + corner[0] * w + b[0] * q) / sum, (a[1] * p + corner[1] * w + b[1] * q) / sum];
  });
}

/** The part of a line from s0 to s1 metres along it. */
function part(line: readonly Point[], s0: number, s1: number): Point[] {
  const out: Point[] = [];
  let s = 0;
  for (let i = 1; i < line.length; i += 1) {
    const [a, b] = [line[i - 1]!, line[i]!];
    const length = distance(a, b);
    if (s + length > s0 + 0.01 && s < s1 - 0.01) {
      if (!out.length) out.push(between(a, b, Math.max(0, (s0 - s) / length)));
      out.push(between(a, b, Math.min(1, (s1 - s) / length)));
    }
    s += length;
  }
  return out;
}

/** The same line, d metres further out. */
function shifted(line: readonly Point[], d: number): Point[] {
  return line.map((p, i): Point => {
    const normal = (a?: Point, b?: Point): Point | undefined => (a && b ? [(b[1] - a[1]) / distance(a, b), -(b[0] - a[0]) / distance(a, b)] : undefined);
    const m = normal(line[i - 1], p) ?? normal(p, line[i + 1])!;
    const n = normal(p, line[i + 1]) ?? m;
    const scale = d / (1 + m[0] * n[0] + m[1] * n[1]);
    return [p[0] + (m[0] + n[0]) * scale, p[1] + (m[1] + n[1]) * scale];
  });
}

/** Its corners, with straight runs split into bays. */
function stations(line: readonly Point[], bay: number): Point[] {
  const out: Point[] = [line[0]!];
  for (let i = 1; i < line.length; i += 1) {
    const [a, b] = [line[i - 1]!, line[i]!];
    const count = Math.max(1, Math.round(distance(a, b) / bay));
    for (let n = 1; n <= count; n += 1) out.push(between(a, b, n / count));
  }
  return out;
}

/** Place in front of the wall at s, with the wall's direction in degrees. */
function spot(line: readonly Point[], s: number, out: number): [u: number, v: number, angleDeg: number] {
  const [a, b] = part(line, s - 0.05, s + 0.05) as [Point, Point];
  const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
  return [a[0] + Math.sin(angle) * out, a[1] - Math.cos(angle) * out, (angle * 180) / Math.PI];
}

/** Draw in a frame that stands on the wall at s: u runs along the wall and -v points away from it. */
function onWall(m: ModelBuilder, line: readonly Point[], s: number, out: number, y: number, draw: () => void): void {
  const [u, v, angle] = spot(line, s, out);
  m.within(u, v, y, angle, draw);
}

// --- Parts of a facade ---

/** Long box that follows a line, from `back` to `out` metres in front of it. */
function strip(m: ModelBuilder, line: readonly Point[], y0: number, y1: number, out: number, color: string, surface: Surface = 'panel', back = 0): void {
  const [near, far] = [shifted(line, back), shifted(line, out)];
  for (let i = 1; i < line.length; i += 1) {
    const [a, b, c, d] = [near[i - 1]!, near[i]!, far[i]!, far[i - 1]!];
    m.quad(surface, color, [...d, y0], [...c, y0], [...c, y1], [...d, y1]);
    m.quad(surface, color, [...d, y1], [...c, y1], [...b, y1], [...a, y1]);
    m.quad(surface, color, [...a, y0], [...b, y0], [...c, y0], [...d, y0]);
    if (back < 0) m.quad(surface, color, [...b, y0], [...a, y0], [...a, y1], [...b, y1]);
  }
  const last = line.length - 1;
  m.quad(surface, color, [...near[0]!, y0], [...far[0]!, y0], [...far[0]!, y1], [...near[0]!, y1]);
  m.quad(surface, color, [...far[last]!, y0], [...near[last]!, y0], [...near[last]!, y1], [...far[last]!, y1]);
}

/** Upright blades along a line. */
function fins(m: ModelBuilder, line: readonly Point[], step: number, y0: number, y1: number, depth: number, color: string | ((i: number) => string), thick = 0.14): void {
  const length = lengthOf(line);
  const count = Math.max(1, Math.round(length / (m.detailed ? step : step * 3)));
  for (let i = 0; i <= count; i += 1) {
    const s = Math.min(length - thick, Math.max(thick, (i * length) / count));
    strip(m, part(line, s - thick / 2, s + thick / 2), y0, y1, depth, typeof color === 'string' ? color : color(i));
  }
}

/** Glass from floor to floor, with a ledge at each floor and thin mullions. */
function glazing(m: ModelBuilder, line: readonly Point[], levels: readonly number[], bay: number, ledge = PALE, mullion = 0.4): void {
  const points = stations(line, m.detailed ? bay : bay * 2);
  const face = shifted(points, 0.1);
  for (let k = 1; k < levels.length; k += 1) {
    const [low, high] = [levels[k - 1]!, levels[k]!];
    for (let i = 1; i < face.length; i += 1) {
      const [a, b] = [face[i - 1]!, face[i]!];
      m.glass(hash(i * 1.7 + a[0], k * 2.9) > 0.16 ? 'litGlass' : 'glass', GLASS, [...a, low], [...b, low], [...b, high], [...a, high]);
    }
    if (k > 1) strip(m, line, low - 0.28, low + 0.28, 0.32, ledge);
  }
  if (!m.detailed || !mullion) return;
  for (let s = 0, i = 0; i < points.length; i += 1) {
    if (i) s += distance(points[i - 1]!, points[i]!);
    const middle = Math.min(lengthOf(line) - 0.05, Math.max(0.05, s));
    strip(m, part(line, middle - 0.05, middle + 0.05), levels[0]!, levels[levels.length - 1]!, mullion, ledge);
  }
}

/** Cladding: panels of a few colors at slightly different depths, with a dark gap around each. */
function cladding(m: ModelBuilder, line: readonly Point[], y0: number, y1: number, width: number, height: number, colors: readonly string[], depth = 0.35): void {
  const points = stations(line, m.detailed ? width : width * 2);
  const rows = Math.max(1, Math.round((y1 - y0) / (m.detailed ? height : height * 2)));
  for (let i = 1; i < points.length; i += 1) {
    for (let k = 0; k < rows; k += 1) {
      const roll = hash(points[i]![0] + k * 5.1, points[i]![1] - k * 2.3);
      if (!m.detailed && roll < 0.6) continue; // The wall itself shows instead.
      const [a, b] = [points[i - 1]!, points[i]!];
      const gap = 0.07 / distance(a, b);
      const [low, high] = [y0 + ((y1 - y0) * k) / rows + 0.07, y0 + ((y1 - y0) * (k + 1)) / rows - 0.07];
      strip(m, [between(a, b, gap), between(a, b, 1 - gap)], low, high, 0.12 + depth * roll, colors[Math.floor(roll * 97) % colors.length]!);
    }
  }
}

/** Upper storeys over a ring, with a parapet and a coping around the flat roof. */
function mass(m: ModelBuilder, ring: readonly Point[], y0: number, top: number, wall: string, roof = '#b9bab5', parapet = 1.1): void {
  const inner = insetRing(ring, 0.45);
  const back = [...inner].reverse();
  m.loft('panel', wall, ring, y0, ring, top);
  m.cap('deck', roof, inner, top - parapet);
  m.loft('wall', PALE, back, top - parapet, back, top);
  ring.forEach((a, i) => {
    const next = (i + 1) % ring.length;
    m.quad('panel', PALE, [...a, top], [...ring[next]!, top], [...inner[next]!, top], [...inner[i]!, top]);
  });
  m.band(ring, top - 0.45, top, SLATE, 0.22);
}

/** Flat shape on an advertisement, in shares of its width and height. */
type Shape = [color: string, outline: Point[]];
const dot = (x: number, y: number, r: number, ratio: number): Point[] => circle(r, 22).map(([a, b]): Point => [x + a / ratio, y + b]);
/** Invented posters: only colored shapes, no words or brands. */
const POSTERS: ReadonlyArray<(ratio: number) => Shape[]> = [
  (r) => [ // A sun over hills
    ['#e8702a', [[0, 0], [1, 0], [1, 1], [0, 1]]],
    ['#f4a63a', [[0, 0.55], [1, 0.38], [1, 1], [0, 1]]],
    ['#ffe08a', dot(0.66, 0.6, 0.24, r)],
    ['#b8264e', [[0, 0], [0.7, 0], [0.38, 0.5], [0, 0.3]]],
    ['#5b1a57', [[0.34, 0], [1, 0], [1, 0.4], [0.76, 0.3]]],
  ],
  (r) => [ // Two drops on aqua
    ['#0d8f9c', [[0, 0], [1, 0], [1, 1], [0, 1]]],
    ['#17b3b1', [[0, 0], [0.62, 0], [0.34, 1], [0, 1]]],
    ['#f2f7f4', dot(0.36, 0.45, 0.31, r)],
    ['#ee4f66', dot(0.36, 0.45, 0.2, r)],
    ['#ffd23f', [[0.64, 0.62], [0.94, 0.62], [0.94, 0.74], [0.64, 0.74]]],
    ['#f2f7f4', [[0.64, 0.44], [0.86, 0.44], [0.86, 0.52], [0.64, 0.52]]],
  ],
  (r) => [ // Slanted ribbons on navy
    ['#1a2f6e', [[0, 0], [1, 0], [1, 1], [0, 1]]],
    ['#d8327c', [[0.1, 0], [0.34, 0], [0.62, 1], [0.38, 1]]],
    ['#f6c12f', [[0.4, 0], [0.5, 0], [0.78, 1], [0.68, 1]]],
    ['#45c4e8', [[0.56, 0], [0.8, 0], [1, 0.71], [1, 1], [0.84, 1]]],
    ['#f6f3ea', dot(0.2, 0.72, 0.13, r)],
  ],
  (r) => [ // Leaves on white
    ['#eef0e2', [[0, 0], [1, 0], [1, 1], [0, 1]]],
    ['#3f9b4b', [[0, 0], [0.5, 0], [0.26, 0.6], [0, 0.82]]],
    ['#8cc63e', [[0.3, 0], [0.92, 0], [0.62, 0.74]]],
    ['#e6452f', dot(0.76, 0.68, 0.19, r)],
    ['#f7b52c', dot(0.62, 0.45, 0.12, r)],
  ],
];

/** Framed advertisement whose middle stands at the origin of the current frame, facing -v. Lamps on arms light it. */
function poster(m: ModelBuilder, width: number, height: number, depth: number, kind: number): void {
  const half = width / 2;
  m.block(rect(-half - 0.3, half + 0.3, -depth, 0), -0.3, height + 0.3, DARK, DARK, 'paint');
  POSTERS[kind]!(width / height).forEach(([color, outline], layer) => {
    const at = ([x, y]: Point): Vec => [x * width - half, -depth - 0.06 - layer * 0.03, y * height];
    for (let i = 1; i < outline.length - 1; i += 1) m.tri('lamp', color, at(outline[0]!), at(outline[i]!), at(outline[i + 1]!));
  });
  if (!m.detailed) return;
  const count = Math.max(2, Math.round(width / 3.2));
  for (let i = 0; i < count; i += 1) {
    const u = -half + ((i + 0.5) * width) / count;
    m.bar('paint', DARK, [u, -depth, height + 0.35], [u, -depth - 1.1, height + 0.65], 0.045, 0.045, 4);
    m.box(u, -depth - 1.2, height + 0.5, 0.5, 0.32, 0.18, DARK, 'paint');
  }
}

/** The two big letters, 10 units high, as solid shapes. */
const LETTER_S: Point[] = [[0, 0], [7.2, 0], [8, 0.8], [8, 5.45], [7.2, 6.25], [2.6, 6.25], [2.6, 7.4], [8, 7.4], [8, 10], [0.8, 10], [0, 9.2], [0, 4.55], [0.8, 3.75], [5.4, 3.75], [5.4, 2.6], [0, 2.6]];
const LETTER_M: Point[] = [[9.4, 0], [12, 0], [12, 5.6], [13.7, 2.2], [15.1, 2.2], [16.8, 5.6], [16.8, 0], [19.4, 0], [19.4, 10], [16.7, 10], [14.4, 5.4], [12.1, 10], [9.4, 10]];

/** Solid blue letters, `height` metres tall and centred on the current frame, that stand `depth` out from it. */
function bigLetters(m: ModelBuilder, height: number, depth: number): void {
  const scale = height / 10;
  for (const letter of [LETTER_S, LETTER_M]) m.extrude('lamp', BLUE, letter.map(([x, y]): Point => [(x - 9.7) * scale, y * scale]), -depth, -0.05);
}

/** Sign box for a corner: white, with a blue edge. */
function signBox(m: ModelBuilder, width: number, height: number, depth: number): void {
  const half = width / 2;
  m.block(rect(-half, half, 0, depth), 0, height, BLUE, BLUE, 'paint');
  m.block(rect(-half + 0.35, half - 0.35, -0.12, 0), 0.35, height - 0.35, '#fbfbf8', '#fbfbf8', 'panel');
  m.within(0, -0.12, height * 0.2, 0, () => bigLetters(m, height * 0.6, 0.45));
  for (const u of [-0.8, 0.8]) m.light(u * half, -4, height * 0.5, 12, 0.8);
}

/** Lamp letters with thicker strokes than the kit's, by drawing them three times, slightly shifted. */
function boldSign(m: ModelBuilder, text: string, u: number, y: number, height: number, color: string): void {
  const shift = height * 0.028;
  if (!m.detailed) m.sign(text, u, 0, y, height, [0, -1], color, 'lamp');
  else for (const [du, dy] of [[-shift, 0], [shift, 0], [0, shift]] as const) m.sign(text, u + du, 0, y + dy, height, [0, -1], color, 'lamp');
}

// --- Street floor ---

const SHOP_COLORS = ['#c9372c', '#e8a21c', '#1c7f6b', '#28507f', '#7c3f8c', '#e2662b', '#2f8f3e', '#b8285f'];

/** Shop fronts: glass, a colored fascia with its lamp, and stone piers. */
function shops(m: ModelBuilder, line: readonly Point[], bay = 6): void {
  const points = stations(line, m.detailed ? bay : bay * 2);
  for (let i = 1; i < points.length; i += 1) {
    const [a, b] = [points[i - 1]!, points[i]!];
    const run = [a, b];
    const length = distance(a, b);
    const ground = Math.max(m.ground(...a), m.ground(...b));
    const color = SHOP_COLORS[Math.floor(hash(a[0], b[1]) * SHOP_COLORS.length)]!;
    // Around a corner the pieces are short: glass only, without piers and doors.
    const pier = length > 4 ? 0.5 : 0;
    const window = part(run, pier, length);
    if (pier) strip(m, part(run, 0, pier), Math.min(m.ground(...a), m.ground(...b)) - 0.6, UPPER, 0.4, SLATE, 'granite');
    strip(m, window, ground - 0.6, ground + 0.45, 0.16, DARK, 'granite');
    const [p, q] = shifted(window, 0.1) as [Point, Point];
    m.glass('litGlass', '#4a5a5f', [...p, ground + 0.45], [...q, ground + 0.45], [...q, 5.1], [...p, 5.1]);
    strip(m, window, 5.1, 6, 0.3, pier ? color : BLUE, 'paint');
    if (!m.detailed || !pier) continue;
    // The name board is only a bright bar with a round mark.
    const word = 1.1 + hash(i, a[1]) * 1.4;
    strip(m, part(run, length / 2 - word * 0.4, length / 2 + word), 5.35, 5.75, 0.36, '#fff7e6', 'lamp');
    onWall(m, run, length / 2 - word * 0.4 - 0.55, 0.36, 5.55, () => m.disc(0, 0, 0, 0.32, [0, -1], '#ffe9a8', 'lamp', 1, 8));
    // Double door.
    if (i % 2) onWall(m, run, length * 0.55, 0.12, ground, () => {
      m.block(rect(-1.15, 1.15, -0.16, 0), 0.02, 2.75, PALE, PALE, 'paint');
      for (const u of [-0.52, 0.52]) m.pane(u, -0.06, 0.12, 0.92, 2.45, [0, -1], false, 'litGlass', '#6c7a7c');
    });
  }
}

/** Deep canopy over the pavement, hung from the wall on rods, with lamps in its underside. */
function streetCanopy(m: ModelBuilder, line: readonly Point[], depth: number): void {
  strip(m, line, UPPER, UPPER + 0.55, depth, WHITE);
  strip(m, shifted(line, depth), UPPER + 0.14, UPPER + 0.36, 0.08, '#4c93f0', 'lamp');
  const length = lengthOf(line);
  const count = Math.max(1, Math.round(length / 8));
  for (let i = 0; i < count; i += 1) {
    const s = ((i + 0.5) * length) / count;
    onWall(m, line, s, 0, 0, () => {
      m.light(0, -depth * 0.5, 4.6, 9, 0.9);
      if (!m.detailed) return;
      m.bar('paint', SLATE, [0, -depth + 0.4, UPPER + 0.5], [0, 0, UPPER + 3], 0.06, 0.06, 6);
      for (const u of [-2, 2]) for (const v of [-depth * 0.65, 0.9]) m.quad('lamp', '#fff0cf', [u - 0.35, v + 0.14, UPPER - 0.03], [u + 0.35, v + 0.14, UPPER - 0.03], [u + 0.35, v - 0.14, UPPER - 0.03], [u - 0.35, v - 0.14, UPPER - 0.03]);
    });
  }
}

/** Dark drive-in opening with a concrete frame, a striped height bar and a blue parking sign. */
function portal(m: ModelBuilder, line: readonly Point[], s: number, width: number): void {
  onWall(m, line, s, 0, 0, () => {
    const floor = m.ground(0, 0);
    m.pane(0, 1.9, floor, width, 4.6 - floor, [0, -1], false, 'paint', '#121416');
    for (const side of [-1, 1]) m.box(side * (width / 2 + 0.35), 0.8, floor - 0.6, 0.7, 2.6, UPPER - floor + 0.6, CONCRETE, 'concrete');
    m.box(0, 0.8, 4.4, width, 2.4, UPPER - 4.4, BLUE, 'paint');
    for (let i = 0; i < 8; i += 1) m.box(-width / 2 + ((i + 0.5) * width) / 8, -0.5, 3.95, width / 8, 0.14, 0.22, i % 2 ? '#1e2022' : '#f0c020', 'paint');
    m.sign('P', -width / 2 + 0.9, -0.4, 5.1, 0.9, [0, -1], '#ffffff', 'lamp');
    m.pane(0.5, -0.4, 5.05, 1.9, 0.5, [0, -1], false, 'lamp', '#ffe9a8');
    m.light(0, -1.2, 3.6, 8, 0.9);
  });
}

function entrance(m: ModelBuilder, line: readonly Point[]): void {
  const half = lengthOf(line) / 2;
  const floor = Math.max(...line.map((p) => m.ground(...p)));
  glazing(m, line, [floor + 0.1, 3.4, UPPER, 9.2], 2, PALE, 0.25);
  onWall(m, line, half, 0, 0, () => {
    const low = Math.min(m.ground(-half, -4), m.ground(half, -4)) - 0.8;
    for (const side of [-1, 1]) {
      m.box(side * (half - 0.45), -2, low, 0.9, 4, 8.9 - low, WHITE, 'panel');
      m.box(side * (half - 1.02), -4.02, low, 0.12, 0.14, 8.9 - low, '#4c93f0', 'lamp');
    }
    m.box(0, -2.1, 8.9, half * 2, 4.2, 1.8, WHITE, 'panel');
    m.box(0, -4.26, 8.95, half * 2, 0.12, 0.16, '#4c93f0', 'lamp');
    m.sign('SM CITY OLONGAPO', 0, -4.22, 9.45, 0.72, [0, -1], BLUE, 'lamp');
    for (const u of [-4, 0, 4]) {
      m.light(u, -2, 6.5, 10, 0.9);
      m.quad('lamp', '#fff0cf', [u - 1, -1.8, 8.86], [u + 1, -1.8, 8.86], [u + 1, -2.3, 8.86], [u - 1, -2.3, 8.86]);
    }
    // Row of doors under a thin glass shelf.
    m.box(0, -0.9, 2.95, half * 1.5, 1.8, 0.16, SLATE, 'paint');
    for (let i = -2; i <= 2; i += 1) {
      m.block(rect(i * 2 - 0.92, i * 2 + 0.92, -0.45, 0), floor, 2.8, DARK, DARK, 'paint');
      m.pane(i * 2, -0.4, floor + 0.12, 1.6, 2.45 - floor, [0, -1], false, 'litGlass', '#6c7a7c');
    }
    for (let i = 0; i < 3; i += 1) m.drape('granite', i % 2 ? '#8b8f90' : '#c9c8c2', rect(-half + 1 + i, half - 1 - i, -4.3 + i * 0.5, -0.5), 0.17 + i * 0.03, 7);
  });
}

// --- Open parking decks ---

function parkingDecks(m: ModelBuilder, line: readonly Point[], frontEnd: number): void {
  const inner = shifted(line, -DECK_DEPTH);
  const floor = [...line, ...[...inner].reverse()];
  const length = lengthOf(line);
  DECKS.forEach((y, k) => {
    // Only the front part has a roof over the third deck.
    const covered = k < 2 ? length : frontEnd;
    const ceiling = k < 2 ? DECKS[k + 1]! - 0.5 : 20.9;
    if (k < 2) m.cap('deck', '#8d8f8d', floor, y + 0.02);
    if (k) m.cap('concrete', '#cfcfc8', floor, y - 0.5, false);
    const wall = part(inner, 0, k < 2 ? lengthOf(inner) : frontEnd - 7.3);
    for (let i = 1; i < wall.length; i += 1) m.quad('concrete', '#8e9190', [...wall[i - 1]!, y], [...wall[i]!, y], [...wall[i]!, ceiling], [...wall[i - 1]!, ceiling]);
    // White breast wall that sweeps around the corner, over a thin shadow line.
    strip(m, line, y - 0.62, y + 1.05, 0.34, WHITE, 'panel', -0.2);
    strip(m, line, y - 0.86, y - 0.66, 0.12, BLUE, 'paint');
    const bays = Math.floor(covered / 8);
    for (let i = 0; i < bays; i += 1) {
      onWall(m, line, ((i + 0.5) * covered) / bays, 0, y, () => {
        if (!m.detailed && i % 2) return;
        m.box(-3.6, 0.9, 0, 0.6, 0.6, ceiling - y, CONCRETE, 'concrete');
        m.quad('lamp', '#eef4ff', [-1.3, 3.1, ceiling - y - 0.05], [1.3, 3.1, ceiling - y - 0.05], [1.3, 2.7, ceiling - y - 0.05], [-1.3, 2.7, ceiling - y - 0.05]);
        m.light(0, 2.4, ceiling - y - 0.5, 8, 0.75);
      });
    }
    for (let s = 2.6; s < covered - 2; s += m.detailed ? 2.9 : 8.7) {
      if (hash(s, y) > (m.detailed ? 0.33 : 0.2)) continue;
      const [u, v, angle] = spot(line, s, -2.75);
      car(m, u, v, angle + 270, y + 0.05);
    }
  });
}

// --- Footbridge ---

/** Covered bridge that leaves the wall over the canopy. Its mapped continuation is cut off at a stair tower. */
function footbridge(m: ModelBuilder): void {
  const [floor, end, half] = [7.35, -6.6, 2.1];
  m.block(rect(-half, half, end, 0), floor - 0.4, floor, PALE, '#8f938f', 'panel');
  for (const s of [-1, 1]) {
    m.block(rect(s * half - 0.12, s * half + 0.12, end, 0), floor - 0.62, floor + 0.3, WHITE, WHITE, 'panel');
    m.block(rect(s * (half + 0.13) - 0.03, s * (half + 0.13) + 0.03, end, 0), floor - 0.2, floor - 0.02, '#4c93f0', '#4c93f0', 'lamp');
    const bays = 3;
    for (let i = 0; i <= bays; i += 1) {
      const v = (end * i) / bays;
      m.box(s * half, Math.max(end + 0.08, v - 0.08), floor, 0.16, 0.16, 3.25, SLATE, 'paint');
      if (i === bays || (i === bays - 1 && s > 0)) continue; // The stair leaves on this side.
      const [a, b] = [v - 0.1, (end * (i + 1)) / bays + 0.1];
      const u = s * (half + 0.02);
      const [p, q] = s > 0 ? [b, a] : [a, b];
      m.glass('litGlass', '#5f8796', [u, p, floor + 0.35], [u, q, floor + 0.35], [u, q, floor + 2.7], [u, p, floor + 2.7]);
    }
  }
  // Curved roof with a blue edge.
  const arch = (r: number, y: number): Point[] => Array.from({ length: 9 }, (_, i): Point => [-(half + r) + ((half + r) * 2 * i) / 8, y + 0.75 * (1 - ((i - 4) / 4) ** 2)]);
  m.extrude('panel', WHITE, [...arch(0.5, floor + 3.2), ...arch(0.5, floor + 3.42).reverse()], end - 0.5, 0);
  for (const s of [-1, 1]) m.box(s * (half + 0.52), end / 2 - 0.25, floor + 3.05, 0.1, -end + 0.5, 0.42, BLUE, 'paint');
  m.box(0, end / 2, floor + 3.02, 0.3, 1.8, 0.1, '#fff0cf', 'lamp');
  m.light(0, end / 2, floor + 2.6, 8, 0.8);
  // End wall with a round window, piers, and a stair down onto the river walk.
  const paving = (u: number) => m.ground(u, INNER) + PAVING;
  m.block(rect(-half - 0.2, half + 0.2, end - 0.25, end), floor - 0.62, floor + 3.3, WHITE, WHITE, 'panel');
  m.pane(0, end - 0.25, floor + 0.6, 2.8, 2, [0, -1]);
  const pier = end + 1.2;
  for (const u of [-1.3, 1.3]) m.bar('concrete', CONCRETE, [u, pier, paving(u) - 0.3], [u, pier, floor - 0.4], 0.34, 0.34, m.detailed ? 12 : 6);
  m.box(0, pier, floor - 0.95, 3.8, 0.9, 0.55, CONCRETE, 'concrete');
  const [run, count] = [12.5, m.detailed ? 22 : 6];
  const foot = paving(half + run);
  const profile: Point[] = [[half, floor]];
  for (let i = 1; i <= count; i += 1) {
    const [u, y] = [half + (run * i) / count, floor - ((floor - foot) * i) / count];
    profile.push([u, profile[profile.length - 1]![1]], [u, y]);
  }
  profile.push([half + run, foot - 0.7], [half + run - 1.2, foot - 0.7], [half, floor - 0.62]);
  m.extrude('concrete', CONCRETE, profile.reverse(), end + 0.1, end + 2.3);
  for (const v of [end + 0.1, end + 2.3]) {
    const at = (t: number, up: number): Vec => [half + run * t, v, floor + (foot - floor) * t + up];
    for (const up of m.detailed ? [0.55, 1.05] : [1.05]) m.bar('panel', PALE, at(0, up), at(1, up), 0.05, 0.05, 5);
    for (let i = 0; i <= (m.detailed ? 8 : 3); i += 1) m.bar('panel', PALE, at(i / (m.detailed ? 8 : 3), -0.1), at(i / (m.detailed ? 8 : 3), 1.05), 0.04, 0.04, 4);
  }
}

// --- Roofs ---

function chiller(m: ModelBuilder, u: number, v: number, y: number, angle = 0): void {
  m.within(u, v, y, angle, () => {
    m.box(0, 0, 0, 6, 2, 0.35, SLATE, 'paint');
    m.box(0, 0, 0.35, 6.4, 2.3, 1.9, '#cdd1d0', 'panel');
    if (!m.detailed) {
      for (const n of [-1, 0, 1]) m.cap('paint', '#1f2326', circle(0.8, 5, n * 2.05, 0), 2.35);
      return;
    }
    for (const s of [-1, 1]) m.pane(0, s * 1.15, 0.6, 5.8, 1.1, [0, s], false, 'sheet', '#7f8788');
    for (const n of [-1, 0, 1]) {
      m.turned('paint', SLATE, [[0.86, 2.25], [0.8, 2.52]], 9, n * 2.05, 0);
      m.cap('paint', '#1f2326', circle(0.8, 9, n * 2.05, 0), 2.5);
    }
  });
}

function coolingTower(m: ModelBuilder, u: number, v: number, y: number): void {
  const sides = m.detailed ? 14 : 6;
  m.box(u, v, y, 3.6, 3.6, 2.4, '#c4cbca', 'sheet');
  m.box(u, v, y + 2.4, 3.8, 3.8, 0.18, WHITE, 'panel');
  m.turned('panel', PALE, [[1.6, y + 2.58], [1.35, y + 3.1], [1.5, y + 3.7], [1.35, y + 3.7]], sides, u, v);
  m.cap('paint', '#1f2326', circle(1.38, sides, u, v), y + 3.45);
}

function waterTank(m: ModelBuilder, u: number, v: number, y: number): void {
  m.block(circle(1.5, 8, u, v), y, y + 0.5, CONCRETE, CONCRETE, 'concrete');
  m.turned('panel', '#c9d2d6', [[1.55, y + 0.5], [1.55, y + 3.3], [0.4, y + 3.85]], 16, u, v);
  m.cap('panel', '#c9d2d6', circle(0.4, 8, u, v), y + 3.85);
  if (m.detailed) for (const h of [1.3, 2.4]) m.turned('paint', SLATE, [[1.56, y + h], [1.6, y + h], [1.6, y + h + 0.1], [1.56, y + h + 0.1]], 11, u, v);
}

/** Air duct along a line on short legs. */
function duct(m: ModelBuilder, line: readonly Point[], y: number, size = 0.9): void {
  strip(m, line, y + 0.45, y + 0.45 + size, size / 2, '#bcc3c5', 'panel', -size / 2);
  if (!m.detailed) return;
  const count = Math.floor(lengthOf(line) / 3);
  for (let i = 0; i < count; i += 1) strip(m, part(line, 1.4 + i * 3, 1.6 + i * 3), y, y + 0.55 + size, size / 2 + 0.07, SLATE, 'paint', -size / 2 - 0.07);
}

function helipad(m: ModelBuilder, u: number, v: number, roof: number): void {
  const [radius, y] = [9.6, 26.1];
  const pad = (r: number, sides: number) => circle(r, sides, u, v, Math.PI / 8);
  const sides = m.detailed ? 40 : 20;
  for (const p of circle(6.8, 8, u, v, Math.PI / 8)) m.bar('paint', SLATE, [...p, roof], [...p, y - 0.4], 0.22, 0.22, m.detailed ? 8 : 4);
  m.block(pad(radius, 8), y - 0.5, y, '#c7cac8', '#565d60', 'panel');
  const ring = (outer: number, inner: number, lift: number, color: string) => {
    const [a, b] = [pad(outer, sides), pad(inner, sides)];
    a.forEach((p, i) => m.quad('paint', color, [...p, y + lift], [...a[(i + 1) % sides]!, y + lift], [...b[(i + 1) % sides]!, y + lift], [...b[i]!, y + lift]));
  };
  ring(8.4, 8, 0.06, '#f7f7f3');
  ring(6, 5.2, 0.06, '#f2c11d');
  for (const [du, dv, a, b] of [[-1.5, 0, 0.8, 5.6], [1.5, 0, 0.8, 5.6], [0, 0, 2.4, 0.8]] as const) m.cap('paint', '#f7f7f3', rect(u + du - a / 2, u + du + a / 2, v + dv - b / 2, v + dv + b / 2), y + 0.08);
  // Safety net that leans out all around, and the edge lights.
  const [low, high] = [pad(radius, 8), pad(radius + 1.7, 8)];
  low.forEach((p, i) => {
    const [q, r, s] = [low[(i + 1) % 8]!, high[(i + 1) % 8]!, high[i]!];
    const steps = m.detailed ? 9 : 2;
    m.bar('paint', '#e9ebe9', [...s, y + 0.25], [...r, y + 0.25], 0.06, 0.06, 4);
    for (let n = 0; n < steps; n += 1) m.bar('paint', '#9aa3a5', [...between(p, q, n / steps), y - 0.2], [...between(s, r, n / steps), y + 0.25], 0.035, 0.035, 3);
    if (m.detailed) for (const t of [0.33, 0.67]) m.bar('paint', '#9aa3a5', [...between(p, s, t), y - 0.2 + 0.45 * t], [...between(q, r, t), y - 0.2 + 0.45 * t], 0.025, 0.025, 3);
    for (const t of [0, 0.5]) {
      const [a, b] = between(p, q, t);
      m.box(u + (a - u) * 0.96, v + (b - v) * 0.96, y, 0.26, 0.26, 0.2, i % 2 ? '#7dff9a' : '#ffe45c', 'lamp');
    }
  });
  for (let i = 0; i < 4; i += 1) {
    const [a, b] = circle(7.5, 4, u, v, 0.4)[i]!;
    m.light(a, b, y + 2.5, 8, 0.6);
  }
  // Windsock.
  m.bar('paint', WHITE, [u + 10.6, v - 11, roof], [u + 10.6, v - 11, y + 3.4], 0.07, 0.05, 6);
  m.bar('paint', '#f0691e', [u + 10.6, v - 11, y + 3.2], [u + 12.6, v - 10.4, y + 2.9], 0.34, 0.16, 8);
}

/** Advertisement on a steel frame, standing on a roof. */
function roofBillboard(m: ModelBuilder, u: number, v: number, y: number, width: number): void {
  m.within(u, v, y, 0, () => {
    const count = 4;
    for (let i = 0; i < count; i += 1) {
      const x = -width / 2 + 0.6 + ((width - 1.2) * i) / (count - 1);
      m.bar('paint', SLATE, [x, 0.1, 0], [x, 0.1, 5.4], 0.11, 0.11, 5);
      m.bar('paint', SLATE, [x, 2.6, 0], [x, 0.1, 4.4], 0.08, 0.08, 5);
      if (m.detailed) m.bar('paint', SLATE, [x, 1.5, 0.05], [x, 0.1, 2.2], 0.05, 0.05, 4);
    }
    m.within(0, 0, 1.9, 0, () => poster(m, width, 3.5, 0.4, 2));
  });
}

// --- The mall ---

function streetSide(m: ModelBuilder, line: readonly Point[], walk: number, bay: number, seed: number): void {
  const curb = shifted(line, walk);
  const back = shifted(line, -2.4);
  const outer = shifted(line, walk + bay);
  const tile = m.detailed ? 7 : 12;
  for (let i = 1; i < line.length; i += 1) {
    m.drape('pave', '#b9b3a8', [back[i - 1]!, curb[i - 1]!, curb[i]!, back[i]!], 0.15, tile);
    if (bay) m.drape('asphalt', '#5b5d5f', [curb[i - 1]!, outer[i - 1]!, outer[i]!, curb[i]!], 0.07, tile);
  }
  m.kerb(curb, 0.3, 0.26, '#d8d5cc');
  const length = lengthOf(line);
  const count = Math.round(length / 9);
  for (let i = 0; i < count; i += 1) {
    const s = ((i + 0.5) * length) / count;
    const [u, v] = spot(line, s, walk - 0.95);
    if ((i + seed) % 3 === 0 && (m.detailed || i % 2)) lampPost(m, u, v, 5.4, true);
    else if ((i + seed) % 3 === 1 && (m.detailed || i % 2)) palm(m, u, v, 8.2 + hash(i, seed) * 1.4);
    else if ((i + seed) % 3 === 2) {
      onWall(m, line, s, walk - 0.95, 0, () => {
        const y = m.ground(0, 0);
        m.block(rect(-1.7, 1.7, -0.5, 0.5), y - 0.3, y + 0.6, '#9b9c97', '#5b4a38', 'granite');
        for (const du of m.detailed ? [-1.05, 0, 1.05] : [0]) clump(m, du, 0, y + 0.45, m.detailed ? 0.62 : 1, hash(du, i) > 0.6 ? '#b8406a' : undefined);
      });
    }
  }
}

/** Paved walk on a river wall, level with the ground inside the building. It leaves `clear` free, where the footbridge stands. */
function riverWalk(m: ModelBuilder, line: readonly Point[], width: number, seed: number, clear: readonly [s0: number, s1: number] = [0, 0]): void {
  const walk = stations(line, m.detailed ? 6 : 12);
  const [back, edge] = [shifted(walk, -INNER), shifted(walk, width)];
  const level = back.map((p) => m.ground(...p) + PAVING);
  const at = (p: Point, y: number): Vec => [p[0], p[1], y];
  const foot = (p: Point, y: number): Vec => at(p, Math.min(m.ground(...p), y) - 1);
  for (let i = 1; i < walk.length; i += 1) {
    const [a, b, p, q] = [back[i - 1]!, back[i]!, edge[i - 1]!, edge[i]!];
    const [y, z] = [level[i - 1]!, level[i]!];
    m.quad('pave', '#b9b3a8', at(p, y), at(q, z), at(b, z), at(a, y));
    m.quad('concrete', '#a8a69d', foot(p, y), foot(q, z), at(q, z), at(p, y));
    m.bar('concrete', '#d8d5cc', at(p, y), at(q, z), 0.24, 0.24, 4);
    for (const up of m.detailed ? [0.4, 0.75, 1.1] : [1.1]) m.bar('paint', '#e8e8e4', at(p, y + up), at(q, z + up), 0.035, 0.035, m.detailed ? 5 : 3);
    const posts = m.detailed ? 3 : 1;
    for (let n = 0; n < posts; n += 1) {
      const [u, v] = between(p, q, n / posts);
      const base = y + ((z - y) * n) / posts;
      m.bar('paint', '#e8e8e4', [u, v, base], [u, v, base + 1.14], 0.045, 0.045, m.detailed ? 5 : 3);
    }
  }
  // The two ends of the wall.
  const last = walk.length - 1;
  m.quad('concrete', '#a8a69d', foot(back[0]!, level[0]!), foot(edge[0]!, level[0]!), at(edge[0]!, level[0]!), at(back[0]!, level[0]!));
  m.quad('concrete', '#a8a69d', foot(edge[last]!, level[last]!), foot(back[last]!, level[last]!), at(back[last]!, level[last]!), at(edge[last]!, level[last]!));

  const length = lengthOf(line);
  const count = Math.round(length / 9);
  for (let i = 0; i < count; i += 1) {
    const s = ((i + 0.5) * length) / count;
    if ((s > clear[0] && s < clear[1]) || !(m.detailed || i % 2)) continue;
    onWall(m, line, s, width - 1.2, 0, () => {
      const y = m.ground(0, width - 1.2 + INNER) + PAVING;
      if ((i + seed) % 3 === 0) lampPost(m, 0, 0, 5.4, true, y);
      else if ((i + seed) % 3 === 1) palm(m, 0, 0, 8.2 + hash(i, seed) * 1.4, y);
      else {
        m.block(rect(-1.7, 1.7, -0.5, 0.5), y - 0.3, y + 0.6, '#9b9c97', '#5b4a38', 'granite');
        for (const du of m.detailed ? [-1.05, 0, 1.05] : [0]) clump(m, du, 0, y + 0.45, m.detailed ? 0.62 : 1, hash(du, i) > 0.6 ? '#b8406a' : undefined);
      }
    });
  }
}

export const SM_DOWNTOWN: LandmarkModel = {
  name: 'SM City Olongapo Downtown',
  height: 39,
  source: `Outline, helipad, seven storeys, the drive-in openings on the west and east sides and the covered walkway towards the Freeport: ${OSM}. Heights of its parts: ${HEIGHTS}. Seven storeys, the corner of Magsaysay Drive and Gordon Avenue, and three levels of parking with more than 300 slots: SM Prime news (2012).`,
  guessed: 'The whole look: glass corners, panels, colors, signs, canopy, shops, advertisements (invented shapes), which storeys hold the parking decks, the roof machinery and everything on the pavement. The helipad is drawn at the measured 26 m, not the 40 m in OpenStreetMap. The walkway really goes on to the south, over the river; here it ends in an invented stair on an invented river walk.',
  build: (m, outline) => {
    const [se, e, ne, n, nw, sw] = outline as [Point, Point, Point, Point, Point, Point];
    // The tall block, the parking decks and the rear blocks meet along this line.
    const mid = -7;
    const west = (v: number) => between(nw, sw, (nw[1] - v) / (nw[1] - sw[1]));
    const front = (u: number) => between(sw, se, (u - sw[0]) / (se[0] - sw[0]));
    const north = (u: number) => (u > n[0] ? between(ne, n, (ne[0] - u) / (ne[0] - n[0])) : between(n, nw, (n[0] - u) / (n[0] - nw[0])));
    const eastMid = between(se, e, (mid - se[1]) / (e[1] - se[1]));
    const curve = m.detailed ? 7 : 4;
    const [cornerSW, cornerSE, cornerNW] = [rounded(nw, sw, se, 8.5, curve), rounded(sw, se, e, 6.5, curve), rounded(n, nw, sw, 6, curve)];

    const tall = [west(mid), ...cornerSW, front(14)];
    const link = [front(14), front(30)];
    const decks = [front(30), ...cornerSE, e, ne, north(15)];
    const rear = [north(15), n, north(-12)];
    const slot = [north(-12), north(-27)];
    const side = [north(-27), ...cornerNW, west(mid)];
    const all = [...tall, front(30), ...cornerSE, e, ne, north(15), n, north(-12), north(-27), ...cornerNW];

    // Street floor, set back under the storeys above.
    const foot = insetRing(all, 2.3);
    m.loft('concrete', '#80868a', foot, -FOUNDATION_M, foot, UPPER);
    m.cap('panel', '#d3d6d6', all, UPPER, false);
    const under = (line: readonly Point[]) => shifted(line, -2.3);

    // --- Tall block with the glass corner ---
    mass(m, [...tall, [14, mid]], UPPER, TALL, GREY);
    const westRun = distance(west(mid), cornerSW[0]!);
    const bend = lengthOf(cornerSW);
    const [glass0, glass1] = [westRun - 7.5, westRun + bend + 8.5];
    const tallLength = lengthOf(tall);
    const glassCorner = part(tall, glass0, glass1);
    glazing(m, glassCorner, [...FLOORS, 32.4], 2, WHITE, 0.55);
    for (const s of [glass0, glass1]) strip(m, part(tall, s - 0.5, s + 0.5), UPPER, 33, 1.1, WHITE);
    strip(m, glassCorner, 32.4, 34.7, 0.9, BLUE, 'paint');
    strip(m, part(tall, glass0 - 0.8, glass1 + 0.8), 34.7, 35.2, 2, WHITE, 'panel', -1.2);
    strip(m, shifted(glassCorner, 0.9), 32.55, 32.75, 0.1, '#4c93f0', 'lamp');
    onWall(m, tall, westRun + bend / 2, 2.1, 21.4, () => signBox(m, 12.5, 9, 2.4));

    // Front: a glass storey, then layers of white over grey.
    const plain = part(tall, glass1 + 0.5, tallLength);
    const plainLength = lengthOf(plain);
    glazing(m, plain, [UPPER, 10.6], 2.2, WHITE, 0.3);
    strip(m, plain, 10.6, 11.2, 0.8, WHITE);
    const [slit0, slit1] = [16.6, plainLength - 12.6];
    for (const [a, b] of [[0, slit0], [slit1, plainLength]] as const) cladding(m, part(plain, a, b), 11.4, 23.6, 3.1, 2.4, ['#c3c8ca', '#b4babd', PALE, '#d3d7d7'], 0.3);
    strip(m, part(plain, 0.6, plainLength - 0.4), 24.2, 32.6, 1.5, WHITE);
    for (const y of [24.05, 32.62]) strip(m, shifted(part(plain, 0.6, plainLength - 0.4), 1.42), y, y + 0.14, 0.2, '#4c93f0', 'lamp');
    onWall(m, plain, plainLength / 2, 1.5, 0, () => {
      m.within(-plainLength / 2 + 7.2, 0, 25.5, 0, () => bigLetters(m, 5.6, 0.7));
      boldSign(m, 'CITY OLONGAPO', 6.3, 28.8, 2.25, BLUE);
      boldSign(m, 'DOWNTOWN', 1.9, 25.6, 2.05, BLUE);
      for (let i = -3; i <= 3; i += 1) m.light(i * 6, -4, 24, 13, 0.9);
    });
    onWall(m, plain, 7.8, 0.3, 12.4, () => poster(m, 13, 10.4, 0.8, 0));
    onWall(m, plain, plainLength - 6.2, 0.3, 12.4, () => poster(m, 9.4, 10.4, 0.8, 1));
    // Tall slits of glass between white blades, from the first storey to the letters.
    const slits = part(plain, slit0, slit1);
    glazing(m, slits, [11.6, 15.6, 19.6, 23.6], 2.4, SLATE, 0);
    fins(m, slits, 1.9, 11.2, 24.2, 1.1, WHITE, 0.4);

    // West wall of the tall block.
    const westWall = part(tall, 0, glass0 - 0.5);
    cladding(m, westWall, 6.9, 33.2, 3.4, 2.9, [WHITE, PALE, '#c3c8ca', WHITE], 0.4);
    // The back and the east side show over the lower roofs.
    const [backWall, eastWall]: [Point[], Point[]] = [[[14, mid], west(mid)], [front(14), [14, mid]]];
    cladding(m, backWall, 25.4, 33.2, 5.8, 2.6, [PALE, WHITE, '#c3c8ca'], 0.2);
    cladding(m, eastWall, 29.6, 33.2, 5.4, 1.8, [PALE, WHITE], 0.2);

    // --- Link with the main entrance under coloured blades ---
    mass(m, [...link, [30, mid], [14, mid]], UPPER, 29, '#8d979d');
    glazing(m, link, [10.8, 15.2, 19.7, 24.2, 27.6], 2.7, SLATE, 0);
    fins(m, part(link, 0.8, 15.4), 0.95, 11, 28, 1.3, (i) => ['#f3f3ef', '#8ec3e8', '#3f83cf', BLUE, '#3f83cf', '#8ec3e8'][i % 6]!, 0.2);
    strip(m, link, 27.6, 29.1, 1.6, WHITE);
    entrance(m, part(link, 1, 15));
    for (const s of [2, 8, 14]) onWall(m, link, s, 3, 12, () => m.light(0, 0, 0, 13, 0.7));
    cladding(m, [[30, mid], [14, mid]], 19.8, 28.2, 4, 2.7, [PALE, '#c3c8ca'], 0.2);
    cladding(m, [front(30), [30, mid]], 22.4, 28.2, 5.4, 2.8, [PALE, WHITE], 0.2);

    // --- Parking decks around the south-east corner and the east side ---
    const frontEnd = lengthOf([front(30), ...cornerSE, eastMid]);
    const deckRing: Point[] = [...decks, [15, mid], [30, mid]];
    m.loft('panel', GREY, deckRing, UPPER, deckRing, DECKS[0]);
    parkingDecks(m, decks, frontEnd);
    glazing(m, decks, [UPPER, 9.8], 3.4, WHITE, 0.3);
    m.cap('deck', '#a3a5a1', [eastMid, e, ne, north(15), [15, mid]], DECKS[2] + 0.02);
    m.quad('panel', PALE, [...eastMid, DECKS[2]], [30, mid, DECKS[2]], [30, mid, 21], [...eastMid, 21]);
    const cover: Point[] = [front(30), ...cornerSE, eastMid, [30, mid]];
    m.cap('concrete', '#cfcfc8', cover, 20.9, false);
    mass(m, cover, 20.9, 22.2, WHITE);
    strip(m, part(decks, 0, frontEnd), 20.7, 22.3, 0.5, WHITE);
    strip(m, part(decks, 0, frontEnd), 20.42, 20.62, 0.36, '#4c93f0', 'lamp');
    onWall(m, decks, 7.6, 0.45, 12, () => poster(m, 11.4, 8.2, 0.5, 3));
    // Louvres in front of the decks on the east side.
    const [louvre0, louvre1] = [frontEnd + 4, frontEnd + 34];
    fins(m, part(decks, louvre0, louvre1), 0.8, 10.4, 20.1, 0.95, (i) => (i % 9 === 4 ? BLUE : '#d6dadb'), 0.12);
    for (const y of [10.4, 15.2, 20]) strip(m, part(decks, louvre0, louvre1), y, y + 0.2, 1, SLATE, 'paint', 0.4);
    onWall(m, decks, louvre1 + 11, 0.45, 11.2, () => poster(m, 9, 7.2, 0.5, 1));

    // --- Rear blocks on Gordon Avenue ---
    const step = 26;
    const rearFront: Point[] = [...rear, [-12, step], [15, step]];
    mass(m, rearFront, UPPER, 20.8, GREY);
    mass(m, [[15, step], [-12, step], [-12, mid], [15, mid]], UPPER, 23.6, PALE);
    const rearLength = lengthOf(rear);
    glazing(m, rear, [UPPER, 10.6], 2.6, WHITE, 0.3);
    strip(m, rear, 10.6, 11.1, 0.7, WHITE);
    cladding(m, rear, 11.3, 20.2, 3.3, 2.9, [WHITE, PALE, '#c3c8ca', WHITE], 0.4);
    onWall(m, rear, rearLength / 2 + 1, 0.55, 11.9, () => poster(m, 15, 6.6, 0.6, 2));

    const slotRing: Point[] = [...slot, [-27, mid], [-12, mid]];
    mass(m, slotRing, UPPER, 12.4, WHITE, '#9d8d72');
    glazing(m, slot, [UPPER, 11.4], 2.5, WHITE, 0.4);
    // Roof garden over the slot between the two rear blocks.
    for (const [u, v] of [[-24.6, 30], [-14.6, 24], [-24.6, 12], [-14.6, 6]] as const) {
      m.block(rect(u - 1, u + 1, v - 3, v + 3), 11.3, 12, '#9b9c97', '#5b4a38', 'granite');
      if (v > 20) palm(m, u, v, 5.4, 11.9);
      for (const dv of v > 20 ? [-2, 2] : [-1.8, 0, 1.8]) clump(m, u, v + dv, 11.8, 0.8);
      m.light(-19.5, v, 14, 9, 0.7);
    }
    for (const v of [32, 25, 18, 11]) {
      m.bar('paint', PALE, [-19.5, v, 11.3], [-19.5, v, 13.9], 0.05, 0.05, 5);
      m.loft('paint', hash(v) > 0.5 ? BLUE : WHITE, circle(1.7, 8, -19.5, v), 13.5, circle(0.05, 8, -19.5, v), 14.2);
    }

    mass(m, [...side, [-27, mid]], UPPER, 25, GREY);
    const sideLength = lengthOf(side);
    const northRun = distance(north(-27), cornerNW[0]!);
    const [streetGlass0, streetGlass1] = [northRun - 4, northRun + lengthOf(cornerNW) + 5];
    const streetGlass = part(side, streetGlass0, streetGlass1);
    glazing(m, streetGlass, [...FLOORS.slice(0, 5), 23.4], 2, WHITE, 0.5);
    strip(m, streetGlass, 23.4, 25.6, 0.8, BLUE, 'paint');
    strip(m, streetGlass, 25.6, 26, 1.6, WHITE, 'panel', -1);
    onWall(m, side, northRun + lengthOf(cornerNW) / 2, 1.6, 15, () => signBox(m, 9, 6.6, 1.8));
    cladding(m, part(side, 0, streetGlass0), 6.9, 24.4, 3.2, 2.9, [WHITE, PALE, '#c3c8ca'], 0.4);
    const magsaysay = part(side, streetGlass1, sideLength);
    glazing(m, magsaysay, [UPPER, 10.6], 2.4, WHITE, 0.3);
    cladding(m, magsaysay, 10.9, 18.6, 3.2, 2.5, ['#c3c8ca', '#b4babd', PALE], 0.3);
    strip(m, part(magsaysay, 0.6, lengthOf(magsaysay) - 0.6), 19.2, 23.8, 1.1, WHITE);
    onWall(m, magsaysay, lengthOf(magsaysay) / 2, 1.1, 0, () => {
      boldSign(m, 'SM CITY OLONGAPO', 0, 20.5, 1.85, BLUE);
      for (const u of [-10, -3, 4, 11]) m.light(u, -3, 18.4, 9, 0.6);
    });
    onWall(m, magsaysay, 9, 0.4, 11.8, () => poster(m, 12, 6.2, 0.6, 3));
    onWall(m, magsaysay, 24, 0.4, 11.8, () => poster(m, 9, 6.2, 0.6, 0));

    // --- Street level ---
    const gateS = glass0 + 2.4;
    shops(m, under(part(tall, 0, gateS - 3.4)));
    portal(m, tall, gateS, 5);
    shops(m, under(part(tall, gateS + 3.4, tallLength)));
    shops(m, under(rear));
    shops(m, under(slot));
    shops(m, under(side));
    shops(m, under(part(decks, 0, 13)));
    streetCanopy(m, part(tall, gateS + 3.6, tallLength), 3.3);
    streetCanopy(m, part(decks, 0.4, 20), 3.3);
    streetCanopy(m, [...rear, north(-27)], 3);
    streetCanopy(m, part(side, 0.2, sideLength), 2.4);
    const eastRun = lengthOf([front(30), ...cornerSE]);
    portal(m, decks, eastRun + 4.2, 6);
    for (const line of [tall, link, decks, rear, slot, side]) {
      const length = lengthOf(line);
      const count = Math.max(1, Math.round(length / 8.4));
      for (let i = 0; i < count; i += 1) {
        const s = ((i + 0.5) * length) / count;
        if (line === link || (line === tall && Math.abs(s - gateS) < 4) || (line === decks && Math.abs(s - eastRun - 4.2) < 4.4)) continue;
        const [u, v] = shifted(part(line, s - 0.1, s + 0.1), -0.7)[0]!;
        m.bar('concrete', '#d2d1ca', [u, v, m.ground(u, v) - 0.6], [u, v, UPPER], 0.36, 0.36, m.detailed ? 12 : 5);
      }
    }
    // Loading doors on the service side.
    const service = part(decks, eastRun + 12, lengthOf(decks));
    for (let s = 3; s < lengthOf(service) - 4; s += 7.4) {
      onWall(m, under(service), s, 0.06, 0, () => {
        const y = m.ground(0, 0);
        m.block(rect(-2.2, 2.2, -0.2, 0), y - 0.5, 4.6, CONCRETE, CONCRETE, 'concrete');
        m.pane(0, -0.2, y + 0.1, 3.7, 4 - y, [0, -1], false, 'sheet', hash(s, 4) > 0.4 ? '#8f979a' : '#3f6fa8');
        m.box(0, -0.5, 4.75, 0.6, 0.3, 0.2, '#fff0cf', 'lamp');
        m.light(0, -1.2, 4.4, 7, 0.8);
      });
    }

    // The river runs along the south front, so a walk on a wall takes the place of a street there.
    const bridge = -18 - cornerSW[cornerSW.length - 1]![0];
    riverWalk(m, cornerSW, 5, 0);
    riverWalk(m, [...part(tall, westRun + bend, tallLength), ...part(decks, 0, eastRun)], 7.4, 1, [bridge - 4, bridge + 16.5]);
    streetSide(m, part(decks, eastRun, 18), 4.9, 3.2, 1);
    streetSide(m, part(tall, 0, westRun), 3.6, 0, 2);
    streetSide(m, [...rear, north(-27), ...part(side, 0.01, northRun)], 4.4, 3, 0);
    streetSide(m, part(side, northRun, sideLength), 3, 0, 1);
    streetSide(m, part(decks, 18, lengthOf(decks)), 2.8, 0, 9);
    onWall(m, tall, westRun + bend + bridge, 0, 0, () => footbridge(m));
    const kerbside = (line: readonly Point[], out: number, stops: ReadonlyArray<readonly [s: number, bus: boolean]>) => {
      for (const [s, bus] of stops) {
      const [u, v, angle] = spot(line, s, out);
      (bus ? jeepney : car)(m, u, v, angle + 180);
    }
    };
    kerbside([...rear, north(-27)], 6, [[3, true], [10.4, true], [18, false], [25.3, true], [33.6, true], [40, false]]);
    for (const s of [30, 52]) {
      const [u, v] = spot(decks, frontEnd + s, 2);
      tree(m, u, v, 4.5);
    }

    // --- Roofs ---
    const top = TALL - 1.1;
    const tower = rect(-20, -3.5, -24, -14);
    m.block(tower, top, 38, PALE, '#a9aaa5', 'panel');
    m.band(tower, 37.2, 38.05, SLATE, 0.2);
    m.band(tower, 36.4, 36.7, BLUE, 0.12);
    for (const u of [-17, -12, -7]) m.pane(u, -24, top + 0.5, 3.4, 2.2, [0, -1], false, 'sheet', SLATE);
    m.box(-15.4, -19, 38, 3, 3, 0.55, GREY, 'panel');
    m.bar('paint', WHITE, [-6, -17, 38], [-6, -17, 39], 0.07, 0.04, 6);
    for (const u of [-38, -30]) for (const v of [-25, -20.6, -16.2, -11.8]) chiller(m, u, v, top);
    for (const v of [-30, -25.2]) coolingTower(m, -23.6 + (v + 30) * 0.02, v, top);
    duct(m, [[-44.5, -15], [-44.5, -29], [-34, -29]], top);
    duct(m, [[-3.4, -19], [3, -19], [3, -11], [11, -11]], top, 1.1);
    chiller(m, 8, -17, top);
    chiller(m, 8, -21, top);
    roofBillboard(m, 5.6, -37.4, top, 13);
    metalRail(m, [[-26, mid - 0.9], [-3, mid - 0.9]], top, 1.1, PALE, 2);
    for (const [u, v] of [[-35, -33], [6, -28]] as const) m.box(u, v, top, 3.4, 2.4, 2.4, WHITE, 'panel');

    for (const u of [17.4, 21.4, 25.4]) waterTank(m, u, -11.4, 27.9);
    m.box(22, -24, 27.9, 8, 5, 3, PALE, 'panel');
    m.band(rect(18, 26, -26.5, -21.5), 30.3, 30.95, SLATE, 0.15);
    duct(m, [[17, -34], [27, -34], [27, -18]], 27.9);

    for (const v of [-34, -29.4, -24.8]) coolingTower(m, 34.5, v, 21.1);
    for (const v of [-34, -29.6, -25.2, -20.8]) chiller(m, 42, v, 21.1);
    duct(m, [[38, -14], [38, -35]], 21.1);
    m.box(34, -12.4, 21.1, 4.4, 5, 2.8, WHITE, 'panel');

    helipad(m, 1.5, 11, 22.5);
    for (const [u, v] of [[-8.6, -2.6], [10.6, -2.4]] as const) m.box(u, v, 22.5, 3.4, 3, 2.6, WHITE, 'panel');
    duct(m, [[-7.4, 23.6], [12.6, 23.6]], 22.5);
    for (const u of [-6, 2, 10]) chiller(m, u, 31, 19.7);
    duct(m, [[-8, 36.6], [12, 38.6]], 19.7);

    for (const v of [28, 22, 16]) chiller(m, -44, v, 23.9);
    for (const v of [26, 20.6]) coolingTower(m, -33, v, 23.9);
    duct(m, [[-38.5, 30], [-38.5, 2], [-31, 2]], 23.9, 1.1);
    m.box(-43.5, 5, 23.9, 6, 7, 3, PALE, 'panel');
    m.band(rect(-46.5, -40.5, 1.5, 8.5), 26.3, 26.95, SLATE, 0.15);

    // Open top deck: a lift lobby, lamps and parked cars.
    m.box(18.4, 1, 18.5, 5.4, 9, 3.6, WHITE, 'panel');
    m.band(rect(15.7, 21.1, -3.5, 5.5), 21.4, 22.15, BLUE, 0.15);
    m.pane(21.1, 1, 18.6, 4, 2.6, [1, 0]);
    for (const [u, v0, v1, turn] of [[43.6, -4, 14, 180], [33, -2, 34, 0], [27.6, -2, 34, 180], [18.2, 14, 40, 0]] as const) {
      for (let v = v0, i = 0; v <= v1; v += 2.8, i += 1) {
        if (m.detailed) m.cap('paint', '#e2e2da', rect(u - 2.5, u + 2.5, v - 1.46, v - 1.34), 18.6);
        if (hash(u, v) < (m.detailed ? 0.4 : 0.14)) car(m, u, v, turn, 18.55);
      }
    }
    for (const v of [6, 24]) for (const u of [30.3]) lampPost(m, u, v, 5, true, 18.5);
  },
};
