import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { loadReplayAssetsFromDisk } from '../data/assetsNode';
import { lngLatToScene } from '../geo/projection';
import { sceneToGrid } from '../geo/grid';
import { buildCityModel } from './cityFlood';

const bytes = async (path: string) => new Uint8Array(await readFile(path)).slice();

async function cityModel() {
  const { grid, raster, barangayRaster } = await loadReplayAssetsFromDisk('public/data', 'carina-2024');
  const ground = new Float32Array((await bytes('public/data/terrain/ground.f32')).buffer);
  const landcover = await bytes('public/data/terrain/landcover.u8');
  return { grid, model: buildCityModel({ grid, raster, ground, landcover, barangays: barangayRaster }) };
}

describe('city flood model', () => {
  it('gives water on every cell a way out to a river or the sea', async () => {
    const { model } = await cityModel();
    const { faces } = model.domain;
    const neighbours: number[][] = Array.from(model.cells, () => []);
    const reached = new Set<number>(model.openWater.map(({ cell }) => cell));
    model.channelOf.forEach((channel, cell) => { if (channel >= 0) reached.add(cell); });
    for (let face = 0; face < faces.length; face += 2) {
      if (faces[face + 1] < 0) { reached.add(faces[face]); continue; }
      neighbours[faces[face]].push(faces[face + 1]);
      neighbours[faces[face + 1]].push(faces[face]);
    }
    for (const cell of reached) for (const other of neighbours[cell]) reached.add(other);
    expect(reached.size).toBe(model.cells.length);
  });

  it('opens the canal beside the Freeport to the tide', async () => {
    const { grid, model } = await cityModel();
    const [x, , z] = lngLatToScene([120.2867, 14.8259]);
    const { row, col } = sceneToGrid(grid, x, z);
    const canal = model.openWater.find(({ cell }) => model.cells[cell] === Math.round(row) * grid.width + Math.round(col));
    expect(canal?.brimM).toBeNaN();
    expect(canal && model.domain.ground[canal.cell]).toBeLessThan(-1);
    for (const { cell, brimM } of model.openWater) if (!Number.isNaN(brimM)) expect(brimM).toBeGreaterThan(model.domain.ground[cell]);
  });
});
