import { AssetFormatError } from '../data/errors';
import { ORIGIN_UTM } from './projection';

export interface GridInfo {
  crs: string; cellSize: number; width: number; height: number;
  west: number; north: number; originE: number; originN: number;
}

export function parseGrid(json: unknown): GridInfo {
  if (typeof json !== 'object' || json === null) throw new AssetFormatError('Invalid grid JSON');
  const value = json as Record<string, unknown>;
  const required = ['crs','cellSize','width','height','west','north','originE','originN'];
  if (typeof value.crs !== 'string' || required.slice(1).some((key) => typeof value[key] !== 'number' || !Number.isFinite(value[key] as number))) {
    throw new AssetFormatError('Invalid grid JSON');
  }
  return {
    crs: value.crs, cellSize: value.cellSize as number, width: value.width as number,
    height: value.height as number, west: value.west as number, north: value.north as number,
    originE: value.originE as number, originN: value.originN as number,
  };
}

export function cellCenterScene(grid: GridInfo, row: number, col: number): [number, number] {
  const e = grid.west + (col + 0.5) * grid.cellSize;
  const n = grid.north - (row + 0.5) * grid.cellSize;
  return [e - grid.originE, grid.originN - n];
}

export function sceneToGrid(grid: GridInfo, x: number, z: number): { col: number; row: number } {
  const e = grid.originE + x;
  const n = grid.originN - z;
  return { col: (e - grid.west) / grid.cellSize - 0.5, row: (grid.north - n) / grid.cellSize - 0.5 };
}
