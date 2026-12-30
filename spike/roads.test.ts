import type * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { CityGround } from '../src/geo/ground';
import { createGround, parseCityHeader } from '../src/geo/ground';
import { SURFACE } from './roadMaterial';
import { findRoadHeights } from './roadDecks';
import type { RoadLine } from './roadNetwork';
import { endAtQuays, HALF_WIDTH, nearQuay, RoadIndex, roadStations, stationAt, toRoadLines } from './roadNetwork';
import { buildRoadGeometries, validateRoadGeoJson } from './roads';

describe('roads that run onto a quay', () => {
  const quay = [[10, 20, 0, 10]] as const;
  const road = (...points: Array<[number, number]>): RoadLine => ({ roadClass: 'local', halfWidth: 2, points });

  it('ends them at its edge, whichever way they run', () => {
    expect(endAtQuays([road([0, 5], [5, 5], [15, 5])], quay)[0].points).toEqual([[0, 5], [5, 5], [10, 5]]);
    expect(endAtQuays([road([15, 5], [15, 20])], quay)[0].points).toEqual([[15, 20], [15, 10]]);
    expect(endAtQuays([road([15, 5], [15, 20], [30, 20], [18, 8])], quay)).toHaveLength(2);
  });

  it('keeps vehicles off the way to the marina port', () => {
    expect(nearQuay(-1626, 1941)).toBe(true);
    expect(nearQuay(-1626, 1900)).toBe(false);
  });

  it('leaves out roads that lie on it and keeps the others as they are', () => {
    const far = road([0, 0], [0, 30]);
    expect(endAtQuays([road([12, 5], [18, 5]), far], quay)).toEqual([far]);
  });
});

describe('road asset validation', () => {
  it('accepts a LineString with finite coordinates', () => {
    expect(validateRoadGeoJson({ features: [{ geometry: { type: 'LineString', coordinates: [[120.2, 14.8], [120.3, 14.9]] } }] })).toHaveLength(1);
  });
  it('rejects empty, truncated, or malformed road data', () => {
    expect(() => validateRoadGeoJson({ features: [] })).toThrow('empty');
    expect(() => validateRoadGeoJson({ features: [{ geometry: { type: 'LineString', coordinates: [[120.2, 14.8]] } }] })).toThrow('invalid');
    expect(() => validateRoadGeoJson({})).toThrow('malformed');
  });
  it('drops repeated points and treats unknown classes as local streets', () => {
    const [line] = toRoadLines([{ geometry: { type: 'LineString', coordinates: [[120.28, 14.83], [120.28, 14.83], [120.281, 14.83]] } }]);
    expect(line.points).toHaveLength(2);
    expect(line.roadClass).toBe('local');
  });
  it('takes the width from the data, and the usual one where it is missing or broken', () => {
    const coordinates = [[120.28, 14.83], [120.28, 14.83], [120.281, 14.83], [120.282, 14.83]];
    const read = (properties: object) => toRoadLines([{ geometry: { type: 'LineString', coordinates }, properties: { road_class: 'minor', ...properties } }])[0];
    expect(read({}).halfWidth).toBe(HALF_WIDTH.minor);
    expect(read({ width: 5 })).toMatchObject({ halfWidth: 2.5 });
    // The repeated point goes, and so does its width.
    expect(read({ width: 6, widths: [6, 6, 4, 5] })).toMatchObject({ halfWidth: 3, halfWidths: [3, 2, 2.5] });
    expect(read({ width: 6, widths: [6, 4] }).halfWidths).toBeUndefined();
    // Bridges count the points that are left.
    expect(read({ bridges: [[1, 3], [0, 1]] }).bridges).toEqual([[0, 2]]);
    expect(read({ width: 'wide' }).halfWidth).toBe(HALF_WIDTH.minor);
  });
});

const grid = { crs: 'EPSG:32651', cellSize: 30, width: 14, height: 14, west: 0, north: 420, originE: 210, originN: 210 };
const road = (roadClass: RoadLine['roadClass'], ...points: Array<[number, number]>): RoadLine => ({ roadClass, halfWidth: HALF_WIDTH[roadClass], points });

/** Flat land at 5 m with a river running north to south along x = 15, 30 m wide, with its bed at 0 m. */
function riverGround() {
  const size = 65;
  const header = parseCityHeader({ size, cellSize: 3.75, west: 105, north: 315, row0: 3, col0: 3, cells: 8, heightScale: 1, heightOffset: 0, bedMask: 200, waterVertices: 0 });
  const city: CityGround = { header, heights: new Float32Array(size * size).fill(5), channel: new Uint8Array(size * size) };
  for (let i = 0; i < size * size; i++) {
    if (Math.abs((i % size) - 32) > 4) continue;
    city.heights[i] = 0;
    city.channel[i] = 255;
  }
  return createGround(grid, new Float32Array(14 * 14).fill(5), city);
}
const hillGround = createGround(grid, Float32Array.from({ length: 14 * 14 }, (_, i) => Math.sin(i * 1.3) * 8 + 20));

function faces(geometry: THREE.BufferGeometry) {
  const p = geometry.getAttribute('position');
  const n = geometry.getAttribute('normal');
  const kind = geometry.getAttribute('aRoad');
  const index = geometry.index!.array;
  const out: Array<{ kind: number; ny: number; agrees: boolean }> = [];
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i], index[i + 1], index[i + 2]];
    const u = [p.getX(b) - p.getX(a), p.getY(b) - p.getY(a), p.getZ(b) - p.getZ(a)];
    const v = [p.getX(c) - p.getX(a), p.getY(c) - p.getY(a), p.getZ(c) - p.getZ(a)];
    const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    if (Math.hypot(...f) < 1e-6) continue;
    out.push({ kind: kind.getW(a), ny: f[1], agrees: f[0] * n.getX(a) + f[1] * n.getY(a) + f[2] * n.getZ(a) > -0.02 * Math.hypot(...f) });
  }
  return out;
}

describe('road mesh', () => {
  const lines = [
    road('major', [-150, 3], [-20, 8], [40, -30], [150, 20]),
    road('local', [20, -120], [20, 120], [-60, 130]),
    road('minor', [-100, -90], [20, -90], [100, -90]),
    road('minor', [20, -90], [25, -170]),
  ];

  it('faces upwards, so roads are not hidden from above', () => {
    for (const ground of [riverGround(), hillGround]) {
      const all = buildRoadGeometries(lines, new RoadIndex(lines), ground, new Uint8Array(14 * 14).fill(50)).flatMap(faces);
      const surfaces = all.filter((f) => f.kind <= SURFACE.local);
      expect(surfaces.length).toBeGreaterThan(50);
      expect(surfaces.every((f) => f.ny > 0)).toBe(true);
      // Kerbs, walls and piers must also show the side their normal points to.
      expect(all.every((f) => f.agrees)).toBe(true);
      const pavements = all.filter((f) => f.kind === SURFACE.sidewalk);
      expect(pavements.length).toBeGreaterThan(0);
      expect(pavements.every((f) => f.ny > -1e-3)).toBe(true);
    }
  });

  it('can leave out kerbs and roads outside the city for weaker devices', () => {
    const all = [...lines, road('major', [-200, -200], [-200, 200])];
    const light = buildRoadGeometries(all, new RoadIndex(all), riverGround(), new Uint8Array(14 * 14).fill(50), { details: false, cityOnly: true });
    expect(light.flatMap(faces).some((f) => f.kind === SURFACE.sidewalk)).toBe(false);
    expect(Math.min(...light.flatMap((g) => Array.from({ length: g.getAttribute('position').count }, (_, i) => g.getAttribute('position').getX(i))))).toBeGreaterThan(-160);
  });

  it('never dips below the ground', () => {
    for (const p of roadStations(lines[0], hillGround)) expect(p.center).toBeGreaterThanOrEqual(hillGround.sample(p.x, p.z) - 1e-6);
  });

  /** The cross-sections of a small network. */
  const stationsOf = (net: RoadLine[], ground = riverGround()) => net.map((line, id) => roadStations(line, ground, findRoadHeights(net, ground)[id]));

  it('crosses rivers on a level deck and stays on the ground elsewhere', () => {
    const [stations] = stationsOf([road('minor', [-100, -90], [100, -90])]);
    const deck = stations.filter((p) => p.bridge);
    expect(deck.length).toBeGreaterThanOrEqual(2);
    expect(deck.every((p) => Math.abs(p.center - 5) < 0.01)).toBe(true);
    expect(deck.every((p) => Math.abs(p.x - 15) < 30)).toBe(true);
    expect(stations[0].bridge).toBe(false);
  });

  it('keeps a bridge level when it is mapped as its own line that ends over the water', () => {
    const [stations] = stationsOf([road('minor', [7, 0], [23, 0])]);
    expect(stations.every((p) => p.bridge && Math.abs(p.center - 5) < 0.01)).toBe(true);
  });

  describe('where lines join', () => {
    /** The river again, with the land east of it 3 m lower. */
    const uneven = riverGround();
    const { heights, header } = uneven.city!;
    for (let i = 0; i < heights.length; i++) if (heights[i] === 5 && i % header.size > 32) heights[i] = 2;
    // West bank, a joint in mid-river, a joint on the east bank, and a side street there.
    const net = [road('minor', [-60, 0], [10, 0]), road('minor', [10, 0], [33, 0]), road('local', [33, 0], [100, 0]), road('local', [33, 0], [33, 80])];
    const [west, middle, east, side] = stationsOf(net, uneven);

    it('gives them one height, in mid-river and on land', () => {
      expect(west[west.length - 1].center).toBeCloseTo(middle[0].center);
      expect(east[0].center).toBeCloseTo(middle[middle.length - 1].center);
      expect(side[0].center).toBeCloseTo(middle[middle.length - 1].center);
      const hill = [road('local', [-90, 10], [5, 20]), road('major', [5, 20], [60, 90]), road('minor', [5, 20], [-30, -80])];
      const ends = stationsOf(hill, hillGround).map((stations, id) => stations[id === 0 ? stations.length - 1 : 0].center);
      expect(Math.max(...ends) - Math.min(...ends)).toBeLessThan(1e-6);
    });

    it('leads up to the deck on a gentle ramp instead of dropping to the lower bank', () => {
      for (const stations of [west, middle, east, side]) {
        stations.slice(1).forEach((p, i) => expect(Math.abs(p.center - stations[i].center) / (p.s - stations[i].s)).toBeLessThan(0.12));
      }
      expect(east[0].center).toBeGreaterThan(2.5);
      expect(east[east.length - 1].center).toBeCloseTo(2);
      expect(east.some((p) => !p.bridge && p.center > 2.1)).toBe(true);
    });
  });

  it('leaves the parapet open where a side road joins a bridge', () => {
    const net = [road('minor', [-60, 0], [15, 0], [90, 0]), road('minor', [15, 0], [15, 60])];
    const rails = buildRoadGeometries(net, new RoadIndex(net), riverGround()).flatMap((g) => {
      const [p, kind] = [g.getAttribute('position'), g.getAttribute('aRoad')];
      return Array.from({ length: p.count }, (_, i) => i).filter((i) => kind.getW(i) === SURFACE.structure && p.getY(i) > 5.5).map((i) => [p.getX(i), p.getZ(i)]);
    });
    const { minor } = HALF_WIDTH;
    expect(rails.some(([, z]) => z < -minor + 0.01)).toBe(true);
    // Nothing stands in the mouth of the side road or across its carriageway.
    expect(rails.filter(([x, z]) => Math.abs(x - 15) < minor - 0.3 && z > 0)).toEqual([]);
    // The rail goes on round the corners.
    expect(rails.some(([x, z]) => Math.abs(x - 15) > minor + 0.5 && Math.abs(x - 15) < minor + 4 && z > minor + 0.5)).toBe(true);
  });

  it('joins the edges of two lines that meet at an angle on a bridge', () => {
    const [a, b] = stationsOf([road('minor', [-60, 0], [15, 0]), road('minor', [90, 30], [15, 0])]);
    const [p, q] = [a[a.length - 1], b[b.length - 1]];
    // The second line runs the other way, so its left is the first one's right.
    expect([p.x + p.nx * p.w, p.z + p.nz * p.w]).toEqual([expect.closeTo(q.x - q.nx * q.w), expect.closeTo(q.z - q.nz * q.w)]);
  });

  it('keeps a side street level while it still lies on the main road, and slopes it after that', () => {
    const uneven = riverGround();
    const { heights, header } = uneven.city!;
    for (let i = 0; i < heights.length; i++) if (heights[i] === 5 && i % header.size > 32) heights[i] = 1;
    // The main road follows the lower bank, where a street comes in over the river.
    const [main, side] = stationsOf([road('major', [36, -80], [36, 0], [36, 80]), road('minor', [36, 0], [-60, 0])], uneven);
    const joint = main.find((p) => Math.abs(p.z) < 0.01)!;
    const { major } = HALF_WIDTH;
    for (const s of [0, major / 2, major * 0.75]) expect(Math.abs(stationAt(side, s).center - joint.center)).toBeLessThan(0.05);
    expect([joint.left, joint.right].every((y) => y >= joint.center)).toBe(true);
    expect(stationAt(side, 20).center).toBeGreaterThan(joint.center + 0.4);
  });

  it('draws a mapped bridge as a deck even where the ground is not cut away', () => {
    const flat = createGround(grid, new Float32Array(14 * 14).fill(5));
    const [bridge] = stationsOf([{ ...road('minor', [-60, 0], [-20, 0], [20, 0], [60, 0]), bridges: [[1, 2]] }], flat);
    expect(bridge.filter((p) => p.bridge).every((p) => Math.abs(p.x) <= 20 && p.center === 5)).toBe(true);
    expect(bridge.filter((p) => p.bridge).length).toBeGreaterThanOrEqual(2);
  });

  it('measures the gap to crossing roads but not to a road that carries straight on', () => {
    const index = new RoadIndex([road('local', [0, 0], [100, 0]), road('local', [100, 0], [200, 0]), road('minor', [50, -50], [50, 50])]);
    expect(index.crossingDistance(100, 0, 0, 1, 0)).toBe(Infinity);
    expect(index.crossingDistance(58, 0, 0, 1, 0)).toBeCloseTo(8 - HALF_WIDTH.minor);
    expect(index.edgeDistance(150, 1)).toBeCloseTo(1 - HALF_WIDTH.local);
  });

  it('narrows along a road without a break, and measures from the real edge', () => {
    const street: RoadLine = { roadClass: 'minor', halfWidth: 3, points: [[-100, 0], [0, 0], [100, 0]], halfWidths: [3, 1.5, 3] };
    const flat = createGround(grid, new Float32Array(14 * 14).fill(5));
    const stations = roadStations(street, flat);
    expect(Math.min(...stations.map((p) => p.w))).toBeCloseTo(1.5, 1);
    for (const p of stations) expect(p.w).toBeCloseTo(1.5 + Math.abs(p.x) * 0.015, 1);
    const index = new RoadIndex([street]);
    expect(index.edgeDistance(0, 4)).toBeCloseTo(2.5);
    expect(index.edgeDistance(-50, 4)).toBeCloseTo(4 - 2.25);
  });

  describe('beside buildings', () => {
    const flat = createGround(grid, new Float32Array(14 * 14).fill(5));
    const landcover = new Uint8Array(14 * 14).fill(50);
    const street = [road('minor', [-100, 0], [100, 0])];
    /** How deep the pavement on one side is at a place along the road, 0 where there is none. */
    const depthAt = (x: number, occupied?: (x: number, z: number) => boolean) => Math.max(0, ...buildRoadGeometries(street, new RoadIndex(street), flat, landcover, { occupied }).flatMap((g) => {
      const [p, kind, index] = [g.getAttribute('position'), g.getAttribute('aRoad'), g.index!.array];
      return Array.from({ length: index.length / 3 }, (_, i) => [index[3 * i], index[3 * i + 1], index[3 * i + 2]])
        .filter((t) => kind.getW(t[0]) === SURFACE.sidewalk && Math.min(...t.map((v) => p.getX(v))) <= x && Math.max(...t.map((v) => p.getX(v))) >= x)
        .map((t) => Math.max(...t.map((v) => p.getZ(v))) - HALF_WIDTH.minor);
    }));
    const wall = (from: number) => (x: number, z: number) => Math.abs(x) < 10 && z > HALF_WIDTH.minor + from;

    it('narrows the pavement to the room there is', () => {
      expect(depthAt(0)).toBeCloseTo(1.5);
      expect(depthAt(0, wall(1))).toBeCloseTo(0.75);
      expect(depthAt(50, wall(1))).toBeCloseTo(1.5);
    });

    it('leaves the pavement out where a wall stands at the kerb', () => {
      expect(depthAt(0, wall(0.3))).toBe(0);
      expect(depthAt(50, wall(0.3))).toBeCloseTo(1.5);
    });
  });
});
