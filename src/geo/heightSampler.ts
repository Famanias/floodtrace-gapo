import type { GridInfo } from './grid';
import { sceneToGrid } from './grid';

/** Bilinear height sampler over cell-centred raster values. Coordinates are scene metres. */
export function createHeightSampler(grid: GridInfo, heights: Float32Array): (x: number, z: number) => number {
  const width = Math.max(1, Math.floor(grid.width));
  const height = Math.max(1, Math.floor(grid.height));
  const at = (row: number, col: number) => {
    const r = Math.max(0, Math.min(height - 1, row));
    const c = Math.max(0, Math.min(width - 1, col));
    const value = heights[r * width + c];
    return Number.isFinite(value) ? value : 0;
  };
  return (x, z) => {
    const p = sceneToGrid(grid, x, z);
    const col = Math.max(0, Math.min(width - 1, p.col));
    const row = Math.max(0, Math.min(height - 1, p.row));
    const c0 = Math.floor(col); const r0 = Math.floor(row);
    const c1 = Math.min(width - 1, c0 + 1); const r1 = Math.min(height - 1, r0 + 1);
    const tx = col - c0; const ty = row - r0;
    const a = at(r0, c0) * (1 - tx) + at(r0, c1) * tx;
    const b = at(r1, c0) * (1 - tx) + at(r1, c1) * tx;
    return a * (1 - ty) + b * ty;
  };
}
