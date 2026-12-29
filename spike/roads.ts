import * as THREE from 'three';
import { sceneToGrid } from '../src/geo/grid';
import type { Ground } from '../src/geo/ground';
import type { RoadWeather } from './roadMaterial';
import { createRoadMaterial, setRoadWeather, SURFACE } from './roadMaterial';
import type { Corner, CornerFoot, LineJunctions } from './roadJunctions';
import { breaksAlong, edgeOpen, findJunctions, placeAt } from './roadJunctions';
import type { RoadClass, RoadLine, RoadStation } from './roadNetwork';
import { RoadIndex, roadStations, stationAt } from './roadNetwork';

export { validateRoadGeoJson } from './roadNetwork';

type Point = [x: number, y: number, z: number];

const TILE_M = 2000;
/** Height over the ground. Wider roads sit on top where roads overlap. */
export const LIFT_M: Record<RoadClass, number> = { local: 0.16, minor: 0.2, major: 0.24 };
const SIDEWALK_WIDTH_M = 1.5;
const SHORTEST_PAVEMENT_M = 8;
export const KERB_M = 0.15;
/** Kerb faces are too thin to light on their own: seen from afar they would glint as bright lines. */
const KERB_SHADE: Point = [0, 1, 0];
const DECK_M = 0.9;
const PARAPET_M = 0.95;
const PARAPET_WIDTH_M = 0.25;
const PIER_GAP_M = 18;
/** The drawn ground may stand a little higher than its own height map says. */
const CLEARANCE_M = 0.1;
const FLAT_M = 0.06;
/** How far a road's mesh may stray from the ground: in the city, out of town, and on phones. */
const ERROR_M = { city: 0.04, country: 0.12, light: 0.12 };
/** Steps lower than this beside a road stay open on phones. */
const LIGHT_STEP_M = 0.6;
const BUILT_UP = 50;

/** The attributes the road material reads at one vertex; see roadMaterial.ts. */
interface Surface {
  kind: number;
  halfWidth: number;
  /** Metres back from the junction's mouth, whether it has a crossing, and which way it lies. */
  stop: number;
  cross: number;
  ahead: number;
  /** 1 where the edge is a real one, 0 where another road carries on across it. */
  open: number;
  lit: number;
}

/** Collects vertices for one tile. */
class RoadMesh {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly road: number[] = [];
  readonly junction: number[] = [];
  readonly lit: number[] = [];
  readonly index: number[] = [];

  vertex(p: Point, normal: Point, across: number, along: number, look: Surface): number {
    this.positions.push(...p);
    this.normals.push(...normal, 0); // four bytes, because graphics cards read odd sizes slowly
    this.road.push(across, along, look.halfWidth, look.kind);
    this.junction.push(look.stop, look.cross, look.ahead, look.open);
    this.lit.push(look.lit);
    return this.lit.length - 1;
  }

  /** A flat-shaded quad seen from the side its corners run anticlockwise. Its first edge follows the road. */
  quad(corners: readonly [Point, Point, Point, Point], places: readonly [Place, Place, Place, Place], shade?: Point): void {
    const [a, b, , d] = corners;
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const n: Point = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const length = Math.hypot(...n) || 1;
    const normal: Point = shade ?? [n[0] / length, n[1] / length, n[2] / length];
    const [i, j, k, l] = corners.map((p, q) => this.vertex(p, normal, places[q].across, places[q].along, places[q].look));
    this.index.push(i, j, k, i, k, l);
  }

  geometry(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(Int8Array.from(this.normals, (v) => Math.round(v * 127)), 4, true));
    geometry.setAttribute('aRoad', new THREE.Float32BufferAttribute(this.road, 4));
    geometry.setAttribute('aJunction', new THREE.Float32BufferAttribute(this.junction, 4));
    geometry.setAttribute('aLit', new THREE.Float32BufferAttribute(this.lit, 1));
    geometry.setIndex(this.index);
    geometry.computeBoundingSphere();
    return geometry;
  }
}

/** Where a vertex lies on its road, for the surface pattern. */
interface Place {
  across: number;
  along: number;
  look: Surface;
}

/** One road with everything worked out that its meshes share. */
interface Road {
  id: number;
  line: RoadLine;
  stations: RoadStation[];
  junctions: LineJunctions;
  /** Per station: whether street lamps stand here. */
  lit: number[];
}

function lookAt(road: Road, i: number, kind: number, side = 0): Surface {
  const { junctions, stations, line, lit } = road;
  const s = stations[i].s;
  const open = side ? edgeOpen(junctions, side, s) : (edgeOpen(junctions, 1, s) + edgeOpen(junctions, -1, s)) / 2;
  return { kind, halfWidth: line.halfWidth, ...placeAt(junctions, s), open, lit: lit[i] };
}

/** A point beside the road: `side` 1 is left, -1 is right. */
function beside(p: RoadStation, offset: number, side: number, y: number): Point {
  return [p.x + p.nx * offset * side, y, p.z + p.nz * offset * side];
}

function edgeHeight(p: RoadStation, side: number): number {
  return side > 0 ? p.left : p.right;
}

function addCarriageway(mesh: RoadMesh, road: Road): void {
  const { line, stations } = road;
  const w = line.halfWidth;
  const lift = LIFT_M[line.roadClass];
  const kind = SURFACE[line.roadClass];
  // Most narrow streets are flat enough from side to side to do without a middle row.
  const flat = line.roadClass === 'local' && stations.every((p) => p.center - (p.left + p.right) / 2 < FLAT_M);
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
      mesh.vertex(beside(p, w, 1, p.left + lift), normal, w, p.s, lookAt(road, i, kind, 1)),
      ...(flat ? [] : [mesh.vertex([p.x, p.center + lift, p.z], normal, 0, p.s, lookAt(road, i, kind))]),
      mesh.vertex(beside(p, w, -1, p.right + lift), normal, -w, p.s, lookAt(road, i, kind, -1)),
    ];
    if (previous) {
      for (let side = 0; side + 1 < row.length; side++) {
        mesh.index.push(previous[side], previous[side + 1], row[side], row[side], previous[side + 1], row[side + 1]);
      }
    }
    previous = row;
  });

  // Round the ends of dead ends, and of roads that meet at an angle, where a square end would leave a wedge.
  const { start, end } = road.junctions;
  for (const [i, outward, { cap, dead }] of [[0, -1, start], [stations.length - 1, 1, end]] as const) {
    if (!cap) continue;
    const p = stations[i];
    const y = p.center + lift;
    const scale = Math.hypot(p.nx, p.nz) || 1;
    const [nx, nz] = [p.nx / scale, p.nz / scale];
    const [tx, tz] = [-nz * outward, nx * outward];
    const look: Surface = { ...lookAt(road, i, kind), stop: -1, cross: 0, open: Number(dead) };
    const hub = mesh.vertex([p.x, y, p.z], [0, 1, 0], 0, p.s, look);
    let last = -1;
    for (let k = 0; k <= 6; k++) {
      const angle = (Math.PI * k) / 6;
      const side = Math.cos(angle) * w;
      const out = Math.sin(angle) * w;
      // The whole rim is edge, so that the gutter runs round it.
      const v = mesh.vertex([p.x + nx * side + tx * out, y, p.z + nz * side + tz * out], [0, 1, 0], w, p.s + out * outward, look);
      if (last >= 0) mesh.index.push(...(outward > 0 ? [hub, v, last] : [hub, last, v]));
      last = v;
    }
  }
}

/** The back of a pavement follows the ground where it rises, or the ground would swallow it. */
function aboveGround(ground: Ground, [x, y, z]: Point): Point {
  return [x, Math.max(y, ground.sample(x, z) + CLEARANCE_M), z];
}

/** One stretch of kerb and pavement. `inner` runs along the kerb and `outer` along the back; `left` when the back is to the left of that run. */
function addPavement(mesh: RoadMesh, inner: [Point, Point], outer: [Point, Point], left: boolean, along: [number, number], looks: [Surface, Surface], w: number, ends: [boolean, boolean]): void {
  const down = (p: Point, d: number): Point => [p[0], p[1] - d, p[2]];
  const sign = left ? 1 : -1;
  const at = (k: 0 | 1, inward: number): Place => ({ across: sign * (w + inward), along: along[k], look: looks[k] });
  const face = (p: [Point, Point, Point, Point], q: [Place, Place, Place, Place], shade?: Point) => {
    if (left) mesh.quad(p, q, shade);
    else mesh.quad([p[3], p[2], p[1], p[0]], [q[3], q[2], q[1], q[0]], shade);
  };
  const [near0, near1, far0, far1] = [at(0, 0), at(1, 0), at(0, SIDEWALK_WIDTH_M), at(1, SIDEWALK_WIDTH_M)];
  face([inner[0], inner[1], outer[1], outer[0]], [near0, near1, far1, far0]);
  face([down(inner[0], KERB_M), down(inner[1], KERB_M), inner[1], inner[0]], [near0, near1, near1, near0], KERB_SHADE);
  face([outer[0], outer[1], down(outer[1], 0.7), down(outer[0], 0.7)], [far0, far1, far1, far0]);
  // Close the ends, which would otherwise show the hollow underneath.
  if (ends[0]) face([down(outer[0], 0.5), down(inner[0], 0.5), inner[0], outer[0]], [far0, near0, near0, far0]);
  if (ends[1]) face([down(inner[1], 0.5), down(outer[1], 0.5), outer[1], inner[1]], [near1, far1, far1, near1]);
}

/** Kerb and pavement along both sides, leaving gaps where another road joins. */
function addSidewalks(mesh: RoadMesh, road: Road, ground: Ground, allowed: (p: RoadStation, side: number) => boolean): void {
  const { line, stations } = road;
  const w = line.halfWidth;
  const top = LIFT_M[line.roadClass] + KERB_M;
  for (const side of [1, -1]) {
    const usable = stations.map((p) => allowed(p, side));
    const isOpen = (i: number) => edgeOpen(road.junctions, side, (stations[i].s + stations[i + 1].s) / 2) > 0;
    const paved = stations.map((_, i) => i + 1 < stations.length && usable[i] && usable[i + 1] && isOpen(i));
    // Leave out stubs that join nothing.
    for (let from = 0; from < paved.length; from++) {
      if (!paved[from]) continue;
      let to = from;
      while (paved[to]) to++;
      const joined = (from > 0 && !isOpen(from - 1)) || (to + 1 < stations.length && !isOpen(to));
      if (!joined && stations[to].s - stations[from].s < SHORTEST_PAVEMENT_M) paved.fill(false, from, to);
      from = to;
    }
    const runs = (i: number) => paved[i];
    for (let i = 0; i + 1 < stations.length; i++) {
      if (!runs(i)) continue;
      const a = stations[i];
      const b = stations[i + 1];
      const ya = edgeHeight(a, side) + top;
      const yb = edgeHeight(b, side) + top;
      const looks: [Surface, Surface] = [lookAt(road, i, SURFACE.sidewalk, side), lookAt(road, i + 1, SURFACE.sidewalk, side)];
      addPavement(
        mesh,
        [beside(a, w, side, ya), beside(b, w, side, yb)],
        [aboveGround(ground, beside(a, w + SIDEWALK_WIDTH_M, side, ya)), aboveGround(ground, beside(b, w + SIDEWALK_WIDTH_M, side, yb))],
        side > 0, [a.s, b.s], looks, w,
        [i === 0 || !runs(i - 1), i + 2 >= stations.length || !runs(i + 1)],
      );
    }
  }
}

/** The filled, rounded corner between two roads, with the kerb carried round it. */
function addCorner(mesh: RoadMesh, corner: Corner, roads: Array<Road | undefined>, ground: Ground, pavementAt?: (x: number, z: number) => boolean): void {
  const a = roads[corner.from.line];
  const b = roads[corner.to.line];
  if (!a || !b) return;
  const footHeight = (road: Road, foot: CornerFoot) => {
    const p = stationAt(road.stations, foot.s);
    return { y: edgeHeight(p, foot.side) + LIFT_M[road.line.roadClass], bridge: p.bridge };
  };
  const from = footHeight(a, corner.from);
  const to = footHeight(b, corner.to);
  if (from.bridge || to.bridge) return;
  const rank = [a, b].sort((p, q) => LIFT_M[p.line.roadClass] - LIFT_M[q.line.roadClass]);
  const { halfWidth, roadClass } = rank[0].line;
  const last = corner.arc.length - 1;
  const heights = corner.arc.map(([x, z], k) => {
    const level = from.y + ((to.y - from.y) * k) / last;
    return Math.max(level, k > 0 && k < last ? ground.sample(x, z) + CLEARANCE_M : level);
  });
  const lit = Math.max(litAt(a, corner.from.s), litAt(b, corner.to.s));
  const look: Surface = { kind: SURFACE[roadClass], halfWidth, stop: -1, cross: 0, ahead: 1, open: 1, lit };
  // Tuck the corner under both roads, a little lower, so no seam shows.
  const [mx, mz] = corner.arc[Math.round(last / 2)];
  const reach = Math.hypot(corner.tip[0] - mx, corner.tip[1] - mz) || 1;
  const tuck = 0.6 / reach;
  const hub: Point = [corner.tip[0] + (corner.tip[0] - mx) * tuck, Math.min(from.y, to.y) - 0.03, corner.tip[1] + (corner.tip[1] - mz) * tuck];
  const length = corner.radius / Math.max(1, last);
  const middle = mesh.vertex(hub, [0, 1, 0], Math.max(0, halfWidth - reach - 0.6), 0, look);
  const rim = corner.arc.map(([x, z], k) => mesh.vertex([x, heights[k], z], [0, 1, 0], halfWidth, k * length, look));
  for (let k = 0; k < last; k++) mesh.index.push(middle, rim[k + 1], rim[k]);

  if (!pavementAt || (a.line.roadClass === 'local' && b.line.roadClass === 'local')) return;
  const w = Math.max(a.line.halfWidth, b.line.halfWidth);
  const depth = Math.min(SIDEWALK_WIDTH_M, corner.radius - 0.05);
  const inwards = ([x, z]: [number, number], d: number): [number, number] => [
    x + ((corner.centre[0] - x) / corner.radius) * d,
    z + ((corner.centre[1] - z) / corner.radius) * d,
  ];
  const usable = corner.arc.map((p) => pavementAt(...inwards(p, depth / 2)));
  if (usable.includes(false)) return;
  // Yellow kerbs belong to junctions of bigger roads; a side street's corner keeps white ones.
  const big = a.line.roadClass !== 'local' && b.line.roadClass !== 'local';
  const kerb: Surface = { ...look, kind: SURFACE.sidewalk, halfWidth: w, stop: 1, cross: Number(big) };
  const lifted = ([x, z]: [number, number], i: number): Point => [x, heights[i] + KERB_M, z];
  const backed = (p: [number, number], i: number) => aboveGround(ground, lifted(inwards(p, depth), i));
  let along = 0;
  for (let k = 0; k < last; k++) {
    const [p, q] = [corner.arc[k], corner.arc[k + 1]];
    const step = Math.hypot(q[0] - p[0], q[1] - p[1]);
    addPavement(
      mesh,
      [lifted(p, k), lifted(q, k + 1)],
      [backed(p, k), backed(q, k + 1)],
      true, [along, along + step], [kerb, kerb], w,
      [k === 0 && a.line.roadClass === 'local', k === last - 1 && b.line.roadClass === 'local'],
    );
    along += step;
  }
}

function litAt(road: Road, s: number): number {
  const i = road.stations.findIndex((p) => p.s >= s);
  return road.lit[i < 0 ? road.lit.length - 1 : i];
}

/** Side walls where a road stands above the ground, and decks, parapets and piers on bridges. */
function addStructures(mesh: RoadMesh, road: Road, ground: Ground, details: boolean): void {
  const { line, stations } = road;
  const w = line.halfWidth;
  const lift = LIFT_M[line.roadClass];
  const plain: Surface = { kind: SURFACE.structure, halfWidth: w, stop: 1000, cross: 0, ahead: 1, open: 1, lit: 0 };
  let sincePier = PIER_GAP_M / 2;
  for (let i = 0; i + 1 < stations.length; i++) {
    const a = stations[i];
    const b = stations[i + 1];
    const bridge = a.bridge && b.bridge;
    const start: Place = { across: 0, along: a.s, look: { ...plain, lit: road.lit[i] } };
    const finish: Place = { across: 0, along: b.s, look: { ...plain, lit: road.lit[i + 1] } };
    /** `p` runs along the road and back; `flip` turns the face to the other side. */
    const face = (p: readonly [Point, Point, Point, Point], flip: boolean) => {
      if (flip) mesh.quad([p[3], p[2], p[1], p[0]], [start, finish, finish, start]);
      else mesh.quad(p, [start, finish, finish, start]);
    };
    for (const side of [1, -1]) {
      const ya = edgeHeight(a, side) + lift;
      const yb = edgeHeight(b, side) + lift;
      const wall = (offset: number, topA: number, topB: number, lowA: number, lowB: number, facing: number) =>
        face([beside(a, offset, side, topA), beside(b, offset, side, topB), beside(b, offset, side, lowB), beside(a, offset, side, lowA)], facing * side < 0);
      if (bridge) {
        const outer = w + PARAPET_WIDTH_M;
        wall(outer, ya + PARAPET_M, yb + PARAPET_M, ya - DECK_M, yb - DECK_M, 1);
        wall(w, ya + PARAPET_M, yb + PARAPET_M, ya, yb, -1);
        face([beside(a, w, side, ya + PARAPET_M), beside(b, w, side, yb + PARAPET_M), beside(b, outer, side, yb + PARAPET_M), beside(a, outer, side, ya + PARAPET_M)], side < 0);
        continue;
      }
      if (!edgeOpen(road.junctions, side, (a.s + b.s) / 2)) continue;
      const [pa, pb] = [beside(a, w + 0.3, side, 0), beside(b, w + 0.3, side, 0)];
      const ga = ground.sample(pa[0], pa[2]);
      const gb = ground.sample(pb[0], pb[2]);
      const step = lift + (details ? 0.12 : LIGHT_STEP_M);
      if (ya - ga > step || yb - gb > step) wall(w, ya, yb, Math.min(ya, ga) - 0.4, Math.min(yb, gb) - 0.4, 1);
    }
    if (!bridge) continue;
    const under = (p: RoadStation, side: number) => beside(p, w + PARAPET_WIDTH_M, side, edgeHeight(p, side) + lift - DECK_M);
    face([under(a, 1), under(b, 1), under(b, -1), under(a, -1)], false);
    if (!details) continue;
    const span = b.s - a.s;
    for (let d = PIER_GAP_M - sincePier; d <= span; d += PIER_GAP_M) addPier(mesh, a, b, d / span, w, lift, ground, plain);
    sincePier = (sincePier + span) % PIER_GAP_M;
  }
}

function addPier(mesh: RoadMesh, a: RoadStation, b: RoadStation, t: number, w: number, lift: number, ground: Ground, look: Surface): void {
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
    const [p, q] = [0, Math.hypot(qx - px, qz - pz)].map((along): Place => ({ across: 0, along, look }));
    mesh.quad([[x + qx, foot, z + qz], [x + px, foot, z + pz], [x + px, top, z + pz], [x + qx, top, z + qz]], [q, p, p, q]);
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
  { details = true, cityOnly = false }: RoadOptions = {},
): THREE.BufferGeometry[] {
  const { grid } = ground;
  const tiles = new Map<string, RoadMesh>();
  const tileAt = (x: number, z: number) => {
    const key = `${Math.floor(x / TILE_M)}_${Math.floor(z / TILE_M)}`;
    let mesh = tiles.get(key);
    if (!mesh) tiles.set(key, (mesh = new RoadMesh()));
    return mesh;
  };
  const builtUp = (x: number, z: number) => {
    const { row, col } = sceneToGrid(grid, x, z);
    return landcover?.[Math.round(row) * grid.width + Math.round(col)] === BUILT_UP;
  };
  const dryLot = (x: number, z: number) => builtUp(x, z) && ground.channelAt(x, z) < 1;

  const junctions = findJunctions(lines);
  const roads = lines.map((line, id): Road | undefined => {
    const inCity = insideCity(ground, line.points[0]);
    if (cityOnly && !inCity) return undefined;
    // Country lanes are only seen from afar, where junction details would not show.
    const breaks = inCity || line.roadClass !== 'local' ? breaksAlong(junctions.lines[id]) : [];
    const stations = roadStations(line, ground, breaks, !details ? ERROR_M.light : inCity ? ERROR_M.city : ERROR_M.country);
    if (stations.length < 2) return undefined;
    const lamps = line.roadClass !== 'local';
    return { id, line, stations, junctions: junctions.lines[id], lit: stations.map((p) => Number(lamps && !p.bridge && builtUp(p.x, p.z))) };
  });

  for (const road of roads) {
    if (!road) continue;
    const { id, line, stations } = road;
    const mesh = tileAt(stations[0].x, stations[0].z);
    addCarriageway(mesh, road);
    addStructures(mesh, road, ground, details);
    if (details && line.roadClass !== 'local') {
      addSidewalks(mesh, road, ground, (p, side) => {
        const [x, , z] = beside(p, line.halfWidth + SIDEWALK_WIDTH_M / 2, side, 0);
        if (p.bridge || !dryLot(x, z)) return false;
        // The road that carries on from this one may touch the pavement's end; any other must stay clear of it.
        return index.edgeDistance(x, z, (segment) => segment.line !== id && !road.junctions.partners.has(segment.line)) > SIDEWALK_WIDTH_M / 2
          && index.edgeDistance(x, z, (segment) => road.junctions.partners.has(segment.line)) > SIDEWALK_WIDTH_M / 2 - 0.4;
      });
    }
  }
  const clear = (x: number, z: number) => dryLot(x, z) && index.edgeDistance(x, z) > 0.4;
  for (const corner of junctions.corners) {
    if (!details && !insideCity(ground, corner.tip)) continue;
    addCorner(tileAt(...corner.tip), corner, roads, ground, details ? clear : undefined);
  }
  return [...tiles.values()].map((mesh) => mesh.geometry());
}

export function createRoads(lines: RoadLine[], index: RoadIndex, ground: Ground, landcover?: Uint8Array, options?: RoadOptions): THREE.Group {
  const group = new THREE.Group();
  group.name = 'roads';
  const material = createRoadMaterial({ paint: options?.paint });
  group.userData.roadMaterial = material;
  for (const geometry of buildRoadGeometries(lines, index, ground, landcover, options)) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'roads';
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

/** Wet the roads and switch the street lamps' light on them, each from 0 to 1. */
export function setRoadsWeather(roads: THREE.Object3D, weather: RoadWeather): void {
  const material = roads.userData.roadMaterial as THREE.MeshStandardMaterial | undefined;
  if (material) setRoadWeather(material, weather);
}
