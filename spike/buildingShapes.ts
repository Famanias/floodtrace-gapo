/** Turn footprints into walls and roofs. Every shape here is generated; no 3D models are loaded. */
import type { Footprint } from './buildingData';
import {
  MeshWriter, SURFACE, alongRidge, asQuad, direction, distance, faceNormal, inset, insideRing, lerp2, middle, move, onRing, outward,
  ridgeSpan, ringArea, spans, turn, type GroundSampler, type Quad, type Rgb, type Vec2, type Vec3,
} from './buildingMesh';
import { ROOF_GAP_M, planBuilding, type BuildingPlan, type Levels, type Site, type WallPlan } from './buildingPlan';
import { seeded, type BuildingStyle } from './buildingStyle';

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

function prism(out: MeshWriter, ring: readonly Vec2[], y0: number, y1: number): void {
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    out.face([[a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]], []);
  });
  out.face(ring.map(([x, z]) => [x, y1, z]), []);
}

// ---- Roofs ----

interface RoofLook {
  metal: Rgb;
  wall: Rgb;
  seed: number;
  finish: number;
}

/** An outside edge or a crest of a pitched roof, in the plane of the roof. */
export interface RoofEdge {
  kind: 'eave' | 'rake' | 'ridge' | 'hip';
  /** Along an eave, left to right as seen from outside. */
  a: Vec3;
  b: Vec3;
  /** Points away from the building. Zero on a ridge or hip. */
  out: Vec2;
}

/** A roof plane. Texture u runs along the eave and v runs down the slope, both in meters. */
function roofPlane(out: MeshWriter, points: readonly Vec3[], along: Vec2): void {
  const o = points[0]!;
  const top = Math.max(...points.map((p) => p[1]));
  const [, ny] = faceNormal(points);
  const sine = Math.sqrt(Math.max(0.0025, 1 - ny * ny));
  out.face(points, points.map((p) => [(p[0] - o[0]) * along[0] + (p[2] - o[2]) * along[1], (top - p[1]) / sine]));
}

interface GableEdges {
  /** Overhang past sides 0-1 and 2-3. */
  sides: readonly [number, number];
  /** Overhang past ends 1-2 and 3-0. Negative infinity marks an end that runs into another roof. */
  ends: readonly [number, number];
}

function gable(out: MeshWriter, q: Quad, eave: number, rise: number, edges: GableEdges, look: RoofLook, record?: RoofEdge[]): void {
  const [p0, p1, p2, p3] = q;
  const m0 = lerp2(p3, p0, 0.5);
  const m1 = lerp2(p1, p2, 0.5);
  const u = direction(m0, m1);
  const span = ridgeSpan(q);
  const slope = rise / (span / 2);
  const joins = edges.ends.map((end) => end === -Infinity);
  const reach = edges.ends.map((end) => Math.max(0, end));
  const back: Vec2 = [-u[0], -u[1]];
  const at = (p: Vec2, y: number): Vec3 => [p[0], y, p[1]];
  const ridge = eave + rise;
  // Where a wing meets a larger roof, its ridge runs on until it reaches that slope.
  const r1 = at(move(m1, u, joins[0] ? span / 2 : reach[0]!), ridge);
  const r0 = at(move(m0, back, joins[1] ? span / 2 : reach[1]!), ridge);
  const nA = outward(p0, p1);
  const nB = outward(p2, p3);
  const [sA, sB] = edges.sides;
  const e0 = at(move(move(p0, nA, sA), back, reach[1]!), eave - sA * slope);
  const e1 = at(move(move(p1, nA, sA), u, reach[0]!), eave - sA * slope);
  const e2 = at(move(move(p2, nB, sB), u, reach[0]!), eave - sB * slope);
  const e3 = at(move(move(p3, nB, sB), back, reach[1]!), eave - sB * slope);

  out.material(SURFACE.metalRoof, look.metal, look.seed, 1, look.finish);
  roofPlane(out, [e0, e1, r1, r0], u);
  roofPlane(out, [e2, e3, r0, r1], u);

  if (record) {
    if (sA > 0) record.push({ kind: 'eave', a: e0, b: e1, out: nA });
    if (sB > 0) record.push({ kind: 'eave', a: e2, b: e3, out: nB });
    if (reach[0]! > 0) record.push({ kind: 'rake', a: e1, b: r1, out: u }, { kind: 'rake', a: r1, b: e2, out: u });
    if (reach[1]! > 0) record.push({ kind: 'rake', a: e3, b: r0, out: back }, { kind: 'rake', a: r0, b: e0, out: back });
    record.push({ kind: 'ridge', a: r0, b: r1, out: [0, 0] });
  }

  out.material(SURFACE.plain, look.wall, look.seed);
  const under = eave - ROOF_GAP_M;
  if (!joins[0]) out.face([at(p1, under), at(p2, under), at(m1, ridge - ROOF_GAP_M)], []);
  if (!joins[1]) out.face([at(p3, under), at(p0, under), at(m0, ridge - ROOF_GAP_M)], []);
}

function hip(out: MeshWriter, q: Quad, eave: number, rise: number, overhang: number, look: RoofLook, record?: RoofEdge[]): void {
  const [p0, p1, p2, p3] = q;
  const span = ridgeSpan(q);
  const slope = rise / (span / 2);
  const m0 = lerp2(p3, p0, 0.5);
  const m1 = lerp2(p1, p2, 0.5);
  const back = Math.min(span / 2, distance(m0, m1) / 2 - 0.02);
  const u = direction(m0, m1);
  const r0: Vec3 = [...spread(move(m0, u, back), eave + rise)];
  const r1: Vec3 = [...spread(move(m1, u, -back), eave + rise)];
  const wide = inset(q, -overhang) ?? q;
  const [e0, e1, e2, e3] = wide.map((p) => spread(p, eave - overhang * slope)) as [Vec3, Vec3, Vec3, Vec3];
  out.material(SURFACE.metalRoof, look.metal, look.seed, 1, look.finish);
  roofPlane(out, [e0, e1, r1, r0], u);
  roofPlane(out, [e1, e2, r1], direction(p1, p2));
  roofPlane(out, [e2, e3, r0, r1], u);
  roofPlane(out, [e3, e0, r0], direction(p3, p0));
  if (!record) return;
  const eaves = [e0, e1, e2, e3];
  eaves.forEach((a, i) => record.push({ kind: 'eave', a, b: eaves[(i + 1) % 4]!, out: outward(q[i]!, q[(i + 1) % 4]!) }));
  record.push({ kind: 'ridge', a: r0, b: r1, out: [0, 0] });
  for (const [a, b] of [[e0, r0], [e1, r1], [e2, r1], [e3, r0]] as const) record.push({ kind: 'hip', a, b, out: [0, 0] });
}
const spread = (p: Vec2, y: number): Vec3 => [p[0], y, p[1]];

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

/** A concrete deck behind a low wall, with a stair hut, water tanks or cooling units on some. */
function flatRoof(out: MeshWriter, id: number, ring: readonly Vec2[], holes: readonly Vec2[][], deck: number, storeys: number, style: BuildingStyle, seed: number, simple: boolean): void {
  if (simple) {
    out.material(SURFACE.concrete, style.roofColor, seed);
    out.level(ring, holes, deck);
    return;
  }
  const inner = inset(ring, 0.2);
  if (inner) {
    const top = deck + style.parapetM;
    out.material(SURFACE.plain, style.wallColor, seed);
    ring.forEach((a, i) => {
      const k = (i + 1) % ring.length;
      const b = ring[k]!;
      out.face([spread(a, top), spread(b, top), spread(inner[k]!, top), spread(inner[i]!, top)], []);
      out.face([spread(inner[k]!, deck), spread(inner[i]!, deck), spread(inner[i]!, top), spread(inner[k]!, top)], []);
    });
  }
  out.material(SURFACE.concrete, style.roofColor, seed);
  out.level(inner ?? ring, holes, deck);

  if (style.wall === 'blank') return;
  coolingUnits(out, id, ring, deck, seed);

  const quad = asQuad(ring);
  if (!quad) return;
  const q = alongRidge(quad);
  const length = Math.min(distance(q[0], q[1]), distance(q[2], q[3]));
  const width = Math.min(distance(q[1], q[2]), distance(q[3], q[0]));
  const u = direction(q[0], q[1]);
  /** A point on the roof, from 0 to 1 along and across it. */
  const spot = (s: number, t: number): Vec2 => lerp2(lerp2(q[0], q[1], s), lerp2(q[3], q[2], s), t);
  const side = seeded(id, 21) < 0.5 ? 0 : 1;
  if (length > 7 && width > 5 && storeys >= 2 && seeded(id, 22) < 0.45) {
    out.material(SURFACE.plain, style.wallColor, seed);
    const s = 2.2 / length;
    box(out, spot(side ? 1 - s : s, 1.8 / width), u, 1.7, 1.3, deck, deck + 2.3);
  }
  if (length > 5 && width > 4 && seeded(id, 23) < 0.4) {
    const steel: Rgb = seeded(id, 24) < 0.6 ? [140, 146, 150] : [24, 52, 92];
    out.material(SURFACE.plain, steel, seed);
    const center = spot(side ? 1.3 / length : 1 - 1.3 / length, 1 - 1.3 / width);
    const tank: Vec2[] = [];
    for (let k = 0; k < 8; k++) tank.push([center[0] + 0.62 * Math.cos((k * Math.PI) / 4), center[1] - 0.62 * Math.sin((k * Math.PI) / 4)]);
    prism(out, tank, deck, deck + 1.7);
  }
}

/** Cooling units and vents, spread over decks larger than about 700 square meters. */
function coolingUnits(out: MeshWriter, id: number, ring: readonly Vec2[], deck: number, seed: number): void {
  const area = ringArea(ring);
  if (area < 700) return;
  const [minX, maxX] = [Math.min(...ring.map((p) => p[0])), Math.max(...ring.map((p) => p[0]))];
  const [minZ, maxZ] = [Math.min(...ring.map((p) => p[1])), Math.max(...ring.map((p) => p[1]))];
  const along = direction(ring[0]!, ring[1]!);
  const across: Vec2 = [-along[1], along[0]];
  out.material(SURFACE.plain, [150, 152, 150], seed);
  let left = Math.min(24, Math.floor(area / 420));
  for (let k = 0; k < 60 && left > 0; k++) {
    const p: Vec2 = [minX + (maxX - minX) * seeded(id, 100 + 2 * k), minZ + (maxZ - minZ) * seeded(id, 101 + 2 * k)];
    // Keep clear of the edge.
    const clear = [along, across].every((d) => insideRing(move(p, d, 3), ring) && insideRing(move(p, d, -3), ring));
    if (!clear) continue;
    box(out, p, along, 1.2 + seeded(id, 300 + k), 1.1, deck, deck + 1.2 + 0.7 * seeded(id, 400 + k));
    left--;
  }
}

/** A roof on posts, such as a covered court or a filling station. */
function canopy(out: MeshWriter, ring: readonly Vec2[], quad: Quad | undefined, levels: Levels, slope: number, look: RoofLook): void {
  let postTop = levels.eave - ROOF_GAP_M;
  if (quad) {
    const q = alongRidge(quad);
    const rise = Math.min(slope * ridgeSpan(q) / 2, 0.35 * (levels.eave - levels.floor));
    postTop -= rise * 0.5;
    gable(out, q, levels.eave - rise * 0.5, rise, { sides: [0.4, 0.4], ends: [0.4, 0.4] }, look);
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
      box(out, move(lerp2(a, b, k / steps), outward(a, b), -0.2), direction(a, b), 0.14, 0.14, levels.base, postTop);
    }
  });
}

// ---- A whole building ----

/** Draw the walls and roof. */
export function addShell(out: MeshWriter, plan: BuildingPlan): void {
  const { kind, style, seed, ring, holes, levels, storeys, simple } = plan;
  const look = roofLook(plan);
  if (kind === 'canopy') {
    canopy(out, ring, asQuad(ring), levels, style.slope, look);
    return;
  }
  for (const w of plan.walls) wall(out, plan, w);
  if (kind === 'tank') cone(out, ring, levels.eave, style.slope, look);
  else if (plan.pieces) pitchedRoof(out, plan);
  else flatRoof(out, plan.id, ring, holes, levels.eave, storeys, style, seed, simple);
}

const roofLook = ({ style, seed }: BuildingPlan): RoofLook => ({ metal: style.roofColor, wall: style.wallColor, seed, finish: style.roofFinish });

/** The edges of a pitched roof, for boards, gutters and ridge caps. */
export function roofEdges(plan: BuildingPlan): RoofEdge[] {
  const edges: RoofEdge[] = [];
  if (plan.pieces) pitchedRoof(new MeshWriter(), plan, edges);
  return edges;
}

function pitchedRoof(out: MeshWriter, plan: BuildingPlan, record?: RoofEdge[]): void {
  const { style, ring, rise } = plan;
  const { eave } = plan.levels;
  const pieces = plan.pieces!;
  const look = roofLook(plan);
  if (plan.shed) {
    const q = plan.shed;
    const drop = (style.overhangM * rise) / ridgeSpan(q);
    const wide = (inset(q, -style.overhangM) ?? q) as Vec2[];
    const corners = wide.map((p, i) => spread(p, i < 2 ? eave - drop : eave + rise + drop));
    out.material(SURFACE.metalRoof, look.metal, look.seed, 1, look.finish);
    roofPlane(out, corners, direction(q[0], q[1]));
    corners.forEach((a, i) => {
      const k = (i + 1) % 4;
      record?.push({ kind: i % 2 ? 'rake' : 'eave', a, b: corners[k]!, out: outward(q[i]!, q[k]!) });
    });
    return;
  }
  const single = pieces.length === 1 ? alongRidge(pieces[0]!) : undefined;
  if (style.roof === 'hip' && single && spans(single) === 1) {
    hip(out, single, eave, rise, style.overhangM, look, record);
    return;
  }
  const slope = rise / Math.max(...pieces.map((q) => ridgeSpan(alongRidge(q)) / spans(alongRidge(q)) / 2));
  for (const piece of pieces) {
    const q = alongRidge(piece);
    const count = spans(q);
    const pieceRise = (slope * ridgeSpan(q)) / count / 2;
    const outside = (a: Vec2, b: Vec2) => pieces.length === 1 || onRing(lerp2(a, b, 0.5), ring);
    const over = (a: Vec2, b: Vec2) => (outside(a, b) ? style.overhangM : 0);
    const endOver = (a: Vec2, b: Vec2) => (outside(a, b) ? style.overhangM : count === 1 && meetsSlope(q, a, b, pieces) ? -Infinity : 0);
    for (let k = 0; k < count; k++) {
      const strip: Quad = [
        lerp2(q[0], q[3], k / count), lerp2(q[1], q[2], k / count),
        lerp2(q[1], q[2], (k + 1) / count), lerp2(q[0], q[3], (k + 1) / count),
      ];
      gable(out, strip, eave, pieceRise, {
        sides: [k === 0 ? over(q[0], q[1]) : 0, k === count - 1 ? over(q[2], q[3]) : 0],
        ends: [endOver(q[1], q[2]), endOver(q[3], q[0])],
      }, look, record);
    }
  }
}

/** Plan one building and draw its walls and roof. */
export function addBuilding(out: MeshWriter, footprint: Footprint, ground: GroundSampler, simple = false, site?: Site): void {
  addShell(out, planBuilding(footprint, ground, site, simple));
}

function contains(q: Quad, p: Vec2): boolean {
  return q.every((a, i) => turn(a, q[(i + 1) % 4]!, p) >= 0);
}

/** Whether the wing's end a-b runs into the side of another wing at least as wide, so that their slopes can meet. */
function meetsSlope(q: Quad, a: Vec2, b: Vec2, pieces: readonly Quad[]): boolean {
  const beyond = move(lerp2(a, b, 0.5), outward(a, b), 0.3);
  const other = pieces.find((piece) => contains(piece, beyond));
  if (!other) return false;
  const n = alongRidge(other);
  const u = direction(q[0], q[1]);
  const v = direction(n[0], n[1]);
  return Math.abs(u[0] * v[0] + u[1] * v[1]) < 0.5 && spans(n) === 1 && ridgeSpan(q) <= ridgeSpan(n) * 1.05;
}

