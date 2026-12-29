import * as THREE from 'three';
import type { CityHeader, Ground } from '../src/geo/ground';
import { citySampleScene } from '../src/geo/ground';
import { cellCenterScene } from '../src/geo/grid';

/** Largest height error, in metres, that the city mesh may leave out when it merges triangles. */
const CITY_MESH_ERROR_M = 0.12;
/** Longest triangle side in fine samples. 8 samples is 30 m, so no part is coarser than the 30 m mesh. */
const CITY_MAX_SPAN = 8;
/** The city mesh is split this many times per side so that off-screen parts are skipped. */
const CITY_CHUNKS = 8;
const SKIRT_M = 1.5;

/** The 30 m ground mesh, leaving a hole where the fine city square is drawn. */
export function buildBaseGeometry(ground: Ground): THREE.BufferGeometry {
  const { grid, heights } = ground;
  const { width, height } = grid;
  const hole = ground.city?.header;
  const positions = new Float32Array(width * height * 3);
  const normals = new Float32Array(width * height * 3);
  const normal = new THREE.Vector3();
  const index: number[] = [];
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const i = row * width + col;
      const [x, z] = cellCenterScene(grid, row, col);
      positions.set([x, heights[i] ?? 0, z], i * 3);
      // From the heights rather than the faces, so the edge of the hole shades like the city mesh beside it.
      sampleNormal(heights, width, height, grid.cellSize, i, normal);
      normals.set([normal.x, normal.y, normal.z], i * 3);
      if (row === height - 1 || col === width - 1) continue;
      if (hole && row >= hole.row0 && row < hole.row0 + hole.cells && col >= hole.col0 && col < hole.col0 + hole.cells) continue;
      index.push(i, i + width, i + 1, i + 1, i + width, i + width + 1);
    }
  }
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
export function triangleErrors(heights: Float32Array, size: number, maxSpan: number): Float32Array {
  const errors = new Float32Array(size * size);
  const last = size - 1;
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
        let error = force ? Infinity : Math.abs((heights[i - step] + heights[i + step]) / 2 - heights[i]);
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
          force ? Infinity : Math.abs((heights[i - step] + heights[i + step]) / 2 - heights[i]),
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
export function buildCityGeometries(ground: Ground, maxError = CITY_MESH_ERROR_M): THREE.BufferGeometry[] {
  if (!ground.city) return [];
  const { header } = ground.city;
  const { size, cellSize } = header;
  const heights = alignEdges(ground.city.heights, header, ground);
  const errors = triangleErrors(heights, size, CITY_MAX_SPAN);
  const chunkSpan = (size - 1) / CITY_CHUNKS;
  const chunks = Array.from({ length: CITY_CHUNKS * CITY_CHUNKS }, () => [] as number[]);
  visitTriangles(errors, size, maxError, (a, b, c) => {
    const row = (Math.floor(a / size) + Math.floor(b / size) + Math.floor(c / size)) / 3;
    const col = ((a % size) + (b % size) + (c % size)) / 3;
    chunks[Math.floor(row / chunkSpan) * CITY_CHUNKS + Math.floor(col / chunkSpan)].push(a, b, c);
  });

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
