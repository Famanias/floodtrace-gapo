import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { loadReplayAssetsFromDisk } from '../data/assetsNode';
import { lngLatToScene } from '../geo/projection';
import { sceneToGrid } from '../geo/grid';
import { buildCityModel } from './cityFlood';

const bytes = async (path: string) => new Uint8Array(await readFile(path)).slice();

describe('city flood model', () => {
  it('opens the canal beside the Freeport to the tide', async () => {
    const { grid, raster, barangayRaster } = await loadReplayAssetsFromDisk('public/data', 'carina-2024');
    const ground = new Float32Array((await bytes('public/data/terrain/ground.f32')).buffer);
    const model = buildCityModel({ grid, raster, ground, landcover: await bytes('public/data/terrain/landcover.u8'), barangays: barangayRaster });
    const [x, , z] = lngLatToScene([120.2867, 14.8259]);
    const { row, col } = sceneToGrid(grid, x, z);
    const canal = model.openWater.find(({ cell }) => model.cells[cell] === Math.round(row) * grid.width + Math.round(col));
    expect(canal?.brimM).toBeNaN();
    expect(canal && model.domain.ground[canal.cell]).toBeLessThan(-1);
    for (const { cell, brimM } of model.openWater) if (!Number.isNaN(brimM)) expect(brimM).toBeGreaterThan(model.domain.ground[cell]);
  });
});
