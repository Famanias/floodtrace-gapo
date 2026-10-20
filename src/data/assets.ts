import { parseGrid } from '../geo/grid';
import { parseBasins, parseBarangayNames, parseEventFile, parseTideConstants, unpackBarangayRaster, unpackHydroRaster } from './parse';
import type { ReplayAssets } from '../types/flood';

async function readJson(url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Failed to load ${url}: ${response.status}`);
  return response.json();
}

async function readBuffer(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Failed to load ${url}: ${response.status}`);
  return response.arrayBuffer();
}

export async function loadReplayAssets(eventId: string, base = '/data'): Promise<ReplayAssets> {
  const root = base.replace(/\/$/, '');
  const grid = parseGrid(await readJson(`${root}/grid.json`));
  const [basinsJson, constantsJson, eventJson, barangaysJson, hydroBuffer, barangayBuffer] = await Promise.all([
    readJson(`${root}/hydro/basins.json`),
    readJson(`${root}/hydro/tide-constants.json`),
    readJson(`${root}/events/${eventId}.json`),
    readJson(`${root}/overlays/barangays.geojson`),
    readBuffer(`${root}/hydro/hydro.f32`),
    readBuffer(`${root}/hydro/barangay.u8`),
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
