import { pick, randomFrom } from '../roadside';
import type { VehicleKind } from '../roadVehicles';
import { VEHICLES } from '../roadVehicles';
import type { Fleet, Lane, TrafficNetwork, Turn } from './network';
import { FLEETS, reachable, roundTrips } from './network';
import type { Destination } from './routes';
import { TURN_ROUND_S, timesTo, travelTimes } from './routes';

/**
 * Drives every vehicle of the city. Each one has a destination and takes the quickest streets to it, turning at
 * junctions, keeping its distance and giving way. When it arrives it is given a new destination, so all of them stay on
 * the road for good and none is ever taken off or put back.
 */

export interface Vehicle {
  readonly kind: VehicleKind;
  readonly fleet: number;
  readonly length: number;
  /** Fixed random number from 0 to 1. */
  readonly seed: number;
  readonly paint: number;
  /** How fast this driver likes to go, around 1. */
  readonly eager: number;
  /** The lane or turn that the front bumper is on, and how many metres along it. */
  path: number;
  s: number;
  speed: number;
  /** The paths driven before this one, the latest first, for the rear wheels. */
  trail: number[];
  /** Metres driven in all. */
  driven: number;
  /** The turn at the end of this lane. -1 while there is no way on. */
  next: number;
  /** Whether the junction ahead has been kept free for this vehicle. */
  granted: boolean;
  /** Seconds spent standing at a junction. */
  waited: number;
  /** Which of the destinations it is going to. */
  goal: number;
  /** Trips finished so far. */
  arrived: number;
  /** Seconds left of a stop at a destination. */
  pause: number;
  /** Standing in flood water. */
  stalled: boolean;
  /** The one who entered the junction from the same lane just before, and the odometer reading when this one did. */
  before: Vehicle | undefined;
  enteredAt: number;
  ahead: Vehicle | undefined;
  behind: Vehicle | undefined;
  wanted: number;
}

export interface TrafficOptions {
  vehicles: number;
  /** How much more traffic there is at a place than elsewhere; 0 for none. Default 1 everywhere. */
  busy?: (x: number, z: number) => number;
  /** Places that many trips go to, as scene x and z. */
  sights?: ReadonlyArray<readonly [x: number, z: number]>;
  seed?: number;
}

const MIX: Record<'major' | 'minor' | 'local' | 'alley', ReadonlyArray<[VehicleKind, number]>> = {
  major: [['jeepney', 0.24], ['tricycle', 0.12], ['car', 0.24], ['suv', 0.12], ['van', 0.09], ['truck', 0.07], ['motorbike', 0.12]],
  minor: [['jeepney', 0.12], ['tricycle', 0.34], ['car', 0.2], ['suv', 0.08], ['van', 0.05], ['truck', 0.03], ['motorbike', 0.18]],
  local: [['tricycle', 0.42], ['motorbike', 0.28], ['car', 0.3]],
  alley: [['motorbike', 1]],
};
const FLEET_OF: Record<VehicleKind, Fleet> = { jeepney: 'wide', truck: 'wide', van: 'wide', suv: 'wide', car: 'car', tricycle: 'car', motorbike: 'bike' };
/** Metres of lane per vehicle, relative to each other. */
const SPACING_M = { major: 30, minor: 40, local: 90, alley: 260 };
/** Highest speed in m/s and strongest acceleration in m/s² of each kind. */
const DRIVE: Record<VehicleKind, { top: number; pull: number }> = {
  jeepney: { top: 11, pull: 1.1 }, tricycle: { top: 8.5, pull: 1.1 }, car: { top: 16, pull: 1.8 }, suv: { top: 16, pull: 1.8 },
  van: { top: 14, pull: 1.4 }, truck: { top: 11, pull: 0.9 }, motorbike: { top: 14, pull: 2.2 },
};
const DESTINATIONS: Record<Fleet, number> = { wide: 40, car: 90, bike: 60 };
const TO_SIGHTS = 0.3;
const NEAREST_OF = 4;
const BRAKE = 2;
const HARDEST_BRAKE = 7;
/** Bumper to bumper when standing, and seconds of distance when driving. */
const STANDING_GAP_M = 1.6;
const HEADWAY_S = 1.1;
const LOOK_AHEAD_M = 60;
const TICK_S = 0.05;
/** Drivers let those in the roundabout go first, for this long at most, and the ones farther off for less. */
const YIELD_S = 25;
const YIELD_FAR_S = 8;
/** After this long without room in the lane they want, nobody else may take it. */
const CLAIM_S = 12;
/** Drivers keep to groups of streets with at least this many metres of lanes when water cuts the city up. */
const ROUND_TRIP_M = 800;
/** Drivers who cannot get on try another way after this long, and then every few seconds. */
const TRY_ELSEWHERE_S = 10;
/** Only then does a driver squeeze through against the rules, which clears a knot of waiting vehicles. */
const SQUEEZE_S = 40;
/** Junction priority: waiting this many seconds counts as much as coming from the next bigger road. */
const PATIENCE_S = 6;
const RANK = { local: 0, minor: 1, major: 2 };

interface Pass {
  vehicle: Vehicle;
  turn: number;
  /** The odometer reading at which the vehicle's front left the turn. NaN until then. */
  leftAt: number;
}

export class TrafficSimulation {
  readonly vehicles: Vehicle[] = [];
  readonly destinations: Destination[] = [];
  /** Lanes under water. Nobody drives into them. */
  readonly closed: Uint8Array;
  /** Last vehicle on each path. */
  private readonly tail: Array<Vehicle | undefined>;
  /** The vehicle that last left each path, whose rear may still be on it, and its odometer reading at the time. */
  private readonly left: Array<Vehicle | undefined>;
  private readonly leftAt: Float64Array;
  /** The same, but remembered for good. */
  private readonly lastOut: Array<Vehicle | undefined>;
  private readonly passing = new Map<number, Pass[]>();
  private readonly requests = new Map<number, Vehicle[]>();
  /** Metres promised in each lane to vehicles that are still on their way through the junction. */
  private readonly promised: Float64Array;
  private readonly times: Float32Array[];
  private readonly core: Uint8Array[];
  /** The part of the core from which each fleet can still come back while streets are closed. */
  private safe: Uint8Array[];
  private flooded = false;
  private readonly tables: Array<Float32Array | undefined> = [];
  /** Which state of the closed lanes each table was made for, and the state now. */
  private readonly madeFor: number[] = [];
  private closures = 0;
  private nextTable = 0;
  /** The destinations of each fleet. */
  private readonly goals: number[][] = [[], [], []];
  private readonly random: () => number;
  private owed = 0;

  constructor(readonly network: TrafficNetwork, { vehicles, busy = () => 1, sights = [], seed = 7 }: TrafficOptions) {
    const { paths, lanes } = network;
    this.random = randomFrom(seed);
    this.closed = new Uint8Array(lanes.length);
    this.tail = new Array(paths.length).fill(undefined);
    this.left = new Array(paths.length).fill(undefined);
    this.lastOut = new Array(paths.length).fill(undefined);
    this.leftAt = new Float64Array(paths.length);
    this.promised = new Float64Array(lanes.length);
    this.times = FLEETS.map((fleet) => travelTimes(network, fleet));
    this.core = reachable(network);
    this.safe = this.core;
    const weight = lanes.map(({ xz }) => { const i = (xz.length >> 2) * 2; return busy(xz[i], xz[i + 1]); });
    this.chooseDestinations(weight, sights);
    this.settle(vehicles, weight);
  }

  private chooseDestinations(weight: number[], sights: ReadonlyArray<readonly [number, number]>): void {
    const { lanes } = this.network;
    FLEETS.forEach((fleet, index) => {
      // Quiet streets make good places to stop, so prefer them to the main roads.
      const able = lanes.filter(({ id, length, ring }) => this.core[index][id] && length > 25 && !ring);
      if (able.length === 0) return;
      const add = (lane: Lane) => {
        this.goals[index].push(this.destinations.length);
        this.destinations.push({ lane: lane.id, s: lane.length * (0.35 + 0.4 * this.random()) });
      };
      const share = this.lottery(able, ({ id, length, roadClass }) => weight[id] * length * (roadClass === 'major' ? 0.4 : 1));
      const famous = Math.round(DESTINATIONS[fleet] * TO_SIGHTS);
      for (let i = 0; i < famous && sights.length > 0; i++) {
        const [x, z] = sights[i % sights.length];
        const away = ({ xz }: Lane) => { const k = (xz.length >> 2) * 2; return Math.hypot(xz[k] - x, xz[k + 1] - z); };
        const near = able.reduce((best, lane) => (away(lane) < away(best) ? lane : best));
        if (away(near) < 400) add(near);
      }
      while (this.goals[index].length < DESTINATIONS[fleet]) add(share());
    });
  }

  /** Draws items at random, in proportion to their weight. */
  private lottery<T>(items: T[], weigh: (item: T) => number): () => T {
    const sums: number[] = [];
    let sum = 0;
    for (const item of items) sums.push((sum += Math.max(1e-6, weigh(item))));
    return () => {
      const at = this.random() * sum;
      let [low, high] = [0, sums.length - 1];
      while (low < high) {
        const middle = (low + high) >> 1;
        if (sums[middle] > at) high = middle;
        else low = middle + 1;
      }
      return items[low];
    };
  }

  /** Spread the vehicles over the streets, already under way. */
  private settle(count: number, weight: number[]): void {
    const { lanes } = this.network;
    const able = lanes.filter(({ id, ring }) => this.core[2][id] && !ring);
    if (able.length === 0) return;
    const kindOf = (lane: Lane) => (lane.alley ? 'alley' : lane.roadClass);
    const sum = able.reduce((total, lane) => total + (weight[lane.id] * lane.length) / SPACING_M[kindOf(lane)], 0);
    let owed = this.random();
    for (const lane of able) {
      owed += (count * weight[lane.id] * lane.length) / SPACING_M[kindOf(lane)] / sum;
      const here = Math.floor(owed);
      owed -= here;
      // From the front of the lane to its back, each in its own part of it.
      for (let i = 0; i < here; i++) {
        const kind = pick(MIX[kindOf(lane)], this.random());
        const fleet = FLEETS.indexOf(FLEET_OF[kind]);
        const { length } = VEHICLES[kind];
        const s = lane.length - ((i + 0.15 + 0.7 * this.random()) * lane.length) / here;
        const last = this.tail[lane.id];
        if (!this.core[fleet][lane.id] || s < length || s > lane.length - lane.stopBefore - 1 || (last && s > last.s - last.length - STANDING_GAP_M)) {
          owed += 1;
          continue;
        }
        const vehicle: Vehicle = {
          kind, fleet, length, seed: this.random(), paint: this.random(), eager: 0.82 + 0.3 * this.random(),
          path: lane.id, s, speed: 0, trail: [], driven: 0, next: -1, granted: false, waited: 0,
          goal: this.nearbyGoal(fleet, lane), arrived: 0, pause: 0, stalled: false,
          before: undefined, enteredAt: 0, ahead: undefined, behind: undefined, wanted: 0,
        };
        vehicle.speed = Math.min(this.limitAt(vehicle), last ? last.speed : Infinity) * 0.8;
        this.join(vehicle, lane.id);
        this.vehicles.push(vehicle);
      }
    }
  }

  /** Work out the routes that are still missing or out of date, for about this long. True when none is left. */
  prepare(budgetMs: number): boolean {
    const until = performance.now() + budgetMs;
    const count = this.destinations.length;
    // Go on where the last call stopped, so that every route has its turn even while the water keeps changing.
    for (let i = 0; i < count; i++) {
      const goal = this.nextTable;
      if (this.madeFor[goal] !== this.closures) {
        if (performance.now() > until) return false;
        this.makeTable(goal);
      }
      this.nextTable = (goal + 1) % count;
    }
    return true;
  }

  private makeTable(goal: number): Float32Array {
    const fleet = this.goals.findIndex((list) => goal >= list[0] && goal <= list[list.length - 1]);
    this.madeFor[goal] = this.closures;
    return (this.tables[goal] = timesTo(this.network, this.times[fleet], this.destinations[goal].lane, FLEETS[fleet], this.closed));
  }

  /** The routes to a destination. They may be a little out of date while streets flood. */
  private table(goal: number): Float32Array {
    return this.tables[goal] ?? this.makeTable(goal);
  }

  /** Close the lanes that are under water and open the others. Routes follow when `prepare` is called. */
  close(lanes: (lane: Lane) => boolean): boolean {
    let changed = false;
    for (const lane of this.network.lanes) {
      const value = Number(lanes(lane));
      if (this.closed[lane.id] === value) continue;
      this.closed[lane.id] = value;
      changed = true;
    }
    if (!changed) return false;
    this.closures++;
    this.flooded = this.closed.includes(1);
    this.safe = this.core.map((core, fleet) => (this.flooded ? roundTrips(this.network, fleet, (id) => core[id] === 1 && this.closed[id] === 0, ROUND_TRIP_M) : core));
    return true;
  }

  /** Move everything on. Long pauses, such as a hidden tab, are not made up for. */
  advance(seconds: number): void {
    this.owed = Math.min(this.owed + seconds, 4 * TICK_S);
    // One step per picture as long as pictures come often enough, so that the movement stays even.
    const steps = Math.ceil(this.owed / TICK_S - 1e-6);
    for (let i = 0; i < steps; i++) this.step(this.owed / steps);
    this.owed = 0;
  }

  private step(dt: number): void {
    this.giveWay();
    for (const vehicle of this.vehicles) vehicle.wanted = this.accelerate(vehicle, dt);
    for (const vehicle of this.vehicles) this.move(vehicle, dt);
  }

  private limitAt({ path, s, kind, eager }: Vehicle): number {
    const { limit, length } = this.network.paths[path];
    const at = Math.min(1, Math.max(0, s / length)) * (limit.length - 1);
    const i = Math.min(limit.length - 2, Math.floor(at));
    return Math.min(DRIVE[kind].top, (limit[i] + (limit[i + 1] - limit[i]) * (at - i)) * eager);
  }

  /** Metres that the rear of the vehicle that last left this path still sticks out of its end, as a negative number; else undefined. */
  private rearOver(path: number): number | undefined {
    const last = this.left[path];
    if (!last) return undefined;
    const rear = last.driven - this.leftAt[path] - last.length;
    if (rear < 0) return rear;
    this.left[path] = undefined;
    return undefined;
  }

  private accelerate(vehicle: Vehicle, dt: number): number {
    const { paths } = this.network;
    const { speed, kind } = vehicle;
    const path = paths[vehicle.path];
    const { pull } = DRIVE[kind];
    if (vehicle.pause > 0 && speed < 0.3) {
      vehicle.pause -= dt;
      return -HARDEST_BRAKE;
    }
    if (vehicle.stalled) return -4;

    let limit = this.limitAt(vehicle);
    // The nearest thing ahead, and how fast it moves. Written out each time, because this runs for every vehicle in every step.
    let gap = Infinity;
    let leader = 0;
    const rest = path.length - vehicle.s;

    if (!path.turn) {
      const goal = this.destinations[vehicle.goal];
      const toGoal = goal.lane === path.id ? goal.s - vehicle.s : Infinity;
      if (toGoal >= 0 && this.stopsAt(path)) gap = Math.min(gap, toGoal + STANDING_GAP_M);
      if (!vehicle.granted) {
        const stop = rest - path.stopBefore;
        const line = stop > -0.5 ? stop : rest;
        gap = Math.min(gap, line + STANDING_GAP_M - 0.4);
        const leaderGranted = !vehicle.ahead || vehicle.ahead.granted;
        if (vehicle.next >= 0 && leaderGranted && line < (speed * speed) / (2 * 1.5) + speed * 1.2 + 5) this.request(vehicle, dt, line);
        else if (vehicle.next < 0 && line < LOOK_AHEAD_M) vehicle.next = this.choose(vehicle, path);
      }
    }

    if (path.turn && vehicle.before) {
      // Whoever turns off to another side still blocks the way until the paths part.
      const { path: there, driven, enteredAt, length, speed: other } = vehicle.before;
      const its = paths[there];
      if (!its.turn || its.from !== path.from) vehicle.before = undefined;
      else if (there !== path.id) {
        const distance = driven - enteredAt - length - vehicle.s;
        if (distance < gap) { gap = distance; leader = other; }
      }
    }
    if (vehicle.ahead) {
      const distance = vehicle.ahead.s - vehicle.ahead.length - vehicle.s;
      if (distance < gap) { gap = distance; leader = vehicle.ahead.speed; }
    } else {
      const over = this.rearOver(path.id);
      if (over !== undefined && rest + over < gap) { gap = rest + over; leader = this.left[path.id]!.speed; }
      // Look on through the turn and into the lane behind it.
      let on = rest;
      let id = path.turn ? path.to : vehicle.granted ? vehicle.next : -1;
      while (id >= 0 && on < LOOK_AHEAD_M && gap > on) {
        const ahead = paths[id];
        const last = this.tail[id];
        const start = ahead.limit[0] * vehicle.eager;
        limit = Math.min(limit, Math.sqrt(start * start + 2 * BRAKE * 0.8 * on));
        if (last) {
          const distance = on + last.s - last.length;
          if (distance < gap) { gap = distance; leader = last.speed; }
          break;
        }
        const rear = this.rearOver(id);
        on += ahead.length;
        if (rear !== undefined && on + rear < gap) { gap = on + rear; leader = this.left[id]!.speed; }
        // Nobody knows yet whether the junction after that will be free.
        if (!ahead.turn) limit = Math.min(limit, Math.sqrt(9 + 2 * BRAKE * on));
        id = ahead.turn ? ahead.to : -1;
      }
    }

    if (speed > limit + 0.3) return Math.max(-3.5, (limit - speed) * 1.5);
    const free = 1 - (speed / Math.max(0.5, limit)) ** 4;
    if (gap === Infinity) return pull * free;
    const wanted = STANDING_GAP_M + Math.max(0, speed * HEADWAY_S + (speed * (speed - leader)) / (2 * Math.sqrt(pull * BRAKE)));
    const near = wanted / Math.max(0.1, gap);
    return Math.max(-HARDEST_BRAKE, pull * (free - near * near));
  }

  /** Only on side streets do drivers stop at their destination. On main roads they would hold everybody up. */
  private stopsAt({ roadClass }: Lane): boolean {
    return roadClass !== 'major';
  }

  private move(vehicle: Vehicle, dt: number): void {
    const { paths } = this.network;
    const before = vehicle.speed;
    vehicle.speed = Math.max(0, before + vehicle.wanted * dt);
    let distance = ((before + vehicle.speed) / 2) * dt;
    if (vehicle.ahead) distance = Math.min(distance, Math.max(0, vehicle.ahead.s - vehicle.ahead.length - vehicle.s - 0.3));
    vehicle.driven += distance;
    vehicle.s += distance;
    let path = paths[vehicle.path];
    if (!path.turn) {
      const goal = this.destinations[vehicle.goal];
      if (goal.lane === path.id && (vehicle.s >= goal.s || (vehicle.speed < 0.2 && goal.s - vehicle.s < 1.5 && this.stopsAt(path)))) this.arrive(vehicle, path);
    }
    while (vehicle.s > path.length) {
      if (!path.turn && !vehicle.granted) {
        vehicle.driven -= vehicle.s - path.length;
        vehicle.s = path.length;
        vehicle.speed = 0;
        return;
      }
      const over = vehicle.s - path.length;
      const id: number = path.turn ? path.to : vehicle.next;
      if (!path.turn) {
        vehicle.before = this.lastOut[path.id];
        this.lastOut[path.id] = vehicle;
        vehicle.enteredAt = vehicle.driven - over;
      }
      this.leave(vehicle, path.id, vehicle.driven - over);
      vehicle.trail.unshift(path.id);
      if (vehicle.trail.length > 6) vehicle.trail.pop();
      vehicle.s = over;
      this.join(vehicle, id);
      if (path.turn) {
        const { node } = path;
        const pass = this.passing.get(node)?.find((p) => p.vehicle === vehicle && p.turn === (path as Turn).id && Number.isNaN(p.leftAt));
        if (pass) pass.leftAt = vehicle.driven - over;
        this.promised[id] -= vehicle.length + STANDING_GAP_M;
        vehicle.granted = false;
        vehicle.waited = 0;
        vehicle.next = this.choose(vehicle, paths[id] as Lane);
      }
      path = paths[id];
    }
  }

  private arrive(vehicle: Vehicle, lane: Lane): void {
    vehicle.arrived++;
    if (this.stopsAt(lane)) vehicle.pause = 2 + 5 * this.random();
    this.newGoal(vehicle, lane);
    if (!vehicle.granted) vehicle.next = this.choose(vehicle, lane);
  }

  private newGoal(vehicle: Vehicle, lane: Lane): void {
    vehicle.goal = this.nearbyGoal(vehicle.fleet, lane);
  }

  /** The nearest of a few destinations drawn at random, because most trips are short. */
  private nearbyGoal(fleet: number, lane: Lane): number {
    const goals = this.goals[fleet];
    // Never one in this lane, which could lie behind the vehicle.
    let best = goals.find((goal) => this.destinations[goal].lane !== lane.id) ?? goals[0];
    let least = Infinity;
    for (let i = 0; i < NEAREST_OF; i++) {
      const goal = goals[Math.floor(this.random() * goals.length)];
      const { lane: there } = this.destinations[goal];
      if (there === lane.id || !this.safe[fleet][there] || (this.tables[goal] && !Number.isFinite(this.tables[goal]![lane.id]))) continue;
      const { xz } = this.network.lanes[there];
      const away = Math.hypot(xz[0] - lane.xz[0], xz[1] - lane.xz[1]);
      if (away < least) [best, least] = [goal, away];
    }
    return best;
  }

  private join(vehicle: Vehicle, path: number): void {
    const last = this.tail[path];
    vehicle.path = path;
    vehicle.ahead = last;
    vehicle.behind = undefined;
    if (last) last.behind = vehicle;
    this.tail[path] = vehicle;
  }

  private leave(vehicle: Vehicle, path: number, reading: number): void {
    if (vehicle.behind) vehicle.behind.ahead = undefined;
    if (this.tail[path] === vehicle) this.tail[path] = undefined;
    this.left[path] = vehicle;
    this.leftAt[path] = reading;
  }

  /** The turn that leads to the destination: mostly the quickest, now and then another that also gets closer. */
  private choose(vehicle: Vehicle, lane: Lane, roomOnly = false): number {
    const { paths } = this.network;
    const dry = lane.turns.some((id) => paths[id].widest <= vehicle.fleet && !this.closed[(paths[id] as Turn).to]);
    // Whoever is caught in the water already may drive on through it to get out.
    const fits = (id: number) => paths[id].widest <= vehicle.fleet && (!this.closed[(paths[id] as Turn).to] || (!dry && this.closed[lane.id] === 1));
    const times = this.times[vehicle.fleet];
    const ways = this.flooded && lane.round >= 0 && !roomOnly ? [...lane.turns, lane.round] : lane.turns;
    let options = ways.filter((id) => fits(id) && this.core[vehicle.fleet][(paths[id] as Turn).to]);
    const safe = this.safe[vehicle.fleet];
    if (options.some((id) => safe[(paths[id] as Turn).to])) options = options.filter((id) => safe[(paths[id] as Turn).to]);
    if (roomOnly) options = options.filter((id) => this.room(vehicle, (paths[id] as Turn).to));
    if (options.length === 0) return -1;
    if (roomOnly) return options[Math.floor(this.random() * options.length)];
    if (!safe[this.destinations[vehicle.goal].lane]) this.newGoal(vehicle, lane);
    let table = this.table(vehicle.goal);
    const cost = (id: number) => times[id] + (id === lane.round ? TURN_ROUND_S : 0) + table[(paths[id] as Turn).to];
    if (!options.some((id) => Number.isFinite(cost(id)))) {
      // Water has cut this destination off.
      this.newGoal(vehicle, lane);
      table = this.table(vehicle.goal);
      if (!options.some((id) => Number.isFinite(cost(id)))) {
        // Cut off from everything: drive about in what is left, and turn round only at the water's edge.
        const onwards = options.filter((id) => id !== lane.round);
        return onwards.length > 0 ? onwards[Math.floor(this.random() * onwards.length)] : lane.round;
      }
    }
    const best = options.reduce((a, b) => (cost(b) < cost(a) ? b : a));
    const others = options.filter((id) => id !== best && cost(id) < cost(best) * 1.15 && table[(paths[id] as Turn).to] < table[lane.id]);
    return others.length > 0 && this.random() < 0.3 ? others[Math.floor(this.random() * others.length)] : best;
  }

  private request(vehicle: Vehicle, dt: number, toLine: number): void {
    if (vehicle.speed < 0.5 && toLine < 4) {
      const before = vehicle.waited;
      vehicle.waited += dt;
      if (Math.floor(before / TRY_ELSEWHERE_S) !== Math.floor(vehicle.waited / TRY_ELSEWHERE_S)) {
        const other = this.choose(vehicle, this.network.paths[vehicle.path] as Lane, true);
        if (other >= 0) vehicle.next = other;
      }
    }
    const { to } = this.network.paths[vehicle.next] as Turn;
    const safe = this.safe[vehicle.fleet];
    if ((this.closed[to] && !this.closed[vehicle.path]) || (!safe[to] && safe[vehicle.path])) {
      vehicle.next = this.choose(vehicle, this.network.paths[vehicle.path] as Lane);
      if (vehicle.next < 0) return;
    }
    const { node } = this.network.paths[vehicle.next] as Turn;
    const list = this.requests.get(node);
    if (list) list.push(vehicle);
    else this.requests.set(node, [vehicle]);
  }

  /** Whether a vehicle would fit into a lane behind those that are there and those on their way. */
  private room(vehicle: Vehicle, lane: number): boolean {
    const { paths, lanes } = this.network;
    // Those already going round a roundabout just follow each other. Only those who want to get in need a gap.
    const here = paths[vehicle.path];
    if (!here.turn && here.ring && lanes[lane].ring) return true;
    const last = this.tail[lane];
    const promised = this.promised[lane];
    // Rounding leaves a trace of promises that have been kept.
    if (!last && promised < 0.1) return true;
    // Moving vehicles will have made room by the time this one arrives.
    const space = last ? last.s - last.length + last.speed * 2 : paths[lane].length;
    return space - promised >= vehicle.length + STANDING_GAP_M;
  }

  /** Whether somebody comes round the roundabout to the place where this vehicle wants to get in. */
  private mustYield(vehicle: Vehicle, turn: Turn): boolean {
    const { paths, lanes, arrivals } = this.network;
    if (!lanes[turn.to].ring || lanes[turn.from].ring || vehicle.waited > YIELD_S) return false;
    return arrivals[turn.to].some((id) => {
      const { from } = paths[id] as Turn;
      if (!lanes[from].ring) return false;
      const coming = this.tail[from];
      return coming ? coming.next === id && !coming.stalled : this.promised[from] > 0.1 && vehicle.waited < YIELD_FAR_S;
    });
  }

  /** Let vehicles into the junctions: the bigger road first, then whoever has waited longest, and only onto paths that nobody crosses. */
  private giveWay(): void {
    const { paths, lanes } = this.network;
    for (const [node, passes] of this.passing) {
      const still = passes.filter(({ vehicle, leftAt }) => !(vehicle.driven - leftAt > vehicle.length));
      if (still.length === 0) this.passing.delete(node);
      else if (still.length < passes.length) this.passing.set(node, still);
    }
    for (const [node, waiting] of this.requests) {
      const urgency = ({ next, waited }: Vehicle) => {
        const turn = paths[next] as Turn;
        const from = lanes[turn.from];
        return (from.ring ? 4 : RANK[from.roadClass]) - turn.angle * 0.4 + waited / PATIENCE_S;
      };
      if (waiting.length > 1) waiting.sort((a, b) => urgency(b) - urgency(a));
      const passes = this.passing.get(node) ?? [];
      const firstInLine: number[] = [];
      const claimed: number[] = [];
      for (const vehicle of waiting) {
        const turn = paths[vehicle.next] as Turn;
        // Whoever has waited long for room keeps smaller vehicles from taking it first.
        if (claimed.includes(turn.to) && !lanes[turn.from].ring) continue;
        if (!this.room(vehicle, turn.to)) {
          if (vehicle.waited > CLAIM_S) claimed.push(turn.to);
          continue;
        }
        if (this.mustYield(vehicle, turn)) continue;
        const crosses = (id: number) => turn.conflicts.has(id);
        const squeezes = vehicle.waited > SQUEEZE_S;
        if (!squeezes && (passes.some((pass) => pass.vehicle !== vehicle && crosses(pass.turn)) || firstInLine.some(crosses))) {
          firstInLine.push(turn.id);
          continue;
        }
        vehicle.granted = true;
        this.promised[turn.to] += vehicle.length + STANDING_GAP_M;
        passes.push({ vehicle, turn: turn.id, leftAt: Number.NaN });
      }
      if (passes.length > 0) this.passing.set(node, passes);
    }
    this.requests.clear();
  }
}
