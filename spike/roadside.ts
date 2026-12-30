import * as THREE from 'three';
import { sceneToGrid } from '../src/geo/grid';
import type { Ground } from '../src/geo/ground';
import type { LineJunctions, Occupied } from './roadJunctions';
import { edgeOpen, findJunctions, placeAt } from './roadJunctions';
import { findRoadHeights } from './roadDecks';
import type { RoadClass, RoadIndex, RoadLine, RoadStation } from './roadNetwork';
import { nearQuay, roadStations } from './roadNetwork';
import type { FurnitureKind, NightUniform } from './roadsideModels';
import {
  buildFurnitureGeometry, createFurnitureMaterial, createHaloGeometry, createHaloMaterial, createWireGeometry,
  createWireMaterial, LAMP_HEAD_M, POWER_TIES, TELECOM_TIES, trackPixelSize,
} from './roadsideModels';
import { KERB_M, LIFT_M } from './roads';
import type { VehicleDetail, VehicleKind } from './roadVehicles';
import { FOUR_LANES_M } from './roadMaterial';
import { buildVehicleGeometry, createVehicleMaterial, VEHICLES } from './roadVehicles';

export interface RoadsideOptions {
  /** Default true. When false the group stays empty. */
  enabled?: boolean;
  /** Default true. */
  vehicles?: boolean;
  /** How far lamps are drawn, in metres; every other distance scales with it. Default 1200. */
  radius?: number;
  /** Whether a building stands at a point, so that nothing is put inside one. */
  occupied?: Occupied;
  /** What moves on each road. Then only parked vehicles are placed, and only where they leave room for it. */
  driven?: readonly Driven[];
  /** Circles that power lines stay out of, such as the view of a landmark. Default none. */
  clearings?: readonly Clearing[];
}

/** What drives along a road: nothing, only motorbikes, or cars as well. */
export type Driven = 'empty' | 'bikes' | 'cars';

export interface Clearing { x: number; z: number; radius: number }

/** Whether a straight line on the map enters one of the circles. */
export function entersClearing(clearings: readonly Clearing[], [ax, , az]: readonly number[], [bx, , bz]: readonly number[]): boolean {
  const [dx, dz] = [bx - ax, bz - az];
  const square = dx * dx + dz * dz;
  return clearings.some(({ x, z, radius }) => {
    const t = square > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / square)) : 0;
    return Math.hypot(ax + dx * t - x, az + dz * t - z) < radius;
  });
}

export interface Roadside {
  group: THREE.Group;
  /** Call every frame. Returns true when the objects that cast shadows changed. */
  update(camera: THREE.Camera): boolean;
  /** Finish all outstanding work around the camera at once, for still pictures and tests. */
  settle(camera: THREE.Camera): boolean;
  /** 0 by day, 1 at night. */
  setNight(night: number): void;
  /** The vehicles parked along a road. */
  parkedOn(line: number): readonly PlacedVehicle[];
}

type Vec3 = [x: number, y: number, z: number];

/** One thing beside or on a road, ready to be drawn. */
export interface Placed<Kind extends string = string> {
  kind: Kind;
  at: Vec3;
  matrix: Float32Array;
  /** Colour the model is multiplied by. */
  tint: [number, number, number];
  /** Fixed random number; tells shadow casters apart and picks small variations. */
  seed: number;
}
export interface PlacedVehicle extends Placed<VehicleKind> {
  parked: boolean;
}
interface Pole extends Placed<'pole' | 'transformer'> {
  /** Unit vector towards the carriageway. */
  toRoad: [x: number, z: number];
  forward: [x: number, z: number];
}
/** Cables between two poles, or a service cable from a pole to a building. */
interface Span {
  from: Pole;
  to: Pole | Vec3;
  seed: number;
}
interface LineItems {
  poles: Pole[];
  lamps: Array<Placed<'lamp'>>;
  small: Array<Placed<'stopSign' | 'crossingSign' | 'bollard'>>;
  vehicles: PlacedVehicle[];
  spans: Span[];
}

const BUILT_UP = 50;

const CELL_M = 250;
const CELL_KEY = 100_000;
const MOVE_M = 25;
/** A jump this long is a new view, not a flight, so more work is allowed at once. */
const JUMP_M = 300;
const FRAME_BUDGET_MS = 3;
const JUMP_BUDGET_MS = 40;
/** While new streets are still being furnished, show the progress every so many frames. */
const REFRESH_FRAMES = 8;
const MAX_CAMERA_HEIGHT_M = 1500;

/** Drawing distances in metres for the default radius. */
const RANGE = { lamp: 1200, pole: 1100, wire: 700, vehicle: 700, small: 280, nearVehicle: 120, nearPole: 200, fullWires: 260, shadow: 300 };
const FULL_RADIUS_M = RANGE.lamp;
/** Most instances ever drawn of each model. Whatever is farthest away is dropped first. */
export const CAPACITY = { nearVehicle: 60, farVehicle: 500, nearPole: 120, farPole: 1300, nearLamp: 90, farLamp: 900, small: 160, wires: 3000 };

const POLE_SPACING_M = 32;
const POLE_OFFSET_M: Record<RoadClass, number> = { major: 0.75, minor: 0.75, local: 0.5 };
const LOCAL_WITH_POLES = 1 / 3;
const TRANSFORMER_SHARE = 1 / 6;
const LONGEST_SPAN_M = 62;
const JOIN_M = 45;
/** In a tight street poles and lamps stand right at the edge, between the wheels and the wall. */
const TIGHT_OFFSET_M = 0.15;
/** Half the thickness of a pole, with a little to spare. */
const POST_ROOM_M = 0.14;
/** A service cable ends at the first wall within this distance behind its pole. */
const SERVICE_REACH_M = 14;
const LAMP = { first: 18, step: 36, offset: 0.45 };
const ROAD_GAP_M = 0.6;
/** Below this half width two vehicles cannot pass each other, so all traffic goes one way. */
const TWO_WAY_M = 2.6;
/** Both ways are kept apart this far beyond a narrow stretch. */
const YIELD_M = 8;
/** What a parked vehicle must leave free for others to squeeze past. */
const PASSING_ROOM_M = 1.2;
/** What a parked vehicle must leave free on its side of the middle where cars drive by in both directions. */
const LANE_ROOM_M = 2.8;

/** From small roads to big ones. */
const CLASSES: readonly RoadClass[] = ['local', 'minor', 'major'];

type Mix = ReadonlyArray<[VehicleKind, number]>;
const TRAFFIC: Record<'major' | 'minor' | 'parkedMinor' | 'local', Mix> = {
  major: [['jeepney', 0.25], ['tricycle', 0.17], ['car', 0.2], ['suv', 0.12], ['van', 0.09], ['truck', 0.07], ['motorbike', 0.1]],
  minor: [['jeepney', 0.12], ['tricycle', 0.38], ['car', 0.17], ['suv', 0.08], ['van', 0.05], ['truck', 0.03], ['motorbike', 0.17]],
  parkedMinor: [['tricycle', 0.34], ['car', 0.24], ['suv', 0.12], ['van', 0.1], ['motorbike', 0.2]],
  local: [['tricycle', 0.42], ['motorbike', 0.3], ['car', 0.28]],
};
/** Average metres from one vehicle to the next in the same stream. */
const HEADWAY_M: Record<RoadClass, number> = { major: 30, minor: 36, local: 45 };
const PARKED_ON_MINOR = 0.4;
/** Traffic bunches up: this share of vehicles follows the next one closely. */
const BUNCHED = 0.55;
/** Share of vehicles kept where no houses stand. */
const OPEN_COUNTRY_SHARE = 0.4;
/** Room left before a junction's mouth: behind the stop line on the way in, and past the zebra crossing on the way out. */
const JUNCTION_GAP_M = { in: 5.6, out: 4.4, plain: 0.5 };
/** Room left where a side street joins a bigger road. */
const SIDE_STREET_GAP_M = 2;

/** Repeatable random numbers, so that a street always looks the same. */
export function randomFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashLine(line: RoadLine): number {
  let hash = 2166136261;
  for (const value of [...line.points[0], ...line.points[line.points.length - 1]]) hash = Math.imul(hash ^ Math.round(value * 10), 16777619);
  return hash >>> 0;
}

/** Lamp positions along a road of this length. Even lamps stand on the left, odd ones on the right. */
export function lampPositions(length: number): Array<{ s: number; side: 1 | -1 }> {
  const out: Array<{ s: number; side: 1 | -1 }> = [];
  for (let k = 0; LAMP.first + LAMP.step * k <= length; k++) out.push({ s: LAMP.first + LAMP.step * k, side: k % 2 ? -1 : 1 });
  return out;
}

/** Points and heights on a road, found by the distance along it. */
export class Track {
  readonly length: number;
  constructor(readonly line: RoadLine, private readonly stations: RoadStation[]) {
    this.length = stations[stations.length - 1].s;
  }

  at(s: number) {
    const { stations } = this;
    let low = 0;
    let high = stations.length - 1;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (stations[middle].s <= s) low = middle;
      else high = middle;
    }
    const a = stations[low];
    const b = stations[high];
    const t = Math.max(0, Math.min(1, (s - a.s) / (b.s - a.s || 1)));
    const mix = (key: 'x' | 'z' | 'nx' | 'nz' | 'w' | 'left' | 'center' | 'right') => a[key] + (b[key] - a[key]) * t;
    const run = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    return {
      x: mix('x'), z: mix('z'), nx: mix('nx'), nz: mix('nz'), w: mix('w'), left: mix('left'), center: mix('center'), right: mix('right'),
      bridge: a.bridge || b.bridge,
      forward: [(b.x - a.x) / run, (b.z - a.z) / run] as [number, number],
    };
  }

  /** The least half width within `reach` metres of a place. */
  narrowest(s: number, reach: number): number {
    let least = Math.min(this.at(s - reach).w, this.at(s + reach).w);
    for (const p of this.stations) if (Math.abs(p.s - s) < reach && p.w < least) least = p.w;
    return least;
  }

  /** A point on the carriageway surface; beyond its edge the height stays that of the edge. */
  point(s: number, across: number): Vec3 {
    const p = this.at(s);
    const edge = across > 0 ? p.left : p.right;
    const share = Math.min(1, Math.abs(across) / p.w);
    return [p.x + p.nx * across, p.center + (edge - p.center) * share + LIFT_M[this.line.roadClass], p.z + p.nz * across];
  }
}

const NO_TINT: [number, number, number] = [1, 1, 1];

/** Matrix with +x along `left`, +y close to up and +z along `forward`. */
function frame(at: Vec3, left: THREE.Vector3, forward: THREE.Vector3): Float32Array {
  const z = forward.normalize();
  const y = z.clone().cross(left).normalize();
  const x = y.clone().cross(z);
  return new Float32Array([x.x, x.y, x.z, 0, y.x, y.y, y.z, 0, z.x, z.y, z.z, 0, ...at, 1]);
}

/** Decides what stands where along one road. Pure: the same road always gets the same things. */
export class RoadsidePlanner {
  private readonly junctions: LineJunctions[];

  constructor(
    private readonly lines: RoadLine[],
    private readonly index: RoadIndex,
    private readonly ground: Ground,
    private readonly landcover?: Uint8Array,
    private readonly withVehicles = true,
    private readonly occupied?: Occupied,
    readonly clearings: readonly Clearing[] = [],
    private readonly driven?: readonly Driven[],
  ) {
    this.junctions = findJunctions(lines, occupied).lines;
  }

  plan(id: number): LineItems {
    const items: LineItems = { poles: [], lamps: [], small: [], vehicles: [], spans: [] };
    const line = this.lines[id];
    const stations = roadStations(line, this.ground, findRoadHeights(this.lines, this.ground)[id]);
    if (stations.length < 2 || !(stations[stations.length - 1].s > 1)) return items;
    const track = new Track(line, stations);
    const seed = hashLine(line);
    this.addPoles(items, track, id, randomFrom(seed ^ 0x51ed));
    if (line.roadClass !== 'local') this.addLamps(items, track, id, randomFrom(seed ^ 0x9a3b));
    this.addSmall(items, track, id, randomFrom(seed ^ 0x77c1));
    if (this.withVehicles) this.addVehicles(items, track, id, randomFrom(seed ^ 0x2f05));
    return items;
  }

  private builtUp(x: number, z: number): boolean {
    const { grid } = this.ground;
    const { row, col } = sceneToGrid(grid, x, z);
    return this.landcover?.[Math.round(row) * grid.width + Math.round(col)] === BUILT_UP;
  }

  private inWater(x: number, z: number): boolean {
    return this.ground.sample(x, z) < 0 || this.ground.channelAt(x, z) > 0;
  }

  /** Whether a post fits here without touching a building. */
  private clearOfWalls(x: number, z: number): boolean {
    const { occupied } = this;
    return !occupied || ![[0, 0], [POST_ROOM_M, 0], [-POST_ROOM_M, 0], [0, POST_ROOM_M], [0, -POST_ROOM_M]].some(([dx, dz]) => occupied(x + dx, z + dz));
  }

  private gapToOthers(x: number, z: number, id: number): number {
    return this.index.edgeDistance(x, z, (segment) => segment.line !== id);
  }

  /** Something that stands beside the road, turned so that its +x points at the carriageway. */
  private stand<Kind extends string>(track: Track, s: number, across: number, kind: Kind, tint: [number, number, number], seed: number) {
    const p = track.at(s);
    const at = track.point(s, across);
    if (track.line.roadClass === 'local') at[1] = this.ground.sample(at[0], at[2]);
    else at[1] += KERB_M;
    const side = Math.sign(across);
    const forward = new THREE.Vector3(p.forward[0] * -side, 0, p.forward[1] * -side);
    const left = new THREE.Vector3(forward.z, 0, -forward.x);
    const toRoad: [number, number] = [left.x, left.z];
    const item: Placed<Kind> = { kind, at, tint, seed, matrix: frame(at, left, forward) };
    return { ...item, toRoad, forward: [forward.x, forward.z] as [number, number] };
  }

  /** Whether something can stand at this spot beside the road. */
  private free(track: Track, s: number, across: number, id: number): boolean {
    if (s < 0 || s > track.length) return false;
    const p = track.at(s);
    if (p.bridge || !this.builtUp(p.x, p.z) || !edgeOpen(this.junctions[id], Math.sign(across), s)) return false;
    const [x, , z] = track.point(s, across);
    return !this.inWater(x, z) && this.gapToOthers(x, z, id) > ROAD_GAP_M && this.clearOfWalls(x, z);
  }

  private addPoles(items: LineItems, track: Track, id: number, random: () => number): void {
    const { roadClass } = track.line;
    const chosen = random();
    if (roadClass === 'local' && chosen > LOCAL_WITH_POLES) return;
    // Mapped roads are cut into short pieces. Short ones get a pole by chance, so the average stays right.
    const share = track.length / POLE_SPACING_M;
    const count = share >= 2 ? Math.round(share) : Math.floor(share + random());
    const offsets = [POLE_OFFSET_M[roadClass], TIGHT_OFFSET_M];
    const lampBetween = (s: number) =>
      roadClass !== 'local' && lampPositions(track.length).some((lamp) => lamp.side < 0 && Math.abs(lamp.s - s) < 1.5);
    for (let i = 0; i < count; i++) {
      const wanted = ((i + 0.5) * track.length) / count;
      const [variant, tone, drop] = [random(), random(), random()];
      const shifts = [0, 3, -3, 6, -6, 9, -9];
      const spots = offsets.flatMap((offset) => shifts.map((shift) => ({ s: wanted + shift, across: -(track.at(wanted + shift).w + offset) })));
      const spot = spots.find(({ s, across }) => this.free(track, s, across, id) && !lampBetween(s));
      if (!spot) continue;
      const { s, across } = spot;
      const light = 0.82 + 0.3 * tone;
      const pole: Pole = this.stand(track, s, across, variant < TRANSFORMER_SHARE ? 'transformer' : 'pole', [light, light * 0.99, light * 0.96], tone);
      if (entersClearing(this.clearings, pole.at, pole.at)) continue;
      const last = items.poles[items.poles.length - 1];
      if (last && canSpan(last, pole, LONGEST_SPAN_M) && !entersClearing(this.clearings, last.at, pole.at)) items.spans.push({ from: last, to: pole, seed: variant });
      items.poles.push(pole);
      if (drop < 0.4) {
        // A service cable to the house behind the pole.
        const reach = 5 + 4 * tone;
        const along = (variant - 0.5) * 8;
        const [dx, dz] = [pole.forward[0] * along - pole.toRoad[0] * reach, pole.forward[1] * along - pole.toRoad[1] * reach];
        const share = this.wallShare(pole.at, dx, dz);
        const [x, z] = [pole.at[0] + dx * share, pole.at[2] + dz * share];
        if (share > 0 && this.gapToOthers(x, z, id) > (this.occupied ? 0.1 : 1)) items.spans.push({ from: pole, to: [x, this.ground.sample(x, z) + 3.6 + tone, z], seed: drop });
      }
    }
  }

  /** How far a service cable runs from a pole before it meets a wall, as a share of `dx, dz`; 0 when no wall is near. */
  private wallShare([x, , z]: Vec3, dx: number, dz: number): number {
    const { occupied } = this;
    if (!occupied) return 1;
    const length = Math.hypot(dx, dz);
    for (let d = 0.2; d < SERVICE_REACH_M; d += 0.2) {
      if (occupied(x + (dx * d) / length, z + (dz * d) / length)) return Math.max(0, d - 0.2) / length;
    }
    return 0;
  }

  private addLamps(items: LineItems, track: Track, id: number, random: () => number): void {
    for (const { s, side } of lampPositions(track.length)) {
      const tone = random();
      const p = track.at(s);
      // Lit wherever the centre line is in built-up land and not on a bridge.
      if (p.bridge || !this.builtUp(p.x, p.z) || !edgeOpen(this.junctions[id], side, s)) continue;
      const across = [LAMP.offset, TIGHT_OFFSET_M].map((offset) => side * (p.w + offset)).find((at) => {
        const [x, , z] = track.point(s, at);
        return !this.inWater(x, z) && this.gapToOthers(x, z, id) > 0.1 && this.clearOfWalls(x, z);
      });
      if (across === undefined) continue;
      const light = 0.85 + 0.25 * tone;
      items.lamps.push(this.stand(track, s, across, 'lamp', [light, light, light], tone));
    }
  }

  /** Signs and bollards where a road runs into a wider one. */
  private addSmall(items: LineItems, track: Track, id: number, random: () => number): void {
    const { roadClass, points } = track.line;
    if (this.junctions[id].unmarked) return;
    for (const [end, inward] of [[0, 1], [track.length, -1]] as const) {
      const [chance, tone] = [random(), random()];
      const [x, z] = points[inward > 0 ? 0 : points.length - 1];
      const rank = CLASSES.indexOf(roadClass);
      const meets = (wider: boolean) => this.index.edgeDistance(x, z, (segment) => segment.line !== id && CLASSES.indexOf(segment.roadClass) > (wider ? rank : 0)) < 0;
      const place = (kind: 'stopSign' | 'crossingSign' | 'bollard', s: number, offset: number) => {
        const at = end + inward * s;
        // The right-hand side as seen by a driver who comes towards this end.
        const across = inward * (track.at(at).w + 0.5 + offset);
        if (!this.free(track, at, across, id)) return;
        const item = this.stand(track, at, across, kind, NO_TINT, tone + s);
        items.small.push(item);
      };
      if (roadClass !== 'major' && chance < 0.6 && meets(true)) place('stopSign', 7.5, 0);
      if (roadClass === 'local' || !meets(false)) continue;
      if (chance > 0.6 || roadClass === 'major') place('crossingSign', 12, 0.2);
      if (tone < 0.5) for (const s of [6.4, 7.9, 9.4]) place('bollard', s, -0.25);
    }
  }

  private addVehicles(items: LineItems, track: Track, id: number, random: () => number): void {
    const { roadClass } = track.line;
    // Both sides of a narrow street share one stream, so that parked vehicles never block it.
    const streams: Array<1 | -1 | 0> = roadClass === 'local' ? [0] : [1, -1];
    const free = HEADWAY_M[roadClass] - 4.2;
    const looseGap = (free - BUNCHED * 2.6) / (1 - BUNCHED);
    const gap = () => (random() < BUNCHED ? 1.3 + 2.6 * random() : 1.3 - Math.log(1 - random() * 0.98) * looseGap);
    for (const stream of streams) {
      let s = random() * gap();
      while (s < track.length) {
        const parked = roadClass === 'local' || (roadClass === 'minor' && random() < PARKED_ON_MINOR);
        const mix = TRAFFIC[roadClass === 'minor' && parked ? 'parkedMinor' : roadClass];
        const kind = pick(mix, random());
        // `side` is where it stands, as the sign of across: vehicles keep right of their own direction.
        const side = stream || (random() < 0.5 ? 1 : -1);
        const [sway, turn, paint, keep, seed] = [random() - 0.5, random() - 0.5, random(), random(), random()];
        const { length, width, paints } = VEHICLES[kind];
        const small = kind === 'motorbike' || kind === 'tricycle';
        const middle = s + length / 2;
        const w = track.narrowest(middle, length / 2);
        const oneWay = roadClass !== 'local' && track.narrowest(middle, length / 2 + YIELD_M) < TWO_WAY_M;
        const edge = w - 0.2 - width / 2;
        // Of two lanes each way, slow vehicles keep to the outer one.
        const middleOfLane = w < FOUR_LANES_M ? w / 2 + (small ? 0.55 : 0) : w * (small || turn > 0 ? 0.75 : 0.25);
        const lane = Math.min(edge, middleOfLane + sway * 0.4);
        const across = side * (parked ? edge - 0.08 * (sway + 0.5) : lane);
        // Parked vehicles leave room to pass, and moving ones stay on their own side unless the street is one-way there.
        const roomy = this.driven?.[id] === 'cars' ? w > width + 0.2 + LANE_ROOM_M : 2 * w > width + 0.2 + PASSING_ROOM_M;
        // Where traffic really moves, vehicles that only look as if they were driving would stand in its way.
        const fits = parked ? roomy : !this.driven && lane > (oneWay ? 0 : width / 2);
        s += length + gap();
        if (!fits || (oneWay && stream < 0) || !this.vehicleFits(track, middle, across, length, width, parked, keep, id)) continue;
        items.vehicles.push({ ...this.vehicle(track, middle, across, -side, kind, turn * (parked ? 0.06 : 0.04)), tint: colorOf(paints[Math.floor(paint * paints.length)]), seed, parked });
      }
    }
  }

  private vehicleFits(track: Track, s: number, across: number, length: number, width: number, parked: boolean, keep: number, id: number): boolean {
    if (s - length / 2 < 0.3 || s + length / 2 > track.length - 0.3) return false;
    const middle = track.at(s);
    if (nearQuay(middle.x, middle.z)) return false;
    if (!this.builtUp(middle.x, middle.z) && (parked || keep > OPEN_COUNTRY_SHARE)) return false;
    for (const along of [-0.5, 0, 0.5]) {
      const p = track.at(s + along * length);
      if (p.bridge && parked) return false;
      for (const aside of [-0.5, 0.5]) {
        const [x, , z] = track.point(s + along * length, across + aside * (width + 0.15));
        if (!p.bridge && this.inWater(x, z)) return false;
        if (this.occupied?.(x, z)) return false;
        // Staying off every other carriageway also keeps vehicles of different roads apart.
        if (this.gapToOthers(x, z, id) < 0.1) return false;
      }
      const [tx, tz] = p.forward;
      if (this.index.crossingDistance(p.x, p.z, id, tx, tz) < SIDE_STREET_GAP_M) return false;
      const { stop, cross, ahead } = placeAt(this.junctions[id], s + along * length);
      const incoming = across * ahead < 0;
      if (stop < (cross ? JUNCTION_GAP_M[incoming ? 'in' : 'out'] : JUNCTION_GAP_M.plain)) return false;
    }
    return true;
  }

  /** A vehicle on the road surface: turned, pitched and tilted like the road under its wheels. */
  private vehicle(track: Track, s: number, across: number, direction: number, kind: VehicleKind, turn: number): Placed<VehicleKind> {
    const half = VEHICLES[kind].length * 0.35;
    const front = new THREE.Vector3(...track.point(s + half * direction, across));
    const back = new THREE.Vector3(...track.point(s - half * direction, across));
    const at = front.clone().add(back).multiplyScalar(0.5);
    const outer = new THREE.Vector3(...track.point(s, across + 0.5));
    const left = outer.sub(new THREE.Vector3(...track.point(s, across - 0.5))).multiplyScalar(direction);
    const forward = front.sub(back).applyAxisAngle(new THREE.Vector3(0, 1, 0), turn);
    left.applyAxisAngle(new THREE.Vector3(0, 1, 0), turn);
    const position: Vec3 = [at.x, at.y, at.z];
    return { kind, at: position, tint: NO_TINT, seed: 0, matrix: frame(position, left, forward) };
  }
}

export function pick(mix: Mix, at: number): VehicleKind {
  for (const [kind, share] of mix) if ((at -= share) < 0) return kind;
  return mix[0][0];
}

export function colorOf(hex: string): [number, number, number] {
  const { r, g, b } = new THREE.Color(hex);
  return [r, g, b];
}

function canSpan(a: Pole, b: Pole, reach: number): boolean {
  return Math.hypot(a.at[0] - b.at[0], a.at[2] - b.at[2]) <= reach;
}

/** Where a cable is tied to a pole: `x` metres towards the road, `y` metres up. */
function tie(pole: Pole, x: number, y: number): Vec3 {
  return [pole.at[0] + pole.toRoad[0] * x + pole.forward[0] * 0.1, pole.at[1] + y, pole.at[2] + pole.toRoad[1] * x + pole.forward[1] * 0.1];
}

/** Calls `add` for each cable of a span. Far away, one strong line stands for each bundle. */
function eachWire(span: Span, full: boolean, add: (from: Vec3, to: Vec3, sag: number, radius: number) => void): void {
  const { from, to, seed } = span;
  if (Array.isArray(to)) {
    if (full) add(tie(from, 0.24, 6.6), to, 0.35, 0.011);
    return;
  }
  const length = Math.hypot(from.at[0] - to.at[0], from.at[2] - to.at[2]);
  // Where the line of poles changes sides, mirror the ties so that the cables do not cross.
  const mirror = from.toRoad[0] * to.toRoad[0] + from.toRoad[1] * to.toRoad[1] < 0 ? -1 : 1;
  if (!full) {
    add(tie(from, 0.35, 9.27), tie(to, 0.35 * mirror, 9.27), length * 0.013, 0.021);
    add(tie(from, 0.3, 6.35), tie(to, 0.3 * mirror, 6.35), length * 0.024, 0.05);
    return;
  }
  POWER_TIES.forEach(([x, y], i) => add(tie(from, x, y), tie(to, x * mirror, y), length * (0.012 + 0.003 * ((seed * 7 + i * 0.4) % 1)), 0.011));
  const cables = 3 + Math.floor(seed * 2.999);
  TELECOM_TIES.slice(0, cables).forEach(([x, y], i) =>
    add(tie(from, x, y), tie(to, x * mirror, y), length * (0.016 + 0.018 * ((seed * 13 + i * 0.37) % 1)), i % 2 ? 0.013 : 0.024));
}

/** What stands in one 250 m square. */
interface Cell extends LineItems {
  x: number;
  z: number;
  lines: number[];
}

/** A group of equal instances that is refilled whenever the viewer moves. */
export class Batch {
  readonly mesh: THREE.InstancedMesh;
  private count = 0;
  private shadows = 0;

  constructor(geometry: THREE.BufferGeometry, material: THREE.Material, readonly capacity: number, name: string, castShadow: boolean) {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    this.mesh = mesh;
    mesh.name = name;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    // The instances always surround the viewer, so there is nothing to gain from testing them as a whole.
    mesh.frustumCulled = false;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    // Instances that cast shadows come first; the shadow pass draws only those.
    mesh.onBeforeShadow = () => { mesh.count = this.shadows; };
    mesh.onAfterShadow = () => { mesh.count = this.count; };
    this.clear();
  }

  clear(): void {
    this.count = this.shadows = 0;
  }

  /** False when full. Add everything that casts a shadow before anything that does not. */
  add(item: Placed, castsShadow: boolean): boolean {
    if (this.count >= this.capacity) return false;
    this.mesh.instanceMatrix.array.set(item.matrix, this.count * 16);
    this.mesh.instanceColor!.array.set(item.tint, this.count * 3);
    this.count++;
    if (castsShadow) this.shadows = this.count;
    return true;
  }

  finish(): void {
    this.mesh.count = this.count;
    this.mesh.visible = this.count > 0;
    upload(this.mesh.instanceMatrix, this.count);
    upload(this.mesh.instanceColor!, this.count);
  }
}

/** Send only the part of a buffer that is in use. */
function upload(attribute: THREE.InstancedBufferAttribute, count: number): void {
  attribute.clearUpdateRanges();
  if (count === 0) return;
  attribute.addUpdateRange(0, count * attribute.itemSize);
  attribute.needsUpdate = true;
}

const models = new Map<string, THREE.BufferGeometry>();

/** The model of a vehicle, built once and shared by all who draw it. */
export function vehicleModel(kind: VehicleKind, detail: VehicleDetail, driven = false): THREE.BufferGeometry {
  const key = `${kind}-${detail}-${driven && (kind === 'motorbike' || kind === 'tricycle')}`;
  let model = models.get(key);
  if (!model) models.set(key, (model = buildVehicleGeometry(kind, detail, driven)));
  return model;
}

const VEHICLE_KINDS = Object.keys(VEHICLES) as VehicleKind[];
const POLE_KINDS = ['pole', 'transformer'] as const;
const SMALL_KINDS = ['stopSign', 'crossingSign', 'bollard'] as const;

/** Everything that is drawn, as one batch per model and level of detail. */
class RoadsideMeshes {
  readonly near = new Map<string, Batch>();
  readonly far = new Map<string, Batch>();
  readonly wires: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  readonly halos: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  /** Vehicle models still to be built. They take a while, so they are spread over the first frames. */
  private readonly pendingModels: Array<() => void> = [];
  /** Room for lamps in one halo buffer. */
  private readonly lampRoom = CAPACITY.nearLamp + CAPACITY.farLamp;
  private wireCount = 0;
  private haloCount = 0;

  constructor(private readonly group: THREE.Group, night: NightUniform, vehicles: boolean, scale: number) {
    const material = createFurnitureMaterial(night);
    const furniture = (kind: FurnitureKind, nearRoom: number, farRoom: number) => {
      this.near.set(kind, this.batch(buildFurnitureGeometry(kind, 'near'), material, nearRoom, `roadside-${kind}`, true));
      if (farRoom) this.far.set(kind, this.batch(buildFurnitureGeometry(kind, 'far'), material, farRoom, `roadside-${kind}-far`, false));
    };
    for (const kind of POLE_KINDS) furniture(kind, CAPACITY.nearPole, CAPACITY.farPole);
    furniture('lamp', CAPACITY.nearLamp, CAPACITY.farLamp);
    for (const kind of SMALL_KINDS) furniture(kind, CAPACITY.small, 0);
    if (vehicles) {
      const paint = createVehicleMaterial();
      for (const kind of VEHICLE_KINDS) {
        this.pendingModels.push(
          () => this.near.set(kind, this.batch(vehicleModel(kind, 'near'), paint, CAPACITY.nearVehicle, `roadside-${kind}`, true)),
          () => this.far.set(kind, this.batch(vehicleModel(kind, 'far'), paint, CAPACITY.farVehicle, `roadside-${kind}-far`, true)),
        );
      }
    }
    this.wires = new THREE.Mesh(createWireGeometry(CAPACITY.wires), createWireMaterial(night, RANGE.wire * scale));
    this.halos = new THREE.Mesh(createHaloGeometry(this.lampRoom), createHaloMaterial(night));
    for (const mesh of [this.wires, this.halos]) {
      mesh.frustumCulled = false;
      trackPixelSize(mesh);
      group.add(mesh);
    }
    this.wires.name = 'roadside-wires';
    this.halos.name = 'roadside-halos';
    this.wires.renderOrder = 3; // after the sea and flood water, which do not hide what is above them
    this.halos.renderOrder = 4;
  }

  private batch(geometry: THREE.BufferGeometry, material: THREE.Material, capacity: number, name: string, castShadow: boolean): Batch {
    const batch = new Batch(geometry, material, capacity, name, castShadow);
    this.group.add(batch.mesh);
    return batch;
  }

  get complete(): boolean {
    return this.pendingModels.length === 0;
  }

  buildNextModel(): void {
    this.pendingModels.shift()?.();
  }

  clear(): void {
    for (const batches of [this.near, this.far]) for (const batch of batches.values()) batch.clear();
    this.wireCount = this.haloCount = 0;
  }

  readonly addWire = (from: Vec3, to: Vec3, sag: number, radius: number): void => {
    if (this.wireCount >= CAPACITY.wires) return;
    const { aFrom, aTo } = this.wires.geometry.attributes;
    aFrom.array.set([...from, sag], this.wireCount * 4);
    aTo.array.set([...to, radius], this.wireCount * 4);
    this.wireCount++;
  };

  addHalo(lamp: Placed): void {
    if (this.haloCount >= this.lampRoom) return;
    const m = lamp.matrix;
    const [x, y] = LAMP_HEAD_M;
    this.halos.geometry.attributes.aAt.array.set([lamp.at[0] + m[0] * x, lamp.at[1] + y - 0.05, lamp.at[2] + m[2] * x], this.haloCount * 3);
    this.haloCount++;
  }

  finish(): void {
    for (const batches of [this.near, this.far]) for (const batch of batches.values()) batch.finish();
    this.wires.geometry.instanceCount = this.wireCount;
    this.wires.visible = this.wireCount > 0;
    for (const name of ['aFrom', 'aTo']) upload(this.wires.geometry.attributes[name] as THREE.InstancedBufferAttribute, this.wireCount);
    this.halos.geometry.instanceCount = this.haloCount;
    upload(this.halos.geometry.attributes.aAt as THREE.InstancedBufferAttribute, this.haloCount);
  }
}

/** The squares of the city, and the roads that have been furnished in them so far. */
class RoadsideCells {
  readonly cells = new Map<number, Cell>();
  private readonly planned: Array<LineItems | undefined>;
  /** Roads by where they start or end, to carry the wires on from one to the next. */
  private readonly ends = new Map<number, Array<{ line: number; atStart: boolean }>>();

  constructor(private readonly lines: RoadLine[], private readonly planner: RoadsidePlanner) {
    this.planned = new Array(lines.length);
    lines.forEach((line, id) => {
      const { points } = line;
      for (let i = 0; i + 1 < points.length; i++) {
        const [ax, az] = points[i];
        const [bx, bz] = points[i + 1];
        for (let c = Math.floor(Math.min(ax, bx) / CELL_M); c <= Math.floor(Math.max(ax, bx) / CELL_M); c++) {
          for (let r = Math.floor(Math.min(az, bz) / CELL_M); r <= Math.floor(Math.max(az, bz) / CELL_M); r++) {
            const { lines: inCell } = this.cell(c, r);
            if (inCell[inCell.length - 1] !== id) inCell.push(id);
          }
        }
      }
      for (const atStart of [true, false]) {
        const key = this.endKey(id, atStart);
        const others = this.ends.get(key);
        if (others) others.push({ line: id, atStart });
        else this.ends.set(key, [{ line: id, atStart }]);
      }
    });
  }

  private cell(c: number, r: number): Cell {
    const key = c * CELL_KEY + r;
    let cell = this.cells.get(key);
    if (!cell) this.cells.set(key, (cell = { x: (c + 0.5) * CELL_M, z: (r + 0.5) * CELL_M, lines: [], poles: [], lamps: [], small: [], vehicles: [], spans: [] }));
    return cell;
  }

  private endKey(id: number, atStart: boolean): number {
    const { points } = this.lines[id];
    const [x, z] = points[atStart ? 0 : points.length - 1];
    return Math.round(x * 2) * 1_000_000 + Math.round(z * 2);
  }

  isPlanned(id: number): boolean {
    return this.planned[id] !== undefined;
  }

  parkedOn(id: number): readonly PlacedVehicle[] {
    if (!this.planned[id]) this.furnish(id);
    return this.planned[id]!.vehicles;
  }

  furnish(id: number): void {
    const items = this.planner.plan(id);
    this.planned[id] = items;
    const home = ([x, , z]: Vec3) => this.cell(Math.floor(x / CELL_M), Math.floor(z / CELL_M));
    for (const kind of ['poles', 'lamps', 'small', 'vehicles'] as const) {
      for (const item of items[kind]) (home(item.at)[kind] as Placed[]).push(item);
    }
    for (const span of items.spans) home(span.from.at).spans.push(span);

    if (items.poles.length === 0) return;
    for (const atStart of [true, false]) {
      for (const other of this.ends.get(this.endKey(id, atStart))!) {
        const poles = this.planned[other.line]?.poles;
        if (other.line === id || !poles?.length || !this.runsOn(id, atStart, other.line, other.atStart)) continue;
        const from = items.poles[atStart ? 0 : items.poles.length - 1];
        const to = poles[other.atStart ? 0 : poles.length - 1];
        if (canSpan(from, to, JOIN_M) && !entersClearing(this.planner.clearings, from.at, to.at)) home(from.at).spans.push({ from, to, seed: (from.seed + to.seed) / 2 });
      }
    }
  }

  /** Whether the second road carries straight on where the first one ends. */
  private runsOn(a: number, aStart: boolean, b: number, bStart: boolean): boolean {
    const outward = (id: number, atStart: boolean) => {
      const { points } = this.lines[id];
      const [x, z] = points[atStart ? 0 : points.length - 1];
      const [ix, iz] = points[atStart ? 1 : points.length - 2];
      const length = Math.hypot(x - ix, z - iz);
      return [(x - ix) / length, (z - iz) / length];
    };
    const [ax, az] = outward(a, aStart);
    const [bx, bz] = outward(b, bStart);
    return ax * bx + az * bz < -0.75;
  }
}

/** Poles, wires, lamps, signs and vehicles along the roads near the viewer. */
export function createRoadside(
  lines: RoadLine[],
  index: RoadIndex,
  ground: Ground,
  landcover?: Uint8Array,
  { enabled = true, vehicles = true, radius = FULL_RADIUS_M, occupied, clearings = [], driven }: RoadsideOptions = {},
): Roadside {
  const group = new THREE.Group();
  group.name = 'roadside';
  if (!enabled) return { group, update: () => false, settle: () => false, setNight: () => {}, parkedOn: () => [] };

  const scale = radius / FULL_RADIUS_M;
  const night: NightUniform = { value: 0 };
  const meshes = new RoadsideMeshes(group, night, vehicles, scale);
  const map = new RoadsideCells(lines, new RoadsidePlanner(lines, index, ground, landcover, vehicles, occupied, clearings, driven));
  const halfCell = CELL_M * Math.SQRT1_2;
  const position = new THREE.Vector3();
  const last = new THREE.Vector3(Infinity, 0, 0);
  let queue: number[] = [];
  let framesSinceRefresh = 0;
  let casters = 0;

  const distanceTo = (cell: Cell) => Math.hypot(cell.x - last.x, cell.z - last.z) - halfCell;
  const cellsWithin = (reach: number) =>
    [...map.cells.values()].map((cell) => ({ cell, away: distanceTo(cell) })).filter(({ away }) => away < reach).sort((a, b) => a.away - b.away);

  /** Line up the roads around the viewer that are still bare, farthest first because the end is taken first. */
  const enqueue = () => {
    const wanted = new Set<number>();
    for (const { cell } of cellsWithin(radius)) for (const id of cell.lines) if (!map.isPlanned(id)) wanted.add(id);
    queue = [...wanted].reverse();
  };

  /** Pick what is close enough to draw. Returns true when the shadows need redrawing. */
  const refresh = (): boolean => {
    meshes.clear();
    let sum = 0;
    const away = (at: Vec3) => Math.hypot(at[0] - last.x, at[1] - last.y, at[2] - last.z) / scale;
    const cells = last.y - ground.sample(last.x, last.z) > MAX_CAMERA_HEIGHT_M ? [] : cellsWithin(radius);
    const distant: Placed[] = [];
    const show = (item: Placed, nearLimit: number, limit: number) => {
      const d = away(item.at);
      if (d > limit) return;
      const far = meshes.far.get(item.kind);
      if (d < nearLimit && meshes.near.get(item.kind)?.add(item, true)) sum = (sum + Math.imul(item.seed * 4294967296, 0x9e3779b1)) | 0;
      else if (d >= RANGE.shadow || !far?.mesh.castShadow) distant.push(item);
      else if (far.add(item, true)) sum = (sum + item.seed * 4294967296) | 0;
    };
    for (const { cell, away: gap } of cells) {
      const metres = gap / scale;
      if (metres < RANGE.pole) for (const pole of cell.poles) show(pole, RANGE.nearPole, RANGE.pole);
      if (metres < RANGE.vehicle) for (const vehicle of cell.vehicles) show(vehicle, RANGE.nearVehicle, RANGE.vehicle);
      if (metres < RANGE.small) for (const item of cell.small) show(item, RANGE.small, RANGE.small);
      for (const lamp of cell.lamps) {
        show(lamp, RANGE.nearPole, RANGE.lamp);
        if (away(lamp.at) < RANGE.lamp) meshes.addHalo(lamp);
      }
      if (metres < RANGE.wire + LONGEST_SPAN_M) {
        for (const span of cell.spans) {
          const d = away(span.from.at);
          if (d < RANGE.wire) eachWire(span, d < RANGE.fullWires, meshes.addWire);
        }
      }
    }
    for (const item of distant) meshes.far.get(item.kind)?.add(item, false);
    meshes.finish();
    group.visible = cells.length > 0;
    framesSinceRefresh = 0;
    const changed = sum !== casters;
    casters = sum;
    return changed;
  };

  const advance = (camera: THREE.Camera, budgetMs?: number): boolean => {
    camera.getWorldPosition(position);
    const moved = position.distanceTo(last);
    const travelled = !(moved < MOVE_M);
    if (!travelled && queue.length === 0 && meshes.complete) return false;
    if (travelled) {
      last.copy(position);
      if (last.y - ground.sample(last.x, last.z) > MAX_CAMERA_HEIGHT_M) queue = [];
      else enqueue();
    }
    const until = performance.now() + (budgetMs ?? (moved < JUMP_M ? FRAME_BUDGET_MS : JUMP_BUDGET_MS));
    do meshes.buildNextModel();
    while (budgetMs !== undefined && !meshes.complete);
    while (queue.length > 0 && performance.now() < until) map.furnish(queue.pop()!);
    framesSinceRefresh++;
    if (travelled || (queue.length === 0 && meshes.complete) || framesSinceRefresh >= REFRESH_FRAMES) return refresh();
    return false;
  };

  return {
    group,
    update: (camera) => advance(camera),
    settle: (camera) => advance(camera, Infinity),
    setNight: (value) => {
      night.value = value;
      meshes.halos.visible = value > 0.01;
    },
    parkedOn: (line) => map.parkedOn(line),
  };
}
