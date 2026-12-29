/** Exterior parts on the walls: window casings, doors, porches, balconies, awnings and shop signs. */
import {
  CUTOUT, SURFACE, alongRidge, bar, block, distance, drum, insideRing, onWall,
  type MeshWriter, type Rgb, type Sides, type Vec2, type Vec3, type WallFrame,
} from './buildingMesh';
import {
  ACCENT_COLORS, OPENING, SIGN_COLORS, TRIM_COLORS, WINDOW_TYPE, bayRoll, part, signColor, windowType,
} from './buildingOpenings';
import { placedOpenings, planHasBalcony, wallFrame, type BuildingPlan, type PlacedOpening, type WallPlan } from './buildingPlan';
import { MALL_SIGNS, SIGN_COUNT, SIGN_ICON_U } from './buildingSigns';
import { WALL_FINISHES, seeded } from './buildingStyle';

/** Large parts are drawn to about 280 m from the camera and cast shadows. Small ones are added within about 150 m. */
export type DetailTier = 'mid' | 'near';

/** Parts stop being added to a building after this many triangles, so that large ones stay affordable. */
const MOST_TRIANGLES = { mid: 1300, near: 6500 } as const;
/** Things on the ground stay this far from a road, and things overhead this far. */
const ROAD_CLEAR_M = 1.65;
const OVERHEAD_CLEAR_M = 0.45;
/** Parts whose underside is higher than this may hang over the pavement. */
const OVERHEAD_M = 2.42;
/** Casings overlap the opening that the shader draws by this much, so that no wall shows between them. */
const LAP = 0.015;

const CONCRETE: Rgb = [126, 121, 110];
const PALE_CONCRETE: Rgb = [158, 152, 138];
const STEEL: Rgb = [112, 117, 120];
const DARK_STEEL: Rgb = [20, 21, 22];
const PALE_STEEL: Rgb = [176, 177, 170];
const WOOD: Rgb = [82, 48, 26];
const LEAF: Rgb = [44, 84, 22];
const CLOTHS: readonly Rgb[] = [[176, 34, 26], [24, 78, 150], [196, 190, 172], [188, 112, 18], [28, 110, 92], [120, 40, 84], [210, 206, 196]];

const bytes = (rgb: readonly number[], shade = 1): Rgb => [0, 1, 2].map((i) => Math.min(255, Math.round(rgb[i]! * 255 * shade))) as unknown as Rgb;
const shaded = (rgb: Rgb, shade: number): Rgb => [0, 1, 2].map((i) => Math.min(255, Math.round(rgb[i]! * shade))) as unknown as Rgb;
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** Meters along the wall, up from the ground floor and out from the wall. */
type Spot = readonly [x: number, y: number, d: number];
type Paint = readonly [surface: number, rgb: Rgb, style?: number];

// ---- What one building uses ----

/** The choices that a building repeats on all of its walls, so that it looks designed and unlike its neighbors. */
interface Recipe {
  trim: Rgb;
  accent: Rgb;
  /** The wall paint, slightly lighter, for raised plaster. */
  plaster: Rgb;
  /** Raised plaster around windows, set off from the wall paint. */
  surround: Rgb;
  casing: 'board' | 'plaster' | 'steel' | 'lintel';
  hood: 'none' | 'slab' | 'box' | 'sheet' | 'cloth' | 'prop';
  grille: 'none' | 'box' | 'flat';
  grilleColor: Rgb;
  shutters: boolean;
  rail: 'bars' | 'balusters' | 'wall' | 'pipes';
  post: 'concrete' | 'steel' | 'wood';
  /** Raised parts of the wall itself. */
  order: 'none' | 'belt' | 'frame';
  entrance: 'gable' | 'sheet' | 'slab' | 'veranda';
  /** Of small roofs over porches and windows. */
  sheet: Paint;
  cloth: Rgb;
}

/** Take the entry that a number from 0 to 1 falls on. */
function pick<T>(roll: number, options: readonly (readonly [weight: number, value: T])[]): T {
  let rest = roll * options.reduce((sum, [weight]) => sum + weight, 0);
  for (const [weight, value] of options) {
    rest -= weight;
    if (rest < 0) return value;
  }
  return options[options.length - 1]![1];
}

function recipeOf(plan: BuildingPlan): Recipe {
  const { id, seed, style } = plan;
  const roll = (salt: number) => seeded(id, 1000 + salt);
  const finish = WALL_FINISHES[style.finish];
  const trim = bytes(TRIM_COLORS[seed & 7]!);
  const rustic = finish === 'boards' || finish === 'weathered';
  const casing = pick(roll(1), rustic
    ? [[5, 'board'], [1, 'lintel']] as const
    : finish === 'bareBlock' ? [[5, 'lintel'], [2, 'steel'], [2, 'board']] as const
    : [[4, 'plaster'], [3, 'board'], [2, 'steel'], [1, 'lintel']] as const);
  const hood = pick(roll(2), rustic
    ? [[3, 'sheet'], [2, 'prop'], [2, 'none'], [1, 'slab'], [1, 'cloth']] as const
    : [[4, 'slab'], [3, 'box'], [3, 'sheet'], [2, 'none'], [1, 'cloth']] as const);
  const grille = hood === 'prop' ? 'none' : pick(roll(3), [[5, 'box'], [2, 'flat'], [3, 'none']] as const);
  const order = rustic ? pick(roll(4), [[2, 'none'], [1, 'belt']] as const) : pick(roll(4), [[1, 'none'], [3, 'belt'], [3, 'frame']] as const);
  const metal = plan.pieces ? style.roofColor : pick(roll(5), [[3, [142, 143, 138]], [2, [70, 24, 18]], [1, [30, 62, 48]], [1, [28, 50, 86]]] as const);
  const accent = bytes(ACCENT_COLORS[(seed >> 3) & 7]!);
  const [r, g, b] = style.wallColor;
  const paleWall = 0.3 * r + 0.6 * g + 0.1 * b > 105;
  return {
    trim, accent, casing, hood, grille, order,
    surround: !paleWall ? [196, 190, 172] : roll(12) < 0.5 ? shaded(CONCRETE, 0.8) : accent,
    plaster: shaded(style.wallColor, 1.16),
    grilleColor: pick(roll(6), [[4, DARK_STEEL], [2, [172, 168, 156]], [1, [30, 58, 44]], [1, [70, 30, 18]]] as const),
    shutters: order !== 'frame' && hood !== 'box' && hood !== 'prop' && grille !== 'box' && roll(7) < 0.7,
    rail: pick(roll(8), [[4, 'bars'], [3, 'balusters'], [2, 'wall'], [1, 'pipes']] as const),
    post: rustic ? pick(roll(9), [[3, 'wood'], [1, 'steel']] as const) : pick(roll(9), [[4, 'concrete'], [2, 'steel'], [1, 'wood']] as const),
    entrance: pick(roll(10), [[5, 'gable'], [3, 'sheet'], [4, 'slab'], [6, 'veranda']] as const),
    sheet: [SURFACE.metalRoof, metal, plan.pieces ? style.roofFinish : 0],
    cloth: CLOTHS[Math.floor(roll(11) * CLOTHS.length)]!,
  };
}

// ---- Tools ----

/** Draws parts in the frame of one wall. */
class Bench {
  readonly frame: WallFrame;

  constructor(readonly out: MeshWriter, readonly plan: BuildingPlan, readonly wall: WallPlan) {
    this.frame = wallFrame(plan, wall);
  }

  paint([surface, rgb, style = 0]: Paint): this {
    this.out.material(surface, rgb, this.plan.seed, 1, style);
    return this;
  }

  at([x, y, d]: Spot): Vec3 {
    return onWall(this.frame, x, y, d);
  }

  block(x0: number, x1: number, y0: number, y1: number, d0: number, d1: number, sides?: Sides): void {
    if (x1 - x0 > 0.005 && y1 - y0 > 0.005) block(this.out, this.frame, x0, x1, y0, y1, d0, d1, sides);
  }

  /** A flat face, seen from the side where its corners run counterclockwise. */
  face(points: readonly Spot[], uvs: readonly Vec2[] = points.map(([x, y]) => [x, y])): void {
    this.out.face(points.map((p) => this.at(p)), uvs);
  }

  bar(p: Spot, q: Spot, w: number, h = w, caps = false): void {
    bar(this.out, this.at(p), this.at(q), w, h, caps);
  }

  drum(x: number, d: number, y0: number, y1: number, radius: number, sides = 6, topRadius = radius): void {
    const [px, , pz] = this.at([x, 0, d]);
    drum(this.out, px, pz, this.frame.y + y0, this.frame.y + y1, radius, sides, topRadius);
  }

  /** A sheet or board of even thickness, given by its upper face. Texture v runs from the last edge to the first. */
  board(top: readonly [Spot, Spot, Spot, Spot], thick: number, face: Paint, edge: Paint, hidden: readonly number[] = []): void {
    const far = (p: Spot, q: Spot) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    const u = far(top[0], top[1]);
    const v = far(top[0], top[3]);
    this.paint(face).face(top, [[0, v], [u, v], [u, 0], [0, 0]]);
    const low = top.map(([x, y, d]): Spot => [x, y - thick, d]);
    this.paint(edge);
    this.face([low[3]!, low[2]!, low[1]!, low[0]!], [[0, 0], [u, 0], [u, v], [0, v]]);
    top.forEach((p, i) => {
      if (hidden.includes(i)) return;
      const k = (i + 1) % 4;
      const length = far(p, top[k]!);
      this.face([low[i]!, low[k]!, top[k]!, p], [[0, 0], [length, 0], [length, thick], [0, thick]]);
    });
  }

  /** A picture frame around a rectangle: its front, and its outer and inner edges when it stands out from the wall. */
  ring(x0: number, x1: number, y0: number, y1: number, thick: number, d: number, edges = true): void {
    const inner: Vec2[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    const outer: Vec2[] = [[x0 - thick, y0 - thick], [x1 + thick, y0 - thick], [x1 + thick, y1 + thick], [x0 - thick, y1 + thick]];
    const on = ([x, y]: Vec2, depth: number): Spot => [x, y, depth];
    for (let i = 0; i < 4; i++) {
      const k = (i + 1) % 4;
      const a = outer[i]!, b = outer[k]!, c = inner[k]!, e = inner[i]!;
      this.face([on(a, d), on(b, d), on(c, d), on(e, d)]);
      if (!edges) continue;
      const u = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const strip: Vec2[] = [[0, 0], [u, 0], [u, d], [0, d]];
      this.face([on(a, 0), on(b, 0), on(b, d), on(a, d)], strip);
      this.face([on(c, 0), on(e, 0), on(e, d), on(c, d)], strip);
    }
  }

  /** A sheet with holes that stands on the line from p to q. */
  screen(p: Spot, q: Spot, height: number, pattern: number, rgb: Rgb): void {
    const length = Math.hypot(q[0] - p[0], q[2] - p[2]);
    this.paint([SURFACE.cutout, rgb, pattern]);
    this.face([p, q, [q[0], q[1] + height, q[2]], [p[0], p[1] + height, p[2]]], [[0, 0], [length, 0], [length, height], [0, height]]);
  }

  /** Height of the ground, measured like y. */
  ground(x: number, d: number): number {
    const [px, , pz] = this.at([x, 0, d]);
    return this.plan.ground(px, pz) - this.frame.y;
  }

  /** Whether a part may reach this far from the wall without touching a building, or a road that needs the space. Low parts also stay off river banks. */
  fits(x0: number, x1: number, reach: number, low: boolean): boolean {
    if (this.wall.inner) return reach <= 0.3;
    const clear = low ? ROAD_CLEAR_M : OVERHEAD_CLEAR_M;
    const { site, id, ring } = this.plan;
    const steps = Math.max(2, Math.ceil((x1 - x0) / 2));
    for (let k = 0; k <= steps; k++) {
      const x = x0 + ((x1 - x0) * k) / steps;
      const [ex, , ez] = this.at([x, 0, reach]);
      if (site.roadDistance(ex, ez) < clear || (low && site.water(ex, ez) >= 1)) return false;
      if (reach <= 0.3) continue;
      for (const d of [reach * 0.5, Math.max(1.5, reach + 0.35)]) {
        const [px, , pz] = this.at([x, 0, d]);
        if (site.occupied(px, pz, id) || insideRing([px, pz], ring)) return false;
      }
    }
    return true;
  }
}

/** Everything the parts of one building share while they are drawn. */
interface Work {
  plan: BuildingPlan;
  recipe: Recipe;
  openings: PlacedOpening[];
  bench(wall: WallPlan): Bench;
  /** False once the building has used up its triangles. */
  affordable(): boolean;
  /** What stands in front of the main door, if anything. */
  entrance: Entrance | undefined;
  balcony: Balcony | undefined;
  stair: Stair | undefined;
}

/** Repeatable number from 0 to 1 for a bay of a wall. */
const dice = (work: Work, wall: number, bay: number, floor: number, salt: number): number => part(bayRoll(work.plan.seed, wall, bay, floor, salt), 1) / 256;
const diceFor = (work: Work, o: PlacedOpening, salt: number): number => dice(work, o.wall.index, o.bay, o.floor, salt);

/** Lowest point of the roof edge above a storey, or of whatever is on the storey above it. */
function headroom(plan: BuildingPlan, floor: number): number {
  const { storeyM } = plan.levels;
  if (floor < plan.storeys - 1) return (floor + 1) * storeyM + 0.4;
  const drop = plan.pieces ? plan.style.overhangM * plan.style.slope + 0.14 : 0.16;
  return plan.storeys * storeyM - drop;
}

/** How much higher than the eave the roof is over a part of this wall, when the roof ends in a gable here. */
function gableRoom(plan: BuildingPlan, wall: WallPlan, x0: number, x1: number): number {
  if (plan.style.roof !== 'gable' || plan.pieces?.length !== 1) return 0;
  const q = alongRidge(plan.pieces[0]!);
  const end = ([[q[1], q[2]], [q[3], q[0]]] as const).some(([a, b]) => distance(a, wall.a) < 0.3 && distance(b, wall.b) < 0.3);
  const away = Math.max(Math.abs(x0 - wall.length / 2), Math.abs(x1 - wall.length / 2)) / (wall.length / 2);
  return end ? plan.rise * Math.max(0, 1 - away) : 0;
}

// ---- Posts, rails and steps ----

function post(b: Bench, recipe: Recipe, x: number, d: number, y0: number | undefined, y1: number): void {
  const bottom = y0 ?? b.ground(x, d) - 0.2;
  if (recipe.post === 'concrete') {
    b.paint([SURFACE.plain, recipe.plaster]).block(x - 0.1, x + 0.1, bottom, y1, d - 0.1, d + 0.1, { back: true, top: false, bottom: false });
    b.paint([SURFACE.concrete, PALE_CONCRETE]).block(x - 0.15, x + 0.15, bottom, (y0 ?? Math.max(0, bottom + 0.2)) + 0.32, d - 0.15, d + 0.15, { back: true, bottom: false });
    b.block(x - 0.14, x + 0.14, y1 - 0.12, y1, d - 0.14, d + 0.14, { back: true, top: false });
  } else {
    const wood = recipe.post === 'wood';
    const r = wood ? 0.07 : 0.045;
    b.paint(wood ? [SURFACE.trim, recipe.trim] : [SURFACE.metal, DARK_STEEL]).block(x - r, x + r, bottom, y1, d - r, d + r, { back: true, top: false, bottom: false });
  }
}

/** A railing from p to q, given by the two points at its foot. */
function rail(b: Bench, recipe: Recipe, p: Spot, q: Spot, height = 0.95): void {
  const up = ([x, y, d]: Spot, by: number): Spot => [x, y + by, d];
  if (recipe.rail === 'wall') {
    b.paint([SURFACE.plain, recipe.plaster]).bar(up(p, height / 2), up(q, height / 2), 0.1, height);
    b.paint([SURFACE.concrete, PALE_CONCRETE]).bar(up(p, height + 0.03), up(q, height + 0.03), 0.18, 0.07, true);
  } else if (recipe.rail === 'balusters') {
    b.screen(up(p, 0.08), up(q, 0.08), height - 0.12, CUTOUT.balusters, PALE_CONCRETE);
    b.paint([SURFACE.concrete, PALE_CONCRETE]).bar(up(p, height), up(q, height), 0.18, 0.09, true);
    b.bar(up(p, 0.05), up(q, 0.05), 0.16, 0.09, true);
  } else {
    const steel: Paint = [SURFACE.metal, recipe.grilleColor];
    if (recipe.rail === 'bars') b.screen(up(p, 0.08), up(q, 0.08), height - 0.1, CUTOUT.bars, recipe.grilleColor);
    b.paint(steel).bar(up(p, height), up(q, height), 0.06, 0.05, true);
    b.bar(up(p, 0.08), up(q, 0.08), 0.04, 0.04);
    if (recipe.rail === 'pipes') for (const t of [0.36, 0.68]) b.bar(up(p, height * t), up(q, height * t), 0.035);
  }
}

/** Steps from a floor at height `top` down to the ground, as far as there is space for them. */
function steps(b: Bench, x0: number, x1: number, d: number, top: number): void {
  const x = (x0 + x1) / 2;
  const count = Math.min(9, Math.ceil((top - b.ground(x, d + 0.7)) / 0.17) - 1);
  b.paint([SURFACE.concrete, CONCRETE]);
  for (let i = 1; i <= count; i++) {
    const reach = d + 0.28 * i;
    if (!b.fits(x0, x1, reach, true)) return;
    b.block(x0, x1, Math.min(b.ground(x0, reach), b.ground(x1, reach)) - 0.2, top - 0.17 * i, reach - 0.28, reach, { bottom: false });
  }
}

/** A floor slab in front of a wall that reaches down into the ground. */
function groundSlab(b: Bench, x0: number, x1: number, reach: number, top: number): void {
  const low = Math.min(...[x0, x1].flatMap((x) => [b.ground(x, 0.1), b.ground(x, reach)]));
  b.paint([SURFACE.concrete, CONCRETE]).block(x0, x1, Math.min(low, top) - 0.2, top, 0, reach, { bottom: false });
}

// ---- The main door ----

interface Entrance {
  door: PlacedOpening;
  kind: Recipe['entrance'];
  x0: number;
  x1: number;
  reach: number;
  /** Height of the roof at the wall and at its front edge. */
  back: number;
  front: number;
}
/** Porch floors lie this much above the ground floor. */
const PORCH_FLOOR = 0.07;

function planEntrance(b: Bench, recipe: Recipe, door: PlacedOpening, balcony: boolean): Entrance | undefined {
  const { plan, wall } = b;
  const roll = (salt: number) => seeded(plan.id, 1030 + salt);
  const low = balcony ? plan.levels.storeyM - 0.24 : headroom(plan, 0);
  const lintel = door.y1 + 0.1;
  if (low < lintel + 0.05) return undefined;
  const center = (door.x0 + door.x1) / 2;
  const wide = door.x1 - door.x0;
  const across = (width: number): readonly [number, number] => {
    const half = Math.min(width, wall.length - 0.3) / 2;
    const c = clamp(center, half + 0.15, wall.length - half - 0.15);
    return [c - half, c + half];
  };
  const church = plan.kind === 'church';
  const order: Recipe['entrance'][] = church ? ['gable', 'slab'] : [recipe.entrance, 'gable', 'sheet', 'slab'];
  for (const kind of order) {
    if (kind === 'veranda') {
      const share = roll(1) < 0.45 ? 1 : 0.55;
      const [x0, x1] = across(Math.max(3.4, wall.length * share));
      const back = Math.min(low, plan.levels.storeyM + 0.15);
      for (const reach of [1.5 + 0.6 * roll(2), 1.25]) {
        const front = Math.max(lintel, back - 0.24 * reach);
        if (x1 - x0 > 2.6 && back > front && b.fits(x0 - 0.2, x1 + 0.2, reach + 0.2, true)) return { door, kind, x0, x1, reach, back, front };
      }
    } else if (kind === 'gable') {
      const [x0, x1] = across(wide + (church ? 2.2 : 1 + 0.7 * roll(3)));
      const head = low + (plan.storeys === 1 ? 0.8 * gableRoom(plan, wall, x0, x1) : 0);
      const reach = church ? 2 : 1.2 + 0.5 * roll(4);
      const back = Math.min(head, lintel + 0.18 + (x1 - x0) * 0.26);
      if (back > lintel + 0.3 && b.fits(x0 - 0.25, x1 + 0.25, reach + 0.25, true)) return { door, kind, x0, x1, reach, back, front: lintel + 0.12 };
    } else {
      const [x0, x1] = across(wide + (kind === 'sheet' ? 0.8 : 1));
      const back = kind === 'sheet' ? Math.min(low, lintel + 0.42) : lintel + 0.2;
      const front = kind === 'sheet' ? Math.max(lintel, back - 0.34) : back;
      if (back > low + 0.05) continue;
      for (const reach of [0.95, 0.6]) if (b.fits(x0, x1, reach, front - 0.3 < OVERHEAD_M)) return { door, kind, x0, x1, reach, back, front };
    }
  }
  return undefined;
}

/** Two roof planes, a filled gable and posts. */
function gablePorch(b: Bench, recipe: Recipe, e: Entrance): void {
  const { x0, x1, reach, back, front } = e;
  const mid = (x0 + x1) / 2;
  const over = 0.22;
  const slope = (back - front) / (mid - x0);
  const low = front - slope * over;
  const edge: Paint = [SURFACE.trim, recipe.trim];
  const tip = reach + over;
  b.board([[x0 - over, low, tip], [mid, back, tip], [mid, back, 0], [x0 - over, low, 0]], 0.1, [recipe.sheet[0], recipe.sheet[1], 0], edge, [1, 2]);
  b.board([[mid, back, tip], [x1 + over, low, tip], [x1 + over, low, 0], [mid, back, 0]], 0.1, [recipe.sheet[0], recipe.sheet[1], 0], edge, [2, 3]);
  b.paint([SURFACE.plain, recipe.plaster]).face([[x0, front - 0.11, reach], [x1, front - 0.11, reach], [mid, back - 0.11, reach]]);
  b.paint(edge).block(x0, x1, front - 0.26, front - 0.1, reach - 0.14, reach + 0.04, { back: true });
  for (const x of [x0 + 0.08, x1 - 0.08]) {
    b.paint(edge).block(x - 0.07, x + 0.07, front - 0.24, front - 0.1, 0, reach - 0.14, { front: false });
    post(b, recipe, x, reach - 0.06, undefined, front - 0.26);
  }
}

/** A lean-to roof along the front, with posts, a floor and a low wall that leaves the door open. */
function veranda(b: Bench, recipe: Recipe, e: Entrance): void {
  const { x0, x1, reach, back, front, door } = e;
  const edge: Paint = [SURFACE.trim, recipe.trim];
  const slope = (back - front) / reach;
  const tip = reach + 0.2;
  b.board([[x0 - 0.2, back - slope * tip, tip], [x1 + 0.2, back - slope * tip, tip], [x1 + 0.2, back, 0], [x0 - 0.2, back, 0]], 0.07, recipe.sheet, edge, [2]);
  const beam = front - 0.1;
  b.paint(edge).block(x0, x1, beam - 0.16, beam, reach - 0.1, reach + 0.04, { back: true });
  const count = Math.max(1, Math.round((x1 - x0) / 2.6));
  const spots = Array.from({ length: count + 1 }, (_, i) => x0 + 0.12 + ((x1 - x0 - 0.24) * i) / count);
  for (const x of spots) post(b, recipe, x, reach - 0.04, undefined, beam - 0.16);
  const foot = reach - 0.04;
  const opening = [door.x0 - 0.15, door.x1 + 0.15] as const;
  const from: Spot = [x0 + 0.12, PORCH_FLOOR, foot];
  const height = 0.78;
  if (opening[0] - from[0] > 0.4) rail(b, recipe, from, [opening[0], PORCH_FLOOR, foot], height);
  if (x1 - 0.12 - opening[1] > 0.4) rail(b, recipe, [opening[1], PORCH_FLOOR, foot], [x1 - 0.12, PORCH_FLOOR, foot], height);
  for (const x of [x0 + 0.12, x1 - 0.12]) rail(b, recipe, [x, PORCH_FLOOR, 0.02], [x, PORCH_FLOOR, foot], height);
}

function entranceShape(b: Bench, recipe: Recipe, e: Entrance): void {
  const { x0, x1, reach, back, front, door, kind } = e;
  const edge: Paint = [SURFACE.trim, recipe.trim];
  if (kind === 'gable') gablePorch(b, recipe, e);
  else if (kind === 'veranda') veranda(b, recipe, e);
  else if (kind === 'sheet') {
    b.board([[x0, front, reach], [x1, front, reach], [x1, back, 0], [x0, back, 0]], 0.07, recipe.sheet, edge, [2]);
    for (const x of [x0 + 0.12, x1 - 0.12]) {
      b.paint([SURFACE.metal, DARK_STEEL]).bar([x, front - 0.45, 0.02], [x, front - 0.08, reach - 0.1], 0.05);
      b.bar([x, front - 0.55, 0.03], [x, back - 0.08, 0.03], 0.05);
    }
  } else {
    b.paint([SURFACE.concrete, PALE_CONCRETE]).block(x0, x1, back - 0.16, back, 0, reach);
    b.paint([SURFACE.plain, recipe.plaster]).block(x0 - 0.03, x1 + 0.03, back - 0.2, back - 0.03, reach - 0.06, reach + 0.03, { back: true });
    for (const x of [x0 + 0.08, x1 - 0.08]) {
      // Concrete brackets, deep at the wall and thin at the front.
      b.paint([SURFACE.concrete, PALE_CONCRETE]).bar([x, back - 0.5, 0.05], [x, back - 0.2, reach * 0.7], 0.12, 0.14, true);
    }
  }
  const ground = kind === 'gable' || kind === 'veranda';
  const inside: readonly [number, number] = ground ? [x0 - 0.08, x1 + 0.08] : [door.x0 - 0.25, door.x1 + 0.25];
  const depth = ground ? reach + 0.1 : 0.7;
  if (!ground && !b.fits(inside[0], inside[1], depth, true)) return;
  groundSlab(b, inside[0], inside[1], depth, PORCH_FLOOR);
  steps(b, door.x0 - 0.12, door.x1 + 0.12, depth, PORCH_FLOOR);
}

// ---- Balcony ----

interface Balcony {
  door: PlacedOpening;
  x0: number;
  x1: number;
  reach: number;
  roof: boolean;
}

function planBalcony(b: Bench, recipe: Recipe, door: PlacedOpening): Balcony {
  const { plan, wall } = b;
  const roll = (salt: number) => seeded(plan.id, 1040 + salt);
  const width = roll(1) < 0.35 ? wall.length - 0.1 : Math.min(wall.length - 0.1, door.x1 - door.x0 + 1.1 + 2.2 * roll(2));
  const center = clamp((door.x0 + door.x1) / 2, width / 2 + 0.05, wall.length - width / 2 - 0.05);
  const [x0, x1] = [center - width / 2, center + width / 2];
  const low = door.y0 - 0.36 < OVERHEAD_M;
  for (const reach of [1.15 + 0.35 * roll(3), 0.8]) {
    if (b.fits(x0, x1, reach + 0.08, low)) return { door, x0, x1, reach, roof: roll(4) < 0.5 && recipe.rail !== 'pipes' && b.fits(x0, x1, reach + 0.3, low) };
  }
  // No space: only a railing close to the door.
  return { door, x0: door.x0 - 0.15, x1: door.x1 + 0.15, reach: 0.26, roof: false };
}

function balconyShape(b: Bench, recipe: Recipe, balcony: Balcony): void {
  const { x0, x1, reach, door } = balcony;
  const floor = door.y0 - 0.02;
  const { plan } = b;
  const shallow = reach < 0.5;
  b.paint([SURFACE.concrete, PALE_CONCRETE]).block(x0, x1, floor - 0.17, floor, 0, reach);
  b.paint([SURFACE.plain, recipe.plaster]).block(x0 - 0.02, x1 + 0.02, floor - 0.21, floor - 0.05, reach - 0.05, reach + 0.03, { back: true });
  const foot = reach - 0.08;
  const [left, right] = [x0 + 0.08, x1 - 0.08];
  rail(b, recipe, [left, floor, foot], [right, floor, foot]);
  for (const x of [left, right]) rail(b, recipe, [x, floor, 0.02], [x, floor, foot]);
  if (shallow) return;
  const house = plan.style.wall === 'house';
  if (house && b.fits(x0, x1, reach, true) && seeded(plan.id, 1045) < 0.75) {
    for (const x of [left, right]) post(b, recipe, x, foot, undefined, floor - 0.17);
    if (!b.wall.front) return;
  } else {
    const count = Math.max(1, Math.round((x1 - x0) / 2));
    // On a shop they stand between the signs, which cover two bays each.
    const spots = house ? Array.from({ length: count + 1 }, (_, i) => left + ((right - left) * i) / count)
      : Array.from({ length: (b.wall.bays >> 1) + 1 }, (_, i) => 2 * i * b.wall.bayM).filter((x) => x > x0 && x < x1);
    b.paint([SURFACE.concrete, PALE_CONCRETE]);
    for (const x of spots) {
      b.bar([x, floor - 0.62, 0.05], [x, floor - 0.24, reach * 0.8], 0.13, 0.16, true);
    }
  }
  if (!balcony.roof) return;
  const back = headroom(plan, 1);
  const front = Math.max(door.y1 + 0.06, back - 0.3);
  if (back < front + 0.05) return;
  const edge: Paint = [SURFACE.trim, recipe.trim];
  b.board([[x0 - 0.12, front, reach + 0.2], [x1 + 0.12, front, reach + 0.2], [x1 + 0.12, back, 0], [x0 - 0.12, back, 0]], 0.07, recipe.sheet, edge, [2]);
  const beam = front - 0.04;
  b.paint(edge).block(x0, x1, beam - 0.14, beam, foot - 0.06, foot + 0.06, { back: true });
  for (const x of [left, right]) post(b, { ...recipe, post: recipe.post === 'concrete' ? 'steel' : recipe.post }, x, foot, floor, beam - 0.14);
}

// ---- Raised bands and columns ----

/** A band along the whole wall. It runs on past the right end to meet the band of the next wall. */
function band(b: Bench, y0: number, y1: number, d: number): void {
  b.block(0, b.wall.length + d, y0, y1, 0, d, { left: false });
}

/** Height of the wall top at x. */
const wallTop = (b: Bench, x: number): number => {
  const { topA, topB, length } = b.wall;
  return topA + ((topB - topA) * clamp(x, 0, length)) / length - b.frame.y;
};

function column(b: Bench, x0: number, x1: number, d: number, top = wallTop(b, (x0 + x1) / 2) - 0.04): void {
  b.block(x0, x1, b.plan.levels.base - b.frame.y, top, 0, d, { top: true, bottom: false });
}

/** A thicker foot along the wall, broken by doors. */
function plinth(work: Work, b: Bench, height: number, d: number): void {
  let from = 0;
  const bottom = b.plan.levels.base - b.frame.y;
  const doors = work.openings.filter((o) => o.wall === b.wall && o.floor === 0 && o.y0 < height).sort((p, q) => p.x0 - q.x0);
  for (const o of doors) {
    b.block(from, o.x0 - 0.14, bottom, height, 0, d, { bottom: false });
    from = o.x1 + 0.14;
  }
  b.block(from, b.wall.length + d, bottom, height, 0, d, { bottom: false, left: from > 0 });
}

function houseOrder(work: Work, b: Bench): void {
  const { plan, recipe } = work;
  const { wall } = b;
  if (wall.inner) return;
  const { storeyM } = plan.levels;
  const shopFront = plan.style.wall === 'shop' && wall.front;
  const stone = WALL_FINISHES[plan.style.finish] === 'stoneBase';
  if (!stone && wall.length > 0.6) {
    b.paint([SURFACE.concrete, CONCRETE]);
    plinth(work, b, 0.34 + 0.2 * seeded(plan.id, 1050), 0.055);
  }
  if (recipe.order !== 'none') {
    b.paint([SURFACE.plain, recipe.order === 'frame' ? PALE_CONCRETE : recipe.plaster]);
    for (let k = shopFront ? 2 : 1; k < plan.storeys; k++) band(b, k * storeyM - 0.11, k * storeyM + 0.09, 0.09);
  }
  if (!plan.pieces) {
    b.paint([SURFACE.plain, recipe.plaster]);
    const deck = plan.storeys * storeyM;
    band(b, deck - 0.16, deck + 0.04, 0.16);
  }
  if (recipe.order === 'frame' && !shopFront && wall.length > 1.2) {
    b.paint([SURFACE.plain, PALE_CONCRETE]);
    column(b, 0, 0.26, 0.065);
    column(b, wall.length - 0.26, wall.length + 0.065, 0.065);
    for (let k = 2; k < wall.bays; k += 2) column(b, k * wall.bayM - 0.12, k * wall.bayM + 0.12, 0.065);
  }
}

// ---- Windows ----

const HOOD_REACH_M = { none: 0, slab: 0.48, box: 0.38, sheet: 0.62, cloth: 0.62, prop: 0.75 } as const;

/** Whether there is space for the small roof that this building has over its windows. */
function hasHood(work: Work, b: Bench, o: PlacedOpening): boolean {
  const kind = work.recipe.hood;
  if (kind === 'none' || o.x1 - o.x0 < 0.75 || underRoof(work, o)) return false;
  const low = (kind === 'box' || kind === 'prop' ? o.y0 - 0.2 : o.y1 - 0.12) < OVERHEAD_M;
  return headroom(work.plan, o.floor) >= o.y1 + 0.2 && b.fits(o.x0 - 0.2, o.x1 + 0.2, HOOD_REACH_M[kind], low);
}

function hood(work: Work, b: Bench, o: PlacedOpening): void {
  const { recipe } = work;
  const { x0, x1, y0, y1 } = o;
  const kind = recipe.hood;
  const reach = HOOD_REACH_M[kind];
  const head = headroom(work.plan, o.floor);
  const pale: Paint = [SURFACE.concrete, PALE_CONCRETE];
  const edge: Paint = [SURFACE.trim, recipe.trim];
  if (kind === 'slab') {
    b.paint(pale).block(x0 - 0.2, x1 + 0.2, y1 + 0.1, y1 + 0.2, 0, reach);
  } else if (kind === 'box') {
    b.paint([SURFACE.plain, recipe.plaster]);
    b.block(x0 - 0.2, x1 + 0.2, y1 + 0.08, y1 + 0.2, 0, reach);
    b.block(x0 - 0.2, x1 + 0.2, y0 - 0.2, y0 - 0.08, 0, reach);
    b.block(x0 - 0.18, x0 - 0.08, y0 - 0.08, y1 + 0.08, 0, reach - 0.02, { top: false, bottom: false });
    b.block(x1 + 0.08, x1 + 0.18, y0 - 0.08, y1 + 0.08, 0, reach - 0.02, { top: false, bottom: false });
  } else if (kind === 'sheet') {
    const back = Math.min(head, y1 + 0.42);
    const front = y1 + 0.12;
    b.board([[x0 - 0.22, front, reach], [x1 + 0.22, front, reach], [x1 + 0.22, back, 0], [x0 - 0.22, back, 0]], 0.05, recipe.sheet, edge, [2]);
  } else if (kind === 'cloth') {
    awning(b, x0 - 0.16, x1 + 0.16, Math.min(head, y1 + 0.4), y1 + 0.08, reach, recipe.cloth);
  } else {
    // A wooden shutter hinged at the top and held open by a stick.
    const drop = (y1 - y0) * 0.55;
    b.board([[x0 - 0.05, y1 + 0.1 - drop, reach], [x1 + 0.05, y1 + 0.1 - drop, reach], [x1 + 0.05, y1 + 0.1, 0.05], [x0 - 0.05, y1 + 0.1, 0.05]], 0.05, [SURFACE.wood, recipe.accent], edge);
    b.paint([SURFACE.wood, WOOD]).bar([x0 + 0.12, y0, 0.1], [x0 + 0.12, y1 - drop + 0.04, reach - 0.06], 0.035);
  }
}

/** Cloth on a slope with a hanging edge. */
function awning(b: Bench, x0: number, x1: number, back: number, front: number, reach: number, rgb: Rgb): void {
  const cloth: Paint = [SURFACE.cloth, rgb, 1];
  b.board([[x0, front, reach], [x1, front, reach], [x1, back, 0.02], [x0, back, 0.02]], 0.03, cloth, cloth, [0, 1, 2, 3]);
  b.paint(cloth).face([[x0, front - 0.2, reach + 0.02], [x1, front - 0.2, reach + 0.02], [x1, front, reach], [x0, front, reach]], [[0, 0.2], [x1 - x0, 0.2], [x1 - x0, 0], [0, 0]]);
  for (const x of [x0, x1]) {
    b.face([[x, back, 0.02], [x, front - 0.2, 0.02], [x, front - 0.2, reach], [x, front, reach]], [[0, 0], [0, 0.5], [0.3, 0.5], [0.3, 0]]);
  }
}

function casing(work: Work, b: Bench, o: PlacedOpening, hooded: boolean): void {
  const { recipe } = work;
  const [x0, x1, y0, y1] = [o.x0 + LAP, o.x1 - LAP, o.y0 + LAP, o.y1 - LAP];
  const trim: Paint = [SURFACE.trim, recipe.trim];
  const pale: Paint = [SURFACE.concrete, PALE_CONCRETE];
  const kind = recipe.casing;
  if (kind === 'plaster') {
    b.paint([SURFACE.plain, recipe.surround]).ring(x0 - 0.05, x1 + 0.05, y0 - 0.05, y1 + 0.05, 0.13, 0.055);
    b.paint(trim).ring(x0, x1, y0, y1, 0.055, 0.085);
  } else if (kind === 'board') {
    b.paint(trim).ring(x0, x1, y0, y1, 0.1, 0.075);
    if (!hooded) b.block(x0 - 0.17, x1 + 0.17, y1 + 0.06, y1 + 0.21, 0, 0.12);
  } else {
    b.paint(trim).ring(x0, x1, y0, y1, 0.06, kind === 'steel' ? 0.09 : 0.06);
    if (!hooded) b.paint(pale).block(x0 - 0.22, x1 + 0.22, y1 + 0.045, y1 + 0.25, 0, 0.075);
  }
  if (recipe.hood !== 'box' || !hooded) b.paint(kind === 'board' ? trim : pale).block(x0 - 0.16, x1 + 0.16, y0 - 0.15, y0 - 0.03, 0, 0.17);
  mullions(b, o, trim);
}

/** Bars that stand slightly in front of the glass. */
function mullions(b: Bench, o: PlacedOpening, paint: Paint): void {
  const { x0, x1, y0, y1 } = o;
  const width = x1 - x0;
  if (width < 0.75) return;
  // As many as the shader draws panes, so that both line up.
  const type = windowType(b.plan.seed);
  const pane = type === WINDOW_TYPE.sliding ? 0.8 : type === WINDOW_TYPE.jalousie ? 0.62 : 0.5;
  const columns = Math.max(type === WINDOW_TYPE.jalousie ? 2 : 1, Math.round(width / pane));
  b.paint(paint);
  for (let i = 1; i < columns; i++) {
    const x = x0 + (width * i) / columns;
    b.block(x - 0.025, x + 0.025, y0, y1, 0, 0.045, { top: false, bottom: false });
  }
  if (type !== WINDOW_TYPE.awning) return;
  const y = (y0 + y1) / 2;
  b.block(x0, x1, y - 0.025, y + 0.025, 0, 0.035, { left: false, right: false });
}

function windowGrille(work: Work, b: Bench, o: PlacedOpening): void {
  const { recipe } = work;
  const rgb = recipe.grilleColor;
  const [x0, x1, y0, y1] = [o.x0 - 0.06, o.x1 + 0.06, o.y0 - 0.02, o.y1 + 0.05];
  if (recipe.grille === 'flat') {
    b.screen([o.x0 + 0.02, o.y0 + 0.02, 0.1], [o.x1 - 0.02, o.y0 + 0.02, 0.1], o.y1 - o.y0 - 0.04, CUTOUT.grille, rgb);
    return;
  }
  const d = 0.2;
  const height = y1 - y0;
  b.screen([x0, y0, d], [x1, y0, d], height, CUTOUT.grille, rgb);
  b.screen([x0, y0, 0.02], [x0, y0, d], height, CUTOUT.bars, rgb);
  b.screen([x1, y0, d], [x1, y0, 0.02], height, CUTOUT.bars, rgb);
  b.paint([SURFACE.metal, rgb]).ring(x0 + 0.03, x1 - 0.03, y0 + 0.03, y1 - 0.03, 0.035, d + 0.016, false);
  b.block(x0, x1, y0 - 0.03, y0, 0, d);
  b.block(x0, x1, y1, y1 + 0.03, 0, d);
}

/** Two louvered wings folded back against the wall. */
function shutters(work: Work, b: Bench, o: PlacedOpening): void {
  const width = Math.min((o.x1 - o.x0) / 2, ((o.wall.bayM - (o.x1 - o.x0)) / 2) - 0.14);
  if (width < 0.22) return;
  const { recipe } = work;
  for (const x0 of [o.x0 - 0.11 - width, o.x1 + 0.11]) {
    const x1 = x0 + width;
    b.paint([SURFACE.wood, recipe.accent]).block(x0, x1, o.y0, o.y1, 0, 0.045);
    b.paint([SURFACE.trim, recipe.accent]).ring(x0 + 0.05, x1 - 0.05, o.y0 + 0.05, o.y1 - 0.05, 0.055, 0.065, false);
    const slats = 5;
    for (let i = 0; i < slats; i++) {
      const y = o.y0 + 0.1 + ((o.y1 - o.y0 - 0.2) * (i + 0.5)) / slats;
      b.block(x0 + 0.05, x1 - 0.05, y - 0.03, y + 0.05, 0.04, 0.08, { left: false, right: false });
    }
  }
}

/** A plant of long bent leaves that grow from one point. */
function plant(b: Bench, x: number, y: number, d: number, size: number): void {
  const count = 8;
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + size * 9;
    const [ux, ud] = [Math.cos(angle), Math.sin(angle)];
    // Every second leaf stands up straighter than its neighbors.
    const [lean, tall] = i % 2 ? [0.5, 0.62] : [0.26, 1];
    const wide = size * 0.13;
    const on = (out: number, up: number, side: number): Spot => [x + size * out * ux - side * ud, y + size * up, d + size * out * ud + side * ux];
    b.paint([SURFACE.leaf, shaded(LEAF, i % 2 ? 0.8 : 1.15)]);
    b.face([on(0, 0, 0), on(lean * 0.55, tall * 0.62, -wide), on(lean, tall, 0), on(lean * 0.55, tall * 0.62, wide)]);
  }
}

function windowBox(work: Work, b: Bench, o: PlacedOpening): void {
  b.paint([SURFACE.wood, work.recipe.accent]).block(o.x0, o.x1, o.y0 - 0.32, o.y0 - 0.1, 0.02, 0.28);
  const count = Math.max(2, Math.round((o.x1 - o.x0) / 0.36));
  for (let i = 0; i < count; i++) {
    const x = o.x0 + ((o.x1 - o.x0) * (i + 0.5)) / count;
    plant(b, x, o.y0 - 0.14, 0.16, 0.3 + 0.16 * diceFor(work, o, 90 + i));
  }
}

/** Everything small around one window. Buildings with very many windows get the frames only. */
function windowParts(work: Work, b: Bench, o: PlacedOpening, simple: boolean): void {
  const { recipe } = work;
  const hooded = !simple && hasHood(work, b, o);
  casing(work, b, o, hooded);
  if (hooded && recipe.hood === 'sheet') {
    b.paint([SURFACE.metal, DARK_STEEL]);
    for (const x of [o.x0 - 0.13, o.x1 + 0.13]) b.bar([x, o.y1 - 0.2, 0.02], [x, o.y1 + 0.07, HOOD_REACH_M.sheet - 0.06], 0.035);
  }
  if (simple || o.x1 - o.x0 < 0.75) return;
  const grilled = recipe.grille !== 'none' && (o.floor === 0 || (o.wall.front && diceFor(work, o, 21) < 0.6));
  if (grilled && b.fits(o.x0, o.x1, 0.25, false)) windowGrille(work, b, o);
  if (recipe.shutters) shutters(work, b, o);
  if (!grilled && o.floor > 0 && recipe.hood !== 'box' && diceFor(work, o, 22) < 0.22 && b.fits(o.x0, o.x1, 0.42, o.y0 < OVERHEAD_M)) windowBox(work, b, o);
  else if (o.floor > 0 && diceFor(work, o, 23) < 0.2 && b.fits(o.x0, o.x1, 0.5, o.y0 - 0.7 < OVERHEAD_M)) {
    windowCooler(b, (o.x0 + o.x1) / 2, o.y0 - 0.64);
  }
}

/** Whether a porch or balcony already covers this opening. */
function underRoof(work: Work, o: PlacedOpening): boolean {
  const { entrance: e, balcony: c } = work;
  const meets = (part: { x0: number; x1: number; door: PlacedOpening }) => part.door.wall === o.wall && o.x1 + 0.25 > part.x0 && o.x0 - 0.25 < part.x1;
  if (o.floor === 0) return (e !== undefined && meets(e)) || (c !== undefined && c.reach > 0.5 && meets(c));
  return o.floor === 1 && c !== undefined && meets(c) && (c.roof || work.recipe.hood === 'box' || work.recipe.hood === 'prop');
}

// ---- Things fixed to the walls ----

/** An air conditioner that sticks out of the wall on two brackets. */
function windowCooler(b: Bench, x: number, y: number): void {
  b.paint([SURFACE.plain, PALE_STEEL]).block(x - 0.31, x + 0.31, y, y + 0.4, 0, 0.42);
  b.paint([SURFACE.plain, DARK_STEEL]).block(x - 0.27, x + 0.27, y + 0.05, y + 0.35, 0.42, 0.425, { left: false, right: false, top: false, bottom: false });
  b.paint([SURFACE.plain, PALE_STEEL]);
  for (let i = 0; i < 4; i++) b.block(x - 0.27, x + 0.27, y + 0.08 + 0.07 * i, y + 0.11 + 0.07 * i, 0.42, 0.445, { left: false, right: false });
  b.paint([SURFACE.metal, STEEL]);
  for (const side of [x - 0.24, x + 0.24]) b.bar([side, y - 0.28, 0.02], [side, y - 0.02, 0.36], 0.035);
}

/** A round or many-sided plate that faces away from the wall. */
function disc(b: Bench, x: number, y: number, d: number, radius: number, sides = 10): void {
  const points = Array.from({ length: sides }, (_, i): Spot => {
    const angle = (i / sides) * Math.PI * 2;
    return [x + radius * Math.cos(angle), y + radius * Math.sin(angle), d];
  });
  b.face(points);
}

/** The outside half of a split air conditioner, with its pipe. */
function condenser(b: Bench, x: number, y: number, pipeTo: number): void {
  b.paint([SURFACE.plain, PALE_STEEL]).block(x - 0.42, x + 0.42, y, y + 0.58, 0.1, 0.4, { back: true });
  b.paint([SURFACE.plain, DARK_STEEL]);
  disc(b, x - 0.1, y + 0.29, 0.416, 0.23);
  b.screen([x - 0.34, y + 0.05, 0.435], [x + 0.14, y + 0.05, 0.435], 0.48, CUTOUT.mesh, STEEL);
  b.paint([SURFACE.metal, STEEL]);
  for (const side of [x - 0.32, x + 0.32]) {
    b.block(side - 0.025, side + 0.025, y - 0.05, y, 0, 0.42);
    b.bar([side, y - 0.32, 0.02], [side, y - 0.05, 0.34], 0.035);
  }
  b.paint([SURFACE.plain, [190, 188, 176]]).bar([x + 0.36, y + 0.4, 0.05], [x + 0.36, pipeTo, 0.05], 0.06);
}

/** An electric meter with a pipe that runs up to the wires. */
function meter(b: Bench, x: number, top: number): void {
  b.paint([SURFACE.metal, STEEL]).block(x - 0.1, x + 0.1, 1.4, 1.74, 0, 0.13);
  b.paint([SURFACE.glass, [60, 70, 74]]);
  disc(b, x, 1.62, 0.147, 0.075, 8);
  b.paint([SURFACE.metal, STEEL]).bar([x, 1.74, 0.05], [x, top, 0.05], 0.05);
  b.bar([x, top, 0.05], [x, top + 0.1, 0.22], 0.05, 0.05, true);
  if (b.fits(x - 0.1, x + 0.1, 0.2, true)) b.bar([x, 1.4, 0.05], [x, Math.min(0, b.ground(x, 0.1)), 0.05], 0.04);
}

/** A lamp on a bent arm. */
function armLamp(b: Bench, x: number, y: number, reach: number, rgb: Rgb): void {
  b.paint([SURFACE.metal, DARK_STEEL]).bar([x, y, 0.02], [x, y + 0.16, reach * 0.6], 0.035);
  b.bar([x, y + 0.16, reach * 0.6], [x, y + 0.06, reach], 0.035);
  b.paint([SURFACE.trim, rgb]).drum(x, reach, y - 0.08, y + 0.09, 0.14, 6, 0.05);
}

/** A small louvered opening. */
function vent(b: Bench, x: number, y: number, width: number, height: number, rgb: Rgb): void {
  b.paint([SURFACE.plain, DARK_STEEL]).block(x, x + width, y, y + height, 0, 0.02);
  b.paint([SURFACE.trim, rgb]).ring(x, x + width, y, y + height, 0.05, 0.06);
  const slats = Math.max(3, Math.round(height / 0.1));
  for (let i = 0; i < slats; i++) {
    const s = y + (height * i) / slats;
    b.face([[x, s, 0.055], [x + width, s, 0.055], [x + width, s + (height / slats) * 0.75, 0.025], [x, s + (height / slats) * 0.75, 0.025]]);
  }
}

/** Sheets of paper or a printed cloth on the wall. */
function posters(work: Work, b: Bench, x: number, width: number, roll: number): void {
  if (roll < 0.4) {
    const h = width / SIGN_SHAPE;
    signFace(b, x, x + width, 1.35, 1.35 + h, 0.02, Math.floor(roll * 77) % SIGN_COUNT, [200, 200, 200]);
    return;
  }
  const count = Math.max(2, Math.floor(width / 0.55));
  for (let i = 0; i < count; i++) {
    const r = seeded(work.plan.id, 1100 + i + Math.floor(roll * 64) * 8);
    const [px, py] = [x + (i * width) / count, 1.05 + 0.3 * r];
    b.paint([SURFACE.plain, CLOTHS[Math.floor(r * 77) % CLOTHS.length]!]).face([[px, py, 0.02], [px + 0.4, py + 0.02 * r, 0.02], [px + 0.4, py + 0.58, 0.022], [px, py + 0.56, 0.02]]);
    b.paint([SURFACE.plain, [206, 202, 188]]).face([[px + 0.05, py + 0.06, 0.036], [px + 0.35, py + 0.07, 0.036], [px + 0.35, py + 0.26, 0.036], [px + 0.05, py + 0.25, 0.036]]);
  }
}

/** Clothes on a line between two places. */
function laundry(b: Bench, id: number, x0: number, x1: number, y: number, d: number): void {
  b.paint([SURFACE.metal, STEEL]).bar([x0, y, d], [x1, y, d], 0.015);
  let x = x0 + 0.12;
  for (let i = 0; x < x1 - 0.35 && i < 9; i++) {
    const r = seeded(id, 1120 + i);
    const width = 0.3 + 0.35 * r;
    const drop = 0.4 + 0.45 * seeded(id, 1130 + i);
    b.paint([SURFACE.cloth, CLOTHS[Math.floor(r * 70) % CLOTHS.length]!, r < 0.3 ? 1 : 0]);
    b.face([[x, y - drop, d + 0.04], [Math.min(x + width, x1), y - drop + 0.03, d - 0.03], [Math.min(x + width, x1), y, d], [x, y, d]]);
    x += width + 0.05 + 0.15 * r;
  }
}

// ---- The main door, close up ----

function doorParts(work: Work, b: Bench, o: PlacedOpening): void {
  const { recipe, plan, entrance } = work;
  const trim: Paint = [SURFACE.trim, recipe.trim];
  const [x0, x1, top] = [o.x0 + LAP, o.x1 - LAP, o.y1 - LAP];
  b.paint(trim);
  b.block(x0 - 0.13, x0, 0, top, 0, 0.09, { top: false });
  b.block(x1, x1 + 0.13, 0, top, 0, 0.09, { top: false });
  b.block(x0 - 0.18, x1 + 0.18, top, top + 0.15, 0, 0.13);
  // A narrow light above the panel, set off by a crossbar.
  b.block(x0, x1, top - 0.36, top - 0.3, 0, 0.05, { left: false, right: false });
  b.block((x0 + x1) / 2 - 0.02, (x0 + x1) / 2 + 0.02, top - 0.3, top, 0, 0.04, { top: false, bottom: false });
  if (!entrance && b.fits(x0 - 0.15, x1 + 0.15, 0.34, true)) groundSlab(b, x0 - 0.15, x1 + 0.15, 0.34, PORCH_FLOOR);
  if (recipe.grille !== 'none' && x1 - x0 < 1.6 && diceFor(work, o, 31) < 0.45) {
    b.screen([x0 + 0.02, 0.1, 0.075], [x1 - 0.02, 0.1, 0.075], top - 0.5, CUTOUT.grille, recipe.grilleColor);
  }
  // Lamp, house number and letter box, on the side with more wall.
  const side = o.wall.length - o.x1 > o.x0 ? 1 : -1;
  const free = side > 0 ? o.wall.length - o.x1 : o.x0;
  const edge = side > 0 ? x1 + 0.13 : x0 - 0.13;
  if (free < 0.55) return;
  const x = edge + side * 0.24;
  b.paint([SURFACE.metal, DARK_STEEL]).block(x - 0.05, x + 0.05, top - 0.22, top - 0.06, 0, 0.05);
  b.block(x - 0.08, x + 0.08, top - 0.09, top - 0.05, 0.04, 0.22);
  b.paint([SURFACE.glass, [210, 196, 150]]).drum(x, 0.14, top - 0.26, top - 0.09, 0.05, 6, 0.065);
  b.paint(trim).block(x - 0.13, x + 0.13, 1.5, 1.66, 0, 0.025);
  b.paint([SURFACE.plain, recipe.accent]).block(x - 0.1, x + 0.1, 1.53, 1.63, 0, 0.042);
  if (plan.kind !== 'church' && seeded(plan.id, 1060) < 0.6 && b.fits(x - 0.2, x + 0.2, 0.18, true)) {
    b.paint([SURFACE.trim, recipe.accent]).block(x - 0.15, x + 0.15, 1.08, 1.32, 0, 0.13);
    b.block(x - 0.17, x + 0.17, 1.32, 1.36, 0, 0.17);
  }
}

/** Pots, a bench and hanging plants on a porch or veranda. */
function porchThings(work: Work, b: Bench, e: Entrance): void {
  const { plan, recipe } = work;
  if (e.kind !== 'gable' && e.kind !== 'veranda') return;
  const roll = (salt: number) => seeded(plan.id, 1070 + salt);
  const potted = (x: number, d: number, size: number) => {
    b.paint([SURFACE.concrete, roll(1) < 0.5 ? [150, 66, 34] : CONCRETE]).drum(x, d, PORCH_FLOOR, PORCH_FLOOR + 0.3, 0.13, 7, 0.18);
    plant(b, x, PORCH_FLOOR + 0.26, d, size);
  };
  potted(e.x0 + 0.42, e.reach - 0.34, 0.6 + 0.4 * roll(2));
  if (roll(3) < 0.6) potted(e.x1 - 0.42, e.reach - 0.34, 0.5 + 0.5 * roll(4));
  if (e.kind !== 'veranda') return;
  const beam = e.front - 0.28;
  for (const [i, t] of [0.22, 0.5, 0.78].entries()) {
    if (roll(5 + i) < 0.45) continue;
    const x = e.x0 + (e.x1 - e.x0) * t;
    b.paint([SURFACE.metal, DARK_STEEL]).bar([x, beam, e.reach - 0.02], [x, beam - 0.28, e.reach - 0.02], 0.012);
    b.paint([SURFACE.wood, WOOD]).drum(x, e.reach - 0.02, beam - 0.42, beam - 0.28, 0.08, 6, 0.13);
    plant(b, x, beam - 0.5, e.reach - 0.02, 0.45);
  }
  // A bench against the wall, on the longer side of the door.
  const left = e.door.x0 - e.x0 > e.x1 - e.door.x1;
  const [s0, s1] = left ? [e.x0 + 0.25, e.door.x0 - 0.45] : [e.door.x1 + 0.45, e.x1 - 0.25];
  if (s1 - s0 > 1 && roll(9) < 0.7) {
    const x1 = Math.min(s1, s0 + 1.6);
    b.paint([SURFACE.wood, recipe.post === 'wood' ? recipe.trim : WOOD]).block(s0, x1, 0.46, 0.51, 0.16, 0.6, { back: true });
    for (const x of [s0 + 0.08, x1 - 0.14]) b.block(x, x + 0.06, PORCH_FLOOR, 0.46, 0.2, 0.56, { top: false, bottom: false });
  }
}

// ---- Shops ----

/** Width over height of a sign as it is drawn in the atlas. */
const SIGN_SHAPE = 5.4;

/** The front of a sign. `cut` shows only the left part of it, which holds the picture. */
function signFace(b: Bench, x0: number, x1: number, y0: number, y1: number, d: number, sign: number, rgb: Rgb): void {
  b.paint([SURFACE.sign, rgb, sign]).face([[x0, y0, d], [x1, y0, d], [x1, y1, d], [x0, y1, d]], [[0, 0], [1, 0], [1, 1], [0, 1]]);
}

interface ShopSign {
  x0: number;
  x1: number;
  color: Rgb;
  sign: number;
}

/** Shopfronts come in pairs of bays with one sign each. */
function shopSigns(work: Work, wall: WallPlan): ShopSign[] {
  const { seed } = work.plan;
  let last = -1;
  return Array.from({ length: Math.ceil(wall.bays / 2) }, (_, k) => {
    const color = signColor(seed, wall.index, 2 * k);
    const roll = bayRoll(seed, wall.index, k, 0, 6);
    // Signs in the atlas repeat the sign colors in order, so this one has the right background.
    const choices = Math.floor((SIGN_COUNT - 1 - color) / SIGN_COLORS.length) + 1;
    let sign = color + SIGN_COLORS.length * (part(roll, 1) % choices);
    if (sign === last) sign = color + ((sign - color + SIGN_COLORS.length) % (choices * SIGN_COLORS.length));
    last = sign;
    return {
      x0: 2 * k * wall.bayM, x1: Math.min(wall.bays, 2 * k + 2) * wall.bayM,
      color: bytes(SIGN_COLORS[color]!), sign,
    };
  });
}

type ShopLook = 'flat' | 'raised';
/** Signs lie flat on the wall over a cloth awning, or stand on the edge of a sheet awning. */
const shopLook = (work: Work): ShopLook => (seeded(work.plan.id, 1080) < 0.5 || work.balcony || work.plan.levels.storeyM < 2.75 ? 'flat' : 'raised');

function shopfronts(work: Work, b: Bench): void {
  const { plan, recipe } = work;
  const { wall } = b;
  const s = plan.levels.storeyM;
  const look = shopLook(work);
  const base = b.plan.levels.base - b.frame.y;
  b.paint([SURFACE.plain, seeded(plan.id, 1081) < 0.5 ? recipe.plaster : recipe.accent]);
  for (let k = 0; k <= wall.bays; k++) {
    const x = k * wall.bayM;
    b.block(Math.max(0, x - 0.13), Math.min(wall.length + 0.1, x + 0.13), base, 0.735 * s, 0, 0.1, { bottom: false });
  }
  const top = work.balcony?.door.wall === wall ? 0.93 * s : plan.storeys > 1 ? 1.04 * s : Math.max(0.95 * s, headroom(plan, 0));
  const reach = 1.15;
  for (const [k, sign] of shopSigns(work, wall).entries()) {
    const { x0, x1, color } = sign;
    const roll = dice(work, wall.index, k, 0, 7);
    const raised = look === 'raised' && b.fits(x0, x1, reach + 0.15, false);
    const width = x1 - x0 - 0.12;
    const [l, r] = [x0 + 0.06, x1 - 0.06];
    if (raised) {
      const front = Math.max(OVERHEAD_M + 0.1, 0.82 * s);
      const back = Math.min(plan.storeys > 1 ? s + 0.25 : headroom(plan, 0), front + 0.4);
      b.board([[l, front, reach], [r, front, reach], [r, back, 0], [l, back, 0]], 0.06, recipe.sheet, [SURFACE.trim, recipe.trim], [2]);
      const high = Math.min(0.85, width / 3.4);
      const [y0, y1] = [front - 0.03, front + high];
      b.paint([SURFACE.plain, color]).block(l, r, y0, y1, reach, reach + 0.1, { back: true });
      const half = Math.min(width, high * SIGN_SHAPE) / 2;
      signFace(b, (l + r) / 2 - half, (l + r) / 2 + half, y0 + 0.02, y1 - 0.02, reach + 0.118, sign.sign, color);
      b.paint([SURFACE.metal, DARK_STEEL]);
      for (const x of [l + 0.15, r - 0.15]) {
        b.bar([x, back + 0.05, 0.02], [x, y1 - 0.1, reach], 0.04);
        b.bar([x, front - 0.5, 0.02], [x, front - 0.06, reach - 0.1], 0.05);
      }
      continue;
    }
    const y0 = 0.745 * s;
    const half = Math.min(width, (top - y0) * SIGN_SHAPE) / 2;
    b.paint([SURFACE.plain, color]).block(l, r, y0, top, 0, 0.13);
    signFace(b, (l + r) / 2 - half, (l + r) / 2 + half, y0 + 0.02, top - 0.02, 0.148, sign.sign, color);
    if (roll < 0.75 && b.fits(l, r, reach + 0.05, true)) {
      if (roll < 0.45) awning(b, l, r, y0 + 0.02, y0 - 0.3, reach, roll < 0.2 ? recipe.cloth : color);
      else b.board([[l, y0 - 0.3, reach], [r, y0 - 0.3, reach], [r, y0 + 0.02, 0.1], [l, y0 + 0.02, 0.1]], 0.05, recipe.sheet, [SURFACE.trim, recipe.trim], [2]);
      b.paint([SURFACE.metal, DARK_STEEL]);
      for (const x of [l + 0.1, r - 0.1]) b.bar([x, y0 - 0.75, 0.08], [x, y0 - 0.36, reach - 0.05], 0.04);
    }
  }
  bladeSign(work, b);
}

/** A sign that hangs across the pavement and shows only the picture of the shop's sign. */
function bladeSign(work: Work, b: Bench): void {
  const { plan } = work;
  const { wall } = b;
  if (plan.storeys < 2 || seeded(plan.id, 1082 + (wall.index & 7)) > 0.6) return;
  const x = seeded(plan.id, 1090) < 0.5 ? 0.35 : wall.length - 0.35;
  const y = plan.levels.storeyM * 1.3;
  if (!b.fits(x - 0.1, x + 0.1, 1.2, false)) return;
  const signs = shopSigns(work, wall);
  const { color, sign } = signs[x < 1 ? 0 : signs.length - 1]!;
  b.paint([SURFACE.plain, color]).block(x - 0.07, x + 0.07, y, y + 0.95, 0.2, 1.15, { back: true });
  b.paint([SURFACE.sign, color, sign]);
  const u = SIGN_ICON_U;
  const [d0, d1, y0, y1] = [0.23, 1.12, y + 0.03, y + 0.92];
  b.face([[x - 0.088, y0, d0], [x - 0.088, y0, d1], [x - 0.088, y1, d1], [x - 0.088, y1, d0]], [[0, 0], [u, 0], [u, 1], [0, 1]]);
  b.face([[x + 0.088, y0, d1], [x + 0.088, y0, d0], [x + 0.088, y1, d0], [x + 0.088, y1, d1]], [[0, 0], [u, 0], [u, 1], [0, 1]]);
  b.paint([SURFACE.metal, DARK_STEEL]);
  for (const h of [y + 0.15, y + 0.8]) b.bar([x, h, 0], [x, h, 0.2], 0.05);
}

/** Frames, shutter boxes and goods at street level. */
function shopParts(work: Work, b: Bench, o: PlacedOpening): void {
  const { recipe } = work;
  const [x0, x1, y0, y1] = [o.x0 + LAP, o.x1 - LAP, o.y0, o.y1 - LAP];
  const steel: Paint = [SURFACE.metal, recipe.grilleColor];
  if (o.type === OPENING.shutter) {
    b.paint([SURFACE.metal, STEEL]);
    b.block(x0 - 0.04, x0 + 0.05, y0, y1 - 0.24, 0, 0.07, { bottom: false });
    b.block(x1 - 0.05, x1 + 0.04, y0, y1 - 0.24, 0, 0.07, { bottom: false });
    // The roll sits in a box with a slanted lower front.
    b.paint([SURFACE.metal, recipe.accent]).block(x0 - 0.03, x1 + 0.03, y1 - 0.16, y1 + 0.02, 0, 0.16, { bottom: false });
    b.face([[x0 - 0.03, y1 - 0.27, 0.05], [x1 + 0.03, y1 - 0.27, 0.05], [x1 + 0.03, y1 - 0.16, 0.16], [x0 - 0.03, y1 - 0.16, 0.16]]);
    b.paint([SURFACE.metal, STEEL]).block(x0 + 0.05, x1 - 0.05, y0 + 0.02, y0 + 0.12, 0, 0.05);
    return;
  }
  b.paint(steel).ring(x0, x1, y0 + 0.02, y1, 0.06, 0.07);
  const width = x1 - x0;
  const kind = diceFor(work, o, 41);
  const counter = kind < 0.4;
  if (counter) {
    // A small store that sells through a mesh over a counter.
    b.paint([SURFACE.masonry, recipe.plaster, 0]).block(x0 + 0.02, x1 - 0.02, y0, 0.86, 0, 0.09, { bottom: false });
    b.paint([SURFACE.wood, WOOD]).block(x0 - 0.02, x1 + 0.02, 0.86, 0.92, 0, 0.3);
    b.screen([x0, 0.92, 0.05], [x1, 0.92, 0.05], y1 - 0.92, CUTOUT.mesh, recipe.grilleColor);
    b.paint(steel);
    for (const t of [1 / 3, 2 / 3]) b.block(x0 + width * t - 0.025, x0 + width * t + 0.025, 0.92, y1, 0, 0.075, { top: false, bottom: false });
    // Strips of small packets hang from the top.
    for (let i = 0; i < 6; i++) {
      const r = diceFor(work, o, 50 + i);
      const x = x0 + 0.1 + ((width - 0.3) * i) / 6;
      b.paint([SURFACE.plain, CLOTHS[Math.floor(r * 50) % CLOTHS.length]!]).block(x, x + 0.14, y1 - 0.35 - 0.3 * r, y1 - 0.03, 0.085, 0.1, { top: false });
    }
  } else {
    b.paint(steel);
    // The shader divides the glass in the same places.
    const panes = Math.max(2, Math.round(width));
    for (let i = 1; i < panes; i++) {
      const x = x0 + (width * i) / panes;
      b.block(x - 0.03, x + 0.03, y0, y1, 0, 0.06, { top: false, bottom: false });
    }
    const transom = y0 + (o.y1 - o.y0) * 0.76;
    b.block(x0, x1, transom, transom + 0.07, 0, 0.05, { left: false, right: false });
  }
  if (kind < 0.75) goods(work, b, o, counter ? 0.32 : 0.12);
}

/** A filled sack that lies along the wall, thinner at both ends. */
function sack(b: Bench, x: number, y: number, d: number, rgb: Rgb): void {
  const outline: readonly Vec2[] = [[0.08, 0], [0.42, 0], [0.5, 0.09], [0.4, 0.18], [0.1, 0.18], [0, 0.09]];
  const slice = (at: number, size: number): Spot[] => outline.map(([u, v]) => [x + at, y + 0.09 + (v - 0.09) * size, d + 0.25 + (u - 0.25) * size]);
  const slices = [slice(0, 0.45), slice(0.12, 1), slice(0.54, 1), slice(0.66, 0.45)];
  b.paint([SURFACE.cloth, rgb, 0]);
  for (let i = 0; i < 3; i++) {
    const [p, q] = [slices[i]!, slices[i + 1]!];
    for (let k = 0; k < 6; k++) {
      const n = (k + 1) % 6;
      b.face([p[k]!, p[n]!, q[n]!, q[k]!], [[0, 0], [0, 0.2], [0.4, 0.2], [0.4, 0]]);
    }
  }
  b.face([...slices[0]!].reverse());
  b.face(slices[3]!);
}

/** Crates, sacks and drums stacked in front of an open shop. */
function goods(work: Work, b: Bench, o: PlacedOpening, d: number): void {
  if (!b.fits(o.x0, o.x1, d + 0.55, true)) return;
  const colors: readonly Rgb[] = [[150, 24, 18], [180, 120, 16], [22, 70, 120], [28, 96, 48]];
  let x = o.x0 + 0.05;
  for (let i = 0; x < o.x1 - 0.45 && i < 6; i++) {
    const r = diceFor(work, o, 60 + i);
    const low = Math.min(b.ground(x, d), b.ground(x + 0.45, d + 0.5));
    const base = Math.max(low, -0.6);
    if (r < 0.32) {
      const paint: Paint = [SURFACE.plain, colors[Math.floor(r * 100) % 4]!];
      const count = 1 + (Math.floor(r * 1000) % 3);
      for (let k = 0; k < count; k++) {
        const slip = 0.03 * (k % 2);
        b.paint(paint).block(x + slip, x + 0.44 + slip, base + 0.27 * k, base + 0.27 * k + 0.25, d, d + 0.34, { back: true });
        b.paint([SURFACE.plain, DARK_STEEL]).face([[x + slip + 0.12, base + 0.27 * k + 0.15, d + 0.356], [x + slip + 0.32, base + 0.27 * k + 0.15, d + 0.356], [x + slip + 0.32, base + 0.27 * k + 0.2, d + 0.356], [x + slip + 0.12, base + 0.27 * k + 0.2, d + 0.356]]);
      }
      x += 0.52;
    } else if (r < 0.55) {
      const count = 2 + (Math.floor(r * 1000) % 2);
      for (let k = 0; k < count; k++) sack(b, x + 0.05 * (k % 2), base + 0.17 * k, d, k % 2 ? [104, 82, 48] : [124, 102, 64]);
      x += 0.72;
    } else if (r < 0.7) {
      b.paint([SURFACE.metal, colors[Math.floor(r * 100) % 4]!]).drum(x + 0.2, d + 0.24, base, base + 0.5, 0.17, 8);
      b.drum(x + 0.2, d + 0.24, base + 0.5, base + 0.62, 0.08, 6);
      x += 0.46;
    } else if (r < 0.85) {
      b.paint([SURFACE.wood, [150, 104, 58]]).block(x, x + 0.55, base, base + 0.5, d, d + 0.4, { back: true, top: false });
      b.paint([SURFACE.plain, [colors[0]!, colors[1]!, LEAF][Math.floor(r * 1000) % 3]!]);
      b.board([[x + 0.03, base + 0.5, d + 0.37], [x + 0.52, base + 0.5, d + 0.37], [x + 0.52, base + 0.6, d + 0.03], [x + 0.03, base + 0.6, d + 0.03]], 0.06, [SURFACE.leaf, [LEAF, colors[1]!, [150, 60, 20] as Rgb][Math.floor(r * 1000) % 3]!], [SURFACE.wood, WOOD]);
      x += 0.63;
    } else x += 0.5;
  }
}

/** A window that sells snacks to the street, with a shelf and a sign. */
function houseStore(work: Work, b: Bench, o: PlacedOpening): void {
  const { x0, x1, y0, y1 } = o;
  const c = (x0 + x1) / 2;
  const half = Math.min(1.25, (o.wall.bayM - 0.1) / 2);
  const high = (2 * half) / SIGN_SHAPE;
  if (!b.fits(x0, x1, 0.4, true) || headroom(work.plan, 0) < y1 + 0.12 + high) return;
  b.paint([SURFACE.wood, WOOD]).block(x0 - 0.1, x1 + 0.1, y0 - 0.1, y0 - 0.02, 0.17, 0.42, { back: true });
  b.paint([SURFACE.plain, [90, 12, 10]]).block(c - half, c + half, y1 + 0.09, y1 + 0.09 + high, 0, 0.14);
  signFace(b, c - half + 0.02, c + half - 0.02, y1 + 0.11, y1 + 0.07 + high, 0.157, 0, [160, 30, 24]);
}

// ---- Schools, offices and apartments ----

type OfficeLook = 'corridor' | 'fins' | 'ledges';
const CORRIDOR_M = 1.45;

function officeLook(work: Work): OfficeLook {
  const roll = seeded(work.plan.id, 1091);
  if (work.plan.kind === 'school' || work.plan.kind === 'apartments') return roll < 0.65 ? 'corridor' : roll < 0.85 ? 'ledges' : 'fins';
  return roll < 0.5 ? 'fins' : 'ledges';
}
const hasCorridor = (work: Work, b: Bench): boolean =>
  officeLook(work) === 'corridor' && b.wall.front && b.wall.length > 6 && work.plan.storeys >= 2 && b.fits(0, b.wall.length, CORRIDOR_M, true);

function officeOrder(work: Work, b: Bench): void {
  const { plan, recipe } = work;
  const { wall } = b;
  if (wall.inner) return;
  const { storeyM } = plan.levels;
  const pale: Paint = [SURFACE.concrete, PALE_CONCRETE];
  b.paint([SURFACE.concrete, CONCRETE]);
  plinth(work, b, 0.5, 0.07);
  if (hasCorridor(work, b)) {
    corridor(work, b);
    return;
  }
  const levels = Math.min(plan.storeys, 14);
  b.paint(pale);
  for (let k = 1; k <= levels; k++) band(b, k * storeyM - (k === plan.storeys ? 0.2 : 0.16), k * storeyM + 0.04, k === plan.storeys && !plan.pieces ? 0.3 : 0.16);
  b.paint([SURFACE.plain, recipe.plaster]);
  column(b, 0, 0.3, 0.1);
  column(b, wall.length - 0.3, wall.length + 0.1, 0.1);
  if (wall.blind) return;
  const deep = officeLook(work) === 'fins' && b.fits(0, wall.length, 0.42, true) ? 0.42 : 0.13;
  const every = wall.bays > 16 ? 2 : 1;
  b.paint([SURFACE.plain, deep > 0.2 ? recipe.accent : recipe.plaster]);
  for (let k = every; k < wall.bays; k += every) {
    if (!work.affordable()) return;
    b.block(k * wall.bayM - 0.07, k * wall.bayM + 0.07, deep > 0.2 ? storeyM * 0.9 : 0, Math.min(levels * storeyM, wallTop(b, k * wall.bayM)) - 0.2, 0, deep);
  }
}

/** Open corridors along the front, as in most public schools and apartment blocks. */
function corridor(work: Work, b: Bench): void {
  const { plan, recipe } = work;
  const { wall } = b;
  const { storeyM } = plan.levels;
  const open: Recipe = { ...recipe, rail: recipe.rail === 'wall' ? 'balusters' : recipe.rail };
  const every = wall.bays > 14 ? 3 : 2;
  const foot = CORRIDOR_M - 0.14;
  groundSlab(b, 0, wall.length, CORRIDOR_M, PORCH_FLOOR);
  const top = Math.min(plan.storeys * storeyM - 0.5, wallTop(b, 0));
  for (let k = 1; k < plan.storeys && work.affordable(); k++) {
    const y = k * storeyM;
    b.paint([SURFACE.concrete, PALE_CONCRETE]).block(0, wall.length, y - 0.16, y, 0, CORRIDOR_M - 0.05);
    b.paint([SURFACE.plain, recipe.accent]).block(0, wall.length, y - 0.3, y + 0.05, CORRIDOR_M - 0.08, CORRIDOR_M, { back: true });
    rail(b, open, [0, y, foot], [wall.length, y, foot]);
    for (const x of [0.02, wall.length - 0.02]) rail(b, open, [x, y, 0.02], [x, y, foot]);
  }
  // The roof over the top corridor, just below the eave.
  b.board([[-0.1, top - 0.1, CORRIDOR_M + 0.3], [wall.length + 0.1, top - 0.1, CORRIDOR_M + 0.3], [wall.length + 0.1, top + 0.2, 0], [-0.1, top + 0.2, 0]], 0.1, recipe.sheet, [SURFACE.trim, recipe.trim], [2]);
  b.paint([SURFACE.plain, recipe.plaster]);
  const bottom = plan.levels.base - b.frame.y;
  for (let k = 0; k <= wall.bays; k += every) {
    const x = clamp(k * wall.bayM, 0.14, wall.length - 0.14);
    b.block(x - 0.14, x + 0.14, bottom, top - 0.18, foot - 0.13, foot + 0.12, { back: true, bottom: false, top: false });
  }
}

/** A flat canopy on two columns over the main door. */
function officeEntrance(work: Work, b: Bench, o: PlacedOpening): void {
  if (hasCorridor(work, b)) return;
  const { recipe } = work;
  const y = o.y1 + 0.12;
  const x0 = Math.max(0.05, o.x0 - 0.9);
  const x1 = Math.min(b.wall.length - 0.05, o.x1 + 0.9);
  const reach = [2.4, 1.6, 0.9].find((d) => b.fits(x0, x1, d + 0.1, true));
  if (reach === undefined) return;
  b.paint([SURFACE.concrete, PALE_CONCRETE]).block(x0, x1, y, y + 0.2, 0, reach);
  b.paint([SURFACE.plain, recipe.accent]).block(x0 - 0.04, x1 + 0.04, y - 0.05, y + 0.36, reach - 0.04, reach + 0.05, { back: true });
  for (const x of [x0, x1]) b.block(x - 0.04, x + 0.04, y - 0.05, y + 0.36, 0, reach - 0.04, { front: false });
  if (reach > 1.2) for (const x of [x0 + 0.3, x1 - 0.3]) post(b, { ...recipe, post: 'concrete' }, x, reach - 0.3, undefined, y);
  groundSlab(b, x0, x1, reach, PORCH_FLOOR);
  steps(b, o.x0, o.x1, reach, PORCH_FLOOR);
}

// ---- Warehouses ----

function industrialOrder(work: Work, b: Bench): void {
  const { plan, recipe } = work;
  const { wall } = b;
  if (wall.inner || wall.length < 2) return;
  const height = plan.levels.storeyM;
  const steel: Paint = [SURFACE.metal, STEEL];
  b.paint([SURFACE.concrete, CONCRETE]);
  plinth(work, b, Math.min(1, height * 0.2), 0.08);
  b.paint(steel);
  const every = wall.bays > 24 ? 4 : 2;
  for (let k = 0; k <= wall.bays; k += every) {
    const x = clamp(k * wall.bayM, 0.12, wall.length - 0.12);
    column(b, x - 0.09, x + 0.09, 0.16);
  }
  b.paint([SURFACE.trim, recipe.accent]);
  band(b, height * 0.665, height * 0.7, 0.1);
  for (const o of work.openings) if (o.wall === wall && o.type === OPENING.gate && work.affordable()) gate(work, b, o);
}

function gate(work: Work, b: Bench, o: PlacedOpening): void {
  const { recipe } = work;
  const { x0, x1, y1 } = o;
  const paint: Paint = [SURFACE.trim, recipe.accent];
  b.paint(paint);
  b.block(x0 - 0.18, x0 + LAP, b.plan.levels.base - b.frame.y, y1 + 0.02, 0, 0.2, { bottom: false });
  b.block(x1 - LAP, x1 + 0.18, b.plan.levels.base - b.frame.y, y1 + 0.02, 0, 0.2, { bottom: false });
  b.block(x0 - 0.18, x1 + 0.18, y1 - LAP, y1 + 0.3, 0, 0.26);
  const [l, r] = [x0 - 0.5, x1 + 0.5];
  const reach = 1.7;
  if (!b.fits(l, r, reach, y1 < OVERHEAD_M)) return;
  b.board([[l, y1 + 0.35, reach], [r, y1 + 0.35, reach], [r, y1 + 0.75, 0], [l, y1 + 0.75, 0]], 0.1, recipe.sheet, paint, [2]);
  b.paint([SURFACE.metal, STEEL]);
  for (const x of [l + 0.15, r - 0.15]) b.bar([x, y1 + 1.5, 0.05], [x, y1 + 0.4, reach - 0.1], 0.06);
}

function industrialParts(work: Work, b: Bench): void {
  const { recipe } = work;
  const { wall } = b;
  const height = work.plan.levels.storeyM;
  for (const o of work.openings) {
    if (o.wall !== wall || !work.affordable()) continue;
    if (o.type === OPENING.strip) {
      b.paint([SURFACE.metal, STEEL]).ring(o.x0 + LAP, o.x1 - LAP, o.y0 + LAP, o.y1 - LAP, 0.07, 0.07);
      for (const t of [0.25, 0.5, 0.75]) b.block(o.x0 + (o.x1 - o.x0) * t - 0.025, o.x0 + (o.x1 - o.x0) * t + 0.025, o.y0, o.y1, 0, 0.05, { top: false, bottom: false });
      if (dice(work, wall.index, o.bay, 0, 71) < 0.12 && b.fits(o.x0, o.x1, 0.5, true)) condenser(b, (o.x0 + o.x1) / 2, 1.2, height * 0.6);
    } else if (o.type === OPENING.gate) {
      armLamp(b, o.x1 + 0.35, Math.min(o.y1 + 0.1, height - 0.5), 0.4, recipe.trim);
      if (!b.fits(o.x0 - 0.3, o.x1 + 0.3, 0.75, true)) continue;
      for (const x of [o.x0 - 0.12, o.x1 + 0.12]) {
        const ground = b.ground(x, 0.6);
        b.paint([SURFACE.trim, [200, 130, 8]]).drum(x, 0.6, ground - 0.1, ground + 0.95, 0.08, 8);
      }
    }
  }
  for (let bay = 0; bay < wall.bays && work.affordable(); bay++) {
    if (work.openings.some((o) => o.wall === wall && o.bay === bay && o.type === OPENING.gate)) continue;
    if (dice(work, wall.index, bay, 0, 72) < 0.22) vent(b, bay * wall.bayM + 0.5 * wall.bayM - 0.55, height * 0.42, 1.1, 0.8, recipe.accent);
  }
}

// ---- Malls ----

function mallOrder(work: Work, b: Bench): void {
  const { plan, recipe } = work;
  const { wall } = b;
  if (wall.inner) return;
  const { storeyM } = plan.levels;
  const top = plan.storeys * storeyM;
  b.paint([SURFACE.plain, recipe.plaster]);
  for (let k = 0; k <= wall.bays && work.affordable(); k += wall.bays > 24 ? 4 : 2) {
    const x = clamp(k * wall.bayM, 0.3, wall.length - 0.3);
    // Shop glass leaves only a narrow strip of wall between two bays.
    column(b, x - 0.1, x + 0.1, 0.35, top - 0.5);
  }
  b.paint([SURFACE.plain, recipe.accent]);
  band(b, storeyM * 0.83, storeyM * 1.05, 0.45);
  band(b, top - 0.5, top + 0.1, 0.5);
  const door = wall.doorBay;
  if (door > 29) return;
  const center = (door + 0.5) * wall.bayM;
  const half = Math.min(6.5, wall.length / 2 - 0.3);
  const c = clamp(center, half + 0.2, wall.length - half - 0.2);
  const reach = [4, 2.6, 1.4].find((d) => b.fits(c - half, c + half, d, false));
  const y = storeyM * 0.9;
  if (reach) {
    b.paint([SURFACE.concrete, PALE_CONCRETE]).block(c - half, c + half, y, y + 0.3, 0, reach);
    b.paint([SURFACE.plain, recipe.accent]).block(c - half - 0.06, c + half + 0.06, y - 0.12, y + 0.5, reach - 0.1, reach + 0.08, { back: true });
    for (const x of [c - half, c + half]) b.block(x - 0.06, x + 0.06, y - 0.12, y + 0.5, 0.4, reach - 0.1, { front: false, back: true });
    if (reach > 2 && b.fits(c - half, c + half, reach, true)) {
      b.paint([SURFACE.plain, recipe.plaster]);
      for (const x of [c - half + 0.5, c - half / 3, c + half / 3, c + half - 0.5]) b.drum(x, reach - 0.6, b.ground(x, reach - 0.6) - 0.2, y, 0.24, 10);
    }
  }
  if (plan.storeys < 2) return;
  const high = Math.min(1.9, (half * 1.7) / SIGN_SHAPE, top - y - 1.5);
  if (high < 0.6) return;
  // A tall portal frames the entrance and carries the sign.
  const wide = (high * SIGN_SHAPE) / 2;
  const sign = MALL_SIGNS[Math.floor(seeded(plan.id, 1095) * MALL_SIGNS.length)]!;
  const rgb = bytes(SIGN_COLORS[sign % SIGN_COLORS.length]!);
  const portal = Math.min(top + 0.8, y + high + 2);
  const deep = b.fits(c - half, c + half, 1.1, true) ? 1 : 0.6;
  b.paint([SURFACE.plain, recipe.plaster]);
  for (const x of [c - half - 0.1, c + half - 0.8]) b.block(x, x + 0.9, plan.levels.base - b.frame.y, portal - 0.7, 0, deep, { bottom: false });
  b.block(c - half - 0.3, c + half + 0.3, portal - 0.7, portal, 0, deep + 0.12, { back: true });
  b.paint([SURFACE.plain, rgb]).block(c - wide - 0.1, c + wide + 0.1, y + 0.55, y + 0.75 + high, 0.3, 0.55, { back: true });
  signFace(b, c - wide, c + wide, y + 0.65, y + 0.65 + high, 0.568, sign, rgb);
}

function glassFront(b: Bench, o: PlacedOpening): void {
  b.paint([SURFACE.metal, DARK_STEEL]).ring(o.x0 + LAP, o.x1 - LAP, o.y0 + LAP, o.y1 - LAP, 0.05, 0.07);
  for (const t of [1 / 3, 2 / 3]) {
    const x = o.x0 + (o.x1 - o.x0) * t;
    b.block(x - 0.025, x + 0.025, o.y0, o.y1, 0, 0.06, { top: false, bottom: false });
  }
}

// ---- Stairs outside ----

interface Stair {
  wall: WallPlan;
  /** The foot and the head of the flight along the wall. */
  from: number;
  to: number;
}
const STAIR_WIDTH_M = 0.95;

/** Some two-storey houses have a stair along a side wall that leads to the upper floor. */
function planStair(plan: BuildingPlan, openings: readonly PlacedOpening[], bench: (wall: WallPlan) => Bench): Stair | undefined {
  if (plan.storeys !== 2 || plan.style.wall !== 'house' || plan.kind === 'church' || seeded(plan.id, 1062) > 0.45) return undefined;
  const run = Math.max(3.4, plan.levels.storeyM * 1.15);
  for (const wall of plan.walls) {
    if (wall.front || wall.blind || wall.inner || wall.length < run + 1.5) continue;
    const has = (bay: number, floor: number) => openings.some((o) => o.wall === wall && o.bay === bay && o.floor === floor);
    for (let bay = 0; bay < wall.bays; bay++) {
      if (has(bay, 1)) continue;
      const head = (bay + 0.5) * wall.bayM;
      for (const way of [1, -1]) {
        const to = head - way * 0.6;
        const from = to - way * run;
        if (from < 0.1 || from > wall.length - 0.1) continue;
        const crosses = openings.some((o) => o.wall === wall && o.floor === 0 && o.x1 > Math.min(from, to) + 0.8 && o.x0 < Math.max(from, to) - 0.3);
        if (crosses || !bench(wall).fits(Math.min(from, head - 0.7), Math.max(from, head + 0.7), STAIR_WIDTH_M + 0.1, true)) continue;
        return { wall, from, to };
      }
    }
  }
  return undefined;
}

function stairShape(b: Bench, recipe: Recipe, stair: Stair): void {
  const { from, to } = stair;
  const way = Math.sign(to - from);
  const floor = b.plan.levels.storeyM;
  const ground = b.ground(from, STAIR_WIDTH_M / 2);
  const count = Math.max(8, Math.ceil((floor - ground) / 0.19));
  const tread = Math.abs(to - from) / count;
  const rise = (floor - ground) / count;
  const steel = recipe.post !== 'concrete';
  const [d0, d1] = [0.04, STAIR_WIDTH_M];
  const paint: Paint = steel ? [SURFACE.metal, recipe.grilleColor] : [SURFACE.concrete, CONCRETE];
  b.paint(paint);
  for (let i = 0; i < count; i++) {
    const x = from + way * tread * i;
    const y = ground + rise * (i + 1);
    const [x0, x1] = [Math.min(x, x + way * tread), Math.max(x, x + way * tread)];
    if (steel) b.block(x0, x1 + 0.02, y - 0.04, y, d0, d1);
    else b.block(x0, x1, i < 2 ? ground - 0.2 : y - rise - 0.16, y, d0, d1);
  }
  const head = to + way * 1.25;
  b.block(Math.min(to, head), Math.max(to, head), floor - 0.17, floor - 0.02, 0, d1);
  if (steel) for (const d of [d0 + 0.02, d1]) b.bar([from, ground, d], [to, floor, d], 0.05, 0.2);
  const rails: Recipe = { ...recipe, rail: recipe.rail === 'balusters' ? 'bars' : recipe.rail };
  rail(b, rails, [from, ground + rise, d1 - 0.05], [to, floor, d1 - 0.05], 0.85);
  rail(b, rails, [to, floor, d1 - 0.05], [head, floor, d1 - 0.05]);
  rail(b, rails, [head - way * 0.04, floor, 0.02], [head - way * 0.04, floor, d1 - 0.05]);
  for (const x of [to, head - way * 0.1]) post(b, { ...recipe, post: steel ? 'steel' : 'concrete' }, x, d1 - 0.12, undefined, floor - 0.17);
  // The upper door stands out from the wall, which the shader leaves plain here.
  const x = (to + head) / 2;
  b.paint([SURFACE.wood, recipe.accent]).block(x - 0.42, x + 0.42, floor, floor + 2, 0, 0.04);
  b.paint([SURFACE.trim, recipe.trim]);
  for (const [a, z] of [[x - 0.53, x - 0.42], [x + 0.42, x + 0.53]] as const) b.block(a, z, floor, floor + 2, 0, 0.09, { top: false });
  b.block(x - 0.57, x + 0.57, floor + 2, floor + 2.13, 0, 0.12);
}

// ---- Small things on plain walls ----

function wallFittings(work: Work, b: Bench): void {
  const { plan, recipe } = work;
  const { wall } = b;
  if (wall.inner || wall.blind || work.stair?.wall === wall) return;
  const { storeyM } = plan.levels;
  const taken = (bay: number, floor: number) => work.openings.some((o) => o.wall === wall && o.bay === bay && o.floor === floor);
  const kind = plan.style.wall;
  // Shopfronts leave no wall for the meter, so it goes around the corner.
  const metered = kind === 'shop' ? plan.walls.find((w) => !w.front && !w.blind && !w.inner) : plan.walls.find((w) => w.front);
  if (wall === metered && (kind === 'shop' || kind === 'office') && wall.length > 3) {
    const x = plan.seed & 1 ? wall.length - 0.32 : 0.32;
    if (!underRoof(work, { ...work.openings[0]!, wall, floor: 0, x0: x, x1: x })) meter(b, x, plan.storeys * storeyM - 0.75);
  }
  for (let floor = 0; floor < Math.min(plan.storeys, 4); floor++) {
    for (let bay = 0; bay < wall.bays && work.affordable(); bay++) {
      if (taken(bay, floor)) continue;
      const roll = dice(work, wall.index, bay, floor, 81);
      const x = (bay + 0.5) * wall.bayM;
      const y = floor * storeyM;
      const covered = underRoof(work, { ...work.openings[0]!, wall, floor, x0: x - 0.4, x1: x + 0.4 });
      if (roll < 0.2 && !covered && b.fits(x - 0.5, x + 0.5, 0.5, y + 0.4 < OVERHEAD_M)) condenser(b, x, y + 0.75, y + storeyM - 0.35);
      else if (roll < 0.42) vent(b, x - 0.22, y + storeyM * 0.66, 0.44, 0.32, recipe.trim);
      else if (roll < 0.62 && floor === 0 && wall.bayM > 2) posters(work, b, x - 0.8, 1.6, dice(work, wall.index, bay, floor, 82));
    }
  }
}

// ---- A whole building ----

const isDoor = (o: PlacedOpening): boolean => o.type === OPENING.door || o.type === OPENING.balconyDoor;

function startWork(out: MeshWriter, plan: BuildingPlan, tier: DetailTier): Work {
  const start = out.indices;
  const recipe = recipeOf(plan);
  const openings = placedOpenings(plan);
  const benches = new Map<WallPlan, Bench>();
  const bench = (wall: WallPlan) => {
    const known = benches.get(wall) ?? new Bench(out, plan, wall);
    benches.set(wall, known);
    return known;
  };
  const work: Work = {
    plan, recipe, openings, bench,
    affordable: () => (out.indices - start) / 3 < MOST_TRIANGLES[tier],
    entrance: undefined, balcony: undefined, stair: undefined,
  };
  if (planHasBalcony(plan)) {
    const door = openings.find((o) => o.type === OPENING.balconyDoor);
    if (door) work.balcony = planBalcony(bench(door.wall), recipe, door);
  }
  if (plan.style.wall === 'house') {
    const door = openings.find((o) => o.type === OPENING.door);
    // A deep balcony already covers the door below it.
    if (door && !(work.balcony && work.balcony.reach > 0.5)) work.entrance = planEntrance(bench(door.wall), recipe, door, work.balcony !== undefined);
    work.stair = planStair(plan, openings, bench);
  }
  return work;
}

function drawLarge(work: Work): void {
  const { plan, recipe, entrance, balcony, stair } = work;
  const kind = plan.style.wall;
  if (entrance) entranceShape(work.bench(entrance.door.wall), recipe, entrance);
  if (balcony) balconyShape(work.bench(balcony.door.wall), recipe, balcony);
  if (stair) stairShape(work.bench(stair.wall), recipe, stair);
  // Fronts first, so that a very large building spends its triangles where people look.
  for (const wall of [...plan.walls].sort((p, q) => Number(q.front) - Number(p.front))) {
    if (!work.affordable()) return;
    const b = work.bench(wall);
    if (kind === 'office') officeOrder(work, b);
    else if (kind === 'industrial') industrialOrder(work, b);
    else if (kind === 'mall') mallOrder(work, b);
    else houseOrder(work, b);
    if (kind === 'shop' && wall.front && !wall.blind) shopfronts(work, b);
  }
  if (kind === 'office') for (const o of work.openings) if (o.type === OPENING.door) officeEntrance(work, work.bench(o.wall), o);
  if (kind === 'house' || kind === 'shop') {
    for (const o of work.openings) if (o.type === OPENING.window && work.affordable() && hasHood(work, work.bench(o.wall), o)) hood(work, work.bench(o.wall), o);
  }
}

function drawSmall(work: Work): void {
  const { plan, recipe, entrance, balcony } = work;
  const kind = plan.style.wall;
  if (entrance) porchThings(work, work.bench(entrance.door.wall), entrance);
  if (balcony && balcony.reach > 0.5) {
    const b = work.bench(balcony.door.wall);
    const y = balcony.door.y0;
    if (seeded(plan.id, 1063) < 0.45) laundry(b, plan.id, balcony.x0 + 0.1, balcony.x1 - 0.1, y + 1.75, balcony.reach * 0.55);
    plant(b, balcony.x0 + 0.35, y, balcony.reach - 0.35, 0.75);
  }
  const ordered = [...work.openings].sort((p, q) => p.floor - q.floor || Number(q.wall.front) - Number(p.wall.front));
  const simple = work.openings.length > 60;
  const store = kind === 'house' && plan.kind !== 'church' && seeded(plan.id, 1064) < 0.16
    ? work.openings.find((o) => o.type === OPENING.window && o.floor === 0 && o.wall.front && o.x1 - o.x0 > 0.75 && !underRoof(work, o)) : undefined;
  for (const o of ordered) {
    if (!work.affordable()) return;
    const b = work.bench(o.wall);
    if (isDoor(o)) doorOrBalcony(work, b, o);
    else if (o.type === OPENING.window) windowParts(work, b, o, simple || kind === 'office');
    else if (kind === 'mall') glassFront(b, o);
    else if (kind === 'shop') shopParts(work, b, o);
    if (o === store) houseStore(work, b, o);
  }
  for (const wall of plan.walls) {
    if (!work.affordable()) return;
    const b = work.bench(wall);
    if (kind === 'industrial') industrialParts(work, b);
    else wallFittings(work, b);
    if (kind === 'shop' && wall.front && !wall.blind && shopLook(work) === 'flat') {
      const y = plan.levels.storeyM * 1.06;
      for (const sign of shopSigns(work, wall)) {
        if (plan.storeys < 2 || !b.fits(sign.x0, sign.x1, 0.6, false) || work.balcony) continue;
        for (const t of [0.3, 0.7]) armLamp(b, sign.x0 + (sign.x1 - sign.x0) * t, y, 0.5, recipe.trim);
      }
    }
  }
}

function doorOrBalcony(work: Work, b: Bench, o: PlacedOpening): void {
  if (o.type === OPENING.door) {
    doorParts(work, b, o);
    return;
  }
  const trim: Paint = [SURFACE.trim, work.recipe.trim];
  const top = o.y1 - LAP;
  b.paint(trim);
  b.block(o.x0 - 0.1, o.x0 + LAP, o.y0, top, 0, 0.08, { top: false });
  b.block(o.x1 - LAP, o.x1 + 0.1, o.y0, top, 0, 0.08, { top: false });
  b.block(o.x0 - 0.15, o.x1 + 0.15, top, top + 0.13, 0, 0.12);
  b.block((o.x0 + o.x1) / 2 - 0.03, (o.x0 + o.x1) / 2 + 0.03, o.y0, top, 0, 0.05, { top: false, bottom: false });
}

export function addFacade(out: MeshWriter, plan: BuildingPlan, tier: DetailTier): void {
  if (plan.style.wall === 'blank') return;
  const work = startWork(out, plan, tier);
  if (tier === 'mid') drawLarge(work);
  else drawSmall(work);
}
