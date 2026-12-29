/**
 * Exterior details of the buildings around the camera. The walls and roofs of the whole city always stay in place;
 * window frames, porches, gutters, fences and the like are built when the camera comes near and freed when it leaves.
 */
import * as THREE from 'three';
import type { Footprint } from './buildingData';
import { addExtras } from './buildingExtras';
import { addFacade, type DetailTier } from './buildingFacades';
import { MeshWriter, type GroundSampler } from './buildingMesh';
import { planBuilding, type Site } from './buildingPlan';

export interface DetailRange {
  /** Large parts, which also cast shadows, are drawn within this distance of the camera. */
  midM: number;
  /** Small parts are drawn within this distance. */
  nearM: number;
  /** Building may take this much of each frame while the camera moves, in milliseconds. */
  sliceMs: number;
  /** Most triangles to hold at once. The farthest parts go first. */
  maxTriangles: number;
}

export interface DetailOptions {
  range: DetailRange;
  material: THREE.Material;
  ground: GroundSampler;
  site: Site;
  hiddenIds?: ReadonlySet<number>;
  /** Must be the same as for the walls and roofs, so that the parts fit onto them. */
  simple?: boolean;
  /** Called with every new mesh, for example to let go of its arrays once they are on the graphics card. */
  onMesh?: (mesh: THREE.Mesh) => void;
}

/** Buildings are grouped into squares of this size, and each square has one mesh for each tier. */
export const DETAIL_CELL_M = 80;
const TIERS = ['mid', 'near'] as const satisfies readonly DetailTier[];
/** Parts stay until the camera is this much farther away than where they appear, so that they do not come and go. */
const KEEP = 1.15;
/** Parts must be this much closer than others to take their place when the triangle limit is reached. */
const CLOSER = 1.1;
/** Distances are measured again after the camera has moved this far or turned by about two degrees. */
const MOVED_M = 1.5;
const TURNED = Math.cos(THREE.MathUtils.degToRad(2));
/** A longer frame is not noticed while the picture rests, so building may take this many times as long. */
const RESTING_SLICE = 3;
const UNKNOWN = -1;

const cellIndex = (value: number): number => Math.floor(value / DETAIL_CELL_M);
const cellKey = (column: number, row: number): number => (column + 32768) * 65536 + row + 32768;

/** One tier of one square. */
class Part {
  mesh: THREE.Mesh | undefined;
  /** Built, even if that gave nothing to draw. */
  held = false;
  /** Known once it has been built, and remembered after it is freed. */
  triangles = UNKNOWN;
  /** Distance as a share of the distance at which this tier appears. */
  rank = Infinity;

  constructor(readonly cell: Cell, readonly tier: DetailTier) {}
}

class Cell {
  readonly footprints: Footprint[] = [];
  readonly box = new THREE.Box3();
  readonly sphere = new THREE.Sphere();
  readonly parts = TIERS.map((tier) => new Part(this, tier));
  inView = false;
  listed = false;
}

export class BuildingDetails {
  readonly group = new THREE.Group();
  /** Set when parts that cast shadows came or went. Whoever redraws the shadows sets it back. */
  shadowsStale = false;
  /** Triangles in all meshes held now. */
  triangles = 0;

  private readonly cells = new Map<number, Cell>();
  /** Squares in range, and squares that still hold a mesh. */
  private readonly listed: Cell[] = [];
  private highest = -Infinity;
  private job: { part: Part; steps: Generator<void, THREE.BufferGeometry | undefined> } | undefined;
  private waiting = false;
  /** Its memory is used again for each part, and freed when all are done. */
  private writer: MeshWriter | undefined;
  /** Averages over what was built so far, to guess the size of a square that never was. */
  private readonly built: Record<DetailTier, { triangles: number; buildings: number }> = {
    mid: { triangles: 0, buildings: 0 }, near: { triangles: 0, buildings: 0 },
  };
  private readonly lastPosition = new THREE.Vector3(Number.NaN);
  /** Where the camera was and where it looked when distances were last measured. */
  private readonly seenFrom = new THREE.Vector3(Number.NaN);
  private readonly seenToward = new THREE.Vector3();
  private readonly toward = new THREE.Vector3();
  private readonly frustum = new THREE.Frustum();
  private readonly projection = new THREE.Matrix4();

  constructor(footprints: readonly Footprint[], private readonly options: DetailOptions) {
    this.group.name = 'building-details';
    const corner = new THREE.Vector3();
    for (const footprint of footprints) {
      if (options.hiddenIds?.has(footprint.id)) continue;
      const key = cellKey(cellIndex(footprint.outer[0]!), cellIndex(footprint.outer[1]!));
      let cell = this.cells.get(key);
      if (!cell) this.cells.set(key, (cell = new Cell()));
      cell.footprints.push(footprint);
      const y = options.ground(footprint.outer[0]!, footprint.outer[1]!);
      for (let i = 0; i < footprint.outer.length; i += 2) {
        cell.box.expandByPoint(corner.set(footprint.outer[i]!, y, footprint.outer[i + 1]!));
      }
      cell.box.max.y = Math.max(cell.box.max.y, y + footprint.heightM);
    }
    for (const cell of this.cells.values()) {
      cell.box.getBoundingSphere(cell.sphere);
      this.highest = Math.max(this.highest, cell.box.max.y);
    }
  }

  /** Whether nothing is left to build for the current view. */
  get settled(): boolean {
    return !this.job && !this.waiting;
  }

  /** Call once per frame. A budget of Infinity finishes everything now, for pictures that must be complete. */
  update(camera: THREE.Camera, budgetMs?: number): void {
    if (this.group.parent?.visible === false) {
      // Hidden, so nothing is missing. Look again once shown.
      this.job = undefined;
      this.waiting = false;
      this.seenFrom.setScalar(Number.NaN);
      return;
    }
    if (this.listed.length === 0 && camera.position.y - this.highest > this.options.range.midM) return;
    camera.getWorldDirection(this.toward);
    const same = this.seenFrom.distanceToSquared(camera.position) < MOVED_M ** 2 && this.toward.dot(this.seenToward) > TURNED;
    if (!same) this.look(camera);
    // Rounding in the controls moves the camera by billionths of a meter even at rest.
    const resting = this.lastPosition.distanceToSquared(camera.position) < 1e-6;
    this.lastPosition.copy(camera.position);
    if (this.settled) return;

    const { sliceMs } = this.options.range;
    const end = performance.now() + (budgetMs ?? (resting ? RESTING_SLICE * sliceMs : sliceMs));
    do {
      this.job ??= this.nextJob();
      if (!this.job) break;
      const step = this.job.steps.next();
      if (step.done) {
        const { part } = this.job;
        this.job = undefined;
        this.keep(part, step.value);
      }
    } while (performance.now() < end);
    this.waiting = this.job !== undefined || this.best() !== undefined;
    if (!this.waiting) this.writer = undefined;
  }

  /** Free everything. The next update starts again from nothing. */
  clear(): void {
    this.job = undefined;
    this.waiting = false;
    this.writer = undefined;
    for (const cell of this.listed) {
      cell.listed = false;
      for (const part of cell.parts) if (part.held) this.free(part);
    }
    this.listed.length = 0;
    this.seenFrom.setScalar(Number.NaN);
  }

  /** Measure the squares around the camera again and free those that fell behind. */
  private look(camera: THREE.Camera): void {
    this.seenFrom.copy(camera.position);
    this.seenToward.copy(this.toward);
    this.frustum.setFromProjectionMatrix(this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));

    let kept = 0;
    for (const cell of this.listed) {
      this.measure(cell);
      let wanted = false;
      for (const part of cell.parts) {
        if (part.rank > KEEP) {
          if (part.held) this.free(part);
          if (this.job?.part === part) this.job = undefined;
        }
        wanted ||= part.rank <= 1 || part.held || this.job?.part === part;
      }
      cell.listed = wanted;
      if (wanted) this.listed[kept++] = cell;
    }
    this.listed.length = kept;

    // One square more on each side, because a building may reach out of the square that its first corner is in.
    const reach = Math.ceil(this.options.range.midM / DETAIL_CELL_M) + 1;
    const column = cellIndex(camera.position.x);
    const row = cellIndex(camera.position.z);
    for (let c = column - reach; c <= column + reach; c++) {
      for (let r = row - reach; r <= row + reach; r++) {
        const cell = this.cells.get(cellKey(c, r));
        if (!cell || cell.listed) continue;
        this.measure(cell);
        if (cell.parts[0]!.rank > 1) continue;
        cell.listed = true;
        this.listed.push(cell);
      }
    }
    this.waiting = this.job !== undefined || this.best() !== undefined;
  }

  private measure(cell: Cell): void {
    const distance = cell.box.distanceToPoint(this.seenFrom);
    for (const part of cell.parts) part.rank = distance / this.options.range[part.tier === 'mid' ? 'midM' : 'nearM'];
    cell.inView = this.frustum.intersectsSphere(cell.sphere);
  }

  /** The part to build next: those in view first, then the nearest. */
  private best(): Part | undefined {
    let best: Part | undefined;
    let bestOrder = Infinity;
    for (const cell of this.listed) {
      for (const part of cell.parts) {
        const order = part.rank + (cell.inView ? 0 : 1);
        if (part.held || part.rank > 1 || order >= bestOrder || !this.fits(part)) continue;
        best = part;
        bestOrder = order;
      }
    }
    return best;
  }

  /** Whether there is room for the part, or would be without the parts that are clearly farther away. */
  private fits(part: Part): boolean {
    const average = this.built[part.tier];
    const size = part.triangles !== UNKNOWN ? part.triangles
      : (average.triangles / Math.max(1, average.buildings)) * part.cell.footprints.length;
    let over = this.triangles + size - this.options.range.maxTriangles;
    if (over <= 0) return true;
    for (const cell of this.listed) {
      for (const other of cell.parts) if (other.held && other.rank > part.rank * CLOSER) over -= other.triangles;
    }
    return over <= 0;
  }

  private nextJob(): typeof this.job {
    const part = this.best();
    return part && { part, steps: this.build(part) };
  }

  private *build({ cell, tier }: Part): Generator<void, THREE.BufferGeometry | undefined> {
    const { ground, site, simple } = this.options;
    const writer = (this.writer ??= new MeshWriter());
    writer.vertices = 0;
    writer.indices = 0;
    for (const footprint of cell.footprints) {
      const plan = planBuilding(footprint, ground, site, simple);
      addFacade(writer, plan, tier);
      addExtras(writer, plan, tier);
      yield;
    }
    return writer.indices > 0 ? writer.build() : undefined;
  }

  private keep(part: Part, geometry: THREE.BufferGeometry | undefined): void {
    const average = this.built[part.tier];
    if (part.triangles === UNKNOWN) average.buildings += part.cell.footprints.length;
    else average.triangles -= part.triangles;
    part.triangles = geometry ? geometry.getIndex()!.count / 3 : 0;
    average.triangles += part.triangles;
    part.held = true;
    if (!geometry) return;

    const mesh = new THREE.Mesh(geometry, this.options.material);
    mesh.name = `building-details-${part.tier}`;
    mesh.castShadow = part.tier === 'mid';
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    part.mesh = mesh;
    this.triangles += part.triangles;
    this.group.add(mesh);
    this.options.onMesh?.(mesh);
    this.shadowsStale ||= mesh.castShadow;

    while (this.triangles > this.options.range.maxTriangles) this.free(this.farthest());
  }

  private farthest(): Part {
    let farthest: Part | undefined;
    for (const cell of this.listed) {
      for (const part of cell.parts) if (part.mesh && (!farthest || part.rank > farthest.rank)) farthest = part;
    }
    return farthest!;
  }

  private free(part: Part): void {
    part.held = false;
    if (!part.mesh) return;
    this.group.remove(part.mesh);
    part.mesh.geometry.dispose();
    this.shadowsStale ||= part.mesh.castShadow;
    part.mesh = undefined;
    this.triangles -= part.triangles;
  }
}
