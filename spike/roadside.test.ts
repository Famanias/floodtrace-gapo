import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { CityGround } from '../src/geo/ground';
import { createGround, parseCityHeader } from '../src/geo/ground';
import type { RoadLine } from './roadNetwork';
import { HALF_WIDTH, RoadIndex } from './roadNetwork';
import type { PlacedVehicle } from './roadside';
import { entersClearing, CAPACITY, createRoadside, lampPositions, RoadsidePlanner } from './roadside';
import type { FurnitureKind } from './roadsideModels';
import { buildFurnitureGeometry, LAMP_HEAD_M } from './roadsideModels';
import { VEHICLES } from './roadVehicles';

const SIDE = 60;
const grid = { crs: 'EPSG:32651', cellSize: 30, width: SIDE, height: SIDE, west: 0, north: 1800, originE: 900, originN: 900 };
const builtUp = new Uint8Array(SIDE * SIDE).fill(50);
const road = (roadClass: RoadLine['roadClass'], ...points: Array<[number, number]>): RoadLine => ({ roadClass, halfWidth: HALF_WIDTH[roadClass], points });
const RIVER = { x: 300, halfWidth: 15 };

/** Flat land at 5 m with a river running north to south along x = 300, 30 m wide, with its bed at 0 m. */
const ground = (() => {
  const size = 65;
  const header = parseCityHeader({ size, cellSize: 7.5, west: 960, north: 1140, row0: 0, col0: 0, cells: 16, heightScale: 1, heightOffset: 0, bedMask: 200, waterVertices: 0 });
  const city: CityGround = { header, heights: new Float32Array(size * size).fill(5), channel: new Uint8Array(size * size) };
  for (let i = 0; i < size * size; i++) {
    if (Math.abs((i % size) * 7.5 + 60 - RIVER.x) > RIVER.halfWidth) continue;
    city.heights[i] = 0;
    city.channel[i] = 255;
  }
  return createGround(grid, new Float32Array(SIDE * SIDE).fill(5), city);
})();

const lines = [
  road('major', [-600, 0], [0, 0]),
  road('major', [0, 0], [600, 0]),
  road('minor', [-200, -400], [-200, 400]),
  ...Array.from({ length: 24 }, (_, i) => road('local', [-560 + i * 45, 0], [-560 + i * 45, i % 2 ? 300 : -300])),
];
const index = new RoadIndex(lines);
const planner = new RoadsidePlanner(lines, index, ground, builtUp);
const plans = lines.map((_, id) => planner.plan(id));
const vehicles = plans.flatMap((plan) => plan.vehicles);

const heading = (vehicle: PlacedVehicle) => [vehicle.matrix[8], vehicle.matrix[10]] as const;
const corners = (vehicle: PlacedVehicle): Array<[number, number]> => {
  const { length, width } = VEHICLES[vehicle.kind];
  const m = vehicle.matrix;
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [m[12] + (m[0] * a * width + m[8] * b * length) / 2, m[14] + (m[2] * a * width + m[10] * b * length) / 2]);
};
/** Two rectangles are apart when a line along one of their sides separates them. */
const overlap = (a: PlacedVehicle, b: PlacedVehicle): boolean => {
  const [p, q] = [corners(a), corners(b)];
  return [a, b].every(({ matrix: m }) => [[m[0], m[2]], [m[8], m[10]]].every(([x, z]) => {
    const [u, v] = [p, q].map((shape) => shape.map(([cx, cz]) => cx * x + cz * z));
    return Math.max(...u) > Math.min(...v) && Math.max(...v) > Math.min(...u);
  }));
};

describe('roadside planning', () => {
  it('puts the same things in the same places every time', () => {
    const again = new RoadsidePlanner(lines, new RoadIndex(lines), ground, builtUp);
    // Another order of asking must not matter either.
    for (const id of [5, 0, 2]) expect(again.plan(id)).toEqual(plans[id]);
  });

  it('spaces poles about 32 m apart on the right-hand side', () => {
    const { poles, spans } = plans[2];
    expect(poles.length).toBeGreaterThan(18);
    expect(poles.length).toBeLessThan(28);
    // The road runs south, so its right-hand side is west.
    expect(poles.every((pole) => Math.abs(pole.at[0] - (-200 - HALF_WIDTH.minor - 0.75)) < 0.01)).toBe(true);
    const z = poles.map((pole) => pole.at[2]);
    for (let i = 1; i < z.length; i++) expect(z[i] - z[i - 1]).toBeGreaterThan(12);
    expect(spans.filter((span) => !Array.isArray(span.to)).length).toBeGreaterThan(poles.length - 5);
  });

  it('gives poles to about a third of the local streets', () => {
    const streets = Array.from({ length: 300 }, (_, i) => road('local', [i * 0.7 - 100, i * 1.3 - 300], [i * 0.7 - 100, i * 1.3 - 200]));
    const alone = streets.filter((street) => new RoadsidePlanner([street], new RoadIndex([street]), ground, builtUp).plan(0).poles.length > 0);
    expect(alone.length / streets.length).toBeGreaterThan(0.25);
    expect(alone.length / streets.length).toBeLessThan(0.42);
  });

  it('stands lamps where the road material draws their light', () => {
    expect(lampPositions(100)).toEqual([{ s: 18, side: 1 }, { s: 54, side: -1 }, { s: 90, side: 1 }]);
    const { lamps } = plans[2];
    expect(lamps.length).toBeGreaterThan(15);
    for (const lamp of lamps) {
      const k = (lamp.at[2] + 400 - 18) / 36;
      expect(Math.abs(k - Math.round(k))).toBeLessThan(1e-3);
      const side = Math.round(k) % 2 ? -1 : 1;
      expect(lamp.at[0]).toBeCloseTo(-200 + side * (HALF_WIDTH.minor + 0.45), 3);
      // The head hangs one metre inside the edge.
      const head = lamp.at[0] + lamp.matrix[0] * LAMP_HEAD_M[0];
      expect(Math.abs(head + 200)).toBeCloseTo(HALF_WIDTH.minor - 1, 3);
    }
  });

  it('keeps furniture off every road and out of the river', () => {
    for (const { poles, lamps, small } of plans) {
      for (const item of [...poles, ...lamps, ...small]) {
        expect(index.edgeDistance(item.at[0], item.at[2])).toBeGreaterThan(0.05);
        expect(ground.channelAt(item.at[0], item.at[2])).toBe(0);
        expect(Math.abs(item.at[0] - RIVER.x) < RIVER.halfWidth && Math.abs(item.at[2]) < 200).toBe(false);
      }
    }
  });

  it('puts nothing but thin traffic outside built-up land', () => {
    const plan = new RoadsidePlanner(lines, index, ground, new Uint8Array(SIDE * SIDE).fill(10)).plan(0);
    expect([plan.poles.length, plan.lamps.length, plan.small.length]).toEqual([0, 0, 0]);
    expect(plan.vehicles.length).toBeLessThan(plans[0].vehicles.length);
  });
});

describe('beside buildings', () => {
  const street = (halfWidth: number, roadClass: RoadLine['roadClass'] = 'minor'): RoadLine[] => [{ roadClass, halfWidth, points: [[-200, -400], [-200, 400]] }];
  const plan = (halfWidth: number, wallGap: number, roadClass?: RoadLine['roadClass']) => {
    const occupied = (x: number, z: number) => Math.abs(x + 200) > halfWidth + wallGap && Math.abs(x + 200) < 20 && Math.abs(z) < 390;
    const line = street(halfWidth, roadClass);
    return { occupied, ...new RoadsidePlanner(line, new RoadIndex(line), ground, builtUp, true, occupied).plan(0) };
  };

  it('stands poles and lamps at the edge of a tight street, and none where there is no room', () => {
    const tight = plan(3.25, 0.35);
    expect(tight.poles.length).toBeGreaterThan(18);
    expect(tight.lamps.length).toBeGreaterThan(15);
    for (const { at } of [...tight.poles, ...tight.lamps, ...tight.small]) expect(tight.occupied(at[0], at[2])).toBe(false);
    expect(plan(3.25, 0).poles.filter((pole) => Math.abs(pole.at[2]) < 389)).toHaveLength(0);
  });

  it('ties service cables to the wall of a house, and to nothing where no house is near', () => {
    const cables = plan(3.25, 3).spans.filter((span) => Array.isArray(span.to)).map((span) => span.to as number[]);
    expect(cables.length).toBeGreaterThan(3);
    for (const [x] of cables) expect(Math.abs(Math.abs(x + 200) - 6.25)).toBeLessThan(0.3);
    expect(plan(3.25, 30).spans.filter((span) => Array.isArray(span.to))).toHaveLength(0);
  });

  it('lets traffic go one way where two vehicles cannot pass, and keeps alleys free of cars', () => {
    const narrow = plan(2.2, 3).vehicles.filter((vehicle) => !vehicle.parked);
    expect(narrow.length).toBeGreaterThan(3);
    expect(new Set(narrow.map((vehicle) => Math.sign(vehicle.matrix[10]))).size).toBe(1);
    const alley = plan(1.2, 3, 'local').vehicles;
    expect(alley.length).toBeGreaterThan(0);
    expect(new Set(alley.map((vehicle) => vehicle.kind))).toEqual(new Set(['motorbike']));
  });

  it('drives nothing through a building', () => {
    const line = street(3.25);
    const inHouse = (x: number, z: number) => Math.abs(x + 200) < 4 && Math.abs(z) < 60;
    const found = new RoadsidePlanner(line, new RoadIndex(line), ground, builtUp, true, inHouse).plan(0).vehicles;
    expect(found.length).toBeGreaterThan(5);
    expect(found.flatMap(corners).some(([x, z]) => inHouse(x, z))).toBe(false);
  });
});

describe('vehicles', () => {
  it('keep right and point the way they are going', () => {
    expect(vehicles.length).toBeGreaterThan(60);
    plans.forEach((plan, id) => {
      const [[ax, az], [bx, bz]] = lines[id].points;
      const length = Math.hypot(bx - ax, bz - az);
      const [dx, dz] = [(bx - ax) / length, (bz - az) / length];
      for (const vehicle of plan.vehicles) {
        const [hx, hz] = heading(vehicle);
        const along = hx * dx + hz * dz;
        expect(Math.abs(along)).toBeGreaterThan(0.99);
        // Positive across is left of the road's own direction.
        const across = (vehicle.at[0] - ax) * dz - (vehicle.at[2] - az) * dx;
        expect(across * along).toBeLessThan(0);
        expect(Math.max(...corners(vehicle).map(([x, z]) => Math.abs((x - ax) * dz - (z - az) * dx)))).toBeLessThan(lines[id].halfWidth);
      }
    });
  });

  it('never touch each other or stand in a junction', () => {
    for (let i = 0; i < vehicles.length; i++) for (let j = 0; j < i; j++) expect(overlap(vehicles[i], vehicles[j])).toBe(false);
    plans.forEach((plan, id) => {
      for (const vehicle of plan.vehicles) for (const [x, z] of corners(vehicle)) {
        expect(index.edgeDistance(x, z, (segment) => segment.line !== id)).toBeGreaterThan(0);
      }
    });
  });

  it('cross the river on the bridge deck and park only on land', () => {
    for (const vehicle of vehicles) {
      expect(vehicle.at[1]).toBeGreaterThan(5);
      if (vehicle.parked) expect(ground.channelAt(vehicle.at[0], vehicle.at[2])).toBe(0);
    }
  });
});

describe('roadside drawing', () => {
  const camera = new THREE.PerspectiveCamera(50, 1.8, 1, 5000);
  const look = (x: number, y: number, z: number) => {
    camera.position.set(x, y, z);
    camera.updateMatrixWorld();
  };
  const instanced = (group: THREE.Group) => group.children.filter((child): child is THREE.InstancedMesh => child instanceof THREE.InstancedMesh);

  it('rests while the viewer is still and reports new shadows when they move', () => {
    const roadside = createRoadside(lines, index, ground, builtUp);
    look(-200, 30, 20);
    expect(roadside.settle(camera)).toBe(true);
    expect(roadside.update(camera)).toBe(false);
    look(-190, 30, 20);
    expect(roadside.update(camera)).toBe(false);
    look(500, 30, 0);
    expect(roadside.settle(camera)).toBe(true);
    expect(roadside.update(camera)).toBe(false);
  });

  it('reaches the same picture in small steps as all at once', () => {
    const [slow, fast] = [0, 1].map(() => createRoadside(lines, index, ground, builtUp));
    look(-200, 30, 20);
    fast.settle(camera);
    for (let i = 0; i < 200; i++) slow.update(camera);
    const counts = (group: THREE.Group) => instanced(group).map((mesh) => mesh.count);
    expect(counts(slow.group)).toEqual(counts(fast.group));
  });

  it('never draws more than the buffers hold', () => {
    const dense = Array.from({ length: 160 }, (_, i) => road(i % 2 ? 'major' : 'minor', [-600, i * 14 - 1100], [600, i * 14 - 1100]));
    const roadside = createRoadside(dense, new RoadIndex(dense), ground, builtUp);
    look(0, 30, 0);
    roadside.settle(camera);
    for (const mesh of instanced(roadside.group)) expect(mesh.count).toBeLessThanOrEqual(mesh.instanceMatrix.count);
    const wires = roadside.group.getObjectByName('roadside-wires') as THREE.Mesh<THREE.InstancedBufferGeometry>;
    expect(wires.geometry.instanceCount).toBe(CAPACITY.wires);
  });

  it('draws nothing from high up, and nothing when switched off', () => {
    const roadside = createRoadside(lines, index, ground, builtUp);
    look(-200, 30, 20);
    roadside.settle(camera);
    look(-200, 1600, 20);
    expect(roadside.update(camera)).toBe(true);
    expect(roadside.group.visible).toBe(false);
    expect(createRoadside(lines, index, ground, builtUp, { enabled: false }).group.children).toHaveLength(0);
    const quiet = createRoadside(lines, index, ground, builtUp, { vehicles: false });
    expect(quiet.group.getObjectByName('roadside-car')).toBeUndefined();
  });

  it('keeps power lines out of the clearings', () => {
    const clearing = { x: 0, z: 0, radius: 60 };
    const count = (clearings: Array<typeof clearing>) => new RoadsidePlanner(lines, index, ground, builtUp, true, undefined, clearings);
    const [all, open] = [count([]), count([clearing])].map((planner) => lines.flatMap((_, id) => planner.plan(id).poles));
    expect(open!.length).toBeLessThan(all!.length);
    expect(open!.every(({ at }) => Math.hypot(at[0], at[2]) >= 60)).toBe(true);
    expect(entersClearing([clearing], [-100, 0, 10], [100, 0, 10])).toBe(true);
    expect(entersClearing([clearing], [-100, 0, 70], [100, 0, 70])).toBe(false);
  });

  it('keeps every model light', () => {
    for (const kind of ['pole', 'transformer', 'lamp', 'stopSign', 'crossingSign', 'bollard'] satisfies FurnitureKind[]) {
      const [near, far] = (['near', 'far'] as const).map((detail) => buildFurnitureGeometry(kind, detail).index!.count / 3);
      expect(near).toBeLessThanOrEqual(260);
      expect(far).toBeLessThanOrEqual(near);
    }
  });
});
