import type { GridInfo } from '../../src/geo/grid';
import { cellCenterScene } from '../../src/geo/grid';
import { CELL_LAND, CELL_RIVER, type FloodCells } from '../../src/hydrology/floodRun';

/** The water surface as a mesh: one vertex per 30 m cell, plus a margin so that water meets the ground cleanly. */
export interface WaterMesh {
  /** Vertex count. The first vertices are the flood cells in their own order; margin vertices follow. */
  count: number;
  /** Scene x and z per vertex. */
  xz: Float32Array;
  ground: Float32Array;
  /** 1 on land, falling to 0 away from the coast over the sea, where muddy water thins out into the bay. */
  strength: Float32Array;
  /** 1 where the vertex lies in the sea. */
  sea: Uint8Array;
  /** 1 on ground too steep for a thin sheet of water to count as a flood. */
  steep: Uint8Array;
  /** Largest height step to a neighbour in metres. The drawn ground can lie this far below the 30 m heights. */
  relief: Float32Array;
  indices: Uint32Array;
  /** Eight neighbours per vertex in NEIGHBOUR_STEPS order, -1 where there is none. */
  neighbours: Int32Array;
}

/** Shallower water than this on land is wet ground, not a flood. Thinner films look like brown ponds from the air. */
const MIN_DEPTH_CM = 8;
/** A thin sheet running down a slope steeper than this is runoff. Drawn as a flood it would look like a pond on a hillside. */
const RUNOFF_DEPTH_CM = 25;
const RUNOFF_SLOPE = 0.04;
const LAND_MARGIN_RINGS = 3;
/** Muddy water hugs the shore, and reaches much farther out from the mouths of rivers and canals. */
const SHORE_PLUME_RINGS = 7;
const MOUTH_PLUME_RINGS = 42;
const SHORE_STRENGTH = 0.55;
/** Row and column steps. East, south and south-east (0, 2 and 4) make the mesh triangles. */
const NEIGHBOUR_STEPS: readonly (readonly [number, number])[] = [[0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]];
/** Typical depth of a river that is level with its banks, used only to give the drawn current a speed. */
const BANKFULL_M = 3;
const ROUGHNESS = 0.05;
const MAX_SPEED_MPS = 3;

export function buildWaterMesh(cells: FloodCells, grid: GridInfo, heights: ArrayLike<number>, seaMask?: Uint8Array): WaterMesh {
  const { width, height } = grid;
  const vertexOf = new Int32Array(width * height).fill(-1);
  const vertices = Array.from(cells.cell);
  vertices.forEach((cell, vertex) => { vertexOf[cell] = vertex; });
  /** How muddy the sea is at each margin vertex, 1 at a river mouth. */
  const mud = new Map<number, number>();
  const spread = (from: number[], rings: number, allowed: (cell: number) => boolean, reached?: (cell: number, ring: number) => void) => {
    const visited = new Set(from);
    let edge = from;
    for (let ring = 1; ring <= rings; ring += 1) {
      const next: number[] = [];
      for (const cell of edge) {
        const row = Math.floor(cell / width);
        const col = cell % width;
        for (const [dr, dc] of NEIGHBOUR_STEPS) {
          const r = row + dr;
          const c = col + dc;
          const other = r * width + c;
          if (r < 0 || r >= height || c < 0 || c >= width || visited.has(other) || !allowed(other)) continue;
          visited.add(other);
          next.push(other);
          reached?.(other, ring);
          if (vertexOf[other] >= 0) continue;
          vertexOf[other] = vertices.length;
          vertices.push(other);
        }
      }
      edge = next;
    }
  };
  const isSea = (cell: number) => Boolean(seaMask?.[cell]);
  const thicken = (rings: number, strongest: number, power: number) => (cell: number, ring: number) => {
    mud.set(cell, Math.max(mud.get(cell) ?? 0, strongest * (1 - ring / (rings + 1)) ** power));
  };
  const own = Array.from(cells.cell);
  spread(own, LAND_MARGIN_RINGS, (cell) => vertexOf[cell] < 0);
  spread(own, SHORE_PLUME_RINGS, isSea, thicken(SHORE_PLUME_RINGS, SHORE_STRENGTH, 1.3));
  spread(own.filter((_, vertex) => cells.kind[vertex] !== CELL_LAND), MOUTH_PLUME_RINGS, isSea, thicken(MOUTH_PLUME_RINGS, 1, 1.6));

  const count = vertices.length;
  const xz = new Float32Array(count * 2);
  const ground = new Float32Array(count);
  const strength = new Float32Array(count).fill(1);
  const sea = new Uint8Array(count);
  const neighbours = new Int32Array(count * 8).fill(-1);
  const indices: number[] = [];
  vertices.forEach((cell, vertex) => {
    const row = Math.floor(cell / width);
    const col = cell % width;
    const [x, z] = cellCenterScene(grid, row, col);
    xz[vertex * 2] = x;
    xz[vertex * 2 + 1] = z;
    ground[vertex] = vertex < cells.cell.length ? cells.ground[vertex] : heights[cell];
    if (vertex >= cells.cell.length && isSea(cell)) {
      sea[vertex] = 1;
      strength[vertex] = mud.get(cell) ?? 0;
    }
    NEIGHBOUR_STEPS.forEach(([dr, dc], step) => {
      const r = row + dr;
      const c = col + dc;
      if (r >= 0 && r < height && c >= 0 && c < width) neighbours[vertex * 8 + step] = vertexOf[r * width + c];
    });
    const east = neighbours[vertex * 8];
    const south = neighbours[vertex * 8 + 2];
    const corner = neighbours[vertex * 8 + 4];
    if (east >= 0 && south >= 0 && corner >= 0) indices.push(vertex, south, east, east, south, corner);
  });
  const steep = new Uint8Array(count);
  for (let vertex = 0; vertex < cells.cell.length; vertex += 1) {
    const drop = (one: number, two: number) => {
      const a = neighbours[vertex * 8 + one];
      const b = neighbours[vertex * 8 + two];
      return a >= 0 && b >= 0 ? (ground[a] - ground[b]) / (2 * grid.cellSize) : 0;
    };
    if (Math.hypot(drop(0, 1), drop(2, 3)) > RUNOFF_SLOPE) steep[vertex] = 1;
  }
  const relief = new Float32Array(count);
  neighbours.forEach((other, index) => {
    const vertex = index >> 3;
    if (other >= 0) relief[vertex] = Math.max(relief[vertex], Math.abs(ground[vertex] - ground[other]));
  });
  return { count, xz, ground, strength, sea, steep, relief, indices: Uint32Array.from(indices), neighbours };
}

/**
 * Turn one saved frame into surface heights. Water runs on, level, into its dry neighbours but stays below their
 * ground, so the shoreline falls where the drawn ground rises through the water. Vertices far from water end up
 * underground, deeper on steep land, where the drawn ground dips well below the 30 m heights.
 */
export function waterLevels(
  mesh: WaterMesh, cells: FloodCells, frame: Int16Array, tideM: number, level: Float32Array = new Float32Array(mesh.count),
): Float32Array {
  const { count, ground, sea, relief, neighbours } = mesh;
  const wet = new Uint8Array(count);
  let edge: number[] = [];
  for (let vertex = 0; vertex < frame.length; vertex += 1) {
    if (cells.kind[vertex] === CELL_LAND && frame[vertex] < (mesh.steep[vertex] === 1 ? RUNOFF_DEPTH_CM : MIN_DEPTH_CM)) continue;
    level[vertex] = ground[vertex] + frame[vertex] / 100;
    wet[vertex] = 1;
    edge.push(vertex);
  }
  for (let ring = 0; ring < LAND_MARGIN_RINGS; ring += 1) {
    const next = new Set<number>();
    for (const vertex of edge) {
      for (let step = 0; step < 8; step += 1) {
        const other = neighbours[vertex * 8 + step];
        if (other >= 0 && wet[other] === 0 && sea[other] === 0) next.add(other);
      }
    }
    for (const vertex of next) {
      let sum = 0;
      let wetNeighbours = 0;
      for (let step = 0; step < 8; step += 1) {
        const other = neighbours[vertex * 8 + step];
        if (other >= 0 && wet[other] === 1) { sum += level[other]; wetNeighbours += 1; }
      }
      // Uphill the water ends level against the slope. Downhill it has not arrived, so it has to stay out of sight.
      const reached = sum / wetNeighbours;
      level[vertex] = reached < ground[vertex] ? Math.min(reached, ground[vertex] - 0.04) : ground[vertex] - 0.04 - Math.max(0, relief[vertex] - 1) / 2;
    }
    edge = [...next];
    for (const vertex of edge) wet[vertex] = 1;
  }
  for (let vertex = 0; vertex < count; vertex += 1) {
    if (sea[vertex] === 1) level[vertex] = tideM + 0.05;
    else if (wet[vertex] === 0) level[vertex] = ground[vertex] - 1 - 2 * relief[vertex];
  }
  return level;
}

/**
 * The middle one of the levels at and around each wet cell. Single cells beside a river can hold water a metre lower
 * than everything around them, and the current would seem to pour into each of them from all sides.
 */
function calmLevels(mesh: WaterMesh, level: Float32Array, isWet: (vertex: number) => boolean, count: number): Float32Array {
  const calm = new Float32Array(count);
  const near = new Float32Array(9);
  for (let vertex = 0; vertex < count; vertex += 1) {
    if (!isWet(vertex)) continue;
    let size = 0;
    for (let step = -1; step < 8; step += 1) {
      const other = step < 0 ? vertex : mesh.neighbours[vertex * 8 + step];
      if (other < 0 || other >= count || !isWet(other)) continue;
      let place = size;
      while (place > 0 && near[place - 1] > level[other]) { near[place] = near[place - 1]; place -= 1; }
      near[place] = level[other];
      size += 1;
    }
    // Beside only a few wet cells there is nothing to tell an odd one by.
    calm[vertex] = size < 5 ? level[vertex] : (near[(size - 1) >> 1] + near[size >> 1]) / 2;
  }
  return calm;
}

/** Current in m/s towards lower water, from the surface slope with Manning's formula. Two numbers per vertex, x then z. */
export function flowVectors(
  mesh: WaterMesh, cells: FloodCells, level: Float32Array, frame: Int16Array, out: Float32Array = new Float32Array(mesh.count * 2),
): Float32Array {
  const { neighbours, xz } = mesh;
  const depthM = (vertex: number): number => frame[vertex] / 100 + (cells.kind[vertex] === CELL_RIVER ? BANKFULL_M : 0);
  out.fill(0);
  const calm = calmLevels(mesh, level, (vertex) => depthM(vertex) * 100 >= MIN_DEPTH_CM, frame.length);
  for (let vertex = 0; vertex < frame.length; vertex += 1) {
    const depth = depthM(vertex);
    if (depth * 100 < MIN_DEPTH_CM) continue;
    let dropX = 0;
    let dropZ = 0;
    let runX = 0;
    let runZ = 0;
    for (let step = 0; step < 8; step += 1) {
      const other = neighbours[vertex * 8 + step];
      if (other < 0 || other >= frame.length || depthM(other) * 100 < MIN_DEPTH_CM) continue;
      const dx = xz[other * 2] - xz[vertex * 2];
      const dz = xz[other * 2 + 1] - xz[vertex * 2 + 1];
      const drop = calm[vertex] - calm[other];
      dropX += drop * dx;
      dropZ += drop * dz;
      runX += dx * dx;
      runZ += dz * dz;
    }
    const slopeX = runX > 0 ? dropX / runX : 0;
    const slopeZ = runZ > 0 ? dropZ / runZ : 0;
    const slope = Math.hypot(slopeX, slopeZ);
    if (slope < 1e-6) continue;
    const speed = Math.min(MAX_SPEED_MPS, depth ** (2 / 3) * Math.sqrt(slope) / ROUGHNESS);
    out[vertex * 2] = slopeX / slope * speed;
    out[vertex * 2 + 1] = slopeZ / slope * speed;
  }
  return out;
}
