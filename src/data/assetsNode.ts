import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseGrid } from '../geo/grid';
import { parseBasins, parseBarangayNames, parseEventFile, parseTideConstants, unpackBarangayRaster, unpackHydroRaster } from './parse';
import type { ReplayAssets } from '../types/flood';

const json = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, 'utf8'));
const buffer = async (path: string): Promise<ArrayBuffer> => {
  const bytes = await readFile(path);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
};

export async function loadReplayAssetsFromDisk(publicDataDir: string, eventId: string): Promise<ReplayAssets> {
  const root = publicDataDir;
  const grid = parseGrid(await json(join(root, 'grid.json')));
  const [basinsJson, constantsJson, eventJson, barangaysJson, hydroBuffer, barangayBuffer] = await Promise.all([
    json(join(root, 'hydro', 'basins.json')),
    json(join(root, 'hydro', 'tide-constants.json')),
    json(join(root, 'events', `${eventId}.json`)),
    json(join(root, 'overlays', 'barangays.geojson')),
    buffer(join(root, 'hydro', 'hydro.f32')),
    buffer(join(root, 'hydro', 'barangay.u8')),
  ]);
  return {
    grid,
    raster: unpackHydroRaster(hydroBuffer, grid),
    barangayRaster: unpackBarangayRaster(barangayBuffer, grid),
    barangayNames: parseBarangayNames(barangaysJson),
    basins: parseBasins(basinsJson),
    tideConstants: parseTideConstants(constantsJson),
    event: parseEventFile(eventJson),
  };
}
