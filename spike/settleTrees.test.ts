import { describe, expect, it } from 'vitest';
import { createGround, parseCityHeader } from '../src/geo/ground';
import { LANDCOVER } from './groundCover';
import { FIRST_PATCH, PLANT } from './plants/models';
import { Obstacles } from './plants/obstacles';
import { ROADSIDE_M, Site } from './plants/site';
import { RoadIndex } from './roadNetwork';
import { settleTrees, type Planting } from './settleTrees';

const SIZE = 20;
const HALF = (SIZE * 30) / 2;
const grid = { crs: 'EPSG:32651', cellSize: 30, width: SIZE, height: SIZE, west: 0, north: HALF * 2, originE: HALF, originN: HALF };
const none = { gardens: false, fillWithinM: 0 };
const flat = createGround(grid, new Float32Array(SIZE * SIZE).fill(40));
const covered = (cover: number) => new Uint8Array(SIZE * SIZE).fill(cover);
const scatter = (...points: Array<[number, number]>) => {
  const instances = new Float32Array(points.flatMap(([x, z]) => [x, 99, z, 1, 0, 0]));
  return [[{ tx: 0, tz: 0, start: 0, count: points.length, minX: -HALF, minZ: -HALF, maxX: HALF, maxZ: HALF }], instances] as const;
};
const spots = ({ place, look }: Planting) => Array.from({ length: place.length / 4 }, (_, i) => ({ x: place[i * 4]!, y: place[i * 4 + 1]!, z: place[i * 4 + 2]!, kind: look[i * 4 + 1]! }));

describe('settleTrees', () => {
  it('stands plants on the drawn ground and keeps rivers clear', async () => {
    const size = 9;
    const header = parseCityHeader({ size, cellSize: 7.5, west: HALF - 30, north: HALF + 30, row0: 1, col0: 1, cells: 2, heightScale: 1, heightOffset: 0, bedMask: 200, waterVertices: 0 });
    const channel = new Uint8Array(size * size);
    for (let row = 0; row < size; row++) channel.fill(255, row * size + 3, row * size + 6);
    const ground = createGround(grid, new Float32Array(SIZE * SIZE).fill(4), { header, heights: new Float32Array(size * size).fill(6), channel });
    const planting = await settleTrees(...scatter([0, 0], [-28, 5], [100, 100]), new Site(ground, covered(LANDCOVER.shrub)), none);
    expect(spots(planting).map(({ x, y }) => [x, y]).sort((a, b) => a[0]! - b[0]!)).toEqual([[-28, 6], [100, 4]]);
  });

  it('keeps roads and houses clear, also with the trees around each forest point', async () => {
    const roads = new RoadIndex([{ roadClass: 'local', halfWidth: 2, points: [[25, -200], [25, 200]] }]);
    const obstacles = new Obstacles(-HALF, -HALF, HALF * 2, HALF * 2);
    const house = [-40, -10, -25, -10, -25, 10, -40, 10];
    obstacles.cover(house);
    const site = new Site(flat, covered(LANDCOVER.tree), undefined, roads, obstacles);
    const planting = await settleTrees(...scatter([26, 0], [-32, 0], [34, 40], [-22, 3], [-18, 0], [100, 100]), site, none);
    const found = spots(planting);
    expect(found.length).toBeGreaterThan(6);
    for (const { x, z, kind } of found) {
      expect(roads.edgeDistance(x, z)).toBeGreaterThanOrEqual(ROADSIDE_M);
      expect(x > -40 && x < -25 && z > -10 && z < 10).toBe(false);
      // Whole patches only where there is room for all their trees.
      if (kind >= FIRST_PATCH) expect(x).toBe(100);
    }
  });

  it('fills clearings in mapped forest, and only there', async () => {
    const cover = covered(LANDCOVER.tree);
    for (let row = 0; row < SIZE; row++) cover.fill(LANDCOVER.water, row * SIZE, row * SIZE + SIZE / 2);
    const planting = await settleTrees(...scatter([200, 200]), new Site(flat, cover), { gardens: false, fillWithinM: 5000 });
    expect(planting.tiles.reduce((sum, { count }) => sum + count, 0)).toBeGreaterThan(300);
    expect(spots(planting).every(({ x }) => x > -4)).toBe(true);
  });

  it('plants by habitat, the same on every visit, with an even spread of ranks', async () => {
    const points = Array.from({ length: 300 }, (_, i): [number, number] => [-280 + (i % 20) * 28, -200 + Math.floor(i / 20) * 26]);
    const run = (cover: number, height = 40) => settleTrees(...scatter(...points), new Site(createGround(grid, new Float32Array(SIZE * SIZE).fill(height)), covered(cover)), none);
    const mangroves = spots(await run(LANDCOVER.mangrove, 1));
    expect(mangroves.every(({ kind }) => kind === PLANT.mangrovePatch)).toBe(true);
    const mountain = spots(await run(LANDCOVER.tree, 300)).map(({ kind }) => kind);
    expect(mountain).not.toContain(PLANT.coconut);
    expect(mountain).toContain(PLANT.forestPatchTall);
    const farm = await run(LANDCOVER.crop);
    expect(spots(farm).map(({ kind }) => kind)).toContain(PLANT.banana);
    expect(await run(LANDCOVER.crop)).toEqual(farm);
    for (const { start, count } of farm.tiles) {
      const ranks = Array.from({ length: count }, (_, i) => farm.look[(start + i) * 4 + 2]!);
      expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    }
  });
});
