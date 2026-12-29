import type { GridInfo } from '../../src/geo/grid';
import { cellCenterScene } from '../../src/geo/grid';
import { CELL_LAND, type FloodCells } from '../../src/hydrology/floodRun';

/** The water surface as a mesh: one vertex per 30 m cell, plus a margin so that water meets the ground cleanly. */
export interface WaterMesh {
  /** Vertex count. The first vertices are the flood cells in their own order; margin vertices follow. */
  count: number;
  /** Scene x and z per vertex. */
  xz: Float32Array;
  ground: Float32Array;
  /** 1 where the vertex lies in the sea, which has its own surface. */
  sea: Uint8Array;
  indices: Uint32Array;
  /** Eight neighbours per vertex, -1 where there is none. East, west, south and north come first. */
  neighbours: Int32Array;
}

export interface WaterLevels {
  /** Surface height per vertex. */
  level: Float32Array;
  /** 1 where water may be drawn, 0 where the vertex is far from any. */
  wet: Float32Array;
}

/** Shallower water than this on land is wet ground, not a flood. */
const MIN_DEPTH_CM = 3;
const MARGIN_RINGS = 3;
const NEIGHBOUR_STEPS: readonly (readonly [number, number])[] = [[0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]];

export function buildWaterMesh(cells: FloodCells, grid: GridInfo, heights: ArrayLike<number>, seaMask?: Uint8Array): WaterMesh {
  const { width, height } = grid;
  const vertexOf = new Int32Array(width * height).fill(-1);
  const vertices = Array.from(cells.cell);
  vertices.forEach((cell, vertex) => { vertexOf[cell] = vertex; });
  let ringStart = 0;
  for (let ring = 0; ring < MARGIN_RINGS; ring += 1) {
    const ringEnd = vertices.length;
    for (let vertex = ringStart; vertex < ringEnd; vertex += 1) {
      const row = Math.floor(vertices[vertex] / width);
      const col = vertices[vertex] % width;
      for (const [dr, dc] of NEIGHBOUR_STEPS) {
        const r = row + dr;
        const c = col + dc;
        if (r < 0 || r >= height || c < 0 || c >= width || vertexOf[r * width + c] >= 0) continue;
        vertexOf[r * width + c] = vertices.length;
        vertices.push(r * width + c);
      }
    }
    ringStart = ringEnd;
  }

  const count = vertices.length;
  const xz = new Float32Array(count * 2);
  const ground = new Float32Array(count);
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
    sea[vertex] = vertex >= cells.cell.length && seaMask?.[cell] ? 1 : 0;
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
  return { count, xz, ground, sea, indices: Uint32Array.from(indices), neighbours };
}

/**
 * Turn one saved frame into surface heights. Water runs on, level, into its dry neighbours but stays below their
 * ground, so the shoreline falls where the drawn ground rises through the water.
 */
export function waterLevels(mesh: WaterMesh, cells: FloodCells, frame: Int16Array, out?: WaterLevels): WaterLevels {
  const { count, ground, sea, neighbours } = mesh;
  const level = out?.level ?? new Float32Array(count);
  const wet = out?.wet ?? new Float32Array(count);
  wet.fill(0);
  let edge: number[] = [];
  for (let vertex = 0; vertex < frame.length; vertex += 1) {
    if (cells.kind[vertex] === CELL_LAND && frame[vertex] < MIN_DEPTH_CM) continue;
    level[vertex] = ground[vertex] + frame[vertex] / 100;
    wet[vertex] = 1;
    edge.push(vertex);
  }
  for (let ring = 0; ring < MARGIN_RINGS; ring += 1) {
    const next: number[] = [];
    const seen = new Set<number>();
    for (const vertex of edge) {
      for (let step = 0; step < 8; step += 1) {
        const other = neighbours[vertex * 8 + step];
        if (other >= 0 && wet[other] === 0) seen.add(other);
      }
    }
    for (const vertex of seen) {
      let sum = 0;
      let wetNeighbours = 0;
      for (let step = 0; step < 8; step += 1) {
        const other = neighbours[vertex * 8 + step];
        if (other >= 0 && wet[other] === 1) { sum += level[other]; wetNeighbours += 1; }
      }
      level[vertex] = Math.min(sum / wetNeighbours, sea[vertex] ? -0.3 : ground[vertex] - 0.04);
      next.push(vertex);
    }
    for (const vertex of next) wet[vertex] = 1;
    edge = next;
  }
  for (let vertex = 0; vertex < count; vertex += 1) if (wet[vertex] === 0) level[vertex] = ground[vertex] - 1;
  return { level, wet };
}

/** Flow in m/s towards lower water, from the surface slope with Manning's formula. Two numbers per vertex, x then z. */
export function flowVectors(mesh: WaterMesh, levels: WaterLevels, frame: Int16Array, out = new Float32Array(mesh.count * 2)): Float32Array {
  const { neighbours, xz } = mesh;
  const { level } = levels;
  out.fill(0);
  const spacing = Math.abs(xz[neighbours[0] * 2] - xz[0]) || 30;
  const slopeAlong = (vertex: number, forward: number, back: number): number => {
    const ahead = neighbours[vertex * 8 + forward];
    const behind = neighbours[vertex * 8 + back];
    const usable = (other: number) => other >= 0 && other < frame.length && frame[other] >= MIN_DEPTH_CM;
    const here = level[vertex];
    if (usable(ahead) && usable(behind)) return (level[behind] - level[ahead]) / (2 * spacing);
    if (usable(ahead)) return (here - level[ahead]) / spacing;
    if (usable(behind)) return (level[behind] - here) / spacing;
    return 0;
  };
  for (let vertex = 0; vertex < frame.length; vertex += 1) {
    const depth = frame[vertex] / 100;
    if (depth * 100 < MIN_DEPTH_CM) continue;
    const slopeX = slopeAlong(vertex, 0, 1);
    const slopeZ = slopeAlong(vertex, 2, 3);
    const slope = Math.hypot(slopeX, slopeZ);
    if (slope < 1e-6) continue;
    const speed = Math.min(3, Math.pow(depth, 2 / 3) * Math.sqrt(slope) / 0.05);
    out[vertex * 2] = slopeX / slope * speed;
    out[vertex * 2 + 1] = slopeZ / slope * speed;
  }
  return out;
}
