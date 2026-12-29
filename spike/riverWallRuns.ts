import * as THREE from 'three';
import { fetchData } from '../src/data/fetchData';
import type { GridInfo } from '../src/geo/grid';
import { citySampleScene, type CityHeader } from '../src/geo/ground';
import { createRiverWalls, createWallMaterials, wallFaceAt, wallSection, wallStations, type WallRun } from './riverWalls';

/** Where the walls stand, written by the pipeline's `river-walls` stage from `pipeline/river-walls.toml`. */
export interface BankRun {
  river: string;
  side: 'left' | 'right';
  kind: WallRun['kind'];
  /** Whether a record names this bank, or only its river or district. */
  sure: 'listed' | 'likely';
  /** Along the water's edge, land on the left: x, z, low-water level, top of the wall, and how far the ground behind stays below it. */
  points: [number, number, number, number, number][];
  /** Where a road passes over the top of the wall, as [from, to] places in `points`: 2.5 is halfway from the third to the fourth. */
  open?: [number, number][];
}

/** The walls reach this far below low water. */
const BELOW_WATER_M = 1.2;
/** Set the foot a little into the water, so that no strip of bank shows in front of it. */
const INTO_WATER_M = 0.3;
const TILE_M = 600;
const OUTLET_SPACING_M = 85;
const STEPS_SPACING_M = 160;

export function parseBankRuns(json: unknown): BankRun[] {
  const runs = (json as { runs?: unknown } | null)?.runs;
  if (!Array.isArray(runs)) throw new Error('river walls file has no runs');
  for (const run of runs as Partial<BankRun>[]) {
    const points = run.points;
    if (!['slabs', 'stone', 'concrete'].includes(run.kind ?? '') || !Array.isArray(points) || points.length < 2 || !points.every((p) => p.length === 5 && p.every(Number.isFinite)) || (run.open ?? []).some((span) => span.length !== 2 || !span.every((i) => i >= 0 && i <= points.length - 1))) {
      throw new Error('river walls file has an invalid run');
    }
  }
  return runs as BankRun[];
}

let loaded: Promise<BankRun[]> | undefined;
export function loadBankRuns(): Promise<BankRun[]> {
  return (loaded ??= fetchData('terrain/river-walls.json').then(async (response) => {
    if (!response.ok) throw new Error(`${response.status} terrain/river-walls.json`);
    return parseBankRuns(await response.json());
  }));
}

/** Set the wall's top edge back from the water's edge by as much as its face leans. */
export function toWallRun({ kind, side, points, open: gaps = [] }: BankRun): WallRun {
  const edge = points.map(([x, z]): [number, number] => [x, z]);
  const line = points.map(([x, z, level, top], i): [number, number] => {
    const a = edge[Math.max(0, i - 1)];
    const b = edge[Math.min(edge.length - 1, i + 1)];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const back = -wallFaceAt(kind, level, top, level - BELOW_WATER_M) - INTO_WATER_M;
    return [x + ((b[1] - a[1]) / length) * back, z - ((b[0] - a[0]) / length) * back];
  });
  const run: WallRun = {
    kind, line, top: points.map((p) => p[3]), bed: points.map((p) => p[2] - BELOW_WATER_M), path: points.map((p) => p[4] + 0.6),
    // The 2013 photo has the block wall on one bank only.
    guard: kind === 'stone' && side === 'left' ? 'blocks' : 'none',
  };
  const along = [0];
  for (let i = 1; i < line.length; i++) along.push(along[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  const length = along[along.length - 1];
  const at = (place: number) => {
    const i = Math.min(line.length - 2, Math.floor(place));
    return along[i] + (along[i + 1] - along[i]) * (place - i);
  };
  const open = gaps.map(([from, to]): [number, number] => [at(from), at(to)]);
  const every = (spacing: number, from: number) => Array.from({ length: Math.max(0, Math.ceil((length - from - 4) / spacing)) }, (_, i) => from + i * spacing);
  return { ...run, open, outlets: every(OUTLET_SPACING_M, 18), steps: kind === 'slabs' ? every(STEPS_SPACING_M, 45) : [] };
}

/** The ground that each run covers, from the foot of its face to the back of its path, as flat x, z outlines. */
export function wallOutlines(runs: BankRun[]): number[][] {
  return runs.flatMap((bank) => {
    const { line } = toWallRun(bank);
    const out: number[][] = [];
    for (let i = 1; i < line.length; i++) {
      const strip = [i - 1, i].map((k) => {
        const [x, z] = bank.points[k];
        const d = Math.hypot(line[k][0] - x, line[k][1] - z) || 1;
        const back = bank.points[k][4] + 0.6;
        return [x, z, line[k][0] + ((line[k][0] - x) / d) * back, line[k][1] + ((line[k][1] - z) / d) * back];
      });
      out.push([strip[0][0], strip[0][1], strip[1][0], strip[1][1], strip[1][2], strip[1][3], strip[0][2], strip[0][3]]);
    }
    return out;
  });
}

/** All walls of the city, in tiles so that those out of view are skipped. */
export function buildCityWalls(runs: BankRun[]): THREE.Group {
  const group = new THREE.Group();
  group.name = 'river-walls';
  const tiles = new Map<string, WallRun[]>();
  for (const bank of runs) {
    const [x, z] = bank.points[bank.points.length >> 1];
    const key = `${Math.floor(x / TILE_M)},${Math.floor(z / TILE_M)}`;
    const tile = tiles.get(key);
    if (tile) tile.push(toWallRun(bank));
    else tiles.set(key, [toWallRun(bank)]);
  }
  if (tiles.size === 0) return group;
  const materials = createWallMaterials();
  for (const tile of tiles.values()) group.add(createRiverWalls(tile, materials));
  return group;
}

/** The ground stays this far behind the face, so that rounding in its mesh does not show through. */
const BEHIND_FACE_M = 0.2;
const UNDER_PATH_M = 0.05;
const PRESS_PASSES = 6;

/** Height of the wall's surface at a distance from its top edge, negative towards the river. */
export function wallHeightAt(kind: WallRun['kind'], d: number, top: number, bed: number): number {
  if (d >= 0 || kind === 'concrete') return top;
  const face = wallSection(kind, top, bed).slice(0, kind === 'slabs' ? 4 : 2);
  for (let i = 1; i < face.length; i++) {
    const [[d0, y0], [d1, y1]] = [face[i - 1], face[i]];
    if (d <= d1) return y0 + ((y1 - y0) * Math.max(0, d - d0)) / (d1 - d0);
  }
  return top;
}

/**
 * The heights of the fine city square with the ground pressed down wherever it would stick out of a wall. The samples
 * are 3.75 m apart, too coarse to follow a ledge or an upright face.
 */
export function pressGround(heights: Float32Array, header: CityHeader, grid: GridInfo, runs: BankRun[]): Float32Array {
  const out = heights.slice();
  const { size, cellSize } = header;
  const [x0, z0] = citySampleScene(grid, header, 0, 0);
  const limits: { i: number; u: number; v: number; y: number }[] = [];
  for (const bank of runs) {
    const run = toWallRun(bank);
    for (const { x, z, nx, nz, top, bed, path } of wallStations(run, 1)) {
      const from = run.kind === 'concrete' ? -0.2 : wallFaceAt(run.kind, bed + BELOW_WATER_M, top, bed);
      for (let d = from; d < path; d += 0.5) {
        const col = (x + nx * d - x0) / cellSize;
        const row = (z + nz * d - z0) / cellSize;
        const [c, r] = [Math.floor(col), Math.floor(row)];
        if (c < 0 || r < 0 || c >= size - 1 || r >= size - 1) continue;
        limits.push({ i: r * size + c, u: col - c, v: row - r, y: wallHeightAt(run.kind, d, top, bed) - (d < 0 ? BEHIND_FACE_M : UNDER_PATH_M) });
      }
    }
  }
  // Lower the corners of each square just enough, whichever way its diagonal runs. Neighbours share corners, so repeat.
  const press = (y: number, corners: [number, number][]) => {
    let over = -y;
    let squares = 0;
    for (const [i, w] of corners) { over += out[i] * w; squares += w * w; }
    if (over > 0) for (const [i, w] of corners) out[i] -= (over * w) / squares;
  };
  for (let pass = 0; pass < PRESS_PASSES; pass++) {
    for (const { i, u, v, y } of limits) {
      const [nw, ne, sw, se] = [i, i + 1, i + size, i + size + 1];
      press(y, u >= v ? [[nw, 1 - u], [ne, u - v], [se, v]] : [[nw, 1 - v], [sw, v - u], [se, u]]);
      press(y, u + v <= 1 ? [[nw, 1 - u - v], [ne, u], [sw, v]] : [[se, u + v - 1], [ne, 1 - v], [sw, 1 - u]]);
    }
  }
  return out;
}
