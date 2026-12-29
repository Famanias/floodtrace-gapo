import { LANDCOVER } from './groundCover';
import { choosePlant, SCATTERED } from './plants/choose';
import { COMPANIONS, FIRST_PATCH, PATCH_CENTER, PLANT, type PlantKind } from './plants/models';
import { placeRandom } from './plants/random';
import type { Site } from './plants/site';
import type { VegetationTile } from './vegetation';

const STRIDE = 6;
/** A patch of forest needs this much room to a road. Closer to one, its trees are placed one by one. */
const PATCH_ROOM_M = 9;
const TILE_M = 1000;
/** Clearings in mapped forest are looked for at this spacing, and filled when no patch is this near. */
const FILL_STEP_M = 14;
const FILL_ROOM_M = 13;
/** Give the browser a chance to draw after this long. */
const WORK_SLICE_MS = 24;

/** Everything that grows, sorted by tile. */
export interface Planting {
  tiles: VegetationTile[];
  /** Per plant: x, y, z and size. */
  place: Float32Array;
  /** Per plant: turn, kind, rank in its tile (0 is drawn from furthest away), and dryness (0 valley, 255 ridge). */
  look: Uint8Array;
}

/** A growing list of plants. */
export class PlantList {
  place = new Float32Array(1024);
  look = new Uint8Array(1024);
  count = 0;

  add(x: number, y: number, z: number, size: number, turn: number, kind: PlantKind, dry = 128): void {
    if ((this.count + 1) * 4 > this.place.length) {
      const place = new Float32Array(this.place.length * 2);
      place.set(this.place);
      this.place = place;
      const look = new Uint8Array(this.look.length * 2);
      look.set(this.look);
      this.look = look;
    }
    const at = this.count++ * 4;
    this.place[at] = x;
    this.place[at + 1] = y;
    this.place[at + 2] = z;
    this.place[at + 3] = size;
    this.look[at] = Math.floor((turn - Math.floor(turn)) * 256);
    this.look[at + 1] = kind;
    this.look[at + 3] = dry;
  }
}

/** The trees of a forest patch one by one, without those that would stand in a river, a road or a house. */
export function addPatchTrees(list: PlantList, site: Site, x: number, y: number, z: number, size: number, turn: number, kind: PlantKind, dry = 128): void {
  list.add(x, y, z, size, turn, PATCH_CENTER[kind]!, dry);
  for (const { distance, angle, kind: other, scale } of COMPANIONS[kind]!) {
    const world = angle - turn * Math.PI * 2;
    const px = x + Math.cos(world) * distance * size;
    const pz = z + Math.sin(world) * distance * size;
    if (!site.free(px, pz)) continue;
    const height = site.ground.sample(px, pz);
    if (height < 0.4 && other !== PLANT.mangrove) continue;
    list.add(px, height, pz, size * scale, turn + (angle * 2.3) / (Math.PI * 2), other, dry);
  }
}

function patchFits(site: Site, x: number, z: number, size: number, turn: number, kind: PlantKind): boolean {
  if (site.roadside(x, z) < PATCH_ROOM_M) return false;
  for (const { distance, angle } of COMPANIONS[kind]!) {
    const world = angle - turn * Math.PI * 2;
    const px = x + Math.cos(world) * distance * size;
    const pz = z + Math.sin(world) * distance * size;
    if (site.inBuilding(px, pz) || site.ground.channelAt(px, pz) > 0) return false;
  }
  return true;
}

/** Chances per 30 m land cover cell for a further plant, tried this many times. */
function extraPlants(site: Site, cover: number, x: number, z: number): number {
  switch (cover) {
    case LANDCOVER.built: return site.nearRiver(x, z, 20) ? 7 : 6;
    case LANDCOVER.crop: return 1.4;
    case LANDCOVER.grass: return 1.1;
    case LANDCOVER.bare: return site.nearSea(x, z) ? 2 : 0.25;
    case LANDCOVER.mangrove: return 1.5;
    default: return 0;
  }
}

/**
 * Turn the scattered points from the land cover data into the plants of the city: choose what grows at each point, stand
 * it on the drawn ground, keep rivers, roads and houses clear, and add the garden and street trees that the coarse data
 * leaves out.
 */
export async function settleTrees(tiles: readonly VegetationTile[], instances: Float32Array, site: Site, extras = { gardens: true, fillWithinM: 7000 }): Promise<Planting> {
  let sliceStart = performance.now();
  const rest = async () => {
    if (performance.now() - sliceStart < WORK_SLICE_MS) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    sliceStart = performance.now();
  };
  const lists = new Map<string, PlantList>();
  const listAt = (x: number, z: number) => {
    const key = `${Math.floor(x / TILE_M)}_${Math.floor(z / TILE_M)}`;
    let list = lists.get(key);
    if (!list) lists.set(key, (list = new PlantList()));
    return list;
  };
  const plant = (x: number, z: number, size: number, turn: number, scattered: number) => {
    if (!site.free(x, z)) return;
    const y = site.ground.sample(x, z);
    const kind = choosePlant(site, x, z, scattered, placeRandom(x, z, 1));
    if (y < 0.4 && kind !== PLANT.mangrovePatch) return;
    const list = listAt(x, z);
    const dry = site.dryness(x, z);
    if (kind >= FIRST_PATCH && !patchFits(site, x, z, size, turn, kind)) addPatchTrees(list, site, x, y, z, size, turn, kind, dry);
    else list.add(x, y, z, size, turn, kind, dry);
  };

  /** Close the gaps that the scatter leaves in mapped forest, so that the canopy is whole. */
  const fillClearings = async () => {
    const { grid } = site.ground;
    const columns = Math.ceil((grid.width * grid.cellSize) / FILL_STEP_M);
    const rows = Math.ceil((grid.height * grid.cellSize) / FILL_STEP_M);
    const west = grid.west - grid.originE;
    const north = grid.originN - grid.north;
    const taken = new Uint8Array(columns * rows);
    const take = (x: number, z: number) => {
      const col = Math.round((x - west) / FILL_STEP_M);
      const row = Math.round((z - north) / FILL_STEP_M);
      for (let r = Math.max(0, row - 1); r <= Math.min(rows - 1, row + 1); r++) {
        for (let c = Math.max(0, col - 1); c <= Math.min(columns - 1, col + 1); c++) {
          if (Math.hypot(west + c * FILL_STEP_M - x, north + r * FILL_STEP_M - z) < FILL_ROOM_M) taken[r * columns + c] = 1;
        }
      }
    };
    for (const list of lists.values()) for (let i = 0; i < list.count; i++) if (list.look[i * 4 + 1]! >= FIRST_PATCH) take(list.place[i * 4]!, list.place[i * 4 + 2]!);
    for (let row = 0; row < rows; row++) {
      await rest();
      for (let col = 0; col < columns; col++) {
        if (taken[row * columns + col]) continue;
        const x0 = west + col * FILL_STEP_M;
        const z0 = north + row * FILL_STEP_M;
        if (Math.hypot(x0, z0) > extras.fillWithinM || site.cover(x0, z0) !== LANDCOVER.tree || placeRandom(x0, z0, 7) > 0.88) continue;
        const x = x0 + (placeRandom(x0, z0, 8) - 0.5) * 6;
        const z = z0 + (placeRandom(x0, z0, 9) - 0.5) * 6;
        take(x, z);
        plant(x, z, 0.75 + placeRandom(x0, z0, 10) * 0.45, placeRandom(x0, z0, 11), SCATTERED.broadleaf);
      }
    }
  };

  for (const tile of tiles) {
    await rest();
    for (let i = tile.start * STRIDE; i < (tile.start + tile.count) * STRIDE; i += STRIDE) {
      plant(instances[i]!, instances[i + 2]!, instances[i + 3]!, instances[i + 4]! / (Math.PI * 2), instances[i + 5]!);
    }
  }

  if (extras.fillWithinM > 0) await fillClearings();
  if (extras.gardens) {
    const { grid } = site.ground;
    for (let row = 0; row < grid.height; row++) {
      await rest();
      for (let col = 0; col < grid.width; col++) {
        const west = grid.west + col * grid.cellSize - grid.originE;
        const north = grid.originN - grid.north + row * grid.cellSize;
        const cover = site.cover(west + 1, north + 1);
        if (cover === LANDCOVER.tree || cover === LANDCOVER.water) continue;
        const wanted = extraPlants(site, cover, west + 15, north + 15);
        for (let k = 0; k < wanted; k++) {
          if (placeRandom(west, north, 40 + k) > wanted - k) continue;
          const x = west + placeRandom(west, north, 50 + k) * grid.cellSize;
          const z = north + placeRandom(west, north, 60 + k) * grid.cellSize;
          // Most garden trees stand close to houses, and few on the wide concrete yards of the Freeport.
          if (cover === LANDCOVER.built && placeRandom(x, z, 4) > 0.22 && site.open(x, z, 7)) continue;
          plant(x, z, 0.75 + placeRandom(x, z, 2) * 0.5, placeRandom(x, z, 3), SCATTERED.broadleaf);
        }
      }
    }
  }

  let total = 0;
  for (const list of lists.values()) total += list.count;
  const place = new Float32Array(total * 4);
  const look = new Uint8Array(total * 4);
  const settled: VegetationTile[] = [];
  let start = 0;
  for (const [key, list] of lists) {
    if (list.count === 0) continue;
    await rest();
    const [tx, tz] = key.split('_').map(Number) as [number, number];
    const bounds = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
    // Shuffle, so that drawing only the first part of a tile thins it out evenly.
    const order = Uint32Array.from({ length: list.count }, (_, i) => i);
    for (let i = list.count - 1; i > 0; i--) {
      const j = Math.floor(placeRandom(tx * 1000 + i, tz * 1000, 5) * (i + 1));
      const held = order[i]!;
      order[i] = order[j]!;
      order[j] = held;
    }
    for (let i = 0; i < list.count; i++) {
      const from = order[i]! * 4;
      const to = (start + i) * 4;
      for (let k = 0; k < 4; k++) place[to + k] = list.place[from + k]!;
      look[to] = list.look[from]!;
      look[to + 1] = list.look[from + 1]!;
      look[to + 3] = list.look[from + 3]!;
      look[to + 2] = Math.floor((i / list.count) * 256);
      bounds.minX = Math.min(bounds.minX, place[to]!);
      bounds.maxX = Math.max(bounds.maxX, place[to]!);
      bounds.minZ = Math.min(bounds.minZ, place[to + 2]!);
      bounds.maxZ = Math.max(bounds.maxZ, place[to + 2]!);
    }
    settled.push({ tx, tz, start, count: list.count, ...bounds });
    start += list.count;
  }
  return { tiles: settled, place, look };
}
