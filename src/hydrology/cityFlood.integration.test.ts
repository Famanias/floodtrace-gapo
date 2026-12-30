import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { loadReplayAssetsFromDisk } from '../data/assetsNode';
import { lngLatToScene } from '../geo/projection';
import { sceneToGrid } from '../geo/grid';
import { buildCityModel, simulateCity } from './cityFlood';
import { IN_WATER_M } from './floodRun';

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

  it('keeps the rivers low and the streets dry when no rain falls', async () => {
    const { grid, model } = await cityModel();
    const { network, domain, cells, channelOf, nodeChannel } = model;
    const buildings = await bytes('public/data/hydro/building-count.u8');
    let surface = new Float64Array();
    simulateCity(model, { rainfallMm: [0, 0, 0], tideM: [0.3, 0.3, 0.3], wetGround: true }, (frame) => { surface = Float64Array.from(frame.surface); });

    let standing = 0;
    cells.forEach((cell, index) => {
      if (channelOf[index] < 0 && domain.ground[index] > 0.6 && surface[index] - domain.ground[index] >= IN_WATER_M) standing += buildings[cell];
    });
    expect(standing).toBeLessThanOrEqual(5);

    // Two small rivers once sat near their first warning level without any rain.
    const outlets = { mabayuan: [120.28619, 14.848338, 14.5], matain: [120.247707, 14.851402, 30.6] } as const;
    for (const [name, [lng, lat, areaKm2]] of Object.entries(outlets)) {
      const [x, , z] = lngLatToScene([lng, lat]);
      const { row, col } = sceneToGrid(grid, x, z);
      let nearest = Infinity;
      let node = -1;
      network.nodeCell.forEach((cell, index) => {
        if (nodeChannel[index] < 0 || Math.abs(network.nodeAreaKm2[index] / areaKm2 - 1) > 0.1) return;
        const away = Math.hypot(Math.floor(cell / grid.width) - row, cell % grid.width - col);
        if (away < nearest) { nearest = away; node = index; }
      });
      const depth = surface[domain.channelCell[nodeChannel[node]]] - network.nodeBed[node];
      expect(depth / (network.nodeBank[node] - network.nodeBed[node]), name).toBeLessThan(0.45);
    }
  }, 60000);

  it('floods more on soaked ground than on dry ground', async () => {
    const { model } = await cityModel();
    const highest = (ground: { wetGround: boolean; earlierRainMm?: number[] }) => {
      let total = 0;
      simulateCity(model, { rainfallMm: [40, 0, 0], tideM: [0.3, 0.3, 0.3], ...ground }, ({ surface }) => {
        let sum = 0;
        for (const cell of model.domain.channelCell) sum += surface[cell];
        total = Math.max(total, sum / model.domain.channelCell.length);
      });
      return total;
    };
    const dry = highest({ wetGround: false });
    const wet = highest({ wetGround: true });
    const soaked = highest({ wetGround: true, earlierRainMm: Array<number>(24).fill(100 / 24) });
    expect(wet).toBeGreaterThan(dry + 0.05);
    expect(soaked).toBeGreaterThan(wet + 0.05);
  }, 60000);
});
