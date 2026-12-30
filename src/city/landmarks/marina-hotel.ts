import { wallBox, wallPoint } from './facades';
import { circle, clipRing, hash, insetRing, rect, type ModelBuilder, type Point, type Vec } from './kit';
import { HEIGHTS, OSM, type LandmarkModel } from './model';
import { umbrella } from './park';
import { arc, clump, hedge, lampPost, metalRail, palm, roofMachines } from './props';

const WALL = '#b8a488';
const TRIM = '#f1eee6';
const MAROON = '#7a3a2c';
const TILES = '#96583f';
/** Height of the walls in the middle, where the maroon top floor is, and of the taller blocks at both ends. */
const [MIDDLE_TOP, END_TOP] = [9.6, 11.2];
/** Along the front the end blocks reach to here. */
const [WEST, EAST] = [-6.54, 9];

/** Opening with a round head in a white frame, on the wall from a to b. */
function arch(m: ModelBuilder, a: Point, b: Point, s: number, y: number, width: number, height: number, sill = true): void {
  const at = wallPoint(a, b);
  const half = width / 2;
  const spring = y + height - half;
  const steps = m.detailed ? 10 : 5;
  const lit = hash(s + a[0], y) > 0.3 ? 'litGlass' : 'glass';
  m.glass(lit, '#24363f', at(s - half, y, 0.07), at(s + half, y, 0.07), at(s + half, spring, 0.07), at(s - half, spring, 0.07));
  const on = (i: number, r: number, out: number): Vec => at(s + Math.cos((i / steps) * Math.PI) * r, spring + Math.sin((i / steps) * Math.PI) * r, out);
  for (let i = 0; i < steps; i += 1) {
    m.tri('glass', '#24363f', at(s, spring, 0.07), on(i, half, 0.07), on(i + 1, half, 0.07));
    m.quad('paint', TRIM, on(i, half, 0.2), on(i, half + 0.24, 0.2), on(i + 1, half + 0.24, 0.2), on(i + 1, half, 0.2));
  }
  for (const side of [-1, 1]) wallBox(m, a, b, s + side * (half + 0.12) - 0.12, s + side * (half + 0.12) + 0.12, y, spring, 0.2, TRIM, 'paint');
  if (sill) wallBox(m, a, b, s - half - 0.3, s + half + 0.3, y - 0.16, y, 0.3, TRIM, 'paint');
}

/** Room window or glass door with a small white balcony. */
function room(m: ModelBuilder, a: Point, b: Point, s: number, y: number, width: number, balcony: boolean): void {
  const at = wallPoint(a, b);
  const low = balcony ? y : y + 0.8;
  m.glass(hash(s, y + a[1]) > 0.35 ? 'litGlass' : 'glass', '#24363f', at(s - width / 2, low, 0.07), at(s + width / 2, low, 0.07), at(s + width / 2, y + 2.3, 0.07), at(s - width / 2, y + 2.3, 0.07));
  if (m.detailed) for (const [y0, y1] of [[y + 2.3, y + 2.44], ...(balcony ? [] : [[low - 0.14, low] as const])] as const) wallBox(m, a, b, s - width / 2 - 0.12, s + width / 2 + 0.12, y0, y1, 0.22, TRIM);
  if (!balcony) return;
  wallBox(m, a, b, s - width / 2 - 0.3, s + width / 2 + 0.3, y - 0.2, y, 1, TRIM);
  const [p, q, r, t] = [[-1, 0.1], [-1, 0.95], [1, 0.95], [1, 0.1]].map(([k, out]): Point => at(s + k! * (width / 2 + 0.25), 0, out!).slice(0, 2) as Point) as [Point, Point, Point, Point];
  metalRail(m, [p, q, r, t], y, 0.9, '#f4f3ee', 3);
}

/** Flat tiled roof behind a white cornice. */
function top(m: ModelBuilder, ring: Point[], y: number): void {
  m.building(ring, y, WALL, TILES, 0.7);
  m.band(ring, y - 0.75, y - 0.2, TRIM, 0.35);
  m.band(ring, y - 0.2, y, '#e2dccf', 0.5);
  if (m.detailed) m.cap('sheet', TILES, insetRing(ring, 0.6), y - 0.62);
}

function hotel(m: ModelBuilder, outline: Point[]): void {
  const west = clipRing(outline, { u1: WEST });
  const east = clipRing(outline, { u0: EAST });
  const middle = clipRing(outline, { u0: WEST, u1: EAST });
  top(m, west, END_TOP);
  top(m, east, END_TOP - 0.3);
  top(m, middle, MIDDLE_TOP);
  // Tower blocks that rise a little higher: the lift shaft in the west and the entrance in the east.
  const shaft = rect(-19, -10, -1, 7);
  top(m, shaft, END_TOP + 1.5);
  roofMachines(m, rect(-23, -8, 6, 16), END_TOP - 0.7, m.detailed ? 6 : 12);

  // Front towards the beach. The west end carries the name.
  const f0: Point = [-24.25, -20.42];
  const f1: Point = [WEST, -20.52];
  const at = wallPoint(f0, f1);
  for (const [y, h] of [[3.6, 1.7], [6.5, 1.9]] as const) {
    m.glass('litGlass', '#2b4450', at(4.2, y, 0.08), at(13.4, y, 0.08), at(13.4, y + h, 0.08), at(4.2, y + h, 0.08));
    wallBox(m, f0, f1, 3.9, 13.7, y - 0.2, y, 0.5, TRIM);
    if (m.detailed) for (let n = 0; n <= 4; n += 1) wallBox(m, f0, f1, 4.1 + n * 2.3, 4.25 + n * 2.3, y, y + h, 0.2, TRIM, 'paint');
  }
  m.sign('THE LIGHTHOUSE', -15.4, -20.6, 9.2, 0.75, [0, -1], '#8d8272');
  for (const s of [2, 15.8]) arch(m, f0, f1, s, 0.4, 2.2, 2.9, false);

  // Middle: an arcade, rooms with balconies and the maroon top floor with its white arches.
  const c0: Point = [WEST, -14.43];
  const c1: Point = [EAST, -14.48];
  const length = EAST - WEST;
  wallBox(m, c0, c1, 0, length, 6.4, MIDDLE_TOP - 0.75, 0.1, MAROON);
  wallBox(m, c0, c1, 0, length, 6.15, 6.4, 0.3, TRIM);
  for (let i = 0; i < 6; i += 1) {
    const s = 1.45 + i * 2.53;
    arch(m, c0, c1, s, 6.55, 1.45, 2.1);
    if (m.detailed) metalRail(m, [wallPoint(c0, c1)(s - 0.9, 0, 0.55).slice(0, 2) as Point, wallPoint(c0, c1)(s + 0.9, 0, 0.55).slice(0, 2) as Point], 6.5, 0.75, '#f4f3ee', 3);
    room(m, c0, c1, s, 3.4, 1.7, i % 2 === 0);
    arch(m, c0, c1, s, 0.3, 1.9, 2.6, false);
  }

  // East block: a tall arched window above the great arches of the lobby.
  const e0: Point = [EAST, -14.48];
  const e1: Point = [26.56, -14.55];
  wallBox(m, e0, e1, 1, 6.2, 0, END_TOP + 0.9, 0.9, WALL);
  wallBox(m, e0, e1, 0.7, 6.5, END_TOP + 0.4, END_TOP + 1, 1.3, TRIM);
  const g = (p: Point): Point => [p[0], p[1] - 0.9];
  arch(m, g(e0), g(e1), 3.6, 4.3, 2.2, 4.6);
  arch(m, g(e0), g(e1), 3.6, 0.2, 3.2, 3.4, false);
  const [cu, cv] = wallPoint(g(e0), g(e1))(3.6, 0, 0.1);
  m.disc(cu, cv, 10.2, 0.6, [0, -1], TRIM, 'paint', 1, m.detailed ? 18 : 8);
  m.disc(cu, cv - 0.03, 10.2, 0.46, [0, -1], WALL, 'paint', 1, m.detailed ? 18 : 8);
  for (const s of [9.2, 14]) {
    arch(m, e0, e1, s, 0.2, 3.4, 4, false);
    room(m, e0, e1, s, 6.7, 2.8, true);
  }

  // Other sides: rooms in regular rows.
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length]!;
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (long < 5 || (a[1] < -14 && b[1] < -14)) return;
    const bays = Math.max(1, Math.round(long / 4.3));
    for (let n = 0; n < bays; n += 1) {
      const s = ((n + 0.5) * long) / bays;
      room(m, a, b, s, 6.7, 1.9, false);
      room(m, a, b, s, 3.5, 1.9, long > 15 && n % 2 === 0);
      arch(m, a, b, s, 0.3, 2, 2.7, false);
    }
    m.light((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 3, 10, 0.4);
  });
  m.band(outline, 3.05, 3.25, TRIM, 0.16);

  terrace(m);
}

/** Restaurant under white sails, the pool with its palms, the round terrace and the beach umbrellas. */
function terrace(m: ModelBuilder): void {
  const floor = (u: number, v: number) => m.ground(u, v) + 0.18;
  // White awning over the restaurant beside the west end.
  const y = m.ground(-14, -24);
  for (let i = 0; i < 4; i += 1) {
    const [u0, u1] = [-24 + i * 4.4, -19.8 + i * 4.4];
    const mid = (u0 + u1) / 2;
    m.quad('paint', '#f5f5f1', [u0, -27.4, y + 2.6], [mid, -27.4, y + 3.1], [mid, -20.6, y + 4], [u0, -20.6, y + 3.6]);
    m.quad('paint', '#ecece6', [mid, -27.4, y + 3.1], [u1, -27.4, y + 2.6], [u1, -20.6, y + 3.6], [mid, -20.6, y + 4]);
    m.quad('paint', '#d9d9d2', [u1, -27.4, y + 2.58], [u0, -27.4, y + 2.58], [u0, -20.6, y + 3.58], [u1, -20.6, y + 3.58]);
    for (const u of [u0, u1]) m.bar('paint', '#e8e8e2', [u, -27.3, y - 0.3], [u, -27.3, y + 2.7], 0.05, 0.05, 5);
    m.light(mid, -24, y + 2.4, 7, 0.8);
    if (m.detailed) for (const v of [-25.6, -22.6]) {
      m.turned('wood', '#6b4a31', [[0.08, y + 0.2], [0.08, y + 0.85], [0.55, y + 0.87], [0.55, y + 0.93], [0, y + 0.93]], 8, mid, v);
      for (const s of [-0.85, 0.85]) m.box(mid + s, v, y + 0.2, 0.42, 0.42, 0.5, '#3f3a35', 'wood');
    }
  }
  const deck: Point[] = [[-28, -20.8], [-46, -13], [-55, -18], [-57, -28], [-46, -35], [-30, -31], [-6, -29], [-6, -20.8]];
  m.drape('pave', '#d8c3a4', deck, 0.14, 5);
  // Pool with a curved edge and a pale rim.
  const pool = (grow: number): Point[] => Array.from({ length: m.detailed ? 32 : 14 }, (_, i): Point => {
    const angle = (i / (m.detailed ? 32 : 14)) * Math.PI * 2;
    const r = 1 + 0.16 * Math.sin(angle * 2 + 0.6) + 0.1 * Math.cos(angle * 3);
    return [-40.5 + Math.cos(angle) * (8.6 * r + grow), -24.6 + Math.sin(angle) * (4.9 * r + grow)];
  });
  const level = Math.max(...pool(0.6).map((p) => m.ground(...p))) + 0.16;
  m.block(pool(0.55), level - 1.6, level + 0.1, '#e9e2d2', '#efe9da', 'pave');
  m.cap('paint', '#2fa9c6', pool(0), level + 0.13);
  m.cap('paint', '#7fd6e2', insetRing(pool(0), 1.6), level + 0.14);
  for (let i = 0; i < 6; i += 1) m.light(-40.5 + Math.cos(i) * 7, -24.6 + Math.sin(i) * 4, level + 0.6, 6, 0.7);
  if (m.detailed) for (const [u, v, turn] of [[-50.6, -21, 60], [-51.6, -24, 80], [-51, -27, 105], [-34, -31, 175], [-37, -32, 180], [-40, -32.6, 180]] as const) {
    m.within(u, v, floor(u, v), turn, () => {
      m.box(0, 0, 0.18, 0.62, 1.3, 0.08, '#f3f1ea', 'paint');
      m.quad('paint', '#f3f1ea', [-0.31, 0.65, 0.26], [0.31, 0.65, 0.26], [0.31, 1.15, 0.75], [-0.31, 1.15, 0.75]);
    });
  }
  // Round pink terrace towards the point.
  const round: Point = [-58.6, -7.5];
  m.drape('pave', '#d9a493', circle(6.4, m.detailed ? 28 : 12, ...round), 0.17, 5);
  m.kerb(circle(6.5, m.detailed ? 28 : 12, ...round), 0.3, 0.42, '#efe6d6', 'concrete', true);
  for (let i = 0; i < 9; i += 1) {
    const [u, v] = arc(7.6, i * 40 + 12, i * 40 + 12, 1, ...round)[0]!;
    if (i % 2) palm(m, u, v, 5.6 + 1.4 * hash(i, 4));
    else clump(m, u, v, m.ground(u, v) + 0.1, 0.7, '#5a8a3c');
  }
  for (const [u, v] of [[-31, -17.6], [-35.5, -16.2], [-47.4, -17.4], [-52, -17.8], [-56.4, -23.6], [-51.4, -30.8], [-46.6, -35.2], [-42, -34.4], [-31, -33.6], [-25, -31.6], [-8, -31]] as const) palm(m, u, v, 7 + 2.4 * hash(u, v));
  hedge(m, [[-29, -32.4], [-18, -31], [-6, -30.4]], m.ground(-18, -31) + 0.1, 0.7, '#4f7d33');
  hedge(m, [[-4, -16.6], [8, -16.6]], m.ground(2, -16.6), 0.7, '#4f7d33');
  hedge(m, [[17, -17], [28, -16.6], [31, -10]], m.ground(22, -17), 0.8, '#4f7d33');
  for (const [u, v] of [[-3.6, -18], [12, -19], [27, -18.4], [33, -13], [33, 4], [32.6, 17]] as const) palm(m, u, v, 7.5 + 2 * hash(u, v));
  for (const [u, v] of [[-30, -29], [-49, -30], [2, -21], [18, -21]] as const) lampPost(m, u, v, 3.8, true);
  // Straw umbrellas on the sand in front.
  for (const [u, v] of [[-14, -34], [-4, -34.6], [5.4, -32.6]] as const) umbrella(m, u, v);
}

export const MARINA_HOTEL: LandmarkModel = {
  name: '',
  height: 12.7,
  source: `Outline: ${OSM}. Height: ${HEIGHTS}. Taupe walls with white trim, the maroon top floor with arched windows, taller ends, flat brown roofs, the white awning, pool, round terrace and palms: a photo from the project's owner.`,
  guessed: 'The side away from the beach, the exact place of the pool and the rows of windows.',
  build: hotel,
};
