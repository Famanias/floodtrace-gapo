import * as THREE from 'three';
import type { CityHeader, Ground } from '../src/geo/ground';
import { citySampleScene } from '../src/geo/ground';
import { cellCenterScene } from '../src/geo/grid';
import type { RoadLine } from './roadNetwork';

/**
 * Largest height error, in metres, that the city mesh may leave out when it merges triangles. Roads and
 * rivers need a close fit, and so does low ground, where shallow floodwater shows small errors.
 */
const CLOSE_ERROR_M = 0.08;
const LOW_GROUND_ERROR_M = 0.12;
const LOW_GROUND_M = 15;
const HILL_ERROR_M = 0.6;
/** Longest triangle side in fine samples. 8 samples is 30 m, so no part is coarser than the 30 m mesh. */
const CITY_MAX_SPAN = 8;
/** The city mesh is split this many times per side so that off-screen parts are skipped. */
const CITY_CHUNKS = 8;
const SKIRT_M = 1.5;
/** Blocks of this many 30 m cells per side merge where the ground allows it. */
const BLOCK = 4;
const BLOCK_ERROR_M = 1.3;
/** Merged blocks may miss by twice as much at this distance past the city square, three times at twice that, and so on. */
const FAR_M = 1500;

/**
 * Triangles for the 30 m mesh around the hole. Blocks of cells that stay within `errorM` of the ground become a fan
 * around their middle. A fan keeps every point on a side shared with single cells or the city mesh, so nothing cracks.
 */
export function baseTriangles(ground: Ground, errorM: number): number[] {
  const { grid, heights } = ground;
  const { width, height } = grid;
  const hole = ground.city?.header;
  const inHole = (row: number, col: number) =>
    hole !== undefined && row >= hole.row0 && row < hole.row0 + hole.cells && col >= hole.col0 && col < hole.col0 + hole.cells;
  const rows = Math.ceil((height - 1) / BLOCK);
  const cols = Math.ceil((width - 1) / BLOCK);
  const half = BLOCK / 2;

  /** Errors matter less far from the city square, where nobody stands close. */
  const allowed = (row: number, col: number): number => {
    if (!hole) return errorM;
    const past = Math.max(hole.row0 - row, row - hole.row0 - hole.cells, hole.col0 - col, col - hole.col0 - hole.cells, 0);
    return errorM * (1 + (past * grid.cellSize) / FAR_M);
  };
  const fits = (row: number, col: number): boolean => {
    if (row + BLOCK > height - 1 || col + BLOCK > width - 1) return false;
    for (const r of [row, row + BLOCK - 1]) for (const c of [col, col + BLOCK - 1]) if (inHole(r, c)) return false;
    const limit = allowed(row, col);
    const at = (r: number, c: number) => heights[(row + half + r) * width + col + half + c]!;
    for (let r = -half; r <= half; r++) {
      for (let c = -half; c <= half; c++) {
        const reach = Math.max(Math.abs(r), Math.abs(c)) / half;
        if (reach === 0) continue;
        // Where the line from the middle through this point meets the block's side.
        const er = r / reach;
        const ec = c / reach;
        const side = Math.abs(er) === half
          ? at(er, -half) + ((at(er, half) - at(er, -half)) * (ec + half)) / BLOCK
          : at(-half, ec) + ((at(half, ec) - at(-half, ec)) * (er + half)) / BLOCK;
        if (Math.abs(at(0, 0) * (1 - reach) + side * reach - at(r, c)) > limit) return false;
      }
    }
    return true;
  };
  const merged = new Uint8Array(rows * cols);
  if (errorM > 0) for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) merged[r * cols + c] = fits(r * BLOCK, c * BLOCK) ? 1 : 0;
  const isMerged = (r: number, c: number) => r < 0 || c < 0 || r >= rows || c >= cols || merged[r * cols + c] === 1;

  const index: number[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const row = r * BLOCK;
      const col = c * BLOCK;
      if (merged[r * cols + c]) {
        const rim: number[] = [];
        const side = (fromRow: number, fromCol: number, stepRow: number, stepCol: number, whole: boolean) => {
          for (let k = 0; k < BLOCK; k += whole ? BLOCK : 1) rim.push((fromRow + stepRow * k) * width + fromCol + stepCol * k);
        };
        side(row, col, 1, 0, isMerged(r, c - 1));
        side(row + BLOCK, col, 0, 1, isMerged(r + 1, c));
        side(row + BLOCK, col + BLOCK, -1, 0, isMerged(r, c + 1));
        side(row, col + BLOCK, 0, -1, isMerged(r - 1, c));
        const middle = (row + half) * width + col + half;
        rim.forEach((point, k) => index.push(middle, point, rim[(k + 1) % rim.length]!));
        continue;
      }
      for (let y = row; y < Math.min(row + BLOCK, height - 1); y++) {
        for (let x = col; x < Math.min(col + BLOCK, width - 1); x++) {
          if (inHole(y, x)) continue;
          const i = y * width + x;
          index.push(i, i + width, i + 1, i + 1, i + width, i + width + 1);
        }
      }
    }
  }
  return index;
}

/**
 * The 30 m ground mesh, leaving a hole where the fine city square is drawn. `errorScale` above 1 merges flat parts,
 * for devices with weak graphics.
 */
export function buildBaseGeometry(ground: Ground, errorScale = 1): THREE.BufferGeometry {
  const { grid, heights } = ground;
  const { width, height } = grid;
  const normal = new THREE.Vector3();
  const slot = new Int32Array(width * height).fill(-1);
  const used: number[] = [];
  const index = baseTriangles(ground, errorScale > 1 ? BLOCK_ERROR_M * errorScale : 0).map((i) => {
    if (slot[i]! < 0) slot[i] = used.push(i) - 1;
    return slot[i]!;
  });
  const positions = new Float32Array(used.length * 3);
  const normals = new Float32Array(used.length * 3);
  used.forEach((i, vertex) => {
    const [x, z] = cellCenterScene(grid, Math.floor(i / width), i % width);
    positions.set([x, heights[i] ?? 0, z], vertex * 3);
    // From the heights rather than the faces, so the edge of the hole shades like the city mesh beside it.
    sampleNormal(heights, width, height, grid.cellSize, i, normal);
    normals.set([normal.x, normal.y, normal.z], vertex * 3);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setIndex(index);
  return geometry;
}

/**
 * Height error left behind at each sample if the triangle whose longest side it halves is not split.
 *
 * The square is a hierarchy of right triangles. Each one splits at the middle of its longest side, and an
 * error is never smaller than that of the triangles below it, so neighbours always split together and the
 * mesh has no cracks.
 */
export function triangleErrors(heights: Float32Array, size: number, maxSpan: number, importance?: (i: number) => number): Float32Array {
  const errors = new Float32Array(size * size);
  const last = size - 1;
  const miss = (i: number, step: number) => Math.abs((heights[i - step] + heights[i + step]) / 2 - heights[i]) * (importance ? importance(i) : 1);
  const at = (row: number, col: number) => (row < 0 || col < 0 || row > last || col > last ? 0 : errors[row * size + col]);
  for (let half = 1; half <= last / 2; half *= 2) {
    const span = half * 2;
    const quarter = half / 2;
    const force = span > maxSpan;
    // Longest side along a row or column, middle at an odd multiple of `half` on one axis.
    for (let row = 0; row <= last; row += half) {
      const oddRow = (row / half) % 2 === 1;
      for (let col = oddRow ? 0 : half; col <= last; col += span) {
        const i = row * size + col;
        const step = oddRow ? half * size : half;
        let error = force ? Infinity : miss(i, step);
        if (half > 1) {
          error = Math.max(error, at(row - quarter, col - quarter), at(row - quarter, col + quarter), at(row + quarter, col - quarter), at(row + quarter, col + quarter));
        }
        errors[i] = error;
      }
    }
    // Longest side along a diagonal, middle at the centre of a square of side `span`.
    for (let row = half; row < last; row += span) {
      for (let col = half; col < last; col += span) {
        const i = row * size + col;
        const main = ((row - half) / span + (col - half) / span) % 2 === 0;
        const step = main ? half * size + half : half * size - half;
        errors[i] = Math.max(
          force ? Infinity : miss(i, step),
          at(row - half, col), at(row + half, col), at(row, col - half), at(row, col + half),
        );
      }
    }
  }
  return errors;
}

/** Visit every triangle kept at `maxError`, as sample indices in upward-facing order. */
export function visitTriangles(errors: Float32Array, size: number, maxError: number, emit: (a: number, b: number, c: number) => void): void {
  const last = size - 1;
  // Corners as (row, col) pairs: the ends of the longest side, then the right-angled corner.
  const visit = (ar: number, ac: number, br: number, bc: number, cr: number, cc: number): void => {
    const mr = (ar + br) / 2;
    const mc = (ac + bc) / 2;
    if (Math.abs(ar - cr) + Math.abs(ac - cc) > 1 && errors[mr * size + mc] > maxError) {
      visit(cr, cc, ar, ac, mr, mc);
      visit(br, bc, cr, cc, mr, mc);
    } else {
      emit(ar * size + ac, br * size + bc, cr * size + cc);
    }
  };
  // Rows grow to +Z and columns to +X, so these two windings face +Y.
  visit(0, 0, last, last, 0, last);
  visit(last, last, 0, 0, last, 0);
}

/**
 * Turn the diagonal of smallest squares where the two other corners lie lower. Without this, every other square on a
 * narrow ditch would join its two banks with a ridge straight through the water. Changes `triangles`, a flat list of
 * corners with the two ends of the longest side first. Only squares made of two smallest triangles can turn.
 */
export function openDitches(triangles: number[], heights: Float32Array, channel: Uint8Array, size: number): void {
  const across = (k: number) => triangles[k]! + triangles[k + 1]! - triangles[k + 2]!;
  const candidates: number[] = [];
  const present = new Set<number>();
  // A triangle is known by its longest side and the corner opposite to it. The square's own side tells which it is.
  const key = (corner: number, opposite: number) => corner * 4 + (opposite > corner ? 2 : 0) + (Math.abs(opposite - corner) === size + 1 ? 1 : 0);
  for (let k = 0; k < triangles.length; k += 3) {
    const [a, b, c] = [triangles[k]!, triangles[k + 1]!, triangles[k + 2]!];
    const smallest = Math.abs(Math.floor(a / size) - Math.floor(b / size)) === 1 && Math.abs((a % size) - (b % size)) === 1;
    if (!smallest || !(channel[a]! || channel[b]! || channel[c]!)) continue;
    candidates.push(k);
    present.add(key(c, across(k)));
  }
  for (const k of candidates) {
    const [a, b, c] = [triangles[k]!, triangles[k + 1]!, triangles[k + 2]!];
    const d = across(k);
    if (present.has(key(d, c)) && heights[c]! + heights[d]! < heights[a]! + heights[b]!) triangles[k + 1] = d;
  }
}

function sampleNormal(heights: Float32Array, width: number, height: number, step: number, i: number, out: THREE.Vector3): void {
  const row = Math.floor(i / width);
  const col = i - row * width;
  const w = col > 0 ? i - 1 : i;
  const e = col < width - 1 ? i + 1 : i;
  const n = row > 0 ? i - width : i;
  const s = row < height - 1 ? i + width : i;
  out.set(-(heights[e] - heights[w]) / ((e - w) * step), 1, -(heights[s] - heights[n]) / (((s - n) / width) * step)).normalize();
}

/** Adaptive meshes of the fine city square: small triangles on banks and road cuts, large ones on flat ground. */
export function buildCityGeometries(ground: Ground, roads: RoadLine[] = [], errorScale = 1): THREE.BufferGeometry[] {
  if (!ground.city) return [];
  const { header, channel } = ground.city;
  const { size, cellSize } = header;
  const heights = alignEdges(ground.city.heights, header, ground);
  const onRoad = markRoads(ground, header, roads);
  // Errors are measured in multiples of what each place allows.
  const errors = triangleErrors(heights, size, CITY_MAX_SPAN, (i) => {
    // Looser ground than this would show through the roads, which lie 0.16 m above it.
    if (onRoad[i]) return 1 / (CLOSE_ERROR_M * Math.min(1.5, errorScale));
    if (channel[i]) return 1 / (CLOSE_ERROR_M * errorScale);
    return 1 / ((heights[i] < LOW_GROUND_M ? LOW_GROUND_ERROR_M : HILL_ERROR_M) * errorScale);
  });
  const chunkSpan = (size - 1) / CITY_CHUNKS;
  const chunks = Array.from({ length: CITY_CHUNKS * CITY_CHUNKS }, () => [] as number[]);
  const triangles: number[] = [];
  visitTriangles(errors, size, 1, (a, b, c) => triangles.push(a, b, c));
  openDitches(triangles, heights, channel, size);
  for (let k = 0; k < triangles.length; k += 3) {
    const [a, b, c] = [triangles[k], triangles[k + 1], triangles[k + 2]];
    const row = (Math.floor(a / size) + Math.floor(b / size) + Math.floor(c / size)) / 3;
    const col = ((a % size) + (b % size) + (c % size)) / 3;
    chunks[Math.floor(row / chunkSpan) * CITY_CHUNKS + Math.floor(col / chunkSpan)].push(a, b, c);
  }

  const [x0, z0] = citySampleScene(ground.grid, header, 0, 0);
  const normal = new THREE.Vector3();
  const slot = new Int32Array(size * size).fill(-1);
  return chunks.filter((chunk) => chunk.length > 0).map((chunk) => {
    const used: number[] = [];
    const index = chunk.map((i) => {
      if (slot[i] < 0) {
        slot[i] = used.length;
        used.push(i);
      }
      return slot[i];
    });
    const positions: number[] = [];
    const normals: number[] = [];
    for (const i of used) {
      positions.push(x0 + (i % size) * cellSize, heights[i], z0 + Math.floor(i / size) * cellSize);
      sampleNormal(heights, size, size, cellSize, i, normal);
      normals.push(normal.x, normal.y, normal.z);
    }
    for (const i of used) slot[i] = -1;
    addSkirt(positions, normals, index, used, size);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geometry.setIndex(index);
    geometry.computeBoundingSphere();
    return geometry;
  });
}

/** Flag the fine samples under and right beside the carriageways. */
function markRoads(ground: Ground, header: CityHeader, roads: RoadLine[]): Uint8Array {
  const { size, cellSize } = header;
  const [x0, z0] = citySampleScene(ground.grid, header, 0, 0);
  const out = new Uint8Array(size * size);
  for (const { points, halfWidth } of roads) {
    const reach = Math.ceil((halfWidth + cellSize) / cellSize);
    for (let i = 0; i + 1 < points.length; i++) {
      const [ax, az] = points[i];
      const [bx, bz] = points[i + 1];
      const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / cellSize));
      for (let k = 0; k <= steps; k++) {
        const col = Math.round((ax + ((bx - ax) * k) / steps - x0) / cellSize);
        const row = Math.round((az + ((bz - az) * k) / steps - z0) / cellSize);
        for (let r = Math.max(0, row - reach); r <= Math.min(size - 1, row + reach); r++) {
          for (let c = Math.max(0, col - reach); c <= Math.min(size - 1, col + reach); c++) out[r * size + c] = 1;
        }
      }
    }
  }
  return out;
}

/** Put the outer edge exactly on the 30 m mesh, free of the rounding in the stored heights. */
function alignEdges(source: Float32Array, header: CityHeader, ground: Ground): Float32Array {
  const heights = source.slice();
  const { size, row0, col0, cells } = header;
  const factor = (size - 1) / cells;
  const base = (row: number, col: number) => ground.heights[(row0 + row) * ground.grid.width + col0 + col];
  for (let i = 0; i < size; i++) {
    const cell = Math.min(cells - 1, Math.floor(i / factor));
    const t = i / factor - cell;
    heights[i] = base(0, cell) * (1 - t) + base(0, cell + 1) * t;
    heights[(size - 1) * size + i] = base(cells, cell) * (1 - t) + base(cells, cell + 1) * t;
    heights[i * size] = base(cell, 0) * (1 - t) + base(cell + 1, 0) * t;
    heights[i * size + size - 1] = base(cell, cells) * (1 - t) + base(cell + 1, cells) * t;
  }
  return heights;
}

/** Hang a short wall from the outer edge so rounding on the graphics card cannot open pinholes there. */
function addSkirt(positions: number[], normals: number[], index: number[], used: number[], size: number): void {
  const last = size - 1;
  const edges: Array<[(row: number, col: number) => boolean, (row: number, col: number) => number]> = [
    [(row) => row === 0, (_row, col) => -col],
    [(row) => row === last, (_row, col) => col],
    [(_row, col) => col === 0, (row) => row],
    [(_row, col) => col === last, (row) => -row],
  ];
  for (const [onEdge, order] of edges) {
    const line = used
      .map((i, v) => ({ v, row: Math.floor(i / size), col: i % size }))
      .filter(({ row, col }) => onEdge(row, col))
      .sort((a, b) => order(a.row, a.col) - order(b.row, b.col));
    for (let k = 0; k + 1 < line.length; k++) {
      const [a, b] = [line[k].v, line[k + 1].v];
      const base = positions.length / 3;
      for (const v of [a, b]) {
        positions.push(positions[v * 3], positions[v * 3 + 1] - SKIRT_M, positions[v * 3 + 2]);
        normals.push(normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2]);
      }
      index.push(a, base, b, b, base, base + 1);
    }
  }
}
