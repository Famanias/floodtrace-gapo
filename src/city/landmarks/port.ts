import { hash, insetRing, rect, type ModelBuilder, type Point, type Vec } from './kit';
import { OSM, type LandmarkModel } from './model';
import { curve, umbrella } from './park';
import { metalRail, palm, rock } from './props';

/** Heights here are above the sea. */
const DECK = 1.85;
const SEABED = -4;
const WHITE_HULL = '#f4f4f0';
const NAVY = '#1c3553';
const TEAK = '#a37a4e';

/** Way from the shore to the old pier: where it starts, its direction, its length and half its width. */
const PIER = { u: 1.6, v: -7, angle: -49.4, length: 58, half: 3.6 };

interface Hull { length: number; beam: number; deck: number; low: string; high: string; floor?: string }

/** Boat body in its own frame: the bow points along +u, the middle is at 0 and the water at y = 0. */
function hull(m: ModelBuilder, { length, beam, deck, low, high, floor = '#dcd6c6' }: Hull): Point[] {
  const steps = m.detailed ? 8 : 4;
  const ring = (wide: number, long: number): Point[] => {
    const side = (s: number): Point[] => Array.from({ length: steps }, (_, i): Point => {
      const t = i / steps;
      return [(-0.5 + t) * length * long, s * (beam / 2) * wide * Math.min(1, 0.86 + t * 0.6) * (1 - Math.max(0, (t - 0.45) / 0.55) ** 2.2)];
    });
    return [...side(-1), [0.5 * length * long, 0], ...side(1).reverse()];
  };
  const [keel, water, top] = [ring(0.5, 0.86), ring(0.86, 0.93), ring(1, 1)];
  m.loft('paint', low, keel, -0.5, water, deck * 0.32);
  m.loft('paint', high, water, deck * 0.32, top, deck);
  m.loft('paint', high, insetRing(top, 0.12).reverse(), deck - 0.18, [...top].reverse(), deck);
  m.cap('wood', floor, insetRing(top, 0.1), deck - 0.18);
  return top;
}

/** Cabin with a dark window band and an overhanging roof. */
function cabin(m: ModelBuilder, u0: number, u1: number, half: number, y: number, height: number, color = WHITE_HULL, rake = 0.7): void {
  const low = rect(u0, u1, -half, half);
  const high = rect(u0 + 0.1, u1 - rake, -half + 0.12, half - 0.12);
  m.loft('paint', color, low, y, high, y + height);
  const at = (t: number, out: number): Point[] => low.map(([u, v], i): Point => [u + (high[i]![0] - u) * t + Math.sign(u - (u0 + u1) / 2) * out, v + (high[i]![1] - v) * t + Math.sign(v) * out]);
  const [a, b] = [at(0.38, 0.03), at(0.82, 0.03)];
  low.forEach((_, i) => {
    const n = (i + 1) % 4;
    m.glass('litGlass', '#18232b', [...a[i]!, y + height * 0.38], [...a[n]!, y + height * 0.38], [...b[n]!, y + height * 0.82], [...b[i]!, y + height * 0.82]);
  });
  m.block(rect(u0 - 0.5, u1 - rake + 0.35, -half - 0.05, half + 0.05), y + height, y + height + 0.1, color, color, 'paint');
}

function motorYacht(m: ModelBuilder, u: number, v: number, angle: number, length: number, high = WHITE_HULL): void {
  m.within(u, v, 0, angle, () => {
    const beam = length * 0.3;
    const deck = 0.9 + length * 0.035;
    hull(m, { length, beam, deck, low: NAVY, high, floor: TEAK });
    cabin(m, -length * 0.22, length * 0.2, beam * 0.36, deck - 0.18, 1.5);
    if (length > 11) cabin(m, -length * 0.16, length * 0.06, beam * 0.27, deck + 1.42, 1.15);
    if (!m.detailed) return;
    const top = deck + (length > 11 ? 2.7 : 1.4);
    for (const s of [-1, 1]) m.bar('paint', '#dfe2e2', [-length * 0.12, s * 0.6, top], [-length * 0.16, 0, top + 1.1], 0.04, 0.03, 4);
    m.bar('paint', '#dfe2e2', [-length * 0.16, 0, top + 0.6], [-length * 0.16, 0, top + 2.2], 0.03, 0.015, 4);
    // Bow rail.
    const rail: Vec[] = [[length * 0.2, -beam * 0.4, deck], [length * 0.36, -beam * 0.24, deck], [length * 0.49, 0, deck], [length * 0.36, beam * 0.24, deck], [length * 0.2, beam * 0.4, deck]];
    rail.forEach((p, i) => {
      m.bar('paint', '#d5d9da', p, [p[0], p[1], p[2] + 0.65], 0.02, 0.02, 4);
      const q = rail[i + 1];
      if (q) m.bar('paint', '#d5d9da', [p[0], p[1], p[2] + 0.65], [q[0], q[1], q[2] + 0.65], 0.02, 0.02, 4);
    });
  });
}

function sailboat(m: ModelBuilder, u: number, v: number, angle: number, length: number, cover: string): void {
  m.within(u, v, 0, angle, () => {
    const deck = 1.05;
    hull(m, { length, beam: length * 0.28, deck, low: '#7c1f22', high: WHITE_HULL, floor: TEAK });
    cabin(m, -length * 0.12, length * 0.18, length * 0.075, deck - 0.18, 0.7, WHITE_HULL, 0.5);
    const mast = length * 1.25;
    const foot: Vec = [length * 0.08, 0, deck];
    m.bar('paint', '#d9dddd', foot, [foot[0], 0, deck + mast], 0.075, 0.045, m.detailed ? 7 : 3);
    m.bar('paint', '#d9dddd', [foot[0], 0, deck + 1.5], [-length * 0.38, 0, deck + 1.45], 0.05, 0.05, 5);
    m.bar('paint', cover, [foot[0] - 0.1, 0, deck + 1.66], [-length * 0.36, 0, deck + 1.58], 0.17, 0.1, 6);
    if (!m.detailed) return;
    for (const end of [length * 0.48, -length * 0.48]) m.bar('paint', '#8d9496', [end, 0, deck], [foot[0], 0, deck + mast - 0.1], 0.012, 0.012, 3);
    for (const s of [-1, 1]) {
      m.bar('paint', '#8d9496', [foot[0], s * length * 0.12, deck], [foot[0], 0, deck + mast * 0.95], 0.012, 0.012, 3);
      m.bar('paint', '#d9dddd', [foot[0], 0, deck + mast * 0.55], [foot[0], s * 0.7, deck + mast * 0.56], 0.025, 0.025, 4);
    }
  });
}

/** Bangka: the slim wooden boat of the bay, with bamboo outriggers on both sides. */
function bangka(m: ModelBuilder, u: number, v: number, angle: number, length: number, color: string, trim: string): void {
  m.within(u, v, 0, angle, () => {
    const deck = 0.85;
    hull(m, { length, beam: length * 0.115, deck, low: trim, high: color, floor: '#b9a37b' });
    const reach = length * 0.24;
    for (const du of [-length * 0.2, length * 0.17]) m.bar('wood', '#c9b27c', [du, -reach, deck + 0.05], [du, reach, deck + 0.05], 0.06, 0.06, 5);
    for (const s of [-1, 1]) m.bar('wood', '#d8c48e', [-length * 0.36, s * reach, 0.12], [length * 0.34, s * reach, 0.16], 0.09, 0.07, 6);
    if (m.detailed) for (const du of [-length * 0.2, length * 0.17]) for (const s of [-1, 1]) m.bar('wood', '#c9b27c', [du, s * reach, 0.1], [du, s * reach * 0.86, deck + 0.05], 0.045, 0.045, 4);
    // Awning on thin posts.
    const [a, b] = [-length * 0.26, length * 0.14];
    for (const du of [a, b]) for (const s of [-1, 1]) m.bar('wood', '#e6e0cf', [du, s * length * 0.045, deck - 0.1], [du, s * length * 0.05, deck + 1.55], 0.035, 0.035, 4);
    m.block(rect(a - 0.3, b + 0.3, -length * 0.07, length * 0.07), deck + 1.55, deck + 1.65, trim, color, 'paint');
  });
}

/** Heavy block on the edge of the pier with the stump of an old mooring post in it. */
function mooring(m: ModelBuilder, u: number, v: number, post: boolean): void {
  const lean = (hash(u, v) - 0.5) * 0.24;
  m.block(rect(u - 0.52, u + 0.52, v - 0.42, v + 0.42), DECK, DECK + 0.42, '#5e5b52', '#77736a', 'stone');
  if (post) m.bar('wood', '#3b352d', [u, v, DECK + 0.3], [u + lean, v, DECK + 1.9 + 0.5 * hash(v, u)], 0.17, 0.15, m.detailed ? 8 : 4);
}

/** Strip of pebble slabs down the middle, with rows of broken red, cream and white tiles between them. */
function mosaic(m: ModelBuilder, length: number): void {
  const step = 2.4;
  for (let u = 0.4, k = 0; u + step < length - 9; u += step, k += 1) {
    m.quad('concrete', '#a8a294', [u, -0.75, DECK + 0.03], [u + step - 0.62, -0.75, DECK + 0.03], [u + step - 0.62, 0.75, DECK + 0.03], [u, 0.75, DECK + 0.03]);
    if (!m.detailed) continue;
    for (let row = 0; row < 2; row += 1) {
      for (let i = 0; i < 4; i += 1) {
        const [cu, cv] = [u + step - 0.46 + row * 0.26, -0.56 + i * 0.37];
        const color = ['#8c3430', '#e3c493', '#e9e5db', '#8c3430', '#d9b27c'][Math.floor(hash(k * 3 + row, i) * 5)]!;
        const at = (a: number, b: number, n: number): Vec => [cu + a * (0.7 + 0.5 * hash(n, k + i)), cv + b * (0.7 + 0.5 * hash(k, n + i)), DECK + 0.045];
        m.quad('paint', color, at(-0.09, -0.14, 1), at(0.1, -0.13, 2), at(0.09, 0.14, 3), at(-0.1, 0.12, 4));
      }
    }
  }
}

/** The old concrete pier that runs out into the bay from the point beside the resort. */
function pier(m: ModelBuilder): void {
  const { u: u0, v: v0, angle, length, half } = PIER;
  const old = '#8f8b80';
  // Paved way from the end of the road onto the pier.
  const way: Point[] = [[-6.6, 12.4], [-3.4, 12.4], [-2.2, 4], [5.6, -6.4], [0, -11.2], [-4.8, -2]];
  m.block(way, SEABED, DECK - 0.02, '#7f7a6e', '#a39d90', 'concrete');
  m.within(u0, v0, 0, angle, () => {
    // Deck in slabs of slightly different grey, each with a worn edge.
    const slab = m.detailed ? 4.8 : 9.6;
    for (let u = 0; u < length; u += slab) {
      const end = Math.min(length, u + slab - 0.05);
      const tone = ['#98948a', '#8c887d', '#a19c8f', '#938d7f'][Math.floor(hash(u, 7) * 4)]!;
      m.block(rect(u, end, -half, half), DECK - 0.85, DECK, old, tone, 'concrete');
      for (const s of [-1, 1]) {
        m.box((u + end) / 2, s * (half + 0.12), DECK - 0.5, end - u, 0.36, 0.56, hash(u, s) > 0.8 ? '#c9c2ac' : '#6f6b61', 'stone');
        if (Math.round(u / 4.8) % 2 === 0) m.bar('concrete', '#6c685e', [u + 1.6, s * (half - 0.7), SEABED - 1], [u + 1.6, s * (half - 0.7), DECK - 0.8], 0.42, 0.42, m.detailed ? 9 : 5);
      }
      if (m.detailed) m.box(u + 1.6, 0, DECK - 1.5, 0.7, half * 2, 0.7, '#77736a', 'concrete');
    }
    mosaic(m, length);
    for (let u = 9, i = 0; u < length - 3; u += 5.4, i += 1) for (const s of [-1, 1]) mooring(m, u + s * 0.9, s * (half - 0.35), hash(i, s) > 0.3);
    mooring(m, length - 11, 0, true);

    // Landing at the head: white rails, a gate frame with a small roof and steps down to the boats.
    const head = length - 8.6;
    for (const line of [[[head, -half + 0.2], [length - 0.2, -half + 0.2], [length - 0.2, -1.1]], [[length - 0.2, 1.1], [length - 0.2, half - 0.2], [head, half - 0.2]]] as Point[][]) {
      const posts = line.slice(1).flatMap((b, i): Point[] => Array.from({ length: 5 }, (_, n): Point => [line[i]![0] + ((b[0] - line[i]![0]) * n) / 5, line[i]![1] + ((b[1] - line[i]![1]) * n) / 5]));
      metalRail(m, [...posts, line.at(-1)!], DECK, 1.25, '#e9e9e4', 4);
    }
    for (const a of [length - 4.6, length - 1.2]) for (const s of [-1.2, 1.2]) m.bar('paint', '#ecece6', [a, s, DECK], [a, s, DECK + 2.6], 0.06, 0.06, 5);
    m.block(rect(length - 5.2, length - 0.6, -1.6, 1.6), DECK + 2.6, DECK + 2.72, '#ecece6', '#c4c9c6', 'sheet');
    for (const s of [-1.2, 1.2]) m.box(length - 6.1, s, DECK, 0.3, 0.3, 0.85, '#e8b92c', 'paint');
    for (let i = 0; i < 6; i += 1) m.box(length + 0.25 + i * 0.42, 0, DECK - 0.24 * (i + 1), 0.44, 1.9, 0.1, '#7d6a4f', 'wood');
    m.block(rect(length + 2.4, length + 7.4, -2, 2), 0.1, 0.5, '#5a5f60', '#a37a4e', 'wood');
    m.light(length - 3, 0, DECK + 2.3, 9, 0.9);
    // Tall lamp pole on the left, as in the photo.
    m.bar('paint', '#d9d9d2', [length - 12, half - 0.6, DECK], [length - 12, half - 0.6, DECK + 7.2], 0.09, 0.06, 7);
    for (const s of [-0.4, 0.4]) {
      m.box(length - 12 + s, half - 0.6, DECK + 7.2, 0.5, 0.36, 0.16, '#35393b', 'paint');
      m.box(length - 12 + s, half - 0.6, DECK + 7.13, 0.42, 0.3, 0.06, '#fff6df', 'lamp');
    }
    m.light(length - 12, 0, DECK + 6, 16, 0.9);
    for (const u of [14, 30]) {
      m.bar('paint', '#d9d9d2', [u, half - 0.5, DECK], [u, half - 0.5, DECK + 4.4], 0.06, 0.05, 6);
      m.box(u, half - 0.8, DECK + 4.3, 0.26, 0.7, 0.12, '#fff1cf', 'lamp');
      m.light(u, 0, DECK + 4, 11, 0.7);
    }

    // Boats at the pier.
    motorYacht(m, length - 4.5, -half - 2.4, 180, 7.2, '#2a2e31');
    motorYacht(m, length - 14.5, -half - 2.8, 4, 9.6);
    bangka(m, length - 7, half + 3.6, 180, 10.5, '#2f6fb8', '#f4f1e6');
    bangka(m, length - 20, half + 3.4, 183, 9.5, '#c8452f', '#f0c93a');
  });

  // More boats lie at anchor in the bay to the east.
  sailboat(m, 44, -20, 200, 9.4, '#23507f');
  bangka(m, 34, -8, 160, 9, '#3b9364', '#f0c93a');
  bangka(m, -30, -38, 20, 10, '#2f7fb8', '#f0c93a');
}

/** Dark stone wall that holds the sand along the bay, from the pier round to the beach. */
function seaWall(m: ModelBuilder): void {
  const through: Point[] = [[4.6, -5], [11, 1.4], [17.6, 9], [26, 18.4], [33, 27.4], [40, 36]];
  const line = curve(through, m.detailed ? 7 : 3);
  const [left, right]: [Point[], Point[]] = [[], []];
  line.forEach((p, i) => {
    const [a, b] = [line[Math.max(0, i - 1)]!, line[Math.min(line.length - 1, i + 1)]!];
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const [nu, nv] = [-(b[1] - a[1]) / long, (b[0] - a[0]) / long];
    left.push([p[0] + nu * 0.7, p[1] + nv * 0.7]);
    right.push([p[0] - nu * 0.7, p[1] - nv * 0.7]);
  });
  const crest = 2.2;
  for (let i = 0; i < line.length - 1; i += 1) {
    const slope = (p: Point, q: Point): Vec => [p[0] + (p[0] - q[0]) * 1.4, p[1] + (p[1] - q[1]) * 1.4, -1.4];
    m.quad('concrete', '#8b877c', [...right[i]!, crest], [...right[i + 1]!, crest], [...left[i + 1]!, crest], [...left[i]!, crest]);
    m.quad('stone', '#6a675f', slope(right[i]!, left[i]!), slope(right[i + 1]!, left[i + 1]!), [...right[i + 1]!, crest], [...right[i]!, crest]);
    m.quad('stone', '#7b776c', [...left[i + 1]!, 0.6], [...left[i]!, 0.6], [...left[i]!, crest], [...left[i + 1]!, crest]);
    if (!m.detailed) continue;
    for (let n = 0; n < 2; n += 1) {
      const p = right[i]!;
      const q = left[i]!;
      const t = 0.5 + 1.1 * hash(i, n);
      rock(m, p[0] + (p[0] - q[0]) * t + n * 0.8, p[1] + (p[1] - q[1]) * t, 0.9 - t * 0.6, 0.55 + 0.5 * hash(n, i), '#6f6c63');
    }
  }
  // Row of flag poles on the sand behind the wall.
  for (let i = 0; i < 5; i += 1) {
    const [u, v]: Point = [3 + i * 4.6, 5 + i * 5.2];
    const y = m.ground(u, v);
    m.bar('paint', '#eeeeea', [u, v, y - 0.4], [u, v, y + 6], 0.05, 0.03, 5);
    const color = ['#2c5f94', '#f4f1e6', '#b5432e', '#f0c93a', '#2f7a55'][i]!;
    for (const flip of [false, true]) {
      const ring: [Vec, Vec, Vec, Vec] = [[u, v, y + 3.4], [u + 0.9, v + 0.15, y + 3.3], [u + 0.75, v + 0.1, y + 5.8], [u, v, y + 5.9]];
      m.quad('paint', color, ...(flip ? ([...ring].reverse() as typeof ring) : ring));
    }
  }
}

function port(m: ModelBuilder): void {
  pier(m);
  seaWall(m);
  for (const [u, v] of [[-13, 4], [-19, 9], [-11, 14], [12, 13], [20, 24]] as const) palm(m, u, v, 7 + 2 * hash(u, v));
  for (const [u, v] of [[-16, 0], [9, 8]] as const) umbrella(m, u, v);
}

export const MARINA_PORT: LandmarkModel = {
  name: 'Marina Port',
  height: 14.4,
  level: 0,
  lookAt: 3,
  source: `Position and direction of the pier: the road in ${OSM}, which ends on it. The worn concrete deck, the strip of pebbles and broken tiles, the old mooring posts in their blocks, the lamp pole, the railed landing, the boats and the dark stone wall along the beach: photos from the project's owner.`,
  guessed: 'The exact length and width, the number of posts and which boats are there.',
  build: port,
};
