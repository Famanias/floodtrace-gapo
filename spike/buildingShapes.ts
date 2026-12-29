/** Turn footprints into walls and roofs. Every shape here is generated; no 3D models are loaded. */
import type { Footprint } from './buildingData';
import {
  MeshWriter, SURFACE, alongRidge, asQuad, direction, distance, faceNormal, inset, insideRing, lerp2, middle, move, outward,
  ridgeSpan, ringArea, spans, turn, type GroundSampler, type Quad, type Rgb, type Vec2, type Vec3,
} from './buildingMesh';
import { BLIND_WALL, ROOF_GAP_M, WINDOW_BAY_M, planBuilding, type BuildingPlan, type Levels, type Site, type WallPlan } from './buildingPlan';
import { NO_DOOR } from './buildingOpenings';
import { seeded } from './buildingStyle';

// ---- Walls ----

/** Draw a wall of the plan, up to the given heights at its two ends. */
function wall(out: MeshWriter, plan: BuildingPlan, w: WallPlan): void {
  const { base, floor, storeyM } = plan.levels;
  const v = (y: number) => (y - floor) / storeyM;
  const { a, b, bays, topA, topB } = w;
  out.wallMaterial(plan.style.wallColor, plan.seed, plan.storeys, plan.style.finish, plan.wallStyle, w.index, w.front, w.doorBay);
  out.face(
    [[a[0], base, a[1]], [b[0], base, b[1]], [b[0], topB, b[1]], [a[0], topA, a[1]]],
    [[0, v(base)], [bays, v(base)], [bays, v(topB)], [0, v(topA)]],
  );
}

function box(out: MeshWriter, center: Vec2, along: Vec2, halfLength: number, halfWidth: number, y0: number, y1: number): void {
  const across: Vec2 = [-along[1], along[0]];
  const corner = (s: number, t: number): Vec2 => move(move(center, along, s * halfLength), across, t * halfWidth);
  let ring: Vec2[] = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
  if (ringArea(ring) < 0) ring = ring.reverse();
  prism(out, ring, y0, y1);
}

function prism(out: MeshWriter, ring: readonly Vec2[], y0: number, y1: number, top = true): void {
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    out.face([[a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]], []);
  });
  if (top) out.face(ring.map(([x, z]) => [x, y1, z]), []);
}

// ---- Roofs ----

interface RoofLook {
  metal: Rgb;
  seed: number;
  finish: number;
  plan: BuildingPlan;
}

/** The triangle of wall below a gable, with the same finish as the walls under it. */
function gableWall(out: MeshWriter, { plan }: RoofLook, a: Vec3, b: Vec3, top: Vec3): void {
  const { style, seed, storeys, levels } = plan;
  const along = direction([a[0], a[2]], [b[0], b[2]]);
  const uv = (p: Vec3): Vec2 => [((p[0] - a[0]) * along[0] + (p[2] - a[2]) * along[1]) / WINDOW_BAY_M, (p[1] - levels.floor) / levels.storeyM];
  out.wallMaterial(style.wallColor, seed, storeys, style.finish, plan.wallStyle, 0, false, BLIND_WALL);
  out.face([a, b, top], [uv(a), uv(b), uv(top)]);
}

/** An outside edge or a crest of a pitched roof, in the plane of the roof. */
export interface RoofEdge {
  kind: 'eave' | 'rake' | 'ridge' | 'hip';
  /** Along an eave, left to right as seen from outside. */
  a: Vec3;
  b: Vec3;
  /** Points away from the building. Zero on a ridge or hip. */
  out: Vec2;
  /** Fall of the roof planes that meet here, as rise over run. */
  slope: number;
  /** How far the roof hangs over the wall behind this edge. Zero on a ridge or hip. */
  overhang: number;
}

/** What the exterior details need to know about a pitched roof. */
export interface RoofParts {
  edges: RoofEdge[];
  planes: Vec3[][];
}

/** A roof plane. Texture u runs along the eave and v runs down the slope, both in meters. */
function roofPlane(out: MeshWriter, points: Vec3[], along: Vec2, record?: RoofParts): void {
  const o = points[0]!;
  const top = Math.max(...points.map((p) => p[1]));
  const [, ny] = faceNormal(points);
  const sine = Math.sqrt(Math.max(0.0025, 1 - ny * ny));
  out.face(points, points.map((p) => [(p[0] - o[0]) * along[0] + (p[2] - o[2]) * along[1], (top - p[1]) / sine]));
  record?.planes.push(points);
}

const spread = (p: Vec2, y: number): Vec3 => [p[0], y, p[1]];
const NO_OUT: Vec2 = [0, 0];

/** How a wing's roof stops at one of its ends. */
type RoofEnd =
  /** With a triangle of wall below it. */
  | { kind: 'gable'; overhang: number }
  /** With a third slope. */
  | { kind: 'hip'; overhang: number }
  /** In the slope of a larger roof, so its ridge runs on until it gets there. */
  | { kind: 'join' };

interface GableEdges {
  /** Overhang past sides 0-1 and 2-3. */
  sides: readonly [number, number];
  /** Ends 1-2 and 3-0. */
  ends: readonly [RoofEnd, RoofEnd];
}

function gable(out: MeshWriter, q: Quad, eave: number, rise: number, { sides: [sA, sB], ends }: GableEdges, look: RoofLook, record?: RoofParts): void {
  const [p0, p1, p2, p3] = q;
  const m0 = lerp2(p3, p0, 0.5);
  const m1 = lerp2(p1, p2, 0.5);
  const u = direction(m0, m1);
  const back: Vec2 = [-u[0], -u[1]];
  const span = ridgeSpan(q);
  const slope = rise / (span / 2);
  const ridge = eave + rise;
  // On a nearly square plan the two sloped ends meet in one point.
  const point = ends.every((end) => end.kind === 'hip') && distance(m0, m1) < span + 0.8;
  const hipRun = point ? distance(m0, m1) / 2 : span / 2;
  const past = (end: RoofEnd) => (end.kind === 'join' ? 0 : end.overhang);
  const crest = (end: RoofEnd) => (end.kind === 'join' ? span / 2 : end.kind === 'hip' ? -hipRun : end.overhang);
  const r1 = spread(move(m1, u, crest(ends[0])), ridge);
  const r0 = spread(move(m0, back, crest(ends[1])), ridge);
  const nA = outward(p0, p1);
  const nB = outward(p2, p3);
  const e0 = spread(move(move(p0, nA, sA), back, past(ends[1])), eave - sA * slope);
  const e1 = spread(move(move(p1, nA, sA), u, past(ends[0])), eave - sA * slope);
  const e2 = spread(move(move(p2, nB, sB), u, past(ends[0])), eave - sB * slope);
  const e3 = spread(move(move(p3, nB, sB), back, past(ends[1])), eave - sB * slope);

  out.material(SURFACE.metalRoof, look.metal, look.seed, 1, look.finish);
  roofPlane(out, point ? [e0, e1, r1] : [e0, e1, r1, r0], u, record);
  roofPlane(out, point ? [e2, e3, r1] : [e2, e3, r0, r1], u, record);
  if (ends[0].kind === 'hip') roofPlane(out, [e1, e2, r1], direction(p1, p2), record);
  if (ends[1].kind === 'hip') roofPlane(out, [e3, e0, point ? r1 : r0], direction(p3, p0), record);

  if (record) {
    const add = (kind: RoofEdge['kind'], a: Vec3, b: Vec3, away: Vec2, overhang: number) => record.edges.push({ kind, a, b, out: away, slope, overhang });
    if (sA > 0) add('eave', e0, e1, nA, sA);
    if (sB > 0) add('eave', e2, e3, nB, sB);
    const finishEnd = (end: RoofEnd, left: Vec3, top: Vec3, right: Vec3) => {
      const away = outward([left[0], left[2]], [right[0], right[2]]);
      if (end.kind === 'join') return;
      if (end.kind === 'hip') {
        add('eave', left, right, away, end.overhang);
        add('hip', left, top, NO_OUT, 0);
        add('hip', right, top, NO_OUT, 0);
      } else if (end.overhang > 0) {
        add('rake', left, top, away, end.overhang);
        add('rake', top, right, away, end.overhang);
      }
    };
    finishEnd(ends[0], e1, r1, e2);
    finishEnd(ends[1], e3, point ? r1 : r0, e0);
    if (!point) add('ridge', r0, r1, NO_OUT, 0);
  }

  const under = eave - ROOF_GAP_M;
  if (ends[0].kind === 'gable') gableWall(out, look, spread(p1, under), spread(p2, under), spread(m1, ridge - ROOF_GAP_M));
  if (ends[1].kind === 'gable') gableWall(out, look, spread(p3, under), spread(p0, under), spread(m0, ridge - ROOF_GAP_M));
}

/** A small gable that faces the street and rises out of the eave, as over an entrance. */
function crossGable(out: MeshWriter, plan: BuildingPlan, record: RoofParts, target?: RoofParts): void {
  const { id, style, simple, rise } = plan;
  const door = plan.walls.find((w) => w.front && w.doorBay < NO_DOOR - 1);
  if (simple || !door || style.wall !== 'house' || style.slope < 0.2 || plan.shed || seeded(id, 2001) > 0.4) return;
  const eave = record.edges.find((e) => e.kind === 'eave' && e.out[0] * door.out[0] + e.out[1] * door.out[1] > 0.99
    && Math.abs((door.a[0] - e.a[0]) * e.out[0] + (door.a[1] - e.a[2]) * e.out[1] + e.overhang) < 0.1);
  if (!eave) return;
  const left: Vec2 = [eave.a[0], eave.a[2]];
  const right: Vec2 = [eave.b[0], eave.b[2]];
  const length = distance(left, right);
  const along = direction(left, right);
  const slope = Math.max(0.5, eave.slope * 1.3);
  const half = Math.min(0.3 * length, 1.5 + 0.9 * seeded(id, 2002), (0.8 * (rise + eave.overhang * eave.slope)) / slope);
  if (length < 5.5 || half < 1.1) return;
  // Over the door where the eave has room for it. On a hip roof it must stay clear of the corners.
  const start = (door.a[0] - left[0]) * along[0] + (door.a[1] - left[1]) * along[1];
  const middleOf = Math.min(length * 0.62, Math.max(length * 0.38, start + (door.doorBay + 0.5) * door.bayM));
  const y = eave.a[1];
  const top = y + half * slope;
  const center = move(left, along, middleOf);
  const l = spread(move(center, along, -half), y);
  const r = spread(move(center, along, half), y);
  const front = spread(move(center, eave.out, 0.22), top);
  const behind = spread(move(center, eave.out, (-half * slope) / eave.slope), top);
  const look = roofLook(plan);
  const inward: Vec2 = [-eave.out[0], -eave.out[1]];
  out.material(SURFACE.metalRoof, look.metal, look.seed, 1, look.finish);
  roofPlane(out, [l, front, behind], inward, target);
  roofPlane(out, [front, r, behind], inward, target);
  gableWall(out, look, l, r, spread(center, top));
  if (!target) return;
  const add = (kind: RoofEdge['kind'], a: Vec3, b: Vec3, away: Vec2) => target.edges.push({ kind, a, b, out: away, slope, overhang: 0 });
  add('rake', l, front, eave.out);
  add('rake', front, r, eave.out);
  add('ridge', front, behind, NO_OUT);
}

/** A raised vent along the ridge of a large shed. */
function monitor(out: MeshWriter, r0: Vec3, r1: Vec3, slope: number, look: RoofLook): void {
  const a: Vec2 = [r0[0], r0[2]];
  const b: Vec2 = [r1[0], r1[2]];
  const u = direction(a, b);
  const margin = 0.12 * distance(a, b);
  const n: Vec2 = [-u[1], u[0]];
  const half = 1.1;
  const low = r0[1] - half * slope - 0.1;
  const high = r0[1] + 0.55;
  const [from, to] = [move(a, u, margin), move(b, u, -margin)];
  out.material(SURFACE.metal, look.metal, look.seed);
  for (const [start, end, side] of [[from, to, 1], [to, from, -1]] as const) {
    const at = (p: Vec2, d: number, y: number) => spread(move(p, n, side * d), y);
    out.face([at(start, half, low), at(end, half, low), at(end, half, high), at(start, half, high)], []);
    out.face([at(end, half, low), at(end, -half, low), at(end, 0, high + 0.4)], []);
  }
  out.material(SURFACE.metalRoof, look.metal, look.seed, 1, look.finish);
  for (const [start, end, side] of [[from, to, 1], [to, from, -1]] as const) {
    const at = (p: Vec2, d: number, y: number) => spread(move(p, n, side * d), y);
    roofPlane(out, [at(start, half + 0.4, high - 0.04), at(end, half + 0.4, high - 0.04), at(end, 0, high + 0.5), at(start, 0, high + 0.5)], u);
  }
}

/** A low cone over a round or many-sided shape. */
function cone(out: MeshWriter, ring: readonly Vec2[], eave: number, slope: number, look: RoofLook): void {
  const center = middle(ring);
  const rise = slope * Math.sqrt(Math.abs(ringArea(ring)) / Math.PI);
  out.material(SURFACE.metalRoof, look.metal, look.seed, 1, look.finish);
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    roofPlane(out, [spread(a, eave), spread(b, eave), spread(center, eave + rise)], direction(a, b));
  });
}

// ---- Flat roofs ----

/** A box on a roof deck. */
export interface DeckBox {
  center: Vec2;
  along: Vec2;
  halfLength: number;
  halfWidth: number;
  heightM: number;
}

/** What stands on a flat roof. The shell draws the main shapes and the exterior details refine them. */
export interface Rooftop {
  /** Runs along the longer sides. */
  along: Vec2;
  hut?: DeckBox;
  tank?: { center: Vec2; standM: number; heightM: number; radius: number; steel: boolean };
  /** A sheet roof on posts over part of the deck. It falls toward its corners 0-1. */
  canopy?: { quad: Quad; low: number; high: number };
  /** Cooling units and vents, clear of the rest, in the order in which they matter. */
  units: DeckBox[];
}
/** The city shell draws this many cooling units, only on large decks. The details draw the rest. */
export const shellUnits = (plan: BuildingPlan): number => (plan.areaM2 < LARGE_DECK_M2 ? 0 : 5);
const LARGE_DECK_M2 = 700;
/** Thickness of the slab over a stair hut. */
export const HUT_SLAB_M = 0.16;
const HUT_EAVE_M = 0.28;

export function rooftop(plan: BuildingPlan): Rooftop {
  const { id, ring, storeys, style, simple } = plan;
  const { eave: deck } = plan.levels;
  const roof: Rooftop = { along: direction(ring[0]!, ring[1]!), units: [] };
  if (plan.pieces || simple || style.wall === 'blank') return roof;
  if (style.wall !== 'house') roof.units = coolingUnits(id, ring);
  const quad = asQuad(ring);
  if (!quad) {
    if (storeys >= 2 && ringArea(ring) < 1500) furnishOddDeck(plan, roof);
    return roof;
  }
  const q = alongRidge(quad);
  const length = Math.min(distance(q[0], q[1]), distance(q[2], q[3]));
  const width = Math.min(distance(q[1], q[2]), distance(q[3], q[0]));
  roof.along = direction(q[0], q[1]);
  /** A point on the roof, from 0 to 1 along and across it. */
  const spot = (s: number, t: number): Vec2 => lerp2(lerp2(q[0], q[1], s), lerp2(q[3], q[2], s), t);
  const side = seeded(id, 21) < 0.5 ? 0 : 1;
  if (length > 7 && width > 5 && storeys >= 2 && seeded(id, 22) < 0.5) {
    const s = 2.2 / length;
    roof.hut = hutAt(spot(side ? 1 - s : s, 1.8 / width), roof.along);
  }
  if (length > 5 && width > 4 && seeded(id, 23) < 0.5) roof.tank = tankAt(id, spot(side ? 1.4 / length : 1 - 1.4 / length, 1 - 1.4 / width));
  if (length > 6 && width > 4.5 && ringArea(ring) < 260 && seeded(id, 2004) < 0.34) {
    // Clear of the hut and the tank, which take the two ends.
    const from = roof.hut && !side ? 4.6 / length : roof.tank && side ? 2.6 / length : 0.03;
    const to = roof.hut && side ? 1 - 4.6 / length : roof.tank && !side ? 1 - 2.6 / length : 0.97;
    const far = 0.55 + 0.41 * seeded(id, 2005);
    if ((to - from) * length > 3) {
      roof.canopy = { quad: [spot(from, 0.04), spot(to, 0.04), spot(to, far), spot(from, far)], low: deck + 2.05, high: deck + 2.05 + 0.1 * far * width };
    }
  }
  const { canopy, hut, tank } = roof;
  roof.units = canopy ? [] : roof.units.filter(({ center }) => !(hut && distance(center, hut.center) < 3.6) && !(tank && distance(center, tank.center) < 2.2));
  return roof;
}

const hutAt = (center: Vec2, along: Vec2): DeckBox => ({ center, along, halfLength: 1.7, halfWidth: 1.3, heightM: 2.3 });
function tankAt(id: number, center: Vec2): Rooftop['tank'] {
  const steel = seeded(id, 24) < 0.5;
  return { center, steel, radius: 0.62, standM: 0.4 + 0.6 * seeded(id, 2003), heightM: steel ? 1.7 : 1.5 };
}

/** A stair hut and a tank on a deck with more than four corners, wherever they find room. */
function furnishOddDeck({ id, ring, holes }: BuildingPlan, roof: Rooftop): void {
  const edge = ring.reduce((best, a, i) => (distance(a, ring[(i + 1) % ring.length]!) > distance(ring[best]!, ring[(best + 1) % ring.length]!) ? i : best), 0);
  const along = direction(ring[edge]!, ring[(edge + 1) % ring.length]!);
  const across: Vec2 = [-along[1], along[0]];
  roof.along = along;
  const fits = (p: Vec2, reach: number) => ([[1, 1], [1, -1], [-1, 1], [-1, -1], [0, 0]] as const).every(([s, t]) => {
    const q = move(move(p, along, s * reach), across, t * reach);
    return insideRing(q, ring) && !holes.some((hole) => insideRing(q, hole));
  });
  for (let k = 0; k < 24 && !(roof.hut && roof.tank); k++) {
    // Try along the walls first, a little inside of them.
    const n = Math.floor(seeded(id, 2300 + 2 * k) * ring.length);
    const [a, b] = [ring[n]!, ring[(n + 1) % ring.length]!];
    const p = move(lerp2(a, b, 0.15 + 0.7 * seeded(id, 2301 + 2 * k)), outward(a, b), roof.hut ? -1.4 : -2.2);
    if (!roof.hut && seeded(id, 22) < 0.7) {
      if (fits(p, 2)) roof.hut = hutAt(p, along);
    } else if (fits(p, 1) && (!roof.hut || distance(p, roof.hut.center) > 3.4)) {
      roof.tank = tankAt(id, p);
      return;
    }
  }
}

/** A concrete deck. The walls around it reach above it. */
function flatRoof(out: MeshWriter, plan: BuildingPlan): void {
  const { ring, holes, style, seed } = plan;
  const { eave: deck } = plan.levels;
  out.material(SURFACE.concrete, style.roofColor, seed);
  out.level(ring, holes, deck);
  const { hut, tank, canopy, units, along } = rooftop(plan);
  out.material(SURFACE.metal, UNIT_COLOR, seed);
  for (const unit of units.slice(0, shellUnits(plan))) deckBox(out, unit, deck);
  if (hut) {
    out.material(SURFACE.plain, style.wallColor, seed);
    prism(out, deckRing(hut), deck, deck + hut.heightM, false);
    out.material(SURFACE.concrete, style.roofColor, seed);
    out.level(deckRing(hut, HUT_EAVE_M), [], deck + hut.heightM + HUT_SLAB_M);
  }
  if (tank) {
    out.material(tank.steel ? SURFACE.metal : SURFACE.plain, tank.steel ? STEEL_TANK : BLUE_TANK, seed);
    const circle = Array.from({ length: 6 }, (_, k): Vec2 => [
      tank.center[0] + tank.radius * Math.cos((k * Math.PI) / 3), tank.center[1] - tank.radius * Math.sin((k * Math.PI) / 3),
    ]);
    prism(out, circle, deck + tank.standM, deck + tank.standM + tank.heightM);
  }
  if (canopy) {
    // Never tiles, which this light frame could not carry.
    out.material(SURFACE.metalRoof, style.roofColor, seed, 1, style.roofFinish % 2);
    roofPlane(out, canopy.quad.map((p, i) => spread(p, i < 2 ? canopy.low : canopy.high)), along);
  }
}
export const STEEL_TANK: Rgb = [140, 146, 150];
export const BLUE_TANK: Rgb = [9, 42, 118];
export const UNIT_COLOR: Rgb = [128, 130, 128];

/** The four corners of a box on the deck, with an extra margin on every side. */
export function deckRing({ center, along, halfLength, halfWidth }: DeckBox, margin = 0): Quad {
  const across: Vec2 = [-along[1], along[0]];
  const corner = (s: number, t: number): Vec2 => move(move(center, along, s * (halfLength + margin)), across, t * (halfWidth + margin));
  const ring: Quad = [corner(-1, 1), corner(1, 1), corner(1, -1), corner(-1, -1)];
  return ring;
}
const deckBox = (out: MeshWriter, unit: DeckBox, deck: number) => prism(out, deckRing(unit), deck, deck + unit.heightM);

/** Cooling units and vents, spread over the deck. Smaller decks have a few small ones. */
function coolingUnits(id: number, ring: readonly Vec2[]): DeckBox[] {
  const area = ringArea(ring);
  if (area < 110) return [];
  const size = area < LARGE_DECK_M2 ? 0.55 : 1;
  const [minX, maxX] = [Math.min(...ring.map((p) => p[0])), Math.max(...ring.map((p) => p[0]))];
  const [minZ, maxZ] = [Math.min(...ring.map((p) => p[1])), Math.max(...ring.map((p) => p[1]))];
  const along = direction(ring[0]!, ring[1]!);
  const across: Vec2 = [-along[1], along[0]];
  const units: DeckBox[] = [];
  const wanted = size < 1 ? 2 + Math.floor(area / 250) : Math.min(24, Math.floor(area / 420));
  for (let k = 0; k < 60 && units.length < wanted; k++) {
    const p: Vec2 = [minX + (maxX - minX) * seeded(id, 100 + 2 * k), minZ + (maxZ - minZ) * seeded(id, 101 + 2 * k)];
    // Keep clear of the edge and of each other.
    const clear = [along, across].every((d) => insideRing(move(p, d, 3 * size), ring) && insideRing(move(p, d, -3 * size), ring))
      && units.every((unit) => distance(unit.center, p) > 5 * size);
    if (clear) units.push({ center: p, along, halfLength: size * (1.2 + seeded(id, 300 + k)), halfWidth: size * 1.1, heightM: size * (1.2 + 0.7 * seeded(id, 400 + k)) });
  }
  return units;
}

/** A roof on posts, such as a covered court or a filling station. */
function canopy(out: MeshWriter, ring: readonly Vec2[], quad: Quad | undefined, levels: Levels, slope: number, look: RoofLook): void {
  const { site } = look.plan;
  let postTop = levels.eave - ROOF_GAP_M;
  if (quad) {
    const q = alongRidge(quad);
    const rise = Math.min(slope * ridgeSpan(q) / 2, 0.35 * (levels.eave - levels.floor));
    postTop -= rise * 0.5;
    const end = { kind: 'gable', overhang: 0.4 } as const;
    gable(out, q, levels.eave - rise * 0.5, rise, { sides: [0.4, 0.4], ends: [end, end] }, look);
  } else {
    out.material(SURFACE.metalRoof, look.metal, look.seed, 1, look.finish);
    out.level(ring, [], levels.eave);
  }
  out.material(SURFACE.plain, [165, 165, 160], look.seed);
  let posts = 0;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    const length = distance(a, b);
    const steps = Math.max(1, Math.round(length / 8));
    for (let k = 0; k < steps && posts < 24; k++, posts++) {
      const foot = move(lerp2(a, b, k / steps), outward(a, b), -0.2);
      // The road runs on under the roof.
      if (site.roadDistance(...foot) > 0.2) box(out, foot, direction(a, b), 0.14, 0.14, levels.base, postTop);
    }
  });
}

/** Posts from the floor of a house over water down into the bed. */
function stilts(out: MeshWriter, { ring, levels, seed }: BuildingPlan, foot: number): void {
  out.material(SURFACE.concrete, [96, 90, 80], seed);
  let left = 40;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    const steps = Math.max(1, Math.round(distance(a, b) / 3.2));
    for (let k = 0; k < steps && left > 0; k++, left--) {
      box(out, move(lerp2(a, b, k / steps), outward(a, b), -0.25), direction(a, b), 0.13, 0.13, foot, levels.base + 0.05);
    }
  });
}

// ---- A whole building ----

/** Draw the walls and roof. */
export function addShell(out: MeshWriter, plan: BuildingPlan): void {
  const { kind, style, ring, levels } = plan;
  const look = roofLook(plan);
  if (kind === 'canopy') {
    canopy(out, ring, asQuad(ring), levels, style.slope, look);
    return;
  }
  for (const w of plan.walls) wall(out, plan, w);
  if (plan.stilts !== undefined) stilts(out, plan, plan.stilts);
  if (kind === 'tank') cone(out, ring, levels.eave, style.slope, look);
  else if (plan.pieces) pitchedRoof(out, plan);
  else flatRoof(out, plan);
}

const roofLook = (plan: BuildingPlan): RoofLook => ({ metal: plan.style.roofColor, seed: plan.seed, finish: plan.style.roofFinish, plan });

/** The planes and edges of a pitched roof, for boards, gutters, ridge caps and what stands on it. */
export function roofParts(plan: BuildingPlan): RoofParts {
  const parts: RoofParts = { edges: [], planes: [] };
  if (plan.pieces) pitchedRoof(new MeshWriter(), plan, parts);
  return parts;
}

/** Narrower strips along a larger wing get a lean-to instead of a gable of their own. */
const LEAN_TO_M = 2.4;
const LEAN_TO_SLOPE = 0.1;
/** Wings of one building differ by this much in height, so that their roofs never share a plane. */
const WING_STEP_M = 0.02;

function pitchedRoof(out: MeshWriter, plan: BuildingPlan, record?: RoofParts): void {
  const { style, rise } = plan;
  const { eave } = plan.levels;
  const look = roofLook(plan);
  if (plan.shed) {
    shedRoof(out, plan, plan.shed, look, record);
    return;
  }
  const parts: RoofParts = record ?? { edges: [], planes: [] };
  const wings = plan.pieces!.map(alongRidge).sort((a, b) => ridgeSpan(b) - ridgeSpan(a));
  const slope = rise / Math.max(...wings.map((q) => ridgeSpan(q) / spans(q) / 2));
  wings.forEach((q, order) => {
    const count = spans(q);
    const lift = eave + WING_STEP_M * (wings.length - 1 - order);
    const main = order > 0 && ridgeSpan(q) < LEAN_TO_M ? longSideAgainst(q, wings.slice(0, order)) : undefined;
    if (main !== undefined) {
      leanTo(out, plan, main ? [q[2], q[3], q[0], q[1]] : q, lift, slope, look, parts);
      return;
    }
    const others = wings.filter((wing) => wing !== q);
    const over = (a: Vec2, b: Vec2) => (coveredBy(a, b, others) ? 0 : style.overhangM);
    const end = (a: Vec2, b: Vec2): RoofEnd => {
      if (count === 1 && meetsSlope(q, a, b, others)) return { kind: 'join' };
      const covered = coveredBy(a, b, others);
      const kind = style.roof === 'hip' && count === 1 && !covered && outsideAll(a, b, others) ? 'hip' : 'gable';
      return { kind, overhang: covered ? 0 : style.overhangM };
    };
    for (let k = 0; k < count; k++) {
      const strip: Quad = [
        lerp2(q[0], q[3], k / count), lerp2(q[1], q[2], k / count),
        lerp2(q[1], q[2], (k + 1) / count), lerp2(q[0], q[3], (k + 1) / count),
      ];
      const stripRise = (slope * ridgeSpan(strip)) / 2;
      gable(out, strip, lift, stripRise, {
        sides: [k === 0 ? over(q[0], q[1]) : 0, k === count - 1 ? over(q[2], q[3]) : 0],
        ends: [end(q[1], q[2]), end(q[3], q[0])],
      }, look, parts);
      const ridge = parts.edges[parts.edges.length - 1];
      if (plan.areaM2 > 600 && !plan.simple && ridge?.kind === 'ridge' && distance(strip[0], strip[1]) > 14 && seeded(plan.id, 2006) < 0.5) {
        monitor(out, ridge.a, ridge.b, slope, look);
      }
    }
  });
  if (wings.length === 1 || wings.every((q) => spans(q) === 1)) crossGable(out, plan, parts, record);
}

function shedRoof(out: MeshWriter, { style, rise, levels }: BuildingPlan, q: Quad, look: RoofLook, record?: RoofParts): void {
  const slope = rise / ridgeSpan(q);
  const wide = (inset(q, -style.overhangM) ?? q) as Vec2[];
  const corners = wide.map((p, i) => spread(p, i < 2 ? levels.eave - style.overhangM * slope : levels.eave + rise + style.overhangM * slope));
  out.material(SURFACE.metalRoof, look.metal, look.seed, 1, look.finish);
  roofPlane(out, corners, direction(q[0], q[1]), record);
  corners.forEach((a, i) => {
    const k = (i + 1) % 4;
    record?.edges.push({ kind: i % 2 ? 'rake' : 'eave', a, b: corners[k]!, out: outward(q[i]!, q[k]!), slope, overhang: style.overhangM });
  });
}

/** One gentle slope over a narrow strip. The sheet runs on past side 2-3 until it reaches the slope of the main roof. */
function leanTo(out: MeshWriter, { style }: BuildingPlan, q: Quad, eave: number, slope: number, look: RoofLook, record: RoofParts): void {
  const over = style.overhangM * 0.7;
  const n = outward(q[0], q[1]);
  const u = direction(q[0], q[1]);
  const back: Vec2 = [-u[0], -u[1]];
  const span = ridgeSpan(q);
  const past = slope > 2 * LEAN_TO_SLOPE ? (LEAN_TO_SLOPE * span) / (slope - LEAN_TO_SLOPE) : 0.1;
  const low = eave - over * LEAN_TO_SLOPE;
  const high = eave + (span + past) * LEAN_TO_SLOPE;
  const corners = [
    spread(move(move(q[0], n, over), back, over), low), spread(move(move(q[1], n, over), u, over), low),
    spread(move(move(q[2], n, -past), u, over), high), spread(move(move(q[3], n, -past), back, over), high),
  ];
  out.material(SURFACE.metalRoof, look.metal, look.seed, 1, look.finish);
  roofPlane(out, corners, u, record);
  const add = (kind: RoofEdge['kind'], a: Vec3, b: Vec3, away: Vec2) => record.edges.push({ kind, a, b, out: away, slope: LEAN_TO_SLOPE, overhang: over });
  add('eave', corners[0]!, corners[1]!, n);
  add('rake', corners[1]!, corners[2]!, u);
  add('rake', corners[3]!, corners[0]!, back);
}

/** Plan one building and draw its walls and roof. */
export function addBuilding(out: MeshWriter, footprint: Footprint, ground: GroundSampler, simple = false, site?: Site): void {
  addShell(out, planBuilding(footprint, ground, site, simple));
}

function contains(q: Quad, p: Vec2): boolean {
  return q.every((a, i) => turn(a, q[(i + 1) % 4]!, p) >= 0);
}

/** How many of three points just outside the side a-b lie in another wing. */
function touching(a: Vec2, b: Vec2, others: readonly Quad[]): number {
  const n = outward(a, b);
  return [0.12, 0.5, 0.88].filter((t) => others.some((wing) => contains(wing, move(lerp2(a, b, t), n, 0.3)))).length;
}
/** A side that other wings hide only in part still needs its overhang. It disappears under their roofs. */
const coveredBy = (a: Vec2, b: Vec2, others: readonly Quad[]) => touching(a, b, others) === 3;
const outsideAll = (a: Vec2, b: Vec2, others: readonly Quad[]) => touching(a, b, others) === 0;

/** Whether a strip leans on a larger wing with its side 0-1 (true) or 2-3 (false). Undefined when it does neither. */
function longSideAgainst(q: Quad, larger: readonly Quad[]): boolean | undefined {
  if (coveredBy(q[2], q[3], larger)) return false;
  if (coveredBy(q[0], q[1], larger)) return true;
  return undefined;
}

/** Whether the wing's end a-b runs into the side of another wing at least as wide, so that their slopes can meet. */
function meetsSlope(q: Quad, a: Vec2, b: Vec2, others: readonly Quad[]): boolean {
  const beyond = move(lerp2(a, b, 0.5), outward(a, b), 0.3);
  const other = others.find((wing) => contains(wing, beyond));
  if (!other || !coveredBy(a, b, others)) return false;
  const n = alongRidge(other);
  const u = direction(q[0], q[1]);
  const v = direction(n[0], n[1]);
  return Math.abs(u[0] * v[0] + u[1] * v[1]) < 0.5 && spans(n) === 1 && ridgeSpan(q) <= ridgeSpan(n) * 1.05;
}
