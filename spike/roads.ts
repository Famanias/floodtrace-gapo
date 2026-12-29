import * as THREE from 'three';
import { sceneToGrid } from '../src/geo/grid';
import type { Ground } from '../src/geo/ground';
import { createRoadMaterial, SURFACE } from './roadMaterial';
import type { RoadClass, RoadLine, RoadStation } from './roadNetwork';
import { RoadIndex, roadStations } from './roadNetwork';

export { validateRoadGeoJson } from './roadNetwork';

type Point = [x: number, y: number, z: number];

const TILE_M = 2000;
/** Height over the ground. Wider roads sit on top where roads overlap. */
const LIFT_M: Record<RoadClass, number> = { local: 0.16, minor: 0.2, major: 0.24 };
const SIDEWALK_WIDTH_M = 1.5;
const KERB_M = 0.15;
/** Kerb faces are too thin to light on their own: seen from afar they would glint as bright lines. */
const KERB_SHADE: Point = [0, 1, 0];
const DECK_M = 0.9;
const PARAPET_M = 0.95;
const PARAPET_WIDTH_M = 0.25;
const PIER_GAP_M = 18;
const BUILT_UP = 50;

/** Collects vertices for one tile. */
class RoadMesh {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly road: number[] = [];
  readonly marks: number[] = [];
  readonly index: number[] = [];

  vertex(p: Point, normal: Point, across: number, along: number, halfWidth: number, kind: number, marks: number): number {
    this.positions.push(...p);
    this.normals.push(...normal);
    this.road.push(across, along, halfWidth, kind);
    this.marks.push(marks);
    return this.marks.length - 1;
  }

  /** A flat-shaded quad seen from the side its corners run anticlockwise. */
  quad(a: Point, b: Point, c: Point, d: Point, kind: number, along: number, shade?: Point): void {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const n: Point = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const length = Math.hypot(...n) || 1;
    const normal: Point = shade ?? [n[0] / length, n[1] / length, n[2] / length];
    const span = Math.hypot(u[0], u[2]);
    const [i, j, k, l] = [a, b, c, d].map((p, q) => this.vertex(p, normal, 0, along + (q === 1 || q === 2 ? span : 0), 1, kind, 0));
    this.index.push(i, j, k, i, k, l);
  }

  geometry(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('aRoad', new THREE.Float32BufferAttribute(this.road, 4));
    geometry.setAttribute('aMarks', new THREE.Float32BufferAttribute(this.marks, 1));
    geometry.setIndex(this.index);
    geometry.computeBoundingSphere();
    return geometry;
  }
}

/** A point beside the road: `side` 1 is left, -1 is right. */
function beside(p: RoadStation, offset: number, side: number, y: number): Point {
  return [p.x + p.nx * offset * side, y, p.z + p.nz * offset * side];
}

function edgeHeight(p: RoadStation, side: number): number {
  return side > 0 ? p.left : p.right;
}

function addCarriageway(mesh: RoadMesh, line: RoadLine, stations: RoadStation[], marks: number[]): void {
  const w = line.halfWidth;
  const lift = LIFT_M[line.roadClass];
  const kind = SURFACE[line.roadClass];
  let previous: number[] | undefined;
  stations.forEach((p, i) => {
    const q = stations[i + 1] ?? p;
    const o = stations[i + 1] ? p : stations[i - 1];
    const run = Math.hypot(q.x - o.x, q.z - o.z) || 1;
    const grade = (q.center - o.center) / run;
    const tilt = (p.right - p.left) / (2 * w);
    const up = new THREE.Vector3(-grade * ((q.x - o.x) / run) + tilt * p.nx, 1, -grade * ((q.z - o.z) / run) + tilt * p.nz).normalize();
    const normal: Point = [up.x, up.y, up.z];
    const row = [
      mesh.vertex(beside(p, w, 1, p.left + lift), normal, w, p.s, w, kind, marks[i]),
      mesh.vertex([p.x, p.center + lift, p.z], normal, 0, p.s, w, kind, marks[i]),
      mesh.vertex(beside(p, w, -1, p.right + lift), normal, -w, p.s, w, kind, marks[i]),
    ];
    if (previous) {
      for (const side of [0, 1]) {
        mesh.index.push(previous[side], previous[side + 1], row[side], row[side], previous[side + 1], row[side + 1]);
      }
    }
    previous = row;
  });

  // Round both ends so that roads meeting at an angle leave no wedge between them.
  for (const [p, outward] of [[stations[0], -1], [stations[stations.length - 1], 1]] as const) {
    const y = p.center + lift;
    const scale = Math.hypot(p.nx, p.nz) || 1;
    const [nx, nz] = [p.nx / scale, p.nz / scale];
    const [tx, tz] = [-nz * outward, nx * outward];
    const hub = mesh.vertex([p.x, y, p.z], [0, 1, 0], 0, p.s, w, kind, 0);
    let last = -1;
    for (let k = 0; k <= 6; k++) {
      const angle = (Math.PI * k) / 6;
      const side = Math.cos(angle) * w;
      const out = Math.sin(angle) * w;
      const v = mesh.vertex([p.x + nx * side + tx * out, y, p.z + nz * side + tz * out], [0, 1, 0], side, p.s + out * outward, w, kind, 0);
      if (last >= 0) mesh.index.push(...(outward > 0 ? [hub, v, last] : [hub, last, v]));
      last = v;
    }
  }
}

/** Kerb and pavement along both sides, leaving gaps where another road joins. */
function addSidewalks(mesh: RoadMesh, line: RoadLine, stations: RoadStation[], open: (p: RoadStation, side: number) => boolean): void {
  const w = line.halfWidth;
  const top = LIFT_M[line.roadClass] + KERB_M;
  const kind = SURFACE.sidewalk;
  for (const side of [1, -1]) {
    const usable = stations.map((p) => open(p, side));
    for (let i = 0; i + 1 < stations.length; i++) {
      if (!usable[i] || !usable[i + 1]) continue;
      const a = stations[i];
      const b = stations[i + 1];
      const ya = edgeHeight(a, side) + top;
      const yb = edgeHeight(b, side) + top;
      const inner: [Point, Point] = [beside(a, w, side, ya), beside(b, w, side, yb)];
      const outer: [Point, Point] = [beside(a, w + SIDEWALK_WIDTH_M, side, ya), beside(b, w + SIDEWALK_WIDTH_M, side, yb)];
      const down = (p: Point, d: number): Point => [p[0], p[1] - d, p[2]];
      if (side > 0) {
        mesh.quad(inner[0], inner[1], outer[1], outer[0], kind, a.s);
        mesh.quad(down(inner[0], KERB_M), down(inner[1], KERB_M), inner[1], inner[0], kind, a.s, KERB_SHADE);
        mesh.quad(outer[0], outer[1], down(outer[1], 0.7), down(outer[0], 0.7), kind, a.s);
      } else {
        mesh.quad(outer[0], outer[1], inner[1], inner[0], kind, a.s);
        mesh.quad(inner[0], inner[1], down(inner[1], KERB_M), down(inner[0], KERB_M), kind, a.s, KERB_SHADE);
        mesh.quad(down(outer[0], 0.7), down(outer[1], 0.7), outer[1], outer[0], kind, a.s);
      }
    }
  }
}

/** Side walls where a road stands above the ground, and decks, parapets and piers on bridges. */
function addStructures(mesh: RoadMesh, line: RoadLine, stations: RoadStation[], ground: Ground, piers: boolean): void {
  const w = line.halfWidth;
  const lift = LIFT_M[line.roadClass];
  const kind = SURFACE.structure;
  let sincePier = PIER_GAP_M / 2;
  for (let i = 0; i + 1 < stations.length; i++) {
    const a = stations[i];
    const b = stations[i + 1];
    const bridge = a.bridge && b.bridge;
    for (const side of [1, -1]) {
      const ya = edgeHeight(a, side) + lift;
      const yb = edgeHeight(b, side) + lift;
      const wall = (offset: number, topA: number, topB: number, lowA: number, lowB: number, facing: number) => {
        const p = [beside(a, offset, side, topA), beside(b, offset, side, topB), beside(b, offset, side, lowB), beside(a, offset, side, lowA)] as const;
        if (facing * side > 0) mesh.quad(p[0], p[1], p[2], p[3], kind, a.s);
        else mesh.quad(p[3], p[2], p[1], p[0], kind, a.s);
      };
      if (bridge) {
        const outer = w + PARAPET_WIDTH_M;
        wall(outer, ya + PARAPET_M, yb + PARAPET_M, ya - DECK_M, yb - DECK_M, 1);
        wall(w, ya + PARAPET_M, yb + PARAPET_M, ya, yb, -1);
        const rim = [beside(a, w, side, ya + PARAPET_M), beside(b, w, side, yb + PARAPET_M), beside(b, outer, side, yb + PARAPET_M), beside(a, outer, side, ya + PARAPET_M)] as const;
        if (side > 0) mesh.quad(rim[0], rim[1], rim[2], rim[3], kind, a.s);
        else mesh.quad(rim[3], rim[2], rim[1], rim[0], kind, a.s);
        continue;
      }
      const [pa, pb] = [beside(a, w + 0.3, side, 0), beside(b, w + 0.3, side, 0)];
      const ga = ground.sample(pa[0], pa[2]);
      const gb = ground.sample(pb[0], pb[2]);
      if (ya - ga > lift + 0.12 || yb - gb > lift + 0.12) wall(w, ya, yb, Math.min(ya, ga) - 0.4, Math.min(yb, gb) - 0.4, 1);
    }
    if (!bridge) continue;
    const under = (p: RoadStation, side: number) => beside(p, w + PARAPET_WIDTH_M, side, edgeHeight(p, side) + lift - DECK_M);
    mesh.quad(under(a, 1), under(b, 1), under(b, -1), under(a, -1), kind, a.s);
    if (!piers) continue;
    const span = b.s - a.s;
    for (let d = PIER_GAP_M - sincePier; d <= span; d += PIER_GAP_M) addPier(mesh, a, b, d / span, w, lift, ground);
    sincePier = (sincePier + span) % PIER_GAP_M;
  }
}

function addPier(mesh: RoadMesh, a: RoadStation, b: RoadStation, t: number, w: number, lift: number, ground: Ground): void {
  const x = a.x + (b.x - a.x) * t;
  const z = a.z + (b.z - a.z) * t;
  const top = a.center + (b.center - a.center) * t + lift - DECK_M;
  const foot = ground.sample(x, z) - 0.5;
  if (top - foot < 1.2) return;
  const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  const [tx, tz] = [((b.x - a.x) / length) * 0.5, ((b.z - a.z) / length) * 0.5];
  const [nx, nz] = [(tz / 0.5) * w * 0.8, (-tx / 0.5) * w * 0.8];
  const corners = [[tx + nx, tz + nz], [tx - nx, tz - nz], [-tx - nx, -tz - nz], [-tx + nx, -tz + nz]];
  corners.forEach(([px, pz], i) => {
    const [qx, qz] = corners[(i + 1) % 4];
    mesh.quad([x + qx, foot, z + qz], [x + px, foot, z + pz], [x + px, top, z + pz], [x + qx, top, z + qz], SURFACE.structure, 0);
  });
}

export interface RoadOptions {
  /** Kerbs, pavements and bridge piers. Default true; turn off for phones. */
  details?: boolean;
  /** Lane paint and slab joints. Default true. */
  paint?: boolean;
  /** Leave out roads that start outside the fine city square. Default false. */
  cityOnly?: boolean;
}

function insideCity(ground: Ground, [x, z]: [number, number]): boolean {
  const header = ground.city?.header;
  if (!header) return true;
  const span = (header.size - 1) * header.cellSize;
  const col = x - (header.west - ground.grid.originE);
  const row = z - (ground.grid.originN - header.north);
  return col >= 0 && row >= 0 && col <= span && row <= span;
}

/** Build the road meshes, one per 2 km tile so that off-screen roads are skipped. */
export function buildRoadGeometries(
  lines: RoadLine[],
  index: RoadIndex,
  ground: Ground,
  landcover?: Uint8Array,
  { details = true, paint = true, cityOnly = false }: RoadOptions = {},
): THREE.BufferGeometry[] {
  const { grid } = ground;
  const tiles = new Map<string, RoadMesh>();
  const builtUp = (x: number, z: number) => {
    const { row, col } = sceneToGrid(grid, x, z);
    return landcover?.[Math.round(row) * grid.width + Math.round(col)] === BUILT_UP;
  };
  lines.forEach((line, id) => {
    if (cityOnly && !insideCity(ground, line.points[0])) return;
    const stations = roadStations(line, ground);
    if (stations.length < 2) return;
    const key = `${Math.floor(stations[0].x / TILE_M)}_${Math.floor(stations[0].z / TILE_M)}`;
    let mesh = tiles.get(key);
    if (!mesh) tiles.set(key, (mesh = new RoadMesh()));

    // Paint stops short of junctions.
    const marks = stations.map((p) => {
      if (!paint) return 0;
      const n = Math.hypot(p.nx, p.nz) || 1;
      const gap = index.crossingDistance(p.x, p.z, id, -p.nz / n, p.nx / n);
      return Math.max(0, Math.min(1, (gap - 1.5) / 1.5));
    });
    addCarriageway(mesh, line, stations, marks);
    addStructures(mesh, line, stations, ground, details);
    if (details && line.roadClass !== 'local') {
      addSidewalks(mesh, line, stations, (p, side) => {
        const [x, , z] = beside(p, line.halfWidth + SIDEWALK_WIDTH_M / 2, side, 0);
        return !p.bridge && builtUp(x, z) && ground.channelAt(x, z) < 1 && index.edgeDistance(x, z, (segment) => segment.line !== id) > SIDEWALK_WIDTH_M / 2 + 0.1;
      });
    }
  });
  return [...tiles.values()].map((mesh) => mesh.geometry());
}

export function createRoads(lines: RoadLine[], index: RoadIndex, ground: Ground, landcover?: Uint8Array, options?: RoadOptions): THREE.Group {
  const group = new THREE.Group();
  group.name = 'roads';
  const material = createRoadMaterial();
  for (const geometry of buildRoadGeometries(lines, index, ground, landcover, options)) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'roads';
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

