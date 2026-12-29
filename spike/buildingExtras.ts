/** Exterior parts around and on top of the building: roof boards, gutters, pipes, tanks, fences and gates. */
import type { DetailTier } from './buildingFacades';
import {
  CUTOUT, SURFACE, bar, block, direction, distance, drum, faceNormal, inset, insideRing, lerp2, middle, move, onWall, outward, ringArea,
  type MeshWriter, type Rgb, type Sides, type Vec2, type Vec3, type WallFrame,
} from './buildingMesh';
import { ACCENT_COLORS, TRIM_COLORS } from './buildingOpenings';
import { BLIND_WALL, placedOpenings, wallFrame, type BuildingPlan, type PlacedOpening, type WallPlan } from './buildingPlan';
import {
  BLUE_TANK, HUT_SLAB_M, STEEL_TANK, UNIT_COLOR, deckRing, roofParts, rooftop, shellUnits, type RoofEdge, type RoofParts, type Rooftop,
} from './buildingShapes';
import { seeded } from './buildingStyle';

export function addExtras(out: MeshWriter, plan: BuildingPlan, tier: DetailTier): void {
  if (plan.kind === 'tank' || plan.kind === 'canopy') return;
  const parts = roofParts(plan);
  const deck = plan.pieces ? undefined : rooftop(plan);
  const fence = planFence(plan);
  if (tier === 'mid') {
    roofBoards(out, plan, parts);
    if (deck) {
      deckEdge(out, plan);
      deckStructures(out, plan, deck);
    } else roofMachines(out, plan, parts);
    if (fence) fenceWalls(out, plan, fence);
    towerTank(out, plan);
    return;
  }
  const openings = placedOpenings(plan);
  if (deck) deckClutter(out, plan, deck);
  else roofClutter(out, plan, parts);
  if (fence) fenceDetails(out, plan, fence);
  downpipes(out, plan, parts, openings);
  apron(out, plan, openings);
  yardThings(out, plan, openings);
}

// ---- Shared pieces ----

// Linear RGB bytes, like every color in the mesh.
const GALVANIZED: Rgb = [112, 116, 116];
const DARK_STEEL: Rgb = [22, 23, 25];
const BARE_BLOCK: Rgb = [96, 92, 85];
const CONCRETE: Rgb = [104, 99, 90];
const REBAR: Rgb = [62, 26, 14];
const TIMBER: Rgb = [84, 52, 27];
const RUBBER: Rgb = [7, 7, 8];
const GREENS: readonly Rgb[] = [[24, 54, 13], [38, 70, 16], [18, 42, 18], [52, 74, 20]];
/** Bougainvillea and other climbers, or plain green. */
const BLOSSOMS: readonly (Rgb | undefined)[] = [undefined, undefined, [150, 12, 60], [170, 60, 12], [180, 168, 150]];
const POTS: readonly Rgb[] = [[122, 48, 26], [148, 144, 134], [30, 30, 32], [30, 74, 92]];
const LAUNDRY: readonly Rgb[] = [[190, 188, 180], [128, 24, 22], [24, 58, 120], [176, 128, 30], [150, 96, 110], [30, 34, 44]];

const bytes = (color: readonly number[]): Rgb => [Math.round(color[0]! * 255), Math.round(color[1]! * 255), Math.round(color[2]! * 255)];
const trimColor = (plan: BuildingPlan): Rgb => bytes(TRIM_COLORS[plan.seed & 7]!);
const accentColor = (plan: BuildingPlan): Rgb => bytes(ACCENT_COLORS[(plan.seed >> 3) & 7]!);
const pickFrom = <T>(list: readonly T[], roll: number): T => list[Math.min(list.length - 1, Math.floor(roll * list.length))]!;
const flat = (p: Vec3): Vec2 => [p[0], p[2]];
const at = (p: Vec2, y: number): Vec3 => [p[0], y, p[1]];

/** Like block(), but between two points that may lie at different heights. Its ends stay upright. */
function board(out: MeshWriter, a: Vec3, b: Vec3, away: Vec2, d0: number, d1: number, y0: number, y1: number, sides: Sides = {}): void {
  const length = Math.hypot(b[0] - a[0], b[2] - a[2]);
  if (length < 0.01) return;
  const p = (end: Vec3, y: number, d: number): Vec3 => [end[0] + away[0] * d, end[1] + y, end[2] + away[1] * d];
  const face: Vec2[] = [[0, y0], [length, y0], [length, y1], [0, y1]];
  if (sides.front !== false) out.face([p(a, y0, d1), p(b, y0, d1), p(b, y1, d1), p(a, y1, d1)], face);
  if (sides.back) out.face([p(b, y0, d0), p(a, y0, d0), p(a, y1, d0), p(b, y1, d0)], [face[1]!, face[0]!, face[3]!, face[2]!]);
  if (sides.top !== false) out.face([p(a, y1, d1), p(b, y1, d1), p(b, y1, d0), p(a, y1, d0)], [[0, d1], [length, d1], [length, d0], [0, d0]]);
  if (sides.bottom !== false) out.face([p(a, y0, d0), p(b, y0, d0), p(b, y0, d1), p(a, y0, d1)], [[0, d0], [length, d0], [length, d1], [0, d1]]);
  if (sides.left !== false) out.face([p(a, y0, d0), p(a, y0, d1), p(a, y1, d1), p(a, y1, d0)], [[d0, y0], [d1, y0], [d1, y1], [d0, y1]]);
  if (sides.right !== false) out.face([p(b, y0, d1), p(b, y0, d0), p(b, y1, d0), p(b, y1, d1)], [[d1, y0], [d0, y0], [d0, y1], [d1, y1]]);
}

/** An upright block around a point, turned along a direction. */
function post(out: MeshWriter, center: Vec2, along: Vec2, w: number, l: number, y0: number, y1: number, sides: Sides = { bottom: false }): void {
  const f: WallFrame = { a: move(center, along, -l / 2), y: 0, along, out: [-along[1], along[0]] };
  block(out, f, 0, l, y0, y1, -w / 2, w / 2, { back: true, ...sides });
}

/** Leaves that stick out all around, over a dark core where there is room for one. */
function bush(out: MeshWriter, plan: BuildingPlan, [x, y, z]: Vec3, radius: number, height: number, leaves: number, salt: number): void {
  const roll = (n: number) => seeded(plan.id, salt + n);
  const color = pickFrom(GREENS, roll(0));
  const spin = roll(1) * 6;
  if (leaves > 12) {
    const ring = (r: number, h: number) => Array.from({ length: 6 }, (_, k): Vec3 => {
      const angle = spin - (k * Math.PI) / 3;
      const rough = r * (0.75 + 0.5 * roll(2 + k));
      return [x + rough * Math.cos(angle), y + h, z + rough * Math.sin(angle)];
    });
    const [low, wide, high] = [ring(radius * 0.35, 0), ring(radius * 0.72, height * 0.45), ring(radius * 0.42, height * 0.8)];
    out.material(SURFACE.leaf, shaded(color, 0.65), plan.seed);
    for (let k = 0; k < 6; k++) {
      const n = (k + 1) % 6;
      out.face([low[k]!, low[n]!, wide[n]!, wide[k]!], []);
      out.face([wide[k]!, wide[n]!, high[n]!, high[k]!], []);
    }
    out.face(high, []);
  }
  const petals = leaves > 12 ? pickFrom(BLOSSOMS, roll(8)) : undefined;
  for (let k = 0; k < leaves; k++) {
    // Steps of the golden angle spread the leaves evenly.
    const angle = spin + k * 2.4;
    const t = (k + 0.5) / leaves;
    const [dx, dz] = [Math.cos(angle), Math.sin(angle)];
    const waist = leaves > 12 ? radius * 0.82 * Math.sin(Math.PI * (0.18 + 0.74 * t)) : 0;
    const from = leaves > 12 ? height * (0.12 + 0.8 * t) : 0;
    const long = leaves > 12 ? radius * (0.34 + 0.26 * ((k * 0.618) % 1)) : radius * (1.25 - 0.8 * t);
    const lift = leaves > 12 ? long * (0.9 * t - 0.15) : height * (0.45 + 0.6 * t);
    const half = long * (leaves > 12 ? 0.33 : 0.16) + 0.012;
    const root: Vec3 = [x + dx * waist, y + from, z + dz * waist];
    const tip: Vec3 = [root[0] + dx * long, root[1] + lift, root[2] + dz * long];
    const mid: Vec3 = [root[0] + dx * long * 0.5, root[1] + lift * 0.62 + 0.03, root[2] + dz * long * 0.5];
    const flower = petals && k % 3 === 0;
    out.material(SURFACE.leaf, flower ? petals : shaded(color, 0.75 + 0.7 * t), plan.seed);
    out.face([root, [mid[0] + dz * half, mid[1], mid[2] - dx * half], tip, [mid[0] - dz * half, mid[1], mid[2] + dx * half]], []);
  }
}
const shaded = (color: Rgb, by: number): Rgb => [Math.round(color[0] * by), Math.round(color[1] * by), Math.round(color[2] * by)];

// ---- Edges of pitched roofs ----

const FASCIA_M = 0.2;
/** Boards stand this far off the edge of the sheet, and rise a little above it, so that the sheet looks thick. */
const BOARD_IN = -0.02;
const BOARD_OUT = 0.035;
const GUTTER_OUT = 0.16;

const hasGutter = (plan: BuildingPlan): boolean => plan.areaM2 > 26 && seeded(plan.id, 2010) < 0.6;
/** Under some overhangs a flat board hides the rafters. */
const hasSoffit = (plan: BuildingPlan): boolean => seeded(plan.id, 2011) < 0.45;
const isLowEave = (plan: BuildingPlan, edge: RoofEdge): boolean => edge.kind === 'eave' && edge.a[1] <= plan.levels.eave + 0.05;

function roofBoards(out: MeshWriter, plan: BuildingPlan, { edges }: RoofParts): void {
  const trim = trimColor(plan);
  const sheet = plan.style.roofColor.map((v) => Math.round(v * 0.86)) as unknown as Rgb;
  const gutter = hasGutter(plan);
  const soffit = hasSoffit(plan);
  const gutterColor: Rgb = seeded(plan.id, 2012) < 0.5 ? GALVANIZED : trim;
  for (const edge of edges) {
    if (edge.kind === 'ridge' || edge.kind === 'hip') {
      out.material(SURFACE.metal, sheet, plan.seed);
      ridgeCap(out, edge);
      continue;
    }
    const along = direction(flat(edge.a), flat(edge.b));
    const eave = edge.kind === 'eave';
    // Eave boards run past the corner to meet the boards of the gable.
    const reach = eave ? BOARD_OUT : 0;
    const a = at(move(flat(edge.a), along, -reach), edge.a[1]);
    const b = at(move(flat(edge.b), along, reach), edge.b[1]);
    out.material(SURFACE.trim, trim, plan.seed);
    board(out, a, b, edge.out, BOARD_IN, BOARD_OUT, 0.035 - FASCIA_M, 0.035, { left: eave, right: eave });
    if (soffit && edge.overhang > 0.1) {
      out.material(SURFACE.wood, [150, 146, 136], plan.seed);
      board(out, edge.a, edge.b, edge.out, -edge.overhang, BOARD_IN, -0.13, -0.13, { front: false, top: false, left: false, right: false });
    }
    if (gutter && isLowEave(plan, edge)) {
      out.material(SURFACE.metal, gutterColor, plan.seed);
      board(out, a, b, edge.out, BOARD_OUT, GUTTER_OUT, -0.12, 0.0);
    }
  }
}

/** A bent sheet over the line where two roof planes meet. */
function ridgeCap(out: MeshWriter, { a, b, kind, slope }: RoofEdge): void {
  const along = direction(flat(a), flat(b));
  const side: Vec2 = [-along[1], along[0]];
  // Planes fall away more gently when seen across a hip, which runs at 45 degrees to them.
  const fall = kind === 'hip' ? slope * 0.7 : slope;
  const half = kind === 'hip' ? 0.13 : 0.17;
  const lift = 0.045;
  for (const s of [1, -1]) {
    const [p, q] = s > 0 ? [a, b] : [b, a];
    const low = (end: Vec3) => at(move(flat(end), side, s * half), end[1] + lift - half * fall);
    const high = (end: Vec3) => at(flat(end), end[1] + lift);
    const length = distance(flat(p), flat(q));
    out.face([low(p), low(q), high(q), high(p)], [[0, 0], [length, 0], [length, half], [0, half]]);
  }
}

/** Height of the roof above a point, or undefined next to it. */
function roofHeight({ planes }: RoofParts, [x, z]: Vec2): number | undefined {
  let best: number | undefined;
  for (const plane of planes) {
    if (!insideRing([x, z], plane.map(flat))) continue;
    const [nx, ny, nz] = faceNormal(plane);
    const o = plane[0]!;
    const y = o[1] - (nx * (x - o[0]) + nz * (z - o[2])) / ny;
    if (best === undefined || y > best) best = y;
  }
  return best;
}

/** Solar panels and spinning vents, which are large enough to see from afar. */
function roofMachines(out: MeshWriter, plan: BuildingPlan, parts: RoofParts): void {
  const { id, seed, areaM2 } = plan;
  const large = areaM2 > 300;
  if (large) {
    const ridges = parts.edges.filter((edge) => edge.kind === 'ridge' && distance(flat(edge.a), flat(edge.b)) > 8);
    let left = 8;
    for (const { a, b, slope } of ridges) {
      const side = outward(flat(a), flat(b));
      const count = Math.min(left, Math.floor(distance(flat(a), flat(b)) / 9));
      left -= count;
      for (let k = 0; k < count; k++) {
        const [x, z] = move(lerp2(flat(a), flat(b), (k + 0.5) / count), side, 2.2);
        const y = a[1] - 2.2 * slope;
        out.material(SURFACE.metal, GALVANIZED, seed);
        drum(out, x, z, y - 0.3, y + 0.35, 0.22, 6);
        drum(out, x, z, y + 0.35, y + 0.62, 0.34, 8, 0.38);
        drum(out, x, z, y + 0.62, y + 0.8, 0.38, 8, 0.12);
      }
    }
  } else if (areaM2 < 45 || seeded(id, 2020) > 0.1) return;
  // Panels lie on the plane that faces south, which is +z.
  const plane = parts.planes.filter((p) => p.length === 4).sort((p, q) => faceNormal(q)[2] - faceNormal(p)[2])[0];
  if (!plane || (large && seeded(id, 2020) > 0.3)) return;
  const [e0, e1, r1, r0] = plane as [Vec3, Vec3, Vec3, Vec3];
  const width = distance(flat(e0), flat(e1));
  const depth = Math.hypot(...([0, 1, 2] as const).map((k) => r0[k] - e0[k]));
  const rows = Math.min(large ? 4 : 2, Math.floor((depth - 1) / 1.8));
  const columns = Math.min(large ? 14 : 5, Math.floor((width - 2) / 1.1));
  if (rows < 1 || columns < 2) return;
  const n = faceNormal(plane);
  const mix = (p: Vec3, q: Vec3, t: number): Vec3 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
  const place = (s: number, t: number, lift: number): Vec3 => {
    const p = mix(mix(e0, e1, s), mix(r0, r1, s), t);
    return [p[0] + n[0] * lift, p[1] + n[1] * lift, p[2] + n[2] * lift];
  };
  for (let row = 0; row < rows; row++) {
    for (let from = 0; from < columns; from += large ? 7 : 1) {
      const count = large ? Math.min(7, columns - from) : 1;
      const s0 = (1 + from * 1.1) / width;
      const s1 = s0 + (count * 1.1 - 0.05) / width;
      const [t0, t1] = [(0.6 + row * 1.8) / depth, (0.6 + row * 1.8 + 1.72) / depth];
      const [low, high] = [0.03, 0.12];
      out.material(SURFACE.glass, [5, 10, 26], seed);
      out.face([place(s0, t0, high), place(s1, t0, high), place(s1, t1, high), place(s0, t1, high)], [[0, 0], [count, 0], [count, 1.7], [0, 1.7]]);
      out.material(SURFACE.metal, GALVANIZED, seed);
      out.face([place(s0, t0, low), place(s1, t0, low), place(s1, t0, high), place(s0, t0, high)], []);
      out.face([place(s0, t1, low), place(s0, t0, low), place(s0, t0, high), place(s0, t1, high)], []);
      out.face([place(s1, t0, low), place(s1, t1, low), place(s1, t1, high), place(s1, t0, high)], []);
    }
  }
}

function roofClutter(out: MeshWriter, plan: BuildingPlan, parts: RoofParts): void {
  const { id, seed, style, areaM2 } = plan;
  if (!hasSoffit(plan)) rafterEnds(out, plan, parts);
  const planes = parts.planes.filter((p) => p.length === 4);
  if (planes.length === 0) return;
  /** A point on a roof plane, s along it and t from the eave to the ridge. */
  const spot = (plane: readonly Vec3[], s: number, t: number): Vec2 => lerp2(lerp2(flat(plane[0]!), flat(plane[1]!), s), lerp2(flat(plane[3]!), flat(plane[2]!), s), t);
  const plane = pickFrom(planes, seeded(id, 2030));

  if (style.wall !== 'industrial' && areaM2 > 20 && seeded(id, 2031) < 0.65) {
    const p = spot(plane, 0.15 + 0.3 * seeded(id, 2032), 0.6);
    const y = roofHeight(parts, p);
    if (y !== undefined) {
      out.material(SURFACE.metal, seeded(id, 2033) < 0.5 ? GALVANIZED : [158, 156, 148], seed);
      drum(out, p[0], p[1], y - 0.2, y + 0.55, 0.055, 6);
      drum(out, p[0], p[1], y + 0.6, y + 0.72, 0.12, 6, 0.03);
      out.material(SURFACE.metal, DARK_STEEL, seed);
      drum(out, p[0], p[1], y - 0.1, y + 0.05, 0.13, 6, 0.07);
    }
  }
  if (style.wall !== 'industrial' && seeded(id, 2034) < 0.3) {
    const p = spot(plane, 0.72 + 0.15 * seeded(id, 2035), 0.75);
    const y = roofHeight(parts, p);
    if (y !== undefined) antenna(out, plan, at(p, y));
  } else if (seeded(id, 2036) < 0.3) {
    const p = spot(plane, 0.75, 0.3);
    const y = roofHeight(parts, p);
    if (y !== undefined) dish(out, plan, at(p, y));
  }
  // Tires and blocks keep old sheets down in a storm.
  if (style.roofFinish === 0 && areaM2 < 130 && seeded(id, 2037) < 0.4) {
    for (let k = 0; k < 7; k++) {
      const p = spot(planes[k % planes.length]!, 0.1 + 0.8 * seeded(id, 2040 + 2 * k), 0.2 + 0.6 * seeded(id, 2041 + 2 * k));
      const y = roofHeight(parts, p);
      if (y === undefined) continue;
      if (k % 3 === 0) {
        out.material(SURFACE.plain, RUBBER, seed);
        tire(out, at(p, y + 0.02), 0.3);
      } else {
        out.material(SURFACE.masonry, BARE_BLOCK, seed, 1, 1);
        const angle = 6 * seeded(id, 2060 + k);
        post(out, p, [Math.cos(angle), Math.sin(angle)], 0.17, 0.38, y - 0.08, y + 0.17);
      }
    }
  }
}

function tire(out: MeshWriter, [x, y, z]: Vec3, radius: number): void {
  drum(out, x, z, y - 0.1, y + 0.13, radius, 9, radius * 0.92);
}

/** The ends of rafters under the eaves and of purlins under the gable. */
function rafterEnds(out: MeshWriter, plan: BuildingPlan, { edges }: RoofParts): void {
  out.material(SURFACE.wood, TIMBER, plan.seed);
  let left = plan.style.wall === 'industrial' ? 0 : 48;
  for (const { kind, a, b, out: away, slope, overhang } of edges) {
    if (overhang < 0.15 || kind === 'ridge' || kind === 'hip') continue;
    const length = distance(flat(a), flat(b));
    const eave = kind === 'eave';
    const rises = eave ? (a[1] > plan.levels.eave + 0.05 ? -slope : slope) : 0;
    const along = direction(flat(a), flat(b));
    const count = Math.min(left, Math.max(2, Math.round(length / (eave ? 0.85 : 1.2))));
    for (let k = 0; k < count; k++, left--) {
      const t = (k + 0.5) / count;
      const p = lerp2(flat(a), flat(b), t);
      const y = a[1] + (b[1] - a[1]) * t - 0.09;
      const end = move(p, away, -0.03);
      const root = move(p, away, -overhang - 0.02);
      // The sheet hides the upper side.
      const start = at(move(root, along, -0.035), y + (overhang - 0.03) * rises - 0.055);
      board(out, start, at(move(end, along, -0.035), y - 0.055), along, 0, 0.07, 0, 0.11, { top: false, left: false, right: false, back: true });
    }
  }
}

/** A television aerial on a pole. */
function antenna(out: MeshWriter, plan: BuildingPlan, base: Vec3): void {
  const angle = 0.6 + 0.8 * seeded(plan.id, 2070);
  const boom: Vec2 = [Math.cos(angle), Math.sin(angle)];
  const cross: Vec2 = [-boom[1], boom[0]];
  const y = base[1] + 2 + 0.9 * seeded(plan.id, 2071);
  const p = flat(base);
  out.material(SURFACE.metal, GALVANIZED, plan.seed);
  bar(out, at(p, base[1] - 0.2), at(p, y + 0.12), 0.045);
  bar(out, at(move(p, boom, -0.75), y), at(move(p, boom, 0.75), y), 0.03);
  for (let k = 0; k < 6; k++) {
    const center = move(p, boom, -0.7 + k * 0.28);
    const half = 0.52 - k * 0.045;
    bar(out, at(move(center, cross, -half), y + 0.02), at(move(center, cross, half), y + 0.02), 0.018);
  }
  // Two stays keep it upright.
  for (const s of [1, -1]) bar(out, at(p, y - 0.7), at(move(p, cross, s * 1.1), base[1] - 0.15), 0.012);
}

/** A satellite dish on a short arm. It looks up to the southwest, like its neighbors. */
function dish(out: MeshWriter, plan: BuildingPlan, base: Vec3): void {
  const center: Vec3 = [base[0], base[1] + 0.75, base[2]];
  const [ax, ay, az] = [-0.5, 0.62, 0.6];
  const right: Vec3 = [az / 0.78, 0, -ax / 0.78];
  const up: Vec3 = [ay * right[2], az * right[0] - ax * right[2], -ay * right[0]];
  const radius = 0.38;
  const rim = Array.from({ length: 10 }, (_, k): Vec3 => {
    const [c, s] = [Math.cos((k * Math.PI) / 5) * radius, Math.sin((k * Math.PI) / 5) * radius];
    return [center[0] + ax * 0.12 + right[0] * c + up[0] * s, center[1] + ay * 0.12 + up[1] * s, center[2] + az * 0.12 + right[2] * c + up[2] * s];
  });
  out.material(SURFACE.metal, [170, 170, 166], plan.seed);
  rim.forEach((p, k) => out.face([center, p, rim[(k + 1) % 10]!], []));
  out.material(SURFACE.metal, DARK_STEEL, plan.seed);
  bar(out, [base[0], base[1] - 0.15, base[2]], center, 0.05);
  const eye: Vec3 = [center[0] + ax * 0.45, center[1] + ay * 0.45, center[2] + az * 0.45];
  bar(out, rim[7]!, eye, 0.025);
  bar(out, eye, [eye[0] - ax * 0.1, eye[1] - ay * 0.1, eye[2] - az * 0.1], 0.07, 0.07, true);
}

// ---- Flat roofs ----

/** The cap on the parapet, its inner side, and a band around the edge of the slab. */
function deckEdge(out: MeshWriter, plan: BuildingPlan): void {
  const { ring, style, levels, seed } = plan;
  const deck = levels.eave;
  const top = deck + (plan.parapet ? style.parapetM : 0);
  const loop = (r0: readonly Vec2[], y0: number, r1: readonly Vec2[], y1: number) => {
    ring.forEach((_, i) => {
      const k = (i + 1) % ring.length;
      const length = distance(r0[i]!, r0[k]!);
      const high = Math.max(Math.abs(y1 - y0), distance(r0[i]!, r1[i]!));
      out.face([at(r0[i]!, y0), at(r0[k]!, y0), at(r1[k]!, y1), at(r1[i]!, y1)], [[0, 0], [length, 0], [length, high], [0, high]]);
    });
  };
  const wide = inset(ring, -0.07);
  if (!wide) return;
  const trim = plan.style.wall === 'industrial' ? GALVANIZED : trimColor(plan);
  if (plan.parapet) {
    const thick = inset(ring, 0.2);
    const inner = inset(ring, 0.25);
    if (!thick || !inner) return;
    out.material(SURFACE.plain, style.wallColor, seed);
    loop(thick, top, thick, deck);
    const plain = seeded(plan.id, 2100) < 0.5;
    out.material(plain ? SURFACE.concrete : SURFACE.trim, plain ? CONCRETE : trim, seed);
    loop(ring, top - 0.02, wide, top - 0.02);
    loop(wide, top - 0.02, wide, top + 0.1);
    loop(wide, top + 0.1, inner, top + 0.1);
    loop(inner, top + 0.1, inner, top - 0.02);
  }
  // The band stays clear of the cap where the parapet is low.
  const band = plan.parapet ? deck - 0.08 : deck + 0.03;
  const ledge = inset(ring, plan.parapet ? -0.055 : -0.16);
  if (!ledge) return;
  out.material(SURFACE.concrete, seeded(plan.id, 2101) < 0.5 ? CONCRETE : style.wallColor, seed);
  loop(ring, band - 0.22, ledge, band - 0.2);
  loop(ledge, band - 0.2, ledge, band);
  if (plan.parapet) loop(ledge, band, ring, band + 0.03);
  else {
    const rim = inset(ring, 0.05);
    if (rim) loop(ledge, band, rim, band);
  }
}

function deckStructures(out: MeshWriter, plan: BuildingPlan, roof: Rooftop): void {
  const { id, seed, style, levels, ring, areaM2 } = plan;
  const deck = levels.eave;
  const { hut, tank, canopy, units, along } = roof;
  const across: Vec2 = [-along[1], along[0]];
  if (hut) {
    const slab = deckRing(hut, 0.28);
    out.material(SURFACE.concrete, style.roofColor, seed);
    slab.forEach((a, i) => board(out, at(a, deck + hut.heightM), at(slab[(i + 1) % 4]!, deck + hut.heightM), outward(a, slab[(i + 1) % 4]!), -0.28, 0, 0, HUT_SLAB_M, { top: false, left: false, right: false }));
    // The door opens toward the middle of the deck.
    const center = middle(ring);
    const toward = (center[0] - hut.center[0]) * along[0] + (center[1] - hut.center[1]) * along[1] > 0 ? 1 : -1;
    const facing: Vec2 = [along[0] * toward, along[1] * toward];
    const f: WallFrame = { a: move(hut.center, facing, hut.halfLength), y: deck, along: [facing[1], -facing[0]], out: facing };
    out.material(SURFACE.trim, accentColor(plan), seed);
    block(out, f, -0.42, 0.42, 0.03, 1.95, 0, 0.04, { bottom: false });
    out.material(SURFACE.concrete, CONCRETE, seed);
    block(out, f, -0.7, 0.7, 0, 0.12, 0, 0.35, { bottom: false });
    block(out, f, -0.6, 0.6, 2.02, 2.1, 0, 0.45);
  }
  if (tank) waterTank(out, plan, at(tank.center, deck), along, tank.standM, tank.heightM, tank.radius, tank.steel);
  if (canopy) {
    const [q0, q1, q2, q3] = canopy.quad;
    const heights = [canopy.low, canopy.low, canopy.high, canopy.high];
    const spans = Math.max(1, Math.round(distance(q0, q1) / 3.2));
    out.material(SURFACE.metal, seeded(id, 2110) < 0.5 ? DARK_STEEL : REBAR, seed);
    for (let k = 0; k <= spans; k++) {
      const s = 0.02 + (0.96 * k) / spans;
      const front = lerp2(q0, q1, s);
      const back = lerp2(q3, q2, s);
      const [p, q] = [lerp2(front, back, 0.05), lerp2(front, back, 0.95)];
      const rise = canopy.high - canopy.low;
      post(out, p, along, 0.09, 0.09, deck, canopy.low + 0.05 * rise - 0.08, { top: false, bottom: false });
      post(out, q, along, 0.09, 0.09, deck, canopy.low + 0.95 * rise - 0.08, { top: false, bottom: false });
      bar(out, at(p, canopy.low + 0.05 * rise - 0.08), at(q, canopy.low + 0.95 * rise - 0.08), 0.06, 0.1);
    }
    out.material(SURFACE.trim, trimColor(plan), seed);
    canopy.quad.forEach((a, i) => {
      const k = (i + 1) % 4;
      board(out, at(a, heights[i]!), at(canopy.quad[k]!, heights[k]!), outward(a, canopy.quad[k]!), -0.02, 0.03, -0.11, 0.03);
    });
  }
  if (!hut && !canopy && areaM2 < 260 && ringArea(ring) > 24 && plan.storeys <= 3 && style.wall !== 'industrial' && seeded(id, 2111) < 0.45) {
    for (const p of columnStubs(plan)) {
      out.material(SURFACE.concrete, CONCRETE, seed);
      post(out, p, along, 0.3, 0.3, deck, deck + 0.75 + style.parapetM * 0.6);
    }
  }
  units.forEach((unit, k) => {
    out.material(SURFACE.metal, UNIT_COLOR, seed);
    const y = deck + unit.heightM;
    if (k >= shellUnits(plan)) post(out, unit.center, unit.along, unit.halfWidth * 2, unit.halfLength * 2, deck, y);
    const fan = unit.halfWidth * 0.56;
    post(out, unit.center, unit.along, unit.halfWidth * 2 + 0.1, unit.halfLength * 2 + 0.1, y - 0.12, y + 0.05);
    drum(out, unit.center[0], unit.center[1], y + 0.05, y + 0.22, fan, 8);
    out.material(SURFACE.metal, DARK_STEEL, seed);
    drum(out, unit.center[0], unit.center[1], y + 0.17, y + 0.235, fan * 0.8, 8);
  });
  const heater = move(middle(ring), across, 0.8);
  if (!canopy && areaM2 > 40 && areaM2 < 400 && style.wall === 'house' && seeded(id, 2112) < 0.25 && deckIsFree(plan, roof, heater, 1.5)) {
    solarHeater(out, plan, at(heater, deck));
  }
}

/** Whether a circle on the deck is clear of its edge, the hut and the tank. */
function deckIsFree({ ring }: BuildingPlan, { along, hut, tank }: Rooftop, p: Vec2, radius: number): boolean {
  const across: Vec2 = [-along[1], along[0]];
  return [along, across].every((d) => insideRing(move(p, d, radius), ring) && insideRing(move(p, d, -radius), ring))
    && !(hut && distance(p, hut.center) < 2.1 + radius) && !(tank && distance(p, tank.center) < 0.9 + radius);
}

/** Columns left ready for a further storey: near the corners, inside the parapet. */
function columnStubs(plan: BuildingPlan): Vec2[] {
  const inner = inset(plan.ring, 0.42);
  return inner && inner.length <= 6 ? inner : [];
}

/** A drum on a stand with four legs, with its lid and pipe. */
function waterTank(out: MeshWriter, plan: BuildingPlan, base: Vec3, along: Vec2, standM: number, heightM: number, radius: number, steel: boolean, foot = 0): void {
  const { seed, id } = plan;
  const [x, y, z] = base;
  const across: Vec2 = [-along[1], along[0]];
  const top = y + standM;
  const concrete = foot === 0 && seeded(id, 2120) < 0.4;
  const leg = concrete ? 0.2 : 0.08;
  const reach = radius * 0.8;
  out.material(concrete ? SURFACE.concrete : SURFACE.metal, concrete ? CONCRETE : REBAR, seed);
  const legs = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([s, t]) => move(move([x, z], along, s * reach), across, t * reach));
  for (const p of legs) post(out, p, along, leg, leg, y - foot, top - 0.1, { top: false, bottom: false });
  if (!concrete && standM > 0.7) {
    const steps = Math.max(1, Math.round((standM - 0.4) / 1.4));
    for (let k = 0; k < steps; k++) {
      const [y0, y1] = [y + 0.15 + ((standM - 0.3) * k) / steps, y + 0.15 + ((standM - 0.3) * (k + 1)) / steps];
      legs.forEach((p, i) => bar(out, at(p, i % 2 === k % 2 ? y0 : y1), at(legs[(i + 1) % 4]!, i % 2 === k % 2 ? y1 : y0), 0.04));
    }
  }
  post(out, [x, z], along, radius * 2 + 0.2, radius * 2 + 0.2, top - 0.1, top - 0.015, { bottom: true });
  const color = steel ? STEEL_TANK : BLUE_TANK;
  out.material(steel ? SURFACE.metal : SURFACE.plain, color, seed);
  drum(out, x, z, top, top + heightM, radius + 0.02, 12);
  // Ribs around it, then a domed top.
  for (const t of [0.3, 0.62, 0.94]) drum(out, x, z, top + heightM * t - 0.04, top + heightM * t + 0.04, radius + 0.05, 12);
  drum(out, x, z, top + heightM, top + heightM + 0.2, radius, 12, radius * 0.35);
  out.material(SURFACE.plain, steel ? [120, 122, 122] : [6, 14, 30], seed);
  drum(out, x, z, top + heightM + 0.19, top + heightM + 0.27, radius * 0.38, 8);
  out.material(SURFACE.metal, [120, 122, 118], seed);
  const pipe = move([x, z], along, -radius - 0.1);
  bar(out, at(pipe, y - foot), at(pipe, top + 0.15), 0.05);
}

/** A tilted panel with a drum along its upper edge. */
function solarHeater(out: MeshWriter, plan: BuildingPlan, [x, y, z]: Vec3): void {
  const [w, low, high, d] = [1.0, 0.35, 1.15, 0.8];
  out.material(SURFACE.glass, [6, 9, 18], plan.seed);
  out.face([[x - w, y + low, z + d], [x + w, y + low, z + d], [x + w, y + high, z - d], [x - w, y + high, z - d]], [[0, 0], [2, 0], [2, 1.8], [0, 1.8]]);
  out.material(SURFACE.metal, GALVANIZED, plan.seed);
  bar(out, [x - w, y + low - 0.03, z + d], [x + w, y + low - 0.03, z + d], 0.08);
  for (const s of [-w, w]) {
    bar(out, [x + s, y + low - 0.03, z + d], [x + s, y + high - 0.03, z - d], 0.08);
    bar(out, [x + s, y, z - d], [x + s, y + high, z - d], 0.05);
    bar(out, [x + s, y, z + d], [x + s, y + low, z + d], 0.05);
  }
  bar(out, [x - w - 0.1, y + high + 0.16, z - d - 0.1], [x + w + 0.1, y + high + 0.16, z - d - 0.1], 0.4, 0.4, true);
}

function deckClutter(out: MeshWriter, plan: BuildingPlan, roof: Rooftop): void {
  const { id, seed, style, ring, areaM2 } = plan;
  if (style.wall === 'industrial' || style.wall === 'mall' || areaM2 > 600) return;
  const deck = plan.levels.eave;
  const { along, canopy, hut } = roof;
  const across: Vec2 = [-along[1], along[0]];
  if (!hut && !canopy && areaM2 < 260 && ringArea(ring) > 24 && plan.storeys <= 3 && seeded(id, 2111) < 0.45) {
    out.material(SURFACE.metal, REBAR, seed);
    const top = deck + 0.75 + style.parapetM * 0.6;
    for (const p of columnStubs(plan)) {
      for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        const q = move(move(p, along, s * 0.1), across, t * 0.1);
        bar(out, at(q, top - 0.02), at(move(q, along, s * 0.05), top + 0.55 + 0.25 * seeded(id, 2130 + s + 2 * t)), 0.025);
      }
    }
  }
  const center = middle(ring);
  if (areaM2 > 30 && seeded(id, 2131) < 0.5) {
    // A clothes line across the deck.
    const from = move(move(center, along, -1.8), across, -0.7);
    const to = move(move(center, along, 1.8), across, -0.7);
    if ([from, to, center].every((p) => deckIsFree(plan, roof, p, 0.5))) {
      out.material(SURFACE.metal, REBAR, seed);
      for (const p of [from, to]) {
        bar(out, at(p, deck), at(p, deck + 1.75), 0.05);
        bar(out, at(move(p, across, -0.35), deck + 1.7), at(move(p, across, 0.35), deck + 1.7), 0.04);
      }
      for (const s of [-0.3, 0.3]) {
        out.material(SURFACE.metal, DARK_STEEL, seed);
        bar(out, at(move(from, across, s), deck + 1.72), at(move(to, across, s), deck + 1.72), 0.012);
        let x = 0.3;
        for (let k = 0; x < 3.1; k++) {
          const salt = 2140 + k * 3 + (s > 0 ? 40 : 0);
          const wide = 0.35 + 0.5 * seeded(id, salt);
          const long = 0.5 + 0.6 * seeded(id, salt + 1);
          if (x + wide > 3.4) break;
          const p = move(move(from, along, x), across, s);
          const q = move(p, along, wide);
          out.material(SURFACE.cloth, pickFrom(LAUNDRY, seeded(id, salt + 2)), seed, 1, seeded(id, salt + 2) * 7 % 1 < 0.3 ? 1 : 0);
          out.face([at(move(p, across, 0.05), deck + 1.7 - long), at(move(q, across, 0.03), deck + 1.7 - long), at(q, deck + 1.71), at(p, deck + 1.71)], [[0, 0], [wide, 0], [wide, long], [0, long]]);
          x += wide + 0.08;
        }
      }
    }
  }
  const corner = move(move(center, along, 1.2), across, 1.1);
  if (!canopy && deckIsFree(plan, roof, corner, 0.4)) (seeded(id, 2132) < 0.5 ? antenna : dish)(out, plan, at(corner, deck));
  // Plants along the inside of the parapet.
  const rail = inset(ring, 0.5);
  if (rail && seeded(id, 2133) < 0.5) {
    for (let k = 0; k < 5; k++) {
      const p = lerp2(rail[k % 2]!, rail[(k % 2) + 1]!, 0.2 + 0.6 * seeded(id, 2150 + k));
      if (deckIsFree(plan, roof, p, 0.2)) pot(out, plan, at(p, deck), 2160 + 12 * k);
    }
  }
}

// ---- Things in the yard ----

function pot(out: MeshWriter, plan: BuildingPlan, [x, y, z]: Vec3, salt: number): void {
  const size = 0.75 + 0.6 * seeded(plan.id, salt);
  out.material(SURFACE.plain, pickFrom(POTS, seeded(plan.id, salt + 1)), plan.seed);
  drum(out, x, z, y - 0.03, y + 0.26 * size, 0.1 * size, 7, 0.16 * size);
  bush(out, plan, [x, y + 0.24 * size, z], 0.24 * size, (0.4 + 0.45 * seeded(plan.id, salt + 2)) * size, 8, salt + 3);
}

/** Whether a thing may stand on the ground here. */
const free = (plan: BuildingPlan, p: Vec2, margin = 0): boolean =>
  plan.site.roadDistance(p[0], p[1]) >= 1.65 + margin && plan.site.water(p[0], p[1]) < 1 && !plan.site.occupied(p[0], p[1], plan.id) && !insideRing(p, plan.ring);

/** Pots, drums, benches and stacked blocks along the walls, clear of doors and windows. */
function yardThings(out: MeshWriter, plan: BuildingPlan, openings: readonly PlacedOpening[]): void {
  const { id, seed, style } = plan;
  if (style.wall === 'mall' || style.wall === 'office') return;
  let left = style.wall === 'industrial' ? 5 : 7;
  for (const wall of plan.walls) {
    if (wall.blind || wall.inner || wall.length < 2.4) continue;
    const f = wallFrame(plan, wall);
    const door = wall.doorBay < BLIND_WALL ? (wall.doorBay + 0.5) * wall.bayM : undefined;
    const steps = Math.min(10, Math.floor((wall.length - 0.8) / 0.95));
    for (let k = 0; k < steps && left > 0; k++) {
      const salt = 2200 + wall.index * 90 + k * 8;
      const roll = seeded(id, salt);
      if (roll > (wall.front ? 0.5 : 0.36)) continue;
      const x = 0.75 + k * 0.95;
      if (door !== undefined && Math.abs(x - door) < 1.7) continue;
      const open = openings.filter((o) => o.wall === wall && o.floor === 0 && o.x0 < x + 0.45 && o.x1 > x - 0.45);
      if (open.some((o) => o.y0 < 0.6)) continue;
      const center = move(move(f.a, f.along, x), f.out, 0.42);
      if (![-0.5, 0, 0.5].every((s) => [0, 0.45].every((d) => free(plan, move(move(center, f.along, s), f.out, d))))) continue;
      const y = plan.ground(...center);
      // Above the floor the thing would hang in front of a window, and far below it the yard is a slope.
      if (Math.abs(y - plan.levels.floor) > 1.2) continue;
      yardThing(out, plan, { ...f, a: center, y }, wall.front, open.length > 0, salt + 1);
      left--;
    }
  }
  if (style.wall === 'house') {
    const front = plan.walls.find((wall) => wall.front);
    if (front && front.length > 3 && !openings.some((o) => o.wall === front && o.x0 < 0.75 && o.y0 < 1.5 && o.y1 > 0.9)) {
      // Electricity meter with its pipe up the wall.
      const f = wallFrame(plan, front);
      out.material(SURFACE.metal, [130, 130, 124], seed);
      block(out, f, 0.42, 0.66, 1.25, 1.62, 0, 0.12);
      drum(out, ...flat(onWall(f, 0.54, 0, 0.13)), f.y + 1.42, f.y + 1.55, 0.075, 8);
      bar(out, onWall(f, 0.54, 1.62, 0.04), onWall(f, 0.54, Math.min(plan.levels.storeyM * 0.9, front.topA - f.y - 0.3), 0.04), 0.035);
    }
  }
}

function yardThing(out: MeshWriter, plan: BuildingPlan, f: WallFrame, front: boolean, low: boolean, salt: number): void {
  const { id, seed } = plan;
  const roll = seeded(id, salt);
  const p = (x: number, y: number, d: number) => onWall(f, x, y, d);
  if (front ? roll < 0.62 : roll < 0.28) {
    for (let k = 0; k < 3; k++) {
      if (seeded(id, salt + 200 + k) < 0.75) pot(out, plan, p(-0.32 + k * 0.32, 0, -0.12 + 0.1 * seeded(id, salt + 210 + k)), salt + 220 + 11 * k);
    }
  } else if (roll < 0.72 && front) {
    // Bench.
    out.material(SURFACE.wood, TIMBER, seed);
    block(out, f, -0.55, 0.55, 0.4, 0.46, -0.18, 0.18, { back: true });
    for (const x of [-0.46, 0.4]) block(out, f, x, x + 0.06, -0.05, 0.4, -0.15, 0.15, { back: true, top: false, bottom: false });
  } else if (roll < 0.48) {
    const color = pickFrom<Rgb>([BLUE_TANK, REBAR, [16, 56, 30], [130, 128, 120]], seeded(id, salt + 300));
    out.material(color === REBAR ? SURFACE.metal : SURFACE.plain, color, seed);
    const [x, y, z] = p(0, 0, 0);
    drum(out, x, z, y - 0.05, y + 0.86, 0.28, 10);
    for (const h of [0.28, 0.57, 0.84]) drum(out, x, z, y + h - 0.02, y + h + 0.02, 0.3, 10);
  } else if (roll < 0.7) {
    // Stacked hollow blocks.
    out.material(SURFACE.masonry, BARE_BLOCK, seed, 1, 1);
    const rows = low ? 3 : 5;
    for (let row = 0; row < rows; row++) {
      const cut = row * 0.09 * seeded(id, salt + 310 + row);
      block(out, f, -0.4 + cut, 0.42 - cut, row * 0.2 - (row ? 0 : 0.06), row * 0.2 + 0.195, -0.26, 0.14, { back: false, bottom: false });
    }
  } else if (roll < 0.84) {
    // Leaning boards or roof sheets.
    out.material(SURFACE.wood, TIMBER, seed);
    for (let k = 0; k < 5; k++) {
      const x = -0.38 + k * 0.17;
      const h = low ? 0.85 : 1.5 + 0.8 * seeded(id, salt + 320 + k);
      bar(out, p(x, -0.03, 0.1 + 0.03 * k), p(x + 0.12 * seeded(id, salt + 330 + k), h, -0.35), 0.13, 0.03);
    }
  } else if (roll < 0.93) {
    // Gas cylinder.
    out.material(SURFACE.metal, pickFrom<Rgb>([[110, 14, 10], [14, 50, 100], [130, 130, 126]], seeded(id, salt + 340)), seed);
    const [x, y, z] = p(0, 0, 0);
    drum(out, x, z, y - 0.03, y + 0.5, 0.17, 9);
    drum(out, x, z, y + 0.5, y + 0.6, 0.17, 9, 0.07);
    drum(out, x, z, y + 0.6, y + 0.72, 0.09, 6);
  } else {
    // Dog house.
    out.material(SURFACE.wood, [96, 70, 44], seed);
    block(out, f, -0.4, 0.4, -0.05, 0.55, -0.3, 0.3, { bottom: false, top: false });
    out.material(SURFACE.plain, [6, 5, 4], seed);
    block(out, f, -0.16, 0.16, 0.02, 0.4, 0.3, 0.315, { bottom: false });
    out.material(SURFACE.metalRoof, plan.style.roofColor, seed);
    out.face([p(-0.48, 0.5, 0.42), p(0.48, 0.5, 0.42), p(0.48, 0.78, 0), p(-0.48, 0.78, 0)], [[0, 0.5], [1, 0.5], [1, 0], [0, 0]]);
    out.face([p(0.48, 0.5, -0.36), p(-0.48, 0.5, -0.36), p(-0.48, 0.78, 0), p(0.48, 0.78, 0)], [[0, 0.5], [1, 0.5], [1, 0], [0, 0]]);
  }
}

/** A low strip of concrete around the foot of the walls. */
function apron(out: MeshWriter, plan: BuildingPlan, openings: readonly PlacedOpening[]): void {
  const { id, seed, ground } = plan;
  const depth = 0.05 + 0.06 * seeded(id, 2400);
  const rise = 0.1 + 0.16 * seeded(id, 2401);
  out.material(SURFACE.concrete, CONCRETE, seed);
  let left = 60;
  for (const wall of plan.walls) {
    if (wall.inner || wall.length < 0.6) continue;
    const f = wallFrame(plan, wall);
    const doors = openings.filter((o) => o.wall === wall && o.floor === 0 && o.y0 < 0.1).map((o) => [o.x0 - 0.12, o.x1 + 0.12] as const).sort((p, q) => p[0] - q[0]);
    let x = -depth;
    for (const [from, to] of [...doors, [wall.length + depth, Infinity] as const]) {
      const count = Math.min(left, Math.ceil((from - x) / 5));
      for (let k = 0; k < count && from - x > 0.1; k++, left--) {
        const [p, q] = [x + ((from - x) * k) / count, x + ((from - x) * (k + 1)) / count].map((s) => {
          const spot = move(f.a, f.along, s);
          return at(spot, ground(...move(spot, f.out, 0.1)));
        }) as [Vec3, Vec3];
        if (plan.site.water(p[0], p[2]) >= 1 || plan.site.water(q[0], q[2]) >= 1) continue;
        board(out, p, q, f.out, 0, depth, -0.3, rise, { bottom: false, left: k === 0, right: k === count - 1 });
      }
      x = Math.max(x, to);
    }
  }
}

/** Pipes from the gutter or the deck down to the ground, close to the corners and clear of the windows. */
function downpipes(out: MeshWriter, plan: BuildingPlan, { edges }: RoofParts, openings: readonly PlacedOpening[]): void {
  const { id, seed, levels, style } = plan;
  if (plan.pieces ? !hasGutter(plan) : seeded(id, 2010) > 0.75) return;
  const color: Rgb = plan.pieces && seeded(id, 2012) >= 0.5 ? trimColor(plan) : seeded(id, 2410) < 0.5 ? [156, 154, 146] : GALVANIZED;
  let left = 4;
  for (const wall of plan.walls) {
    if (left === 0) return;
    if (wall.blind || wall.inner || wall.length < 2) continue;
    const eave = plan.pieces && edges.find((edge) => isLowEave(plan, edge) && runsAlong(edge, wall));
    if (plan.pieces && !eave) continue;
    const spots = [0.2, wall.length - 0.2];
    if (seeded(id, 2420 + wall.index) < 0.5) spots.reverse();
    const x = spots.find((s) => !openings.some((o) => o.wall === wall && o.x0 - 0.14 < s && o.x1 + 0.14 > s));
    if (x === undefined) continue;
    const f = wallFrame(plan, wall);
    const [px, pz] = move(move(f.a, f.along, x), f.out, 0.1);
    if (plan.site.occupied(px, pz, id) || plan.site.water(px, pz) >= 1) continue;
    const foot = plan.ground(px, pz) - f.y;
    const deck = levels.eave - f.y;
    const w = 0.09;
    out.material(SURFACE.metal, color, seed);
    let top = deck - 0.45;
    if (eave) {
      const over = eave.overhang + 0.1;
      const y = eave.a[1] - f.y - 0.1;
      top = Math.min(top, y - 0.12 - over * 0.5);
      bar(out, onWall(f, x, y, over), onWall(f, x, y - 0.12, over), w);
      bar(out, onWall(f, x, y - 0.1, over), onWall(f, x, top, 0.09), w);
    } else {
      // A box that collects the water from a hole in the parapet.
      block(out, f, x - 0.13, x + 0.13, top, top + 0.26, 0.015, 0.2);
      block(out, f, x - 0.07, x + 0.07, top + 0.3, deck + (plan.parapet ? 0.1 : -0.02), 0, 0.13);
    }
    bar(out, onWall(f, x, top + 0.03, 0.09), onWall(f, x, foot + 0.22, 0.09), w);
    bar(out, onWall(f, x, foot + 0.25, 0.085), onWall(f, x, foot + 0.1, 0.24), w, w, true);
    out.material(SURFACE.metal, style.wall === 'industrial' ? GALVANIZED : DARK_STEEL, seed);
    for (let y = foot + 0.8; y < top - 0.1; y += 1.9) block(out, f, x - 0.075, x + 0.075, y, y + 0.05, 0, 0.15);
    left--;
  }
}

const runsAlong = (edge: RoofEdge, wall: WallPlan): boolean => {
  const p = lerp2(wall.a, wall.b, 0.5);
  const off = (p[0] - edge.a[0]) * edge.out[0] + (p[1] - edge.a[2]) * edge.out[1];
  return edge.out[0] * wall.out[0] + edge.out[1] * wall.out[1] > 0.98 && Math.abs(off + edge.overhang) < 0.3
    && distance(p, lerp2(flat(edge.a), flat(edge.b), 0.5)) < (distance(flat(edge.a), flat(edge.b)) + 0.5) / 2;
};

/** A tank on a tall steel stand beside the house. */
function towerTank(out: MeshWriter, plan: BuildingPlan): void {
  const { id, areaM2 } = plan;
  if (!plan.pieces || areaM2 < 30 || areaM2 > 400 || seeded(id, 2430) > 0.12) return;
  for (const wall of plan.walls) {
    if (wall.front || wall.blind || wall.length < 2.5) continue;
    const f = wallFrame(plan, wall);
    const center = move(move(f.a, f.along, wall.length - 0.8), f.out, 1.3 + plan.style.overhangM);
    const clear = [-0.9, 0, 0.9].every((s) => [-0.6, 0, 0.9].every((d) => free(plan, move(move(center, f.along, s), f.out, d))));
    if (!clear) continue;
    waterTank(out, plan, at(center, plan.ground(...center)), f.along, 2.4 + 1.6 * seeded(id, 2431), 1.4, 0.55, seeded(id, 2432) < 0.4, 0.5);
    return;
  }
}

// ---- Fences ----

type FenceKind = 'bars' | 'wall' | 'mixed' | 'mesh';
interface FencePanel {
  a: Vec2;
  b: Vec2;
  /** Points away from the yard. */
  out: Vec2;
  gate: boolean;
  front: boolean;
}
export interface Fence {
  kind: FenceKind;
  heightM: number;
  plinthM: number;
  panels: FencePanel[];
  piers: Vec2[];
  along: Vec2;
}
/** Room for a porch in front of the door. */
const PORCH_M = 2.7;
const PIER_M = 0.3;

/** A fence between the front of the house and the road, or undefined where it does not fit. */
export function planFence(plan: BuildingPlan): Fence | undefined {
  const { id, style, areaM2 } = plan;
  const industrial = style.wall === 'industrial';
  if (!industrial && style.wall !== 'house') return undefined;
  if (seeded(id, 2500) > (industrial ? 0.45 : 0.62) || areaM2 < 28) return undefined;
  const wall = plan.walls.find((w) => w.front && w.doorBay < BLIND_WALL);
  if (!wall || wall.length < 4) return undefined;
  const door = (wall.doorBay + 0.5) * wall.bayM;
  const place = (x: number, d: number) => move(move(wall.a, wall.along, x), wall.out, d);
  const clear = (x0: number, d0: number, x1: number, d1: number) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, d1 - d0) / 0.5));
    for (let k = 0; k <= steps; k++) if (!free(plan, place(x0 + ((x1 - x0) * k) / steps, d0 + ((d1 - d0) * k) / steps), PIER_M / 2 + 0.05)) return false;
    return true;
  };
  const farthest = industrial ? 7 : 3.2 + 1.8 * seeded(id, 2501);
  for (let d = farthest; d >= PORCH_M; d -= 0.35) {
    // The yard may be wider than the house.
    for (const side of [1.5, 0]) {
      const [x0, x1] = [-side - (side ? 0 : -0.15), wall.length + side - (side ? 0 : 0.15)];
      if (!clear(x0, d, x1, d) || !clear(x0, 0.45, x0, d) || !clear(x1, 0.45, x1, d) || !clear(x0, d / 2, x1, d / 2)) continue;
      return layFence(plan, wall, x0, x1, d, door, side > 0, industrial);
    }
  }
  return undefined;
}

function layFence(plan: BuildingPlan, wall: WallPlan, x0: number, x1: number, d: number, door: number, wide: boolean, industrial: boolean): Fence {
  const { id } = plan;
  const place = (x: number, out: number) => move(move(wall.a, wall.along, x), wall.out, out);
  const roll = seeded(id, 2502);
  const kind: FenceKind = industrial ? 'mesh' : roll < 0.42 ? 'bars' : roll < 0.66 ? 'wall' : roll < 0.9 ? 'mixed' : 'mesh';
  const heightM = industrial ? 2.1 : kind === 'wall' ? 1.45 + 0.5 * seeded(id, 2503) : 1.35 + 0.45 * seeded(id, 2503);
  const plinthM = kind === 'wall' ? heightM : kind === 'mixed' ? heightM * 0.62 : industrial ? 0.25 : 0.45 + 0.15 * seeded(id, 2504);
  const panels: FencePanel[] = [];
  const piers: Vec2[] = [];
  const run = (p: Vec2, q: Vec2, out: Vec2, front: boolean) => {
    const length = distance(p, q);
    if (length < 0.25) return;
    const count = Math.max(1, Math.round(length / 2.9));
    for (let k = 0; k < count; k++) {
      const [a, b] = [lerp2(p, q, k / count), lerp2(p, q, (k + 1) / count)];
      panels.push({ a, b, out, gate: false, front });
      if (k > 0) piers.push(a);
    }
  };
  // The small gate lies in line with the door, and a wide one next to it where there is room.
  const small = industrial ? 0 : 1.1;
  const at0 = Math.min(x1 - small - 0.35, Math.max(x0 + 0.35, door - small / 2));
  const at1 = at0 + small;
  const large = industrial ? 4.5 : 2.7;
  const right = x1 - at1;
  const left = at0 - x0;
  const roomy = Math.max(left, right) > large + 0.5 && (industrial || seeded(id, 2505) < 0.65);
  const gates: [number, number][] = small ? [[at0, at1]] : [];
  if (roomy) gates.push(right >= left ? [at1, at1 + large] : [at0 - large, at0]);
  gates.sort((p, q) => p[0] - q[0]);
  let x = x0;
  piers.push(place(x0, d), place(x1, d));
  for (const [from, to] of gates) {
    run(place(x, d), place(from, d), wall.out, true);
    panels.push({ a: place(from, d), b: place(to, d), out: wall.out, gate: true, front: true });
    if (from > x + 0.25 || x === x0) piers.push(place(from, d));
    piers.push(place(to, d));
    x = to;
  }
  run(place(x, d), place(x1, d), wall.out, true);
  const backward: Vec2 = [-wall.along[0], -wall.along[1]];
  run(place(x0, 0.1), place(x0, d), backward, false);
  run(place(x1, d), place(x1, 0.1), wall.along, false);
  if (wide) {
    // Short legs from the wider yard back to the corners of the house.
    piers.push(place(x0, 0.1), place(x1, 0.1));
    if (free(plan, place(x0 / 2, 0.1))) run(place(x0, 0.1), place(-0.02, 0.1), wall.out, false);
    if (free(plan, place((x1 + wall.length) / 2, 0.1))) run(place(wall.length + 0.02, 0.1), place(x1, 0.1), wall.out, false);
  }
  return { kind, heightM, plinthM, panels, piers, along: wall.along };
}

const fenceColor = (plan: BuildingPlan): Rgb => (seeded(plan.id, 2510) < 0.4 ? BARE_BLOCK : plan.style.wallColor);
/** Where a pier meets a gate or a panel. */
const shorten = (panel: FencePanel, by: number): [Vec2, Vec2] => {
  const along = direction(panel.a, panel.b);
  return [move(panel.a, along, by), move(panel.b, along, -by)];
};

function fenceWalls(out: MeshWriter, plan: BuildingPlan, fence: Fence): void {
  const { seed, ground } = plan;
  const bare = seeded(plan.id, 2510) < 0.4;
  const variant = bare ? 1 : seeded(plan.id, 2511) < 0.25 ? 2 : 0;
  const color = fenceColor(plan);
  const foot = (p: Vec2) => at(p, ground(...p));
  const mesh = fence.kind === 'mesh';
  const trim = fence.kind === 'wall' && bare ? CONCRETE : trimColor(plan);
  for (const panel of fence.panels) {
    if (panel.gate) {
      gateLeaves(out, plan, fence, panel);
      continue;
    }
    const [a, b] = shorten(panel, mesh ? 0.02 : PIER_M / 2 - 0.02).map(foot) as [Vec3, Vec3];
    if (distance(flat(a), flat(b)) < 0.1) continue;
    out.material(SURFACE.masonry, color, seed, 1, variant);
    board(out, a, b, panel.out, -0.075, 0.075, -0.4, fence.plinthM, { back: true, bottom: false, left: false, right: false, top: false });
    out.material(SURFACE.concrete, CONCRETE, seed);
    board(out, a, b, panel.out, -0.11, 0.11, fence.plinthM, fence.plinthM + 0.07, { back: true, left: false, right: false });
    if (fence.kind === 'wall') continue;
    out.material(SURFACE.metal, mesh ? GALVANIZED : accentColor(plan), seed);
    board(out, a, b, panel.out, -0.02, 0.02, fence.heightM - 0.05, fence.heightM, { back: true, left: false, right: false });
  }
  for (const p of fence.piers) {
    const y = ground(...p);
    if (mesh) {
      out.material(SURFACE.metal, GALVANIZED, seed);
      post(out, p, fence.along, 0.08, 0.08, y - 0.4, y + fence.heightM + 0.06);
      continue;
    }
    out.material(SURFACE.masonry, color, seed, 1, variant === 1 ? 0 : variant);
    const top = y + fence.heightM + 0.12;
    post(out, p, fence.along, PIER_M, PIER_M, y - 0.4, top, { top: false, bottom: false });
    out.material(SURFACE.trim, trim, seed);
    post(out, p, fence.along, PIER_M + 0.12, PIER_M + 0.12, top, top + 0.09, { bottom: true });
  }
}

function gateLeaves(out: MeshWriter, plan: BuildingPlan, fence: Fence, panel: FencePanel): void {
  const { seed, ground } = plan;
  const [a, b] = shorten(panel, PIER_M / 2 + 0.02);
  const mesh = fence.kind === 'mesh';
  const wide = distance(a, b) > 1.6;
  const y = Math.max(ground(...a), ground(...b), ground(...lerp2(a, b, 0.5)));
  const low = seeded(plan.id, 2520) < 0.55 ? fence.heightM * 0.98 : fence.heightM * 0.66;
  const color = seeded(plan.id, 2521) < 0.6 ? accentColor(plan) : DARK_STEEL;
  const leaves = wide ? 2 : 1;
  for (let k = 0; k < leaves; k++) {
    const gap = wide ? 0.012 : 0;
    const p = at(move(lerp2(a, b, k / leaves), panel.out, 0), y);
    const along = direction(a, b);
    const q = at(move(lerp2(a, b, (k + 1) / leaves), along, k === 0 ? -gap : 0), y);
    const start = at(move(flat(p), along, k ? gap : 0), y);
    if (!mesh) {
      out.material(SURFACE.trim, color, seed);
      board(out, start, q, panel.out, -0.02, 0.02, 0.07, low, { back: true });
    }
    out.material(SURFACE.metal, color, seed);
    board(out, start, q, panel.out, -0.035, 0.035, fence.heightM + 0.02, fence.heightM + 0.08, { back: true });
  }
}

/** Steel bars, gate frames and plants. Bars are cut out by the shader, so they are kept out of the shadows. */
function fenceDetails(out: MeshWriter, plan: BuildingPlan, fence: Fence): void {
  const { id, seed, ground } = plan;
  const foot = (p: Vec2) => at(p, ground(...p));
  const mesh = fence.kind === 'mesh';
  const steel = mesh ? GALVANIZED : accentColor(plan);
  const gateColor = seeded(id, 2521) < 0.6 ? accentColor(plan) : DARK_STEEL;
  const cutout = (a: Vec3, b: Vec3, away: Vec2, y0: number, y1: number, pattern: number, color: Rgb) => {
    out.material(SURFACE.cutout, color, seed, 1, pattern);
    board(out, a, b, away, 0, 0, y0, y1, { top: false, bottom: false, left: false, right: false });
  };
  fence.panels.forEach((panel, n) => {
    if (panel.gate) {
      const [a, b] = shorten(panel, PIER_M / 2 + 0.02);
      const y = Math.max(ground(...a), ground(...b), ground(...lerp2(a, b, 0.5)));
      const along = direction(a, b);
      const length = distance(a, b);
      const sheet = seeded(id, 2520) < 0.55;
      if (mesh) cutout(at(a, y), at(b, y), panel.out, 0.08, fence.heightM, CUTOUT.mesh, steel);
      else if (!sheet) cutout(at(a, y), at(b, y), panel.out, fence.heightM * 0.66, fence.heightM + 0.02, CUTOUT.bars, gateColor);
      // Frame and ribs on both sides of the sheet.
      out.material(SURFACE.metal, gateColor, seed);
      const ribs = Math.max(2, Math.round(length / 0.65));
      for (let k = 0; k <= ribs; k++) {
        const p = move(a, along, Math.min(length - 0.03, Math.max(0.03, (length * k) / ribs)));
        bar(out, at(p, y + 0.06), at(p, y + fence.heightM + 0.03), 0.055, 0.075);
      }
      for (const h of [0.1, fence.heightM * 0.5]) bar(out, at(a, y + h), at(b, y + h), 0.075, 0.05);
      return;
    }
    const [a, b] = shorten(panel, PIER_M / 2 - 0.02).map(foot) as [Vec3, Vec3];
    const base = fence.plinthM + 0.07;
    if (fence.kind !== 'wall') cutout(a, b, panel.out, base, fence.heightM - 0.05, mesh ? CUTOUT.mesh : CUTOUT.bars, steel);
    if (fence.kind === 'bars' || fence.kind === 'mixed') {
      out.material(SURFACE.metal, steel, seed);
      board(out, a, b, panel.out, -0.02, 0.02, base + 0.06, base + 0.1, { back: true, left: false, right: false });
    }
    if (mesh || seeded(id, 2530 + n) > 0.38) return;
    // Plants on the wall, or a climber that hangs over it.
    const top = (t: number, h: number): Vec3 => {
      const p = lerp2(flat(a), flat(b), t);
      return at(p, a[1] + (b[1] - a[1]) * t + h);
    };
    if (fence.kind === 'wall' && seeded(id, 2550 + n) < 0.5) {
      for (let k = 0; k < 3; k++) pot(out, plan, top(0.2 + 0.3 * k, base + 0.02), 2600 + n * 40 + k * 11);
    } else {
      for (let k = 0; k < 3; k++) {
        const salt = 3000 + n * 40 + k * 11;
        const radius = 0.38 + 0.16 * seeded(id, salt);
        const inside = move(flat(top(0.2 + 0.3 * k, 0)), panel.out, -radius - 0.12);
        if (insideRing(inside, plan.ring)) continue;
        bush(out, plan, at(inside, ground(...inside) - 0.05), radius, fence.heightM * (0.75 + 0.5 * seeded(id, salt + 1)), 34, salt + 2);
      }
    }
  });
}
