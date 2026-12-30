import { wallBox, wallPoint } from './facades';
import { circle, FOUNDATION_M, hash, rect, type ModelBuilder, type Point, type Surface, type Vec } from './kit';
import { HEIGHTS, OSM, type LandmarkModel } from './model';
import { archRoof, archTruss } from './park';
import { arc, clump, flagpole, lampPost, palm, tree } from './props';

const GREEN = '#1f6b3f';
const CREAM = '#efe2b4';
const TEAL = '#35a894';
const PLASTER = '#f3efe3';
const ROOF = '#2f8a66';
const TRACK = '#93584b';
const LINE = '#f2efe6';

/** Middle of the oval, half its straights and the radii of its inner and outer kerb. */
const MIDDLE: Point = [-0.3, 1];
const STRAIGHT = 32;
const [INNER, OUTER] = [33.4, 40.4];
const LANES = 6;

/** Closed oval, counter-clockwise, `radius` away from the line between the middles of the two bends. */
function oval(m: ModelBuilder, radius: number): Point[] {
  const [straights, bends] = m.detailed ? [8, 18] : [3, 8];
  const out: Point[] = [];
  for (const side of [1, -1]) {
    for (let i = 0; i < straights; i += 1) out.push([MIDDLE[0] + side * radius, MIDDLE[1] + side * (-STRAIGHT + (2 * STRAIGHT * i) / straights)]);
    for (let i = 0; i < bends; i += 1) {
      const angle = (Math.PI * i) / bends;
      out.push([MIDDLE[0] + side * Math.cos(angle) * radius, MIDDLE[1] + side * (STRAIGHT + Math.sin(angle) * radius)]);
    }
  }
  return out;
}

const onGround = (m: ModelBuilder, [u, v]: Point, lift: number): Vec => [u, v, m.ground(u, v) + lift];

/** Strip of floor between two ovals. */
function lap(m: ModelBuilder, surface: Surface, color: string, r0: number, r1: number, lift: number): void {
  const [a, b] = [oval(m, r0), oval(m, r1)];
  a.forEach((p, i) => {
    const n = (i + 1) % a.length;
    m.quad(surface, color, onGround(m, p, lift), onGround(m, b[i]!, lift), onGround(m, b[n]!, lift), onGround(m, a[n]!, lift));
  });
}

/** Painted line that follows the ground. */
function stripe(m: ModelBuilder, line: readonly Point[], width = 0.14, lift = 0.24, color = LINE): void {
  for (let i = 0; i < line.length - 1; i += 1) {
    const [a, b] = [line[i]!, line[i + 1]!];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const side: Point = [((b[1] - a[1]) / length) * width * 0.5, (-(b[0] - a[0]) / length) * width * 0.5];
    const pieces = Math.max(1, Math.round(length / 9));
    const at = (t: number, s: number): Vec => onGround(m, [a[0] + (b[0] - a[0]) * t + side[0] * s, a[1] + (b[1] - a[1]) * t + side[1] * s], lift);
    for (let n = 0; n < pieces; n += 1) m.quad('paint', color, at(n / pieces, -1), at(n / pieces, 1), at((n + 1) / pieces, 1), at((n + 1) / pieces, -1));
  }
}

const closed = (ring: readonly Point[]): Point[] => [...ring, ring[0]!];

/** Running track with six lanes around a plain lawn. The west straight goes on past the north bend, for sprints. */
function field(m: ModelBuilder): void {
  const middle = (INNER + OUTER) / 2;
  lap(m, 'asphalt', TRACK, INNER, middle, 0.16);
  lap(m, 'asphalt', TRACK, middle, OUTER, 0.16);
  const lane = (OUTER - INNER) / LANES;
  const line = 0.11;
  for (let i = 0; i <= LANES; i += m.detailed ? 1 : 3) lap(m, 'paint', LINE, INNER + i * lane - (i ? line / 2 : 0), INNER + i * lane + (i === LANES ? 0 : line / 2), 0.22);
  // The extra piece of straight, with its lanes and the white edge at its end.
  const [west, from, to] = [MIDDLE[0] - OUTER, MIDDLE[1] + STRAIGHT, 70.5];
  m.drape('asphalt', TRACK, rect(west, west + OUTER - INNER, from, to), 0.165, 6);
  for (let i = 0; i <= LANES; i += m.detailed ? 1 : 3) stripe(m, [[west + i * lane, from], [west + i * lane, to]], line, 0.225);
  stripe(m, [[west, to], [west + LANES * lane, to]], 0.3, 0.23);
  stripe(m, [[west, MIDDLE[1] - STRAIGHT + 4], [west + LANES * lane, MIDDLE[1] - STRAIGHT + 4]], 0.35, 0.23);

  m.drape('grass', '#6f9a3c', oval(m, INNER - 0.05), 0.15, 9);
  m.kerb(oval(m, INNER - 0.1), 0.12, 0.22, '#e4e0d4', 'concrete', true);
  // Grass and young shrubs between the track and the buildings.
  m.drape('grass', '#6d8a3f', [[-46, -30], [-41.2, -30], [-41.2, 71.5], [-32.6, 71.5], [-32.6, 60], [-24, 66], [-10, 72.6], [10, 72.6], [26, 65], [36, 53], [41, 36], [41, -30], [43, -30], [43, 74], [-2, 77], [-46, 72]], 0.13, 9);
  const shrub = (u: number, v: number): void => {
    const size = 0.42 + 0.4 * hash(u, v);
    clump(m, u, v, m.ground(u, v) + 0.35, size, ['#5d5a34', '#4c6b33', '#6a4a3a', '#587a38'][Math.floor(hash(v, u) * 4)]!, 1.1);
    if (m.detailed) m.bar('wood', '#6e5c48', [u, v, m.ground(u, v)], [u, v, m.ground(u, v) + 0.6], 0.03, 0.03, 3);
  };
  for (let v = -28; v < 70; v += m.detailed ? 2.6 : 7) if (hash(v, 5) > 0.18) shrub(-42 - 0.6 * hash(v, 1), v);
  for (let v = 36; v < 68; v += m.detailed ? 2.2 : 7) if (hash(v, 6) > 0.2) shrub(-32.2 + 0.8 * hash(v, 2), v + 0.6);
}

interface School { length: number; depth: number; floors: number; storey: number; ridge: number; bay: number; wall: string; trim: string; accent: string }

/**
 * School block with open corridors along its front, as nearly every public school here has. In its own frame it stands
 * from 0 to `length` along u and from the front at v = 0 back to `depth`. Parts between `skip` keep a closed front.
 */
function school(m: ModelBuilder, { length, depth, floors, storey, ridge, bay, wall, trim, accent }: School, skip?: readonly [number, number]): void {
  const top = floors * storey;
  const walk = 2.3;
  const [a, b]: [Point, Point] = [[0, walk], [length, walk]];
  const at = wallPoint(a, b);
  m.loft('concrete', '#b9b3a4', rect(-0.2, length + 0.2, -0.2, depth + 0.2), -FOUNDATION_M, rect(-0.2, length + 0.2, -0.2, depth + 0.2), 0.02);
  m.cap('pave', '#c9c2b0', rect(-0.2, length + 0.2, -0.2, depth), 0.02);
  m.block(rect(0, length, walk, depth), 0, top, wall);
  m.band(rect(0, length, walk, depth), 0, 0.7, accent, 0.05);

  const bays = Math.round(length / bay);
  const step = length / bays;
  const open = (s: number) => !skip || s < skip[0] || s > skip[1];
  for (let f = 0; f < floors; f += 1) {
    const y = f * storey;
    // Floor of the corridor with a parapet that carries the school color.
    if (f) {
      m.box(length / 2, walk / 2 - 0.1, y - 0.28, length, walk + 0.2, 0.28, trim);
      m.box(length / 2, -0.06, y, length, 0.16, 0.95, wall);
      m.box(length / 2, -0.1, y + 0.95, length + 0.1, 0.3, 0.1, trim);
      wallBox(m, [0, -0.14], [length, -0.14], 0, length, y + 0.2, y + 0.7, 0.04, accent, 'paint');
    }
    for (let i = 0; i < bays; i += 1) {
      const s = (i + 0.5) * step;
      if (!open(s)) continue;
      const lit = hash(i * 3.3 + length, f * 7.1) > 0.4;
      const pane = lit ? 'litGlass' : 'glass';
      const [w0, w1] = [s - step * 0.28, s + step * 0.42];
      m.glass(pane, '#22313a', at(w0, y + 1.05, 0.06), at(w1, y + 1.05, 0.06), at(w1, y + 2.3, 0.06), at(w0, y + 2.3, 0.06));
      m.quad('wood', '#5b4030', at(s - step * 0.45, y + 0.02, 0.06), at(s - step * 0.45 + 0.95, y + 0.02, 0.06), at(s - step * 0.45 + 0.95, y + 2.15, 0.06), at(s - step * 0.45, y + 2.15, 0.06));
      if (m.detailed) {
        wallBox(m, a, b, w0 - 0.05, w1 + 0.05, y + 0.95, y + 1.05, 0.12, trim);
        if (i % 3 === 1) {
          m.box(s, walk - 1, y + storey - 0.4, 1.2, 0.2, 0.06, '#fff4d8', 'lamp');
          m.light(s, walk - 1.2, y + storey - 0.6, 5.5, 0.6);
        }
      }
    }
  }
  for (let i = 0; i <= bays; i += m.detailed ? 1 : 2) m.box(Math.min(length - 0.18, Math.max(0.18, i * step)), 0.14, 0, 0.36, 0.36, top, trim);

  // Back and ends: rows of windows with sills and hoods, and piers between them.
  const shell = rect(0, length, walk, depth);
  m.windows(shell, { from: 0.1, to: top - 0.1, floors, bay: 3.4, width: 0.66, height: 0.46, sill: trim, wall: (_a, _b, n) => n[1] > -0.5 });
  if (m.detailed) {
    for (let i = 0; i <= bays; i += 1) wallBox(m, [length, depth], [0, depth], Math.max(0, i * step - 0.2), Math.min(length, i * step + 0.2), 0, top, 0.32, trim);
  }
  // Closed stair ends, a cornice and the sheet roof.
  for (const s of [0, length - 3.4]) {
    m.block(rect(s, s + 3.4, -0.35, walk + 0.1), 0, top, wall);
    for (let f = 0; f < floors; f += 1) {
      for (const y of [0.9, 1.45, 2]) m.quad('paint', '#3a3f3e', [s + 0.7, -0.4, f * storey + y], [s + 2.7, -0.4, f * storey + y], [s + 2.7, -0.4, f * storey + y + 0.3], [s + 0.7, -0.4, f * storey + y + 0.3]);
    }
    m.quad('paint', accent, [s + 1.5, -0.38, top - 0.5], [s + 1.9, -0.38, top - 0.5], [s + 1.9, -0.38, top], [s + 1.5, -0.38, top]);
  }
  m.box(length / 2, depth / 2 - 0.1, top, length + 1, depth + 1, 0.35, trim);
  m.gable(0, length, -0.2, depth, top + 0.35, ridge, ROOF, wall, 0.8);
  if (m.detailed) m.box(length / 2, depth / 2 - 0.1, ridge - 0.04, length + 1.6, 0.5, 0.1, '#256e51', 'sheet');
}

const MAIN = { length: 126.8, depth: 19.7, storey: 3, floors: 6 };

/** The six-storey college building: cream walls, teal stair bays, and long galleries with teal parapets on the lower floors. */
function college(m: ModelBuilder): void {
  const { length, depth, storey, floors } = MAIN;
  const top = storey * floors;
  const ring = rect(0, length, 0, depth);
  m.building(ring, top + 0.9, CREAM, '#a3a093', 0.9);
  // Thin eaves with a dark line below them.
  m.band(ring, top + 0.25, top + 0.4, '#a5583f', 0.32);
  m.band(ring, top + 0.4, top + 0.9, '#f4ecd0', 0.5);
  m.band(ring, -0.5, 0.6, '#c9bd98', 0.08);

  const bays = 14;
  const step = length / bays;
  /** Bays with a stairway, which are teal from top to bottom. */
  const stairs = new Set([1, 6, 9, 13]);
  for (const [a, b] of [[[0, 0], [length, 0]], [[length, depth], [0, depth]]] as Array<[Point, Point]>) {
    const at = wallPoint(a, b);
    const front = b[0] > a[0];
    for (let i = 0; i < bays; i += 1) {
      const [s0, s1] = [i * step, (i + 1) * step];
      const mid = (s0 + s1) / 2;
      if (stairs.has(front ? i : bays - 1 - i)) {
        wallBox(m, a, b, mid - 2.5, mid + 2.5, front ? storey * 2 + 1.1 : 0, top + 0.2, 0.3, TEAL);
        for (let f = front ? 2 : 0; f < floors; f += 1) {
          const lit = hash(i * 2.1, f) > 0.3 ? 'litGlass' : 'glass';
          for (const s of [-1.1, 1.1]) m.glass(lit, '#20343a', at(mid + s - 0.7, f * storey + 1.35, 0.38), at(mid + s + 0.7, f * storey + 1.35, 0.38), at(mid + s + 0.7, f * storey + 2.45, 0.38), at(mid + s - 0.7, f * storey + 2.45, 0.38));
        }
        continue;
      }
      for (let f = 0; f < floors; f += 1) {
        if (front && f < 2) continue;
        // Two pairs of small windows to a classroom, each with a sill.
        const y = f * storey + 1.15;
        for (const s of [-2.75, 2.05]) {
          const lit = hash(i * 3.7 + s, f * 7.3 + a[1]) > 0.42 ? 'litGlass' : 'glass';
          m.glass(lit, '#23343b', at(mid + s - 0.95, y, 0.08), at(mid + s + 1.65, y, 0.08), at(mid + s + 1.65, y + 1.25, 0.08), at(mid + s - 0.95, y + 1.25, 0.08));
          if (m.detailed) wallBox(m, a, b, mid + s - 1.05, mid + s + 1.75, y - 0.12, y, 0.2, '#f8f2dd');
          if (m.detailed && hash(f, i + s) > 0.72) wallBox(m, a, b, mid + s - 0.4, mid + s + 0.45, y - 0.75, y - 0.2, 0.55, '#e6e6e0', 'paint');
        }
      }
      if (m.detailed && i) wallBox(m, a, b, s0 - 0.12, s0 + 0.12, front ? storey * 2 : 0, top + 0.2, 0.14, '#f6edcc');
    }
    for (let f = front ? 3 : 1; f < floors && m.detailed; f += 1) wallBox(m, a, b, 0, length, f * storey - 0.08, f * storey + 0.08, 0.1, '#e2d5a6');
  }

  // Galleries along the ground, first and second floor. Classroom doors open onto them.
  const walk = 2.6;
  m.block(rect(-0.2, length + 0.2, -walk - 0.3, 0), -3, 0.15, '#c5bda7', '#cdc4ae', 'pave');
  for (const f of [1, 2]) {
    const y = f * storey;
    m.block(rect(0, length, -walk, 0), y - 0.3, y, '#f4ecd0', '#cfc7b2');
    m.block(rect(0, length, -walk - 0.06, -walk + 0.14), y - 0.3, y + 1.05, TEAL, '#e9f3ec');
    if (m.detailed) wallBox(m, [0, -walk - 0.06], [length, -walk - 0.06], 0, length, y + 0.95, y + 1.08, 0.1, '#f4ecd0');
  }
  const at = wallPoint([0, 0], [length, 0]);
  for (let i = 0; i < bays; i += 1) {
    for (let f = 0; f < 2; f += 1) {
      const [s, y] = [(i + 0.5) * step, f * storey + (f ? 0 : 0.15)];
      for (const d of [-2.3, 2.3]) {
        m.quad('wood', '#5f4a36', at(s + d - 1.9, y, 0.06), at(s + d - 1, y, 0.06), at(s + d - 1, y + 2.1, 0.06), at(s + d - 1.9, y + 2.1, 0.06));
        m.glass(hash(i + d, f + 20) > 0.4 ? 'litGlass' : 'glass', '#23343b', at(s + d - 0.7, y + 1, 0.06), at(s + d + 1.7, y + 1, 0.06), at(s + d + 1.7, y + 2.2, 0.06), at(s + d - 0.7, y + 2.2, 0.06));
      }
      if (m.detailed) m.box(s, -walk / 2, (f + 1) * storey - 0.38, 1.2, 0.2, 0.06, '#fff4d8', 'lamp');
      m.light(s, -walk / 2 - 0.4, (f + 1) * storey - 0.6, 7, 0.55);
    }
  }
  for (let i = 0; i <= bays * 2; i += m.detailed ? 1 : 2) m.box(Math.min(length - 0.2, Math.max(0.2, (i * step) / 2)), -walk + 0.2, 0, 0.34, 0.34, storey * 2, '#f4ecd0');

  // Small windows on the ends, tanks and stair houses on the roof.
  m.windows(ring, { from: 0.3, to: top, floors, bay: 5, width: 0.4, height: 0.4, sill: '#f8f2dd', wall: (_a, _b, n) => Math.abs(n[0]) > 0.5 });
  for (const i of stairs) {
    m.block(rect((i + 0.5) * step - 2.4, (i + 0.5) * step + 2.4, 5, 10), top, top + 2.6, CREAM, '#a3a093');
    for (const s of [-1.4, 1.4]) m.turned('paint', '#2f6fa8', [[0.9, top], [0.9, top + 1.6], [0.2, top + 1.8]], 10, (i + 0.5) * step + 5 + s, 12);
  }
}

/** Open shelter with a hipped green roof beside the track. */
function shelter(m: ModelBuilder): void {
  m.within(49.6, 18.4, m.ground(49.6, 18.4) + 0.2, 2.5, () => {
    m.block(rect(-6.6, 6.6, -3.2, 3.2), -1.5, 0.2, '#c5bda7', '#d2cab6', 'pave');
    for (const u of [-6, -2, 2, 6]) for (const v of [-2.7, 2.7]) m.box(u, v, 0.2, 0.3, 0.3, 2.9, PLASTER);
    m.block(rect(-2, 6.2, 0, 2.8), 0.2, 3, '#e9dfc2');
    const eaves = rect(-7.6, 7.6, -4.2, 4.2);
    const ridge = rect(-4, 4, -0.05, 0.05);
    m.loft('sheet', ROOF, eaves, 3.1, ridge, 5);
    m.loft('wood', '#6b5a45', [...eaves].reverse(), 3.06, [...ridge].reverse(), 4.9);
    m.light(-3, -1, 2.7, 8, 0.8);
  });
}

/** Covered court with a round steel roof, open at the ends, south of the oval. */
function coveredCourt(m: ModelBuilder): void {
  m.within(25, -106.4, m.ground(25, -106) + 0.2, -17.9, () => {
    const [half, side] = [17.8, 9.2];
    m.block(rect(-half, half, -side, side), -2, 0.15, '#bdb6a5', '#5f8f6d', 'paint');
    m.block(rect(-half, half, side - 0.3, side), 0, 2.4, '#e9dfc2');
    m.block(rect(-half, half, -side, -side + 0.3), 0, 2.4, '#e9dfc2');
    archRoof(m, -half - 0.6, half + 0.6, -side - 0.4, side + 0.4, 4.6, 9.4, '#8fa9b3', '#7e8a8c');
    for (const u of m.detailed ? [-17, -8.5, 0, 8.5, 17] : [-17, 17]) {
      archTruss(m, u, -side, side, 4.6, 9.4, '#3d5a66');
      for (const v of [-side, side]) m.bar('paint', '#3d5a66', [u, v, -1], [u, v, 4.7], 0.16, 0.16, 6);
      m.light(u, 0, 6.4, 12, 0.5);
    }
    for (const s of [-1, 1]) {
      m.bar('paint', '#d9dcda', [s * 15.6, 0, 0], [s * 14.6, 0, 3.4], 0.12, 0.1, 6);
      m.box(s * 14.4, 0, 2.9, 0.06, 1.8, 1.05, '#f7f7f4', 'paint');
    }
  });
}

/** Long covered walk with a green roof around the south bend, on the far side of the road. */
function coveredWalk(m: ModelBuilder): void {
  const middle: Point = [MIDDLE[0], MIDDLE[1] - STRAIGHT];
  const parts = m.detailed ? 16 : 6;
  const [inner, outer] = [arc(49.4, 268, 311, parts, ...middle), arc(52.2, 268, 311, parts, ...middle)];
  for (let i = 0; i <= parts; i += 1) {
    const [a, b] = [inner[i]!, outer[i]!];
    for (const p of [a, b]) m.bar('paint', '#e6e4da', [...p, m.ground(...p) - 0.5], [...p, m.ground(...p) + 2.7], 0.07, 0.07, m.detailed ? 6 : 3);
    if (i === parts) continue;
    const [c, d] = [outer[i + 1]!, inner[i + 1]!];
    const y = m.ground(...a) + 2.7;
    const mid = (p: Point, q: Point): Vec => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, y + 0.55];
    const [m0, m1] = [mid(a, b), mid(d, c)];
    m.quad('sheet', ROOF, [...b, y], [...c, y], m1, m0);
    m.quad('sheet', ROOF, [...d, y], [...a, y], m0, m1);
    m.quad('sheet', '#c8cdc8', [...a, y - 0.03], [...d, y - 0.03], [...c, y - 0.03], [...b, y - 0.03]);
  }
  m.drape('pave', '#cdc4b0', [...outer, ...[...inner].reverse()], 0.16, 6);
}

/** Gate over the campus road at Donor Street. */
function gate(m: ModelBuilder): void {
  const [u, v] = [74.8, -28.5];
  const y = m.ground(u, v);
  for (const s of [-1, 1]) {
    m.block(rect(u - 0.7, u + 0.7, v + s * 4.4 - 0.7, v + s * 4.4 + 0.7), y - 1, y + 5.4, PLASTER);
    m.band(rect(u - 0.7, u + 0.7, v + s * 4.4 - 0.7, v + s * 4.4 + 0.7), y, y + 0.9, GREEN, 0.08);
    m.light(u, v + s * 3.4, y + 4.4, 7, 0.8);
  }
  m.block(rect(u - 0.5, u + 0.5, v - 6.4, v + 6.4), y + 5.4, y + 6.9, PLASTER);
  m.band(rect(u - 0.5, u + 0.5, v - 6.4, v + 6.4), y + 6.9, y + 7.15, GREEN, 0.18);
  m.band(rect(u - 0.5, u + 0.5, v - 6.4, v + 6.4), y + 5.3, y + 5.42, TEAL, 0.1);
  for (const n of [-1, 1]) m.sign('GORDON COLLEGE', u + n * 0.5, v, y + 5.72, 0.85, [n, 0], GREEN);
}

function campus(m: ModelBuilder): void {
  field(m);
  const base = (u: number, v: number) => m.ground(u, v) + 0.2;
  m.within(-50.8, -38.35, base(-50.8, 40), 90, () => college(m));
  const blocks = { trim: PLASTER, accent: GREEN, wall: '#f1e3a8' };
  m.within(-53.4, 93.3, base(-28, 90), -6.5, () => school(m, { ...blocks, length: 51.1, depth: 13.7, floors: 2, storey: 3.2, ridge: 9.4, bay: 4.6 }));
  m.within(-1.3, 86.7, base(20, 84), -8, () => school(m, { ...blocks, length: 44.6, depth: 13.2, floors: 2, storey: 2.8, ridge: 7.8, bay: 4.4 }));
  m.within(57.6, 90.8, base(56, 60), -92.2, () => school(m, { ...blocks, length: 61.6, depth: 12.3, floors: 3, storey: 2.8, ridge: 10.4, bay: 4.4 }));
  shelter(m);
  coveredCourt(m);
  coveredWalk(m);
  gate(m);

  // Walks between the buildings and the oval. The field itself stays clear.
  m.drape('pave', '#cdc4b0', rect(-50.8, -46, -38, 77), 0.15, 7);
  m.drape('pave', '#cdc4b0', [[-46, 72], [-2, 77], [43, 74], [54.8, 74], [54.8, 82], [43, 80.4], [-1.4, 86.6], [-50, 92.6], [-50.8, 77], [-46, 77]], 0.15, 7);
  m.drape('pave', '#cdc4b0', rect(43, 55.4, 26, 74), 0.15, 7);
  // Low concrete wall with bougainvillea on the east side.
  m.kerb([[42.4, 28], [42.4, 72]], 0.3, 0.7, '#a9a69a');
  for (let v = 30; v < 72; v += 6) {
    const [u, y] = [43.4, m.ground(43.4, v) + 0.2];
    clump(m, u, v, y + 0.55, 0.85 + 0.25 * hash(v, 3), v % 12 ? '#b8274c' : '#5d7a3a');
    if (m.detailed) clump(m, u + 0.5, v + 0.8, y + 0.4, 0.55, '#c93a5c');
  }
  for (const [u, v] of [[47.5, 38], [51, 47], [47, 57], [51, 66], [-24, 80.5], [6, 81.8], [52, 1], [56, -8], [49, -12], [62, -3], [46, 8]] as const) {
    tree(m, u, v, 6.6 + 2.2 * hash(u, v));
    if (m.detailed) m.kerb(circle(1.3, 10, u, v), 0.24, 0.45, '#d9d3c4', 'concrete', true);
  }
  for (const v of [-24, 6, 36, 66]) palm(m, -47.4, v, 7 + 1.6 * hash(v, 2));
  for (const [u, v] of [[-47, -14], [-47, 21], [-47, 52], [-14, 79], [28, 76.5], [44.6, 44], [44.6, 62], [43.2, -22]] as const) lampPost(m, u, v, 5.4, true);
  flagpole(m, -47.6, 14, 12);
}

export const GORDON_COLLEGE: LandmarkModel = {
  name: 'Gordon College',
  height: 21.2,
  lookAt: 6,
  source: `Outlines and the place of the running track: ${OSM}. Heights of the buildings: ${HEIGHTS}. The cream and teal main building, the brick-colored track with its sprint straight, the plain lawn, the three-storey school with a green roof, the round-roofed court, the green covered walk and the bougainvillea: photos from the project's owner. Six storeys: iorbitnews.com.`,
  guessed: 'The back and the ends of the main building, the gate, the two-storey blocks in the north and the exact number of lanes.',
  build: campus,
};
