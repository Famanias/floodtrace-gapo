import * as THREE from 'three';
import { sceneToGrid } from '../../src/geo/grid';
import type { Ground } from '../../src/geo/ground';
import type { LineJunctions } from '../roadJunctions';
import type { RoadLine } from '../roadNetwork';
import type { Driven, Placed, PlacedVehicle } from '../roadside';
import { Batch, colorOf, vehicleModel } from '../roadside';
import type { VehicleKind } from '../roadVehicles';
import { createVehicleMaterial, VEHICLES } from '../roadVehicles';
import type { FloodLevels } from '../flood/water';
import type { TrafficLight } from './lights';
import { TrafficLights } from './lights';
import type { TrafficNetwork } from './network';
import { buildTrafficNetwork } from './network';
import type { Vehicle } from './simulation';
import { TrafficSimulation } from './simulation';
import { PathSurfaces, SURFACE_STRIDE } from './surfaces';

/** The moving traffic of the city: jeepneys, tricycles, cars, vans, trucks and motorbikes on their way somewhere. */

export interface TrafficQuality {
  /** Vehicles driving in the whole city. */
  vehicles: number;
  /** How far away they are drawn, in metres. */
  range: number;
  /** Within this distance they get the full model. */
  near: number;
}

export interface TrafficOptions extends TrafficQuality {
  landcover?: Uint8Array;
  junctions?: LineJunctions[];
  /** Places many trips go to. */
  sights?: ReadonlyArray<readonly [x: number, z: number]>;
  parkedOn?: (line: number) => readonly PlacedVehicle[];
}

export interface Traffic {
  group: THREE.Group;
  simulation: TrafficSimulation;
  /** Drive on for some seconds and draw what is near the camera. Returns how many vehicles are in the picture. */
  update(camera: THREE.PerspectiveCamera, seconds: number): number;
  /** Lamps from 0 to 1, the direction of the light, and how dark shadows are. */
  setLight(lamps: number, sun: readonly [number, number, number], shade: number): void;
  /** Keep the traffic out of flooded streets. Undefined when the storm is over. */
  setFlood(water: FloodLevels | undefined): void;
}

const BUILT_UP = 50;
/** Traffic outside the built-up area, compared with inside it. */
const OPEN_COUNTRY_SHARE = 0.25;
const NEAR_ROOM = 70;
const FAR_ROOM = 700;
const PATCH_ROOM = 900;
const PATCH_RANGE_M = 420;
/** Drivers turn round where the water is this deep, and engines stop where it is deeper. */
const CLOSED_AT_M = 0.25;
const STALLED_AT_M = 0.45;
/** Time per picture for routes that have to be found again. */
const ROUTE_BUDGET_MS = 2;
/** The axles' places, as shares of the length from the front bumper. */
const AXLES = { front: 0.16, rear: 0.84 };
const KINDS = Object.keys(VEHICLES) as VehicleKind[];

/** What the street furniture has to know about each road: nothing drives there, only motorbikes do, or cars do too. */
export function drivenRoads({ lanes }: TrafficNetwork, roads: number): Driven[] {
  const out = new Array<Driven>(roads).fill('empty');
  for (const { stretches, alley } of lanes) for (const { line } of stretches) if (out[line] !== 'cars') out[line] = alley ? 'bikes' : 'cars';
  return out;
}

interface Shown extends Placed<VehicleKind> {
  braking: boolean;
  /** Metres to the right of its path: at the front and at the rear, which follows. */
  aside: number;
  asideRear: number;
  driven: number;
}

export function createTraffic(lines: RoadLine[], ground: Ground, options: TrafficOptions, network = buildTrafficNetwork(lines, options.junctions)): Traffic {
  const { landcover, range, near } = options;
  const { grid } = ground;
  const simulation = new TrafficSimulation(network, {
    vehicles: options.vehicles,
    sights: options.sights,
    busy: (x, z) => {
      const { row, col } = sceneToGrid(grid, x, z);
      return !landcover || landcover[Math.round(row) * grid.width + Math.round(col)] === BUILT_UP ? 1 : OPEN_COUNTRY_SHARE;
    },
  });
  const surfaces = new PathSurfaces(network, lines, ground, options.parkedOn);

  const group = new THREE.Group();
  group.name = 'traffic';
  const material = createVehicleMaterial();
  const batch = (kind: VehicleKind, detail: 'near' | 'far', room: number) => {
    const made = new Batch(vehicleModel(kind, detail, true), material, room, `traffic-${kind}-${detail}`, false);
    group.add(made.mesh);
    return made;
  };
  const nearModels = new Map(KINDS.map((kind) => [kind, batch(kind, 'near', NEAR_ROOM)]));
  const farModels = new Map(KINDS.map((kind) => [kind, batch(kind, 'far', FAR_ROOM)]));
  const light: TrafficLight = { lamps: { value: 0 }, sun: { value: new THREE.Vector3(0, 1, 0) }, shade: { value: 0.5 } };
  const lights = new TrafficLights(light, PATCH_ROOM, 4 * PATCH_ROOM);
  group.add(lights.group);

  const shown = simulation.vehicles.map(({ kind, paint, seed }): Shown => {
    const { paints } = VEHICLES[kind];
    return {
      kind, seed, at: [0, 0, 0], tint: colorOf(paints[Math.floor(paint * paints.length)]), matrix: new Float32Array(16), braking: false,
      aside: 0, asideRear: 0, driven: Number.NEGATIVE_INFINITY,
    };
  });

  /** x, y, z and fall to the right of a point some metres behind the front bumper, and the direction there. */
  const point = { x: 0, y: 0, z: 0, fall: 0, fx: 0, fz: 0 };
  const locate = (vehicle: Vehicle, behind: number) => {
    let { path } = vehicle;
    let s = vehicle.s - behind;
    for (let i = 0; s < 0 && i < vehicle.trail.length; i++) {
      path = vehicle.trail[i];
      s += network.paths[path].length;
    }
    const surface = surfaces.get(path);
    const { length } = network.paths[path];
    const count = surface.length / SURFACE_STRIDE;
    const at = Math.min(1, Math.max(0, s / length)) * (count - 1);
    const i = Math.min(count - 2, Math.floor(at)) * SURFACE_STRIDE;
    const t = at - i / SURFACE_STRIDE;
    const k = i + SURFACE_STRIDE;
    const [dx, dz] = [surface[k] - surface[i], surface[k + 2] - surface[i + 2]];
    const run = Math.hypot(dx, dz) || 1;
    point.fx = dx / run;
    point.fz = dz / run;
    // A vehicle that has just been placed may still stick out behind the start of its lane.
    const extra = s < 0 ? s : 0;
    point.x = surface[i] + dx * t + point.fx * extra;
    point.y = surface[i + 1] + (surface[k + 1] - surface[i + 1]) * t;
    point.z = surface[i + 2] + dz * t + point.fz * extra;
    point.fall = surface[i + 3] + (surface[k + 3] - surface[i + 3]) * t;
  };

  /** How far to the right of its path a vehicle wants to be. */
  const wantedAside = (vehicle: Vehicle): number => {
    const path = network.paths[vehicle.path];
    if (path.turn) return Math.min(network.lanes[path.from].spread, network.lanes[path.to].spread) * laneSide(vehicle);
    if (path.alley) return 0;
    const { width } = VEHICLES[vehicle.kind];
    const goal = simulation.destinations[vehicle.goal];
    const kerb = Math.max(0, (path.spread > 0 && path.back < 0 ? path.halfWidth : path.halfWidth / 2) - width / 2 - 0.15);
    if (vehicle.pause > 0 || (goal.lane === path.id && path.roadClass !== 'major' && goal.s > vehicle.s && goal.s - vehicle.s < 16)) return kerb;
    if (path.spread > 0) return path.spread * laneSide(vehicle);
    // Small vehicles leave the middle of the road to the big ones.
    return vehicle.kind === 'motorbike' || vehicle.kind === 'tricycle' ? Math.min(0.6, kerb) : (vehicle.seed - 0.5) * Math.min(0.4, kerb);
  };

  const pose = (vehicle: Vehicle, item: Shown): void => {
    const wanted = wantedAside(vehicle);
    const gone = vehicle.driven - item.driven;
    item.driven = vehicle.driven;
    if (gone > 40) {
      item.aside = item.asideRear = wanted;
    } else {
      const most = 0.11 * gone;
      item.aside += Math.max(-most, Math.min(most, wanted - item.aside));
      item.asideRear += (item.aside - item.asideRear) * Math.min(1, gone / (0.7 * vehicle.length));
    }
    locate(vehicle, vehicle.length * AXLES.front);
    const [ax, az] = [point.x - point.fz * item.aside, point.z + point.fx * item.aside];
    const { y: frontY, fall } = point;
    locate(vehicle, vehicle.length * AXLES.rear);
    const [bx, bz] = [point.x - point.fz * item.asideRear, point.z + point.fx * item.asideRear];
    const rearY = point.y;
    const tilt = (fall + point.fall) / 2;
    let [zx, zy, zz] = [ax - bx, frontY - rearY, az - bz];
    const run = Math.hypot(zx, zy, zz) || 1;
    [zx, zy, zz] = [zx / run, zy / run, zz / run];
    // Left of the way ahead, rising by as much as the road falls to the right.
    const flat = Math.hypot(zx, zz) || 1;
    const [lx, ly, lz] = [zz / flat, -tilt, -zx / flat];
    let [yx, yy, yz] = [zy * lz - zz * ly, zz * lx - zx * lz, zx * ly - zy * lx];
    const tall = Math.hypot(yx, yy, yz) || 1;
    [yx, yy, yz] = [yx / tall, yy / tall, yz / tall];
    const { matrix, at } = item;
    matrix[0] = yy * zz - yz * zy; matrix[1] = yz * zx - yx * zz; matrix[2] = yx * zy - yy * zx;
    matrix[4] = yx; matrix[5] = yy; matrix[6] = yz;
    matrix[8] = zx; matrix[9] = zy; matrix[10] = zz;
    at[0] = matrix[12] = (ax + bx) / 2;
    at[1] = matrix[13] = (frontY + rearY) / 2 - (tilt * (item.aside + item.asideRear)) / 2;
    at[2] = matrix[14] = (az + bz) / 2;
    matrix[15] = 1;
    item.braking = vehicle.wanted < -0.8 || vehicle.speed < 0.3;
  };

  const frustum = new THREE.Frustum();
  const projection = new THREE.Matrix4();
  const eye = new THREE.Vector3();
  const sphere = new THREE.Sphere();

  /** Places along the lanes where the flood may stand, as cell numbers and ground heights, one run per lane. */
  let watched: { lane: Int32Array; cell: Int32Array; ground: Float32Array } | undefined;
  const watch = (water: FloodLevels) => {
    const found = { lane: [] as number[], cell: [] as number[], ground: [] as number[] };
    for (const { id, xz } of network.lanes) {
      for (let i = 0; i < xz.length; i += 8) {
        const cell = water.cellAt(xz[i], xz[i + 1]);
        // A bridge over the river stays dry until the banks do not.
        if (cell < 0 || ground.channelAt(xz[i], xz[i + 1]) > 0) continue;
        found.lane.push(id);
        found.cell.push(cell);
        found.ground.push(ground.sample(xz[i], xz[i + 1]));
      }
    }
    return { lane: Int32Array.from(found.lane), cell: Int32Array.from(found.cell), ground: Float32Array.from(found.ground) };
  };

  return {
    group,
    simulation,
    update: (camera, seconds) => {
      camera.getWorldPosition(eye);
      const high = eye.y - ground.sample(eye.x, eye.z);
      group.visible = high < range;
      // Nobody can see them from up there, so they wait until somebody can.
      if (!group.visible) return 0;
      simulation.prepare(ROUTE_BUDGET_MS);
      if (seconds > 0) simulation.advance(seconds);

      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      lights.clear();
      for (const models of [nearModels, farModels]) for (const model of models.values()) model.clear();
      let count = 0;
      simulation.vehicles.forEach((vehicle, i) => {
        const { xz, length } = network.paths[vehicle.path];
        const k = Math.min(xz.length / 2 - 1, Math.max(0, Math.round((vehicle.s / length) * (xz.length / 2 - 1)))) * 2;
        const [dx, dz] = [xz[k] - eye.x, xz[k + 1] - eye.z];
        if (dx * dx + dz * dz + high * high * 0.25 > range * range) return;
        const item = shown[i];
        pose(vehicle, item);
        sphere.center.set(...item.at);
        sphere.radius = 12;
        if (!frustum.intersectsSphere(sphere)) return;
        const away = eye.distanceTo(sphere.center);
        if (away > range) return;
        if (!(away < near && nearModels.get(vehicle.kind)!.add(item, false))) farModels.get(vehicle.kind)!.add(item, false);
        lights.add(item, 1 - THREE.MathUtils.smoothstep(away, PATCH_RANGE_M * 0.7, PATCH_RANGE_M));
        count++;
      });
      for (const models of [nearModels, farModels]) for (const model of models.values()) model.finish();
      lights.finish();
      return count;
    },
    setLight: (lamps, sun, shade) => {
      light.lamps.value = lamps;
      light.sun.value.set(...sun).normalize();
      light.shade.value = shade;
    },
    setFlood: (water) => {
      if (!water) {
        simulation.close(() => false);
        for (const vehicle of simulation.vehicles) vehicle.stalled = false;
        return;
      }
      watched ??= watch(water);
      const wet = new Uint8Array(network.lanes.length);
      const { lane, cell, ground: floor } = watched;
      for (let i = 0; i < lane.length; i++) if (water.level(cell[i]) - floor[i] > CLOSED_AT_M) wet[lane[i]] = 1;
      simulation.close(({ id }) => wet[id] === 1);
      for (const vehicle of simulation.vehicles) {
        const path = network.paths[vehicle.path];
        vehicle.stalled = false;
        if (path.turn || !wet[path.id]) continue;
        // Look a little ahead, so that nobody drives into the deep part.
        const k = Math.min(path.xz.length / 2 - 1, Math.round(((vehicle.s + 6) / path.length) * (path.xz.length / 2 - 1))) * 2;
        const [x, z] = [path.xz[k], path.xz[k + 1]];
        const here = water.cellAt(x, z);
        vehicle.stalled = here >= 0 && ground.channelAt(x, z) === 0 && water.level(here) - ground.sample(x, z) > STALLED_AT_M;
      }
    },
  };
}

/** Which of two lanes in the same direction a vehicle keeps to: slow ones stay on the right. */
function laneSide({ kind, seed }: Vehicle): 1 | -1 {
  return kind === 'jeepney' || kind === 'tricycle' || kind === 'truck' || seed < 0.35 ? 1 : -1;
}
