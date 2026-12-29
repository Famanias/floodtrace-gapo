import { AssetFormatError } from '../data/errors';
import type { GridInfo } from './grid';
import { sceneToGrid } from './grid';

/** Header of the fine ground square near the city, written by the pipeline's `ground` stage. */
export interface CityHeader {
  /** Samples per side. Samples sit on grid points, and every eighth one is a 30 m cell centre. */
  size: number;
  cellSize: number;
  /** Easting of the first column and northing of the first row, in the scene's UTM zone. */
  west: number;
  north: number;
  /** The 30 m cell that the first sample sits on, and the number of 30 m cells per side. */
  row0: number;
  col0: number;
  cells: number;
  heightScale: number;
  heightOffset: number;
  /** Channel mask value at the water's edge; higher values are river bed. */
  bedMask: number;
  waterVertices: number;
}

export interface CityGround {
  header: CityHeader;
  /** Metres above sea level, rows north to south. */
  heights: Float32Array;
  /** 0 ordinary ground, 1 to bedMask-1 river bank, bedMask to 255 river bed. */
  channel: Uint8Array;
}

export interface Ground {
  /** Height in metres of the drawn ground at scene x/z, river channels included. */
  sample: (x: number, z: number) => number;
  /** River channel mask at scene x/z: 0 away from rivers, bedMask and above in the water. */
  channelAt: (x: number, z: number) => number;
  grid: GridInfo;
  heights: Float32Array;
  city?: CityGround;
}

/**
 * Values per vertex in city-water.f32: col, row, level, depth, flowX, flowZ, bay. River mouths outside the city square
 * continue its columns and rows, below 0 or past the last one.
 */
export const CITY_WATER_STRIDE = 7;

export function parseCityHeader(json: unknown): CityHeader {
  if (typeof json !== 'object' || json === null) throw new AssetFormatError('Invalid city ground header');
  const value = json as Record<string, unknown>;
  const keys = ['size', 'cellSize', 'west', 'north', 'row0', 'col0', 'cells', 'heightScale', 'heightOffset', 'bedMask', 'waterVertices'] as const;
  const out = {} as Record<(typeof keys)[number], number>;
  for (const key of keys) {
    const number = value[key];
    if (typeof number !== 'number' || !Number.isFinite(number)) throw new AssetFormatError(`City ground header has invalid ${key}`);
    out[key] = number;
  }
  const quads = out.size - 1;
  if (!Number.isInteger(out.size) || quads < 2 || (quads & (quads - 1)) !== 0) {
    throw new AssetFormatError('City ground size must be a power of two plus one');
  }
  if (!Number.isInteger(out.cells) || out.cells < 1 || quads % out.cells !== 0) {
    throw new AssetFormatError('City ground must divide evenly into 30 m cells');
  }
  return out;
}

export function decodeCityHeights(header: CityHeader, buffer: ArrayBuffer): Float32Array {
  const count = header.size * header.size;
  if (buffer.byteLength !== count * 2) throw new AssetFormatError(`city heights are ${buffer.byteLength} bytes, expected ${count * 2}`);
  const raw = new Uint16Array(buffer);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) out[i] = raw[i] * header.heightScale + header.heightOffset;
  return out;
}

/**
 * Put the mapped shore into the 30 m heights and the sea mask that are drawn. The file from the pipeline's `ground`
 * stage lists the changed cells, then their heights, then 0 for land, 1 for sea and 2 for a river mouth. The flood
 * calculation never sees this.
 */
export function applyShore(buffer: ArrayBuffer, heights: Float32Array, sea?: Uint8Array): { heights: Float32Array; sea?: Uint8Array } {
  if (buffer.byteLength % 9 !== 0) throw new AssetFormatError(`shore file has ${buffer.byteLength} bytes, expected a multiple of 9`);
  const count = buffer.byteLength / 9;
  const cells = new Uint32Array(buffer, 0, count);
  const values = new Float32Array(buffer, count * 4, count);
  const kinds = new Uint8Array(buffer, count * 8, count);
  const drawn = heights.slice();
  const water = sea?.slice();
  for (let i = 0; i < count; i++) {
    const cell = cells[i];
    if (cell >= heights.length || !Number.isFinite(values[i])) throw new AssetFormatError(`shore file has an invalid cell ${cell}`);
    drawn[cell] = values[i];
    if (water) water[cell] = kinds[i];
  }
  return { heights: drawn, sea: water };
}

export function citySampleScene(grid: GridInfo, header: CityHeader, row: number, col: number): [number, number] {
  return [header.west + col * header.cellSize - grid.originE, grid.originN - (header.north - row * header.cellSize)];
}

const clamp = (value: number, lo: number, hi: number) => (value < lo ? lo : value > hi ? hi : value);

/** Combine the 30 m ground with the optional fine city square into one height lookup. */
export function createGround(grid: GridInfo, heights: Float32Array, city?: CityGround): Ground {
  const { width, height } = grid;

  // Matches the two triangles the 30 m mesh draws in each cell, so nothing sinks into or floats over it.
  const coarse = (x: number, z: number) => {
    const p = sceneToGrid(grid, x, z);
    const col = clamp(p.col, 0, width - 1);
    const row = clamp(p.row, 0, height - 1);
    const c = Math.min(width - 2, Math.floor(col));
    const r = Math.min(height - 2, Math.floor(row));
    const fx = col - c;
    const fz = row - r;
    const i = r * width + c;
    const east = heights[i + 1];
    const south = heights[i + width];
    if (fx + fz <= 1) return heights[i] + (east - heights[i]) * fx + (south - heights[i]) * fz;
    const corner = heights[i + width + 1];
    return corner + (south - corner) * (1 - fx) + (east - corner) * (1 - fz);
  };
  if (!city) return { sample: coarse, channelAt: () => 0, grid, heights };

  const { header, heights: fine, channel } = city;
  const { size, cellSize } = header;
  const x0 = header.west - grid.originE;
  const z0 = grid.originN - header.north;
  const bilinear = (values: Float32Array | Uint8Array, col: number, row: number) => {
    const c = Math.min(size - 2, Math.floor(col));
    const r = Math.min(size - 2, Math.floor(row));
    const fx = col - c;
    const fz = row - r;
    const i = r * size + c;
    return (values[i] * (1 - fx) + values[i + 1] * fx) * (1 - fz) + (values[i + size] * (1 - fx) + values[i + size + 1] * fx) * fz;
  };
  const inside = (col: number, row: number) => col >= 0 && row >= 0 && col <= size - 1 && row <= size - 1;
  return {
    grid,
    heights,
    city,
    sample: (x, z) => {
      const col = (x - x0) / cellSize;
      const row = (z - z0) / cellSize;
      return inside(col, row) ? bilinear(fine, col, row) : coarse(x, z);
    },
    channelAt: (x, z) => {
      const col = (x - x0) / cellSize;
      const row = (z - z0) / cellSize;
      return inside(col, row) ? bilinear(channel, col, row) : 0;
    },
  };
}
