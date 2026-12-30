/** Everything about one building that its walls, roof and exterior details must agree on. */
import type { BuildingKind, Footprint } from './buildingData';
import {
  alongRidge, asQuad, direction, distance, inset, insideRing, lerp2, middle, move, outward, ridgeSpan, ringArea, spans, splitIntoQuads,
  type GroundSampler, type Quad, type Vec2, type WallFrame,
} from './buildingMesh';
import { NO_DOOR, hasBalcony, openingAt, type Opening } from './buildingOpenings';
import { WALL_STYLES, chooseStyle, seeded, type BuildingStyle } from './buildingStyle';

export const MIN_EAVE_M = 2.2;
export const STOREY_M = 3;
export const WINDOW_BAY_M = 2.7;
const FOUNDATION_DEPTH_M = 0.5;
/** Walls stop this far below a pitched roof, because surfaces that share an edge flicker. */
export const ROOF_GAP_M = 0.06;
/** Shorter walls have no openings. */
const MIN_OPEN_WALL_M = 1.5;
/** A wall this close to a road is a street front. */
const STREET_M = 9;

/** What stands around the buildings. */
export interface Site {
  /** Meters from the nearest carriageway edge, negative on the road, Infinity when none is within 12 m. */
  roadDistance(x: number, z: number): number;
  /** Whether another building than this one covers the point. */
  occupied(x: number, z: number, id: number): boolean;
  /** 0 on dry land, from 1 on a river bank, from IN_WATER in a river or the bay. */
  water(x: number, z: number): number;
}
export const OPEN_SITE: Site = { roadDistance: () => Infinity, occupied: () => false, water: () => 0 };
/** Bed mask of the city ground, see src/geo/ground.ts. */
export const IN_WATER = 200;
/** Lowest floor over water, above mean sea level. */
const PIER_FLOOR_M = 1.6;
/** Larger buildings over water get walls down to the bed instead of stilts. */
const STILTS_AREA_M2 = 450;
/** Depth of the floor beams of a house on stilts. */
const FLOOR_DEPTH_M = 0.35;

export interface Levels {
  /** Bottom of the foundation, or of the floor of a house on stilts. */
  base: number;
  /** Ground floor level. */
  floor: number;
  /** Top of the walls below a pitched roof, or the deck of a flat one. */
  eave: number;
  storeyM: number;
}

export interface WallPlan {
  index: number;
  /** Left and right end as seen from outside. */
  a: Vec2;
  b: Vec2;
  length: number;
  along: Vec2;
  out: Vec2;
  /** Whole window bays, so that a corner never cuts through a window. */
  bays: number;
  bayM: number;
  /** Faces the street. Shops may have two such walls, other buildings have one. */
  front: boolean;
  /** Another building stands against it, or it is too short, so it has no openings. */
  blind: boolean;
  /** The bay with the main door, or NO_DOOR. BLIND_WALL on a blind wall. */
  doorBay: number;
  /** Height of the wall top at a and at b. */
  topA: number;
  topB: number;
  /** Around a courtyard. */
  inner: boolean;
}
export const BLIND_WALL = 30;

export interface BuildingPlan {
  id: number;
  kind: BuildingKind;
  areaM2: number;
  ring: Vec2[];
  holes: Vec2[][];
  style: BuildingStyle;
  /** Position of style.wall in WALL_STYLES. */
  wallStyle: number;
  /** 0 to 255. Shared with the shader through info.y. */
  seed: number;
  storeys: number;
  levels: Levels;
  walls: WallPlan[];
  /** Wings that carry pitched roofs. Undefined for a flat roof, a tank or a canopy. */
  pieces: Quad[] | undefined;
  /** Height of the ridge above the eave. */
  rise: number;
  /** A shed roof falls toward its corners 0-1. */
  shed: Quad | undefined;
  /** Stands over water on posts that reach down to this height. */
  stilts: number | undefined;
  /** Has a low wall around a flat deck. */
  parapet: boolean;
  /** Left out: parapets, tanks, stair huts and cooling units. */
  simple: boolean;
  ground: GroundSampler;
  site: Site;
}

interface Footing {
  low: number;
  high: number;
  /** Height of the ground floor. */
  floor: number;
  /** Most of the building stands over water. */
  afloat: boolean;
}

const median = (sorted: readonly number[]): number => sorted[sorted.length >> 1]!;
const ascending = (a: number, b: number): number => a - b;

/** Ground under the walls. The floor follows the dry part, so that a house on a bank does not sink toward the bed. */
function sampleGround(ring: readonly Vec2[], ground: GroundSampler, site: Site): Footing {
  const center = middle(ring);
  // A bank falls several metres within a few steps, so look closer there.
  const nearWater = [center, ...ring].some((p) => site.water(...p) >= 1);
  const points = [center];
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    const steps = Math.max(1, Math.ceil(distance(a, b) / (nearWater ? 3 : 15)));
    for (let k = 0; k < steps; k++) points.push(lerp2(a, b, k / steps));
  });
  const heights = points.map((p) => ground(...p)).sort(ascending);
  const [low, high] = [heights[0]!, heights[heights.length - 1]!];
  if (!nearWater) return { low, high, floor: median(heights), afloat: false };
  const afloat = points.filter((p) => site.water(...p) >= IN_WATER).length > points.length / 2;
  const dry = points.filter((p) => site.water(...p) < 1).map((p) => ground(...p)).sort(ascending);
  const floor = dry.length ? median(dry) : (shoreHeight(center, ground, site) ?? high);
  return { low, high, floor: afloat ? Math.max(floor, PIER_FLOOR_M) : floor, afloat };
}

/** Height of the nearest dry ground around a building that has none under it. */
function shoreHeight(center: Vec2, ground: GroundSampler, site: Site): number | undefined {
  for (let reach = 6; reach <= 48; reach += 6) {
    const dry: number[] = [];
    for (let k = 0; k < 12; k++) {
      const angle = (k * Math.PI) / 6;
      const p = move(center, [Math.cos(angle), Math.sin(angle)], reach);
      if (site.water(...p) < 1) dry.push(ground(...p));
    }
    if (dry.length) return median(dry.sort(ascending));
  }
  return undefined;
}

const toRing = (flat: Float32Array): Vec2[] => {
  const ring: Vec2[] = [];
  for (let i = 0; i < flat.length; i += 2) ring.push([flat[i]!, flat[i + 1]!]);
  return ring;
};

/** A door further than this above or below the ground outside takes the whole ground floor with it. */
const DOOR_STEP_M = 0.6;

/** Its measured or estimated height is the top of a flat roof, or about three quarters up a pitched one. */
export function planBuilding(footprint: Footprint, ground: GroundSampler, site: Site = OPEN_SITE, simple = false): BuildingPlan {
  const plan = planAt(footprint, ground, site, simple);
  const door = plan.walls.find((wall) => wall.front && wall.doorBay < wall.bays);
  // Over water and on a river bank the floor follows the dry side instead.
  if (!door || plan.stilts !== undefined || [middle(plan.ring), ...plan.ring].some((p) => site.water(...p) >= 1)) return plan;
  const outside = groundAtDoor(plan, door);
  return Math.abs(outside - plan.levels.floor) > DOOR_STEP_M ? planAt(footprint, ground, site, simple, outside) : plan;
}

const doorBayOf = (plan: BuildingPlan, wall: WallPlan): number => Math.min(29, Math.floor(seeded(plan.id, 50) * wall.bays));
const groundAtDoor = (plan: BuildingPlan, wall: WallPlan): number =>
  plan.ground(...move(lerp2(wall.a, wall.b, (doorBayOf(plan, wall) + 0.5) / wall.bays), wall.out, 0.5));

/** Plan the building with its ground floor at the given height, or at the middle height of the ground under it. */
function planAt(footprint: Footprint, ground: GroundSampler, site: Site, simple: boolean, doorstep?: number): BuildingPlan {
  const { id, kind, heightM } = footprint;
  const ring = toRing(footprint.outer);
  const holes = footprint.holes.map(toRing);
  const areaM2 = ringArea(ring);
  // Shapes that do not divide into plain wings get a flat roof.
  const wings = holes.length === 0 ? splitIntoQuads(ring) : undefined;
  const chosen = chooseStyle(id, kind, footprint.whole?.areaM2 ?? areaM2, heightM, wings !== undefined);
  // A roof beside the road ends short of the carriageway.
  const style = { ...chosen, overhangM: Math.min(chosen.overhangM, Math.max(0.08, roadGap(ring, site) - 0.05)) };

  const { low, high, floor: level, afloat } = sampleGround(ring, ground, site);
  const floor = doorstep ?? level;
  const onStilts = afloat && areaM2 < STILTS_AREA_M2 && kind !== 'tank' && kind !== 'canopy';
  const top = Math.max(floor + heightM, high + MIN_EAVE_M);
  const levels: Levels = { base: onStilts ? floor - FLOOR_DEPTH_M : low - FOUNDATION_DEPTH_M, floor, eave: top, storeyM: STOREY_M };
  const pieces = style.roof === 'flat' || kind === 'tank' || kind === 'canopy' ? undefined : wings;
  let rise = 0;
  if (pieces) {
    const span = Math.max(...pieces.map((q) => ridgeSpan(alongRidge(q)) / spans(alongRidge(q))));
    rise = Math.min((style.slope * span) / 2, 0.42 * heightM);
    if (style.roof === 'shed') rise = Math.min(style.slope * span, 0.35 * heightM);
    levels.eave = Math.max(top - 0.75 * rise, high + MIN_EAVE_M);
  }
  const wallHeight = levels.eave - levels.floor;
  const storeys = Math.min(31, style.wall === 'industrial' ? 1 : Math.max(1, Math.round(wallHeight / STOREY_M)));
  levels.storeyM = wallHeight / storeys;

  const plan: BuildingPlan = {
    id, kind, areaM2, ring, holes, style, storeys, levels, pieces, rise, simple, ground, site,
    wallStyle: WALL_STYLES.indexOf(style.wall),
    seed: Math.floor(seeded(id, 20) * 256),
    shed: undefined,
    stilts: onStilts ? low - FOUNDATION_DEPTH_M : undefined,
    parapet: !pieces && !simple && kind !== 'tank' && kind !== 'canopy' && inset(ring, 0.2) !== undefined,
    walls: [],
  };
  if (kind === 'canopy') return plan;

  // A shed roof is a single plane, so its high side and the two ends reach above the eave.
  const single = pieces?.length === 1 ? alongRidge(pieces[0]!) : undefined;
  if (style.roof === 'shed' && single) plan.shed = seeded(id, 10) < 0.5 ? single : [single[2], single[3], single[0], single[1]];
  const outline = plan.shed ?? ring;
  const wallTop = pieces ? levels.eave - ROOF_GAP_M : levels.eave + (plan.parapet ? style.parapetM : 0);
  const topAt = (corner: number) => (plan.shed && corner % 4 >= 2 ? wallTop + rise : wallTop);
  outline.forEach((a, i) => addWall(plan, a, outline[(i + 1) % outline.length]!, topAt(i), topAt(i + 1), false));
  const street = plan.walls.map((wall) => {
    const [x, z] = move(lerp2(wall.a, wall.b, 0.5), wall.out, 0.3);
    return site.roadDistance(x, z);
  });
  const whole = footprint.whole && toRing(footprint.whole.outer);
  const joined = new Set(whole && plan.walls.filter((wall) => insideRing(move(lerp2(wall.a, wall.b, 0.5), wall.out, 0.3), whole)));
  for (const wall of joined) {
    // The part below is lower, so windows look out over its roof. The part above hides the wall.
    const [x, z] = lerp2(wall.a, wall.b, 0.5);
    if (ground(...move([x, z], wall.out, 2)) >= ground(x, z)) Object.assign(wall, { blind: true, doorBay: BLIND_WALL });
  }
  chooseFront(plan, street, joined, level);
  for (const hole of holes) hole.forEach((a, i) => addWall(plan, a, hole[(i + 1) % hole.length]!, levels.eave, levels.eave, true));
  return plan;
}

/** Distance from the outline to the nearest carriageway. */
function roadGap(ring: readonly Vec2[], site: Site): number {
  let least = Infinity;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    const steps = Math.max(1, Math.ceil(distance(a, b) / 5));
    for (let k = 0; k < steps; k++) least = Math.min(least, site.roadDistance(...lerp2(a, b, k / steps)));
  });
  return least;
}

function addWall(plan: BuildingPlan, a: Vec2, b: Vec2, topA: number, topB: number, inner: boolean): void {
  const length = distance(a, b);
  if (length < 0.02) return;
  const bays = Math.min(500, Math.max(1, Math.round(length / WINDOW_BAY_M)));
  const out = outward(a, b);
  const against = [0.2, 0.5, 0.8].filter((t) => plan.site.occupied(...move(lerp2(a, b, t), out, 0.5), plan.id)).length;
  const blind = length < MIN_OPEN_WALL_M || against >= 2;
  plan.walls.push({
    index: plan.walls.length, a, b, length, along: direction(a, b), out, bays, bayM: length / bays,
    front: false, blind, doorBay: blind ? BLIND_WALL : NO_DOOR, topA, topB, inner,
  });
}

/** The main door goes in the wall nearest a road, or in a long wall when there is no road. */
function chooseFront(plan: BuildingPlan, street: readonly number[], joined: ReadonlySet<WallPlan>, level: number): void {
  const open = plan.walls.filter((wall) => !wall.blind && !joined.has(wall));
  if (open.length === 0) return;
  const longest = Math.max(...open.map((wall) => wall.length));
  const score = (wall: WallPlan) => {
    const road = street[wall.index]!;
    // Nobody steps out into the river.
    const wet = plan.site.water(...move(lerp2(wall.a, wall.b, 0.5), wall.out, 1)) >= 1 ? 40 : 0;
    // On a hill, the side where the ground is about as high as the floor.
    const step = Math.max(0, Math.abs(groundAtDoor(plan, wall) - level) - DOOR_STEP_M);
    return wet + 6 * step + (road === Infinity ? 14 + 3 * seeded(plan.id, 60 + wall.index) : road) - (5 * wall.length) / longest;
  };
  const main = open.reduce((best, wall) => (score(wall) < score(best) ? wall : best));
  main.front = true;
  main.doorBay = doorBayOf(plan, main);
  if (plan.style.wall === 'shop' || plan.style.wall === 'mall') {
    for (const wall of open) if (street[wall.index]! < STREET_M) wall.front = true;
  }
}

export const wallFrame = (plan: BuildingPlan, wall: WallPlan): WallFrame => ({ a: wall.a, y: plan.levels.floor, along: wall.along, out: wall.out });

export interface PlacedOpening extends Opening {
  wall: WallPlan;
  bay: number;
  floor: number;
  /** Meters along the wall from its left end, and up from the ground floor. */
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** Every window, door and shopfront of the building, exactly where the shader draws it. */
export function placedOpenings(plan: BuildingPlan): PlacedOpening[] {
  const placed: PlacedOpening[] = [];
  const { storeyM } = plan.levels;
  for (const wall of plan.walls) {
    if (wall.blind || plan.style.wall === 'blank') continue;
    for (let floor = 0; floor < plan.storeys; floor++) {
      for (let bay = 0; bay < wall.bays; bay++) {
        const opening = openingAt(plan.wallStyle, plan.seed, plan.storeys, wall.index, wall.front, wall.doorBay, bay, floor);
        if (!opening) continue;
        placed.push({
          ...opening, wall, bay, floor,
          x0: (bay + opening.lo[0]) * wall.bayM, x1: (bay + opening.hi[0]) * wall.bayM,
          y0: (floor + opening.lo[1]) * storeyM, y1: (floor + opening.hi[1]) * storeyM,
        });
      }
    }
  }
  return placed;
}

export const planHasBalcony = (plan: BuildingPlan): boolean => hasBalcony(plan.wallStyle, plan.seed, plan.storeys);
