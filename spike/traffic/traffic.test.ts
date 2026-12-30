import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createGround } from '../../src/geo/ground';
import type { RoadLine } from '../roadNetwork';
import { RoadIndex } from '../roadNetwork';
import { RoadsidePlanner } from '../roadside';
import { VEHICLES } from '../roadVehicles';
import { createTraffic, drivenRoads } from './index';
import type { Lane, Turn } from './network';
import { buildTrafficNetwork, FLEETS, findOneWays, headingOf, reachable } from './network';
import { timesTo, travelTimes } from './routes';
import { TrafficSimulation } from './simulation';

const HALF = { major: 4.75, minor: 3.25, local: 2.25 };
const road = (roadClass: RoadLine['roadClass'], points: Array<[number, number]>, halfWidth = HALF[roadClass]): RoadLine => ({ roadClass, halfWidth, points });

/** Four by four blocks of 100 m with a main road through the middle, an alley and a dead end. */
const at = [-200, -100, 0, 100, 200];
const lines: RoadLine[] = [
  ...at.map((z) => road(z === 0 ? 'major' : 'minor', at.map((x): [number, number] => [x, z]))),
  ...at.map((x) => road(x === 0 ? 'major' : 'local', at.map((z): [number, number] => [x, z]))),
  road('local', [[-200, -200], [-150, -150], [-100, -100]], 1.6),
  road('local', [[200, 100], [320, 100]]),
];
const ALLEY = lines.length - 2;
const DEAD_END = lines.length - 1;
const network = buildTrafficNetwork(lines);
const { lanes, paths } = network;
const turns = paths.filter((path): path is Turn => path.turn);

const drive = (seconds: number, vehicles = 90, each?: (simulation: TrafficSimulation) => void) => {
  const simulation = new TrafficSimulation(network, { vehicles });
  for (let t = 0; t < seconds; t += 0.05) {
    simulation.advance(0.05);
    each?.(simulation);
  }
  return simulation;
};

describe('traffic network', () => {
  it('has a lane for each direction and none into a dead end', () => {
    expect(lanes.every((lane) => paths[lane.back] && (paths[lane.back] as Lane).back === lane.id)).toBe(true);
    expect(lanes.some((lane) => lane.stretches.some(({ line }) => line === DEAD_END))).toBe(false);
    expect(lanes.every((lane) => lane.turns.length > 0)).toBe(true);
  });

  it('keeps to the right-hand side', () => {
    const lane = lanes.find((l) => l.stretches[0].line === 2 && l.stretches[0].to > l.stretches[0].from)!;
    // Eastwards, so the right-hand side is south, which is towards positive z.
    expect(headingOf(lane, false)[0]).toBeCloseTo(1);
    expect(lane.xz[1]).toBeCloseTo(HALF.major / 2);
  });

  it('joins lanes without a gap, or a sharp kink, and offers U-turns only apart from the others', () => {
    for (const turn of turns) {
      const [from, to] = [paths[turn.from], paths[turn.to]];
      const last = turn.xz.length - 2;
      expect(Math.hypot(turn.xz[0] - from.xz[from.xz.length - 2], turn.xz[1] - from.xz[from.xz.length - 1])).toBeLessThan(0.01);
      expect(Math.hypot(turn.xz[last] - to.xz[0], turn.xz[last + 1] - to.xz[1])).toBeLessThan(0.01);
      expect((from as Lane).turns.includes(turn.id)).toBe((from as Lane).back !== turn.to);
      expect((from as Lane).round === turn.id).toBe((from as Lane).back === turn.to);
      const [a, b] = [headingOf(from, true), headingOf(turn, false)];
      expect(a[0] * b[0] + a[1] * b[1]).toBeGreaterThan(0.8);
    }
  });

  it('knows which turns cross each other', () => {
    const middle = turns.filter(({ node }) => node === lanes.find((l) => l.roadClass === 'major')!.node);
    const straight = middle.filter(({ angle }) => angle < 0.1);
    for (const a of straight) {
      for (const b of straight) {
        const [p, q] = [headingOf(a, false), headingOf(b, false)];
        const crossing = Math.abs(p[0] * q[0] + p[1] * q[1]) < 0.1;
        expect(a.conflicts.has(b.id)).toBe(a.id !== b.id && crossing);
      }
    }
  });

  it('opens alleys to motorbikes only, and lets every fleet get everywhere it may go', () => {
    const alley = lanes.filter((lane) => lane.stretches.some(({ line }) => line === ALLEY));
    expect(alley.map((lane) => FLEETS[lane.widest])).toEqual(['bike', 'bike']);
    const [, cars, bikes] = reachable(network);
    for (const lane of lanes) {
      expect(bikes[lane.id]).toBe(1);
      expect(cars[lane.id]).toBe(alley.includes(lane) ? 0 : 1);
    }
  });

  it('drives anticlockwise round a roundabout and on the right half of a divided road', () => {
    const ring = Array.from({ length: 13 }, (_, i): [number, number] => [20 * Math.cos((i / 12) * 2 * Math.PI), 20 * Math.sin((i / 12) * 2 * Math.PI)]);
    ring[12] = ring[0];
    // Angles grow from east to south on the map, which is clockwise.
    expect(findOneWays([road('minor', ring), road('minor', [...ring].reverse())])).toEqual([-1, 1]);
    const halves = [road('major', [[0, 0], [300, 0]]), road('major', [[0, 14], [300, 14]]), road('major', [[0, 80], [300, 80]])];
    // The southern half goes east. The third road is too far away to belong to them.
    expect(findOneWays(halves)).toEqual([-1, 1, 0]);
  });
});

describe('routes', () => {
  it('always lead closer to the destination, and never through closed lanes', () => {
    const times = travelTimes(network, 'bike');
    const goal = lanes[5].id;
    const closed = new Uint8Array(lanes.length);
    const free = timesTo(network, times, goal, 'bike', closed);
    expect(free.every(Number.isFinite)).toBe(true);
    for (const lane of lanes) {
      if (lane.id === goal) continue;
      const next = Math.min(...lane.turns.map((id) => times[id] + free[(paths[id] as Turn).to]));
      expect(free[lane.id]).toBeCloseTo(times[lane.id] + next, 2);
    }
    const start = lanes.find((lane) => lane.id !== goal && lane.back !== goal && lane.turns.length > 2)!;
    const quickest = start.turns.map((id) => (paths[id] as Turn).to).reduce((a, b) => (free[b] < free[a] ? b : a));
    if (quickest !== goal) {
      closed[quickest] = 1;
      expect(timesTo(network, times, goal, 'bike', closed)[quickest]).toBe(Infinity);
    }
  });
});

describe('moving vehicles', () => {
  it('drive on for good: none is lost, all keep arriving, and none jumps', () => {
    const last = new Map<object, [number, number]>();
    let farthest = 0;
    const simulation = drive(600, 90, ({ vehicles }) => {
      for (const vehicle of vehicles) {
        const { xz, length } = paths[vehicle.path];
        const p = (vehicle.s / length) * (xz.length / 2 - 1);
        const i = Math.min(xz.length / 2 - 2, Math.floor(p)) * 2;
        const here: [number, number] = [xz[i] + (xz[i + 2] - xz[i]) * (p - i / 2), xz[i + 1] + (xz[i + 3] - xz[i + 1]) * (p - i / 2)];
        const before = last.get(vehicle);
        if (before) farthest = Math.max(farthest, Math.hypot(here[0] - before[0], here[1] - before[1]));
        last.set(vehicle, here);
      }
    });
    expect(simulation.vehicles.length).toBe(last.size);
    expect(simulation.vehicles.length).toBeGreaterThan(80);
    expect(simulation.vehicles.every(({ arrived }) => arrived > 0)).toBe(true);
    // At most 16 m/s, so under a metre in a twentieth of a second.
    expect(farthest).toBeLessThan(1);
  }, 20_000);

  it('neither run into each other nor cross each other in a junction', () => {
    let crossings = 0;
    drive(240, 120, ({ vehicles }) => {
      const inside: Array<{ turn: Turn; waited: number }> = [];
      for (const vehicle of vehicles) {
        if (vehicle.ahead) expect(vehicle.ahead.s - vehicle.ahead.length - vehicle.s).toBeGreaterThan(0);
        const path = paths[vehicle.path];
        if (path.turn) inside.push({ turn: path, waited: vehicle.waited });
      }
      for (const a of inside) for (const b of inside) if (a.turn.conflicts.has(b.turn.id) && a.waited < 40 && b.waited < 40) crossings++;
    });
    expect(crossings).toBe(0);
  }, 20_000);

  it('stay out of flooded streets', () => {
    const simulation = drive(20, 60);
    const flooded = new Set(lanes.filter(({ roadClass }) => roadClass === 'major').map(({ id }) => id));
    simulation.close(({ id }) => flooded.has(id));
    simulation.prepare(Infinity);
    const inside = new Set(simulation.vehicles.filter(({ path, granted }) => granted || paths[path].turn || flooded.has(path)));
    let entered = 0;
    for (let t = 0; t < 200; t += 0.05) {
      simulation.advance(0.05);
      for (const vehicle of simulation.vehicles) if (flooded.has(vehicle.path) && !inside.has(vehicle)) entered++;
    }
    expect(entered).toBe(0);
    // Those caught in the water have found their way out.
    expect(simulation.vehicles.filter(({ path }) => flooded.has(path)).length).toBe(0);
  }, 20_000);

  it('keep going round a roundabout, because those who want to get in wait', () => {
    const on = (r: number, i: number): [number, number] => [r * Math.cos((i / 12) * 2 * Math.PI), r * Math.sin((i / 12) * 2 * Math.PI)];
    const circle = Array.from({ length: 13 }, (_, i) => on(20, i % 12));
    const outer = Array.from({ length: 13 }, (_, i) => on(200, i % 12));
    const arms = [0, 3, 6, 9].map((i) => road('major', [on(20, i), on(110, i), on(200, i)]));
    // The outer road is in four pieces, so that it is no roundabout itself.
    const rest = [0, 3, 6, 9].map((i) => road('major', outer.slice(i, i + 4)));
    const net = buildTrafficNetwork([road('major', circle), ...arms, ...rest]);
    expect(net.lanes.filter(({ ring }) => ring)).toHaveLength(4);
    const simulation = new TrafficSimulation(net, { vehicles: 40 });
    let [inside, standing] = [0, 0];
    for (let t = 0; t < 300; t += 0.05) {
      simulation.advance(0.05);
      for (const { path, speed, pause } of simulation.vehicles) {
        if (net.lanes[path]?.ring && pause <= 0) { inside++; if (speed < 0.3) standing++; }
      }
    }
    expect(inside).toBeGreaterThan(1000);
    expect(standing / inside).toBeLessThan(0.02);
  }, 20_000);

  it('turn round where the water has cut a street off, and nowhere else', () => {
    const rounds = new Set(lanes.map(({ round }) => round));
    const simulation = drive(200, 60, ({ vehicles }) => {
      expect(vehicles.some(({ path }) => rounds.has(path))).toBe(false);
    });
    // Only the northernmost street stays dry, so both of its ends lead nowhere.
    const dry = new Set(lanes.filter(({ stretches }) => stretches.every(({ line }) => line === 0)).map(({ id }) => id));
    simulation.close(({ id }) => !dry.has(id));
    simulation.prepare(Infinity);
    const drivers = simulation.vehicles.filter(({ path }) => dry.has(path));
    expect(drivers.length).toBeGreaterThan(3);
    for (let t = 0; t < 120; t += 0.05) simulation.advance(0.05);
    const before = drivers.map(({ driven }) => driven);
    for (let t = 0; t < 120; t += 0.05) simulation.advance(0.05);
    drivers.forEach(({ driven, path }, i) => {
      expect(driven - before[i]).toBeGreaterThan(100);
      expect(dry.has(path) || paths[path].turn).toBe(true);
    });
  }, 20_000);

  it('are the same every time', () => {
    const state = () => drive(30).vehicles.map(({ path, s }) => [path, s]);
    expect(state()).toEqual(state());
  });
});

describe('drawing', () => {
  const SIDE = 60;
  const grid = { crs: 'EPSG:32651', cellSize: 30, width: SIDE, height: SIDE, west: 0, north: 1800, originE: 900, originN: 900 };
  const ground = createGround(grid, new Float32Array(SIDE * SIDE).fill(5));
  const camera = new THREE.PerspectiveCamera(40, 1.6, 0.5, 5000);
  camera.position.set(0, 300, 1);
  camera.lookAt(0, 0, 0);

  it('stands every vehicle upright on the road and facing the way it goes', () => {
    const traffic = createTraffic(lines, ground, { vehicles: 90, range: 1000, near: 100 });
    let drawn = 0;
    for (let i = 0; i < 40; i++) drawn = traffic.update(camera, 0.05);
    expect(drawn).toBeGreaterThan(20);
    const instances = traffic.group.children.filter((child): child is THREE.InstancedMesh => child instanceof THREE.InstancedMesh);
    expect(instances.reduce((sum, mesh) => sum + mesh.count, 0)).toBe(drawn);
    const matrix = new THREE.Matrix4();
    for (const mesh of instances) {
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix);
        const m = matrix.elements;
        expect(matrix.determinant()).toBeCloseTo(1, 3);
        expect(m[5]).toBeGreaterThan(0.99);
        expect(m[13]).toBeGreaterThan(5.1);
        expect(m[13]).toBeLessThan(5.3);
      }
    }
  });

  it('hides from high up', () => {
    const traffic = createTraffic(lines, ground, { vehicles: 90, range: 200, near: 100 });
    expect(traffic.update(camera, 0.05)).toBe(0);
    expect(traffic.group.visible).toBe(false);
  });

  it('leaves the lanes free of parked vehicles', () => {
    const driven = drivenRoads(network, lines.length);
    expect(driven[DEAD_END]).toBe('empty');
    expect(driven[ALLEY]).toBe('bikes');
    const planner = new RoadsidePlanner(lines, new RoadIndex(lines), ground, new Uint8Array(SIDE * SIDE).fill(50), true, undefined, [], driven);
    lines.forEach((line, id) => {
      for (const { parked, kind } of planner.plan(id).vehicles) {
        expect(parked).toBe(true);
        if (driven[id] === 'cars') expect(line.halfWidth - VEHICLES[kind].width).toBeGreaterThan(2.8);
      }
    });
    expect(planner.plan(DEAD_END).vehicles.length).toBeGreaterThan(0);
  });
});
