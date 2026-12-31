import * as THREE from 'three';
import { fetchData } from '../data/fetchData';
import { FIRST_PATCH, GROUND_PLANT, writeGroundPlant, writePlant, type Detail, type PlantKind } from './plants/models';
import { takePictures } from './plants/pictures';
import {
  createModelMaterial, createModelShadowMaterial, createPictureMaterial, createPictureShadowMaterial, createPlantUniforms,
} from './plants/shading';
import { groundPlanUniforms } from './ground';
import type { Site } from './plants/site';
import { Turf, type TurfQuality } from './plants/turf';
import { growGroundPlants } from './plants/undergrowth';
import { PlantWind, type Wind } from './plants/wind';
import { addPatchTrees, PlantList, type Planting } from './settleTrees';

export interface VegetationTile {
  tx: number;
  tz: number;
  start: number;
  count: number;
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

/** How far each version of a plant reaches, in metres from the viewer, and how much detail its pictures hold. */
export interface PlantQuality {
  /** Detailed models end here. */
  nearM: number;
  /** Plain models end here, and flat pictures of single trees begin. */
  midM: number;
  /** Single trees end here, and pictures of whole forest patches begin. */
  treesM: number;
  /** Beyond this, fewer and fewer of the far plants are drawn. */
  fullUntilM: number;
  /** Highest number of far plants in view. */
  maxFar: number;
  /** Clearings in mapped forest are filled up to this far from the city centre. */
  fillForestM: number;
  /** Grass and undergrowth reach this far. 0 leaves them out. */
  groundPlantsM: number;
  /** Single blades of grass around the viewer. */
  turf: TurfQuality;
  /** Pixels per side of each far-away picture, and of each picture of leaves. */
  pictureCell: number;
  leafCell: number;
  /** Smooth the edges of leaves with multisampling, for devices that draw with it anyway. */
  smoothEdges: boolean;
}

export interface Vegetation {
  group: THREE.Group;
  /** Follow the viewer. Returns true when shadows have to be drawn again. */
  update: (camera: THREE.Camera, nowMs: number) => boolean;
  /** Number of plants handed to the graphics card. */
  drawn: () => number;
  /** Bend and sway for this wind. The plants take a few seconds to follow. */
  setWind: (wind: Wind) => void;
  /** Lay this share of the trees down, along x and z. */
  setFallen: (share: number, along: { x: number; z: number }) => void;
  /** Direction to the light that casts the shadows. */
  setSun: (x: number, y: number, z: number) => void;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Validate the JSON index and binary record count before building GPU meshes. */
export function validateVegetationAssets(
  rawTiles: unknown,
  instances: Float32Array,
): { tiles: VegetationTile[]; instances: Float32Array } {
  if (!Array.isArray(rawTiles) || rawTiles.length === 0) throw new Error('vegetation index is empty or malformed');
  const tiles = rawTiles.map((raw, index) => {
    if (typeof raw !== 'object' || raw === null) throw new Error(`vegetation tile ${index} is malformed`);
    const value = raw as Record<string, unknown>;
    const integerKeys = ['tx', 'tz', 'start', 'count'];
    if (
      integerKeys.some(
        (key) =>
          typeof value[key] !== 'number' ||
          !Number.isInteger(value[key]) ||
          ((key === 'start' || key === 'count') && (value[key] as number) < 0),
      )
    ) {
      throw new Error(`vegetation tile ${index} has invalid index fields`);
    }
    const bounds = ['minX', 'minZ', 'maxX', 'maxZ'];
    if (bounds.some((key) => !isFiniteNumber(value[key]))) throw new Error(`vegetation tile ${index} has invalid bounds`);
    if ((value.minX as number) > (value.maxX as number) || (value.minZ as number) > (value.maxZ as number)) {
      throw new Error(`vegetation tile ${index} has inverted bounds`);
    }
    return value as unknown as VegetationTile;
  });
  const ordered = [...tiles].sort((a, b) => a.start - b.start);
  let cursor = 0;
  for (const tile of ordered) {
    if (tile.start !== cursor) throw new Error(`vegetation index has a gap or overlap at record ${tile.start}`);
    cursor += tile.count;
  }
  if (cursor <= 0 || instances.length !== cursor * 6) {
    throw new Error(`vegetation binary length ${instances.length} does not match ${cursor * 6} records`);
  }
  if (!instances.every(Number.isFinite)) throw new Error('vegetation binary contains non-finite values');
  return { tiles, instances };
}

/** Single trees are worked out in squares of this size when the viewer comes near. */
const CELL_M = 250;
/** Grass and undergrowth in smaller ones. */
const GROUND_CELL_M = 24;
/** Fill the lists of nearby models again after the viewer has moved this far. */
const REFRESH_M = 7;
/** Time per frame for working out new squares, so that moving stays smooth. */
const WORK_MS = 5;
/** Tallest crown above and widest reach around a trunk, for culling. */
const PLANT_REACH_M = 45;

const PICTURE_CARD = [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0];

/** Meshes that share one shape and draw it at many places. */
function instanced(shape: THREE.BufferGeometry, place: Float32Array, look: Uint8Array): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = shape.index;
  for (const [name, attribute] of Object.entries(shape.attributes)) geometry.setAttribute(name, attribute);
  geometry.setAttribute('place', new THREE.InstancedBufferAttribute(place, 4));
  geometry.setAttribute('look', new THREE.InstancedBufferAttribute(look, 4, true));
  geometry.instanceCount = place.length / 4;
  return geometry;
}

/** Free the places of one mesh, and keep the shape that other meshes still draw. */
function release(geometry: THREE.InstancedBufferGeometry): void {
  geometry.index = null;
  for (const name of Object.keys(geometry.attributes)) if (name !== 'place' && name !== 'look') geometry.deleteAttribute(name);
  geometry.dispose();
}

/** Nearby plants of one shape, listed again as the viewer moves. */
class Pool {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry>;
  private place = new Float32Array(64 * 4);
  private look = new Uint8Array(64 * 4);
  private count = 0;

  constructor(name: string, private readonly shape: THREE.BufferGeometry, material: THREE.Material, shadow?: THREE.Material) {
    this.mesh = new THREE.Mesh(instanced(shape, this.place, this.look), material);
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = shadow !== undefined;
    this.mesh.receiveShadow = true;
    if (shadow) this.mesh.customDepthMaterial = shadow;
    this.mesh.visible = false;
  }

  get drawn(): number {
    return this.mesh.visible ? this.count : 0;
  }

  begin(): void {
    this.count = 0;
  }

  add(place: Float32Array, look: Uint8Array, from: number): void {
    const at = this.count++ * 4;
    if (at + 4 > this.place.length) {
      const place2 = new Float32Array(this.place.length * 2);
      place2.set(this.place);
      this.place = place2;
      const look2 = new Uint8Array(this.look.length * 2);
      look2.set(this.look);
      this.look = look2;
    }
    for (let k = 0; k < 4; k++) {
      this.place[at + k] = place[from + k]!;
      this.look[at + k] = look[from + k]!;
    }
  }

  finish(): void {
    const { mesh } = this;
    mesh.visible = this.count > 0;
    if (!mesh.visible) return;
    if ((mesh.geometry.getAttribute('place').array as Float32Array) !== this.place) {
      release(mesh.geometry);
      mesh.geometry = instanced(this.shape, this.place, this.look);
    } else {
      mesh.geometry.getAttribute('place').needsUpdate = true;
      mesh.geometry.getAttribute('look').needsUpdate = true;
    }
    mesh.geometry.instanceCount = this.count;
  }
}

/** The single trees of one square, ready to draw. */
interface TreeCell {
  mesh?: THREE.Mesh<THREE.InstancedBufferGeometry>;
  place: Float32Array;
  look: Uint8Array;
  count: number;
}

const cellKey = (cx: number, cz: number) => (cx + 5000) * 10_000 + cz + 5000;

/** Distance from a point to a square on the ground, 0 inside it. */
function squareDistance(x: number, z: number, minX: number, minZ: number, size: number): number {
  return Math.hypot(Math.max(minX - x, 0, x - minX - size), Math.max(minZ - z, 0, z - minZ - size));
}

/** Share of the far plants that a tile shows at a distance, before the limit for the whole view. */
export function farShare(distanceM: number, fullUntilM: number): number {
  return Math.min(1, fullUntilM / Math.max(1, distanceM));
}

/** Where all plants stand, sorted into squares. */
function sortIntoCells(place: Float32Array): { order: Uint32Array; cells: Map<number, [start: number, count: number]> } {
  const total = place.length / 4;
  const keys = new Float64Array(total);
  const cells = new Map<number, [number, number]>();
  for (let i = 0; i < total; i++) {
    const key = cellKey(Math.floor(place[i * 4]! / CELL_M), Math.floor(place[i * 4 + 2]! / CELL_M));
    keys[i] = key;
    const cell = cells.get(key);
    if (cell) cell[1]++;
    else cells.set(key, [0, 1]);
  }
  let start = 0;
  for (const cell of cells.values()) {
    cell[0] = start;
    start += cell[1];
    cell[1] = 0;
  }
  const order = new Uint32Array(total);
  for (let i = 0; i < total; i++) {
    const cell = cells.get(keys[i]!)!;
    order[cell[0] + cell[1]++] = i;
  }
  return { order, cells };
}

export function buildVegetation(
  renderer: THREE.WebGLRenderer,
  planting: Planting,
  site: Site,
  quality: PlantQuality,
  /** Finish all work at once, for still pictures. */
  hurry = false,
  /** The drawn ground, whose plan decides where grass grows. Without it there are no blades. */
  ground?: THREE.Material,
): Vegetation {
  const group = new THREE.Group();
  group.name = 'vegetation';
  const uniforms = createPlantUniforms(quality.leafCell);
  uniforms.uFullUntil.value = quality.fullUntilM;
  uniforms.uGroundReach.value = quality.groundPlantsM;
  const reach = uniforms.uReach.value.set(quality.nearM, quality.midM, quality.treesM);
  const wind = new PlantWind();
  uniforms.uWind.value = wind.velocity;
  uniforms.uGusts.value = wind.travelled;
  const pictures = takePictures(renderer, uniforms, quality.pictureCell);
  renderer.domElement.addEventListener('webglcontextrestored', () => pictures.take());

  const card = new THREE.BufferGeometry();
  card.setAttribute('position', new THREE.Float32BufferAttribute(PICTURE_CARD, 3));
  card.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  card.setIndex([0, 1, 2, 0, 2, 3]);
  const treePicture = createPictureMaterial(uniforms, 'tree', quality.smoothEdges);
  const treePictureShadow = createPictureShadowMaterial(uniforms, 'tree');
  const patchPicture = createPictureMaterial(uniforms, 'patch', quality.smoothEdges);
  const patchPictureShadow = createPictureShadowMaterial(uniforms, 'patch');

  // ---- Far away: one mesh per tile ----
  const tiles = planting.tiles.map((tile) => {
    const geometry = instanced(
      card,
      planting.place.subarray(tile.start * 4, (tile.start + tile.count) * 4),
      planting.look.subarray(tile.start * 4, (tile.start + tile.count) * 4),
    );
    let low = Infinity;
    let high = -Infinity;
    for (let i = tile.start; i < tile.start + tile.count; i++) {
      low = Math.min(low, planting.place[i * 4 + 1]!);
      high = Math.max(high, planting.place[i * 4 + 1]!);
    }
    const center = new THREE.Vector3((tile.minX + tile.maxX) / 2, (low + high) / 2, (tile.minZ + tile.maxZ) / 2);
    const radius = Math.hypot(tile.maxX - tile.minX, high - low, tile.maxZ - tile.minZ) / 2;
    geometry.boundingSphere = new THREE.Sphere(center, radius + PLANT_REACH_M);
    const mesh = new THREE.Mesh(geometry, patchPicture);
    mesh.name = `plants-far-${tile.tx}-${tile.tz}`;
    mesh.customDepthMaterial = patchPictureShadow;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return { mesh, count: tile.count, center, radius };
  });

  // ---- Near: detailed and plain models, one list per kind ----
  const modelPools = (detail: Detail) => {
    const material = createModelMaterial(uniforms, detail, quality.smoothEdges);
    const shadow = createModelShadowMaterial(uniforms, detail);
    return Array.from({ length: FIRST_PATCH }, (_, kind) => {
      const pool = new Pool(`plants-${detail}-${kind}`, writePlant(kind as PlantKind, detail).build(), material, shadow);
      group.add(pool.mesh);
      return pool;
    });
  };
  const near = modelPools('near');
  const mid = modelPools('mid');
  const groundPools =
    quality.groundPlantsM > 0
      ? Object.values(GROUND_PLANT).map((kind) => {
          const pool = new Pool(`plants-ground-${kind}`, writeGroundPlant(kind).build(), createModelMaterial(uniforms, 'ground', quality.smoothEdges));
          group.add(pool.mesh);
          return pool;
        })
      : [];

  // ---- In between: pictures of single trees, worked out square by square ----
  const { order, cells: sorted } = sortIntoCells(planting.place);
  const treeCells = new Map<number, TreeCell>();
  const growCell = (cx: number, cz: number): TreeCell => {
    const list = new PlantList();
    const [start, count] = sorted.get(cellKey(cx, cz)) ?? [0, 0];
    for (let i = start; i < start + count; i++) {
      const at = order[i]! * 4;
      const kind = planting.look[at + 1]! as PlantKind;
      const turn = planting.look[at]! / 256;
      const [x, y, z, size] = [planting.place[at]!, planting.place[at + 1]!, planting.place[at + 2]!, planting.place[at + 3]!];
      if (kind >= FIRST_PATCH) addPatchTrees(list, site, x, y, z, size, turn, kind, planting.look[at + 3]!);
      else list.add(x, y, z, size, turn, kind, planting.look[at + 3]!);
    }
    const cell: TreeCell = { place: list.place.slice(0, list.count * 4), look: list.look.slice(0, list.count * 4), count: list.count };
    if (cell.count === 0) return cell;
    const geometry = instanced(card, cell.place, cell.look);
    let low = Infinity;
    let high = -Infinity;
    for (let i = 0; i < cell.count; i++) {
      low = Math.min(low, cell.place[i * 4 + 1]!);
      high = Math.max(high, cell.place[i * 4 + 1]!);
    }
    geometry.boundingSphere = new THREE.Sphere(
      new THREE.Vector3((cx + 0.5) * CELL_M, (low + high) / 2, (cz + 0.5) * CELL_M),
      Math.hypot(CELL_M, CELL_M, high - low) / 2 + PLANT_REACH_M,
    );
    const mesh = new THREE.Mesh(geometry, treePicture);
    mesh.name = `plants-trees-${cx}-${cz}`;
    mesh.customDepthMaterial = treePictureShadow;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    cell.mesh = mesh;
    return cell;
  };

  const turf = ground && quality.turf.reachM > 0 ? new Turf(site, quality.turf, groundPlanUniforms(ground), uniforms) : undefined;
  if (turf) group.add(turf.group);

  const eye = uniforms.uEye.value;
  const listedAt = new THREE.Vector3(Number.NaN, 0, 0);
  const groundListedAt = new THREE.Vector3(Number.NaN, 0, 0);
  const groundCells = new Map<number, PlantList>();
  const frustum = new THREE.Frustum();
  const projection = new THREE.Matrix4();
  const lastEye = new THREE.Vector3(Number.NaN, 0, 0);

  /** Work out the squares around the viewer, nearest first. Returns true when there are new ones. */
  const growAround = (until: number): boolean => {
    const above = Math.max(0, eye.y - site.ground.sample(eye.x, eye.z) - 60);
    const flat = Math.sqrt(Math.max(0, quality.treesM ** 2 - above ** 2));
    const missing: Array<[distance: number, cx: number, cz: number]> = [];
    let complete = quality.treesM;
    const range = Math.ceil(flat / CELL_M);
    const ex = Math.floor(eye.x / CELL_M);
    const ez = Math.floor(eye.z / CELL_M);
    for (let cx = ex - range; flat > 0 && cx <= ex + range; cx++) {
      for (let cz = ez - range; cz <= ez + range; cz++) {
        const distance = squareDistance(eye.x, eye.z, cx * CELL_M, cz * CELL_M, CELL_M);
        const key = cellKey(cx, cz);
        if (distance <= flat && !treeCells.has(key) && sorted.has(key)) missing.push([distance, cx, cz]);
      }
    }
    missing.sort((a, b) => a[0] - b[0]);
    let grown = 0;
    for (const [distance, cx, cz] of missing) {
      if (grown > 0 && performance.now() > until) {
        // Forest patches fill in until these squares are ready.
        complete = Math.max(quality.midM * 1.3, Math.hypot(distance, above));
        break;
      }
      treeCells.set(cellKey(cx, cz), growCell(cx, cz));
      grown++;
    }
    reach.z = complete;
    // Let go of squares that are far behind.
    for (const [key, cell] of treeCells) {
      // From high up only patches show.
      if (cell.mesh) cell.mesh.visible = flat > 0;
      const cx = Math.floor(key / 10_000) - 5000;
      const cz = (key % 10_000) - 5000;
      if (squareDistance(eye.x, eye.z, cx * CELL_M, cz * CELL_M, CELL_M) <= quality.treesM + CELL_M * 2) continue;
      if (cell.mesh) {
        group.remove(cell.mesh);
        release(cell.mesh.geometry);
      }
      treeCells.delete(key);
    }
    return grown > 0;
  };

  const listModels = (): void => {
    for (const pool of [...near, ...mid]) pool.begin();
    const midReach = (quality.midM + REFRESH_M) ** 2;
    const nearReach = (quality.nearM + REFRESH_M) ** 2;
    for (const [key, cell] of treeCells) {
      const minX = (Math.floor(key / 10_000) - 5000) * CELL_M;
      const minZ = ((key % 10_000) - 5000) * CELL_M;
      if (squareDistance(eye.x, eye.z, minX, minZ, CELL_M) > quality.midM + REFRESH_M) continue;
      for (let at = 0; at < cell.count * 4; at += 4) {
        const away = (cell.place[at]! - eye.x) ** 2 + (cell.place[at + 1]! - eye.y) ** 2 + (cell.place[at + 2]! - eye.z) ** 2;
        if (away > midReach) continue;
        const kind = cell.look[at + 1]!;
        if (away < nearReach) near[kind]!.add(cell.place, cell.look, at);
        mid[kind]!.add(cell.place, cell.look, at);
      }
    }
    for (const pool of [...near, ...mid]) pool.finish();
  };

  const listGroundPlants = (): void => {
    const limit = quality.groundPlantsM + REFRESH_M;
    for (const pool of groundPools) pool.begin();
    if (eye.y - site.ground.sample(eye.x, eye.z) < limit) {
      const range = Math.ceil(limit / GROUND_CELL_M);
      const ex = Math.floor(eye.x / GROUND_CELL_M);
      const ez = Math.floor(eye.z / GROUND_CELL_M);
      for (let cx = ex - range; cx <= ex + range; cx++) {
        for (let cz = ez - range; cz <= ez + range; cz++) {
          if (squareDistance(eye.x, eye.z, cx * GROUND_CELL_M, cz * GROUND_CELL_M, GROUND_CELL_M) > limit) continue;
          const key = cellKey(cx, cz);
          let list = groundCells.get(key);
          if (!list) groundCells.set(key, (list = growGroundPlants(site, cx * GROUND_CELL_M, cz * GROUND_CELL_M, GROUND_CELL_M)));
          for (let i = 0; i < list.count; i++) groundPools[list.look[i * 4 + 1]!]!.add(list.place, list.look, i * 4);
        }
      }
    }
    for (const pool of groundPools) pool.finish();
    if (groundCells.size > 600) groundCells.clear();
  };

  let drawnFar = 0;
  const thinOut = (camera: THREE.Camera, jumped: boolean): void => {
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projection);
    let wanted = 0;
    const shares = tiles.map(({ mesh, count, center, radius }) => {
      const share = farShare(eye.distanceTo(center) - radius, quality.fullUntilM);
      if (frustum.intersectsSphere(mesh.geometry.boundingSphere!)) wanted += count * farShare(eye.distanceTo(center), quality.fullUntilM);
      return share;
    });
    const target = Math.min(1, quality.maxFar / Math.max(1, wanted));
    const { uShare } = uniforms;
    // Ease towards the new limit, so that looking around does not make trees blink.
    uShare.value = jumped ? target : uShare.value + (target - uShare.value) * 0.08;
    drawnFar = 0;
    tiles.forEach(({ mesh, count }, i) => {
      const shown = Math.min(count, Math.ceil(count * shares[i]! * uShare.value) + 1);
      mesh.geometry.instanceCount = shown;
      if (frustum.intersectsSphere(mesh.geometry.boundingSphere!)) drawnFar += shown;
    });
  };

  let fallenChanged = false;
  const update = (camera: THREE.Camera, nowMs: number): boolean => {
    if (!group.visible) return false;
    camera.updateMatrixWorld();
    camera.getWorldPosition(eye);
    uniforms.uTime.value = nowMs / 1000;
    wind.update(nowMs / 1000);
    const jumped = !(lastEye.distanceTo(eye) < 100);
    lastEye.copy(eye);
    const grown = growAround(hurry ? Infinity : performance.now() + WORK_MS);
    thinOut(camera, jumped || hurry);
    const moved = !(listedAt.distanceTo(eye) < REFRESH_M);
    if (moved || grown) {
      listedAt.copy(eye);
      listModels();
    }
    if (groundPools.length > 0 && !(groundListedAt.distanceTo(eye) < REFRESH_M)) {
      groundListedAt.copy(eye);
      listGroundPlants();
    }
    turf?.update(eye, camera, renderer.domElement.height, hurry);
    const shadowsOld = moved || grown || fallenChanged;
    fallenChanged = false;
    return shadowsOld;
  };

  return {
    group,
    update,
    drawn: () => {
      let total = drawnFar;
      for (const pool of [...near, ...mid, ...groundPools]) total += pool.drawn;
      for (const { count } of treeCells.values()) total += count;
      return total + (turf?.drawn ?? 0);
    },
    setWind: (next) => wind.set(next, hurry),
    setFallen: (share, { x, z }) => {
      // Shadows are drawn again only when enough trees have moved to notice.
      if (Math.abs(share - uniforms.uFallen.value) < 0.002 && share !== 0) return;
      if (share === uniforms.uFallen.value) return;
      uniforms.uFallen.value = share;
      uniforms.uFellAlong.value.set(x, z);
      fallenChanged = true;
    },
    setSun: (x, y, z) => {
      uniforms.uSun.value.set(x, y, z).normalize();
    },
  };
}

export async function loadVegetation(): Promise<{ tiles: VegetationTile[]; instances: Float32Array }> {
  const [indexResponse, dataResponse] = await Promise.all([
    fetchData('vegetation/index.json'),
    fetchData('vegetation/trees.f32'),
  ]);
  if (!indexResponse.ok) throw new Error(`vegetation index ${indexResponse.status}`);
  if (!dataResponse.ok) throw new Error(`vegetation binary ${dataResponse.status}`);
  const rawTiles = await indexResponse.json();
  const instances = new Float32Array(await dataResponse.arrayBuffer());
  return validateVegetationAssets(rawTiles, instances);
}
