import { fetchData } from '../../data/fetchData';
import { parseBarangayNames, parseTideConstants, unpackBarangayRaster, unpackHydroRaster } from '../../data/parse';
import { parseGrid } from '../../geo/grid';
import { CUSTOM_ID, customStorm } from '../../hydrology/customStorm';
import { prepareCity, runStorm, type City } from '../../hydrology/stormRun';
import { typhoonStorm } from '../../hydrology/typhoonStorm';
import type { TideConstants } from '../../types/flood';
import type { CustomStorm, WorkerReply } from './simulate';

/** Calculates a flood away from the page, so that the view keeps moving. */

async function get(path: string): Promise<Response> {
  const response = await fetchData(path);
  if (!response.ok) throw new Error(`${response.status} ${path}`);
  return response;
}
const json = async (path: string): Promise<unknown> => (await get(path)).json();
const buffer = async (path: string): Promise<ArrayBuffer> => (await get(path)).arrayBuffer();

let loading: Promise<{ city: City; tide: TideConstants }> | undefined;

async function load(): Promise<{ city: City; tide: TideConstants }> {
  const [gridJson, tideJson, barangaysJson, hydro, barangay, ground, landcover, count] = await Promise.all([
    json('grid.json'), json('hydro/tide-constants.json'), json('overlays/barangays.geojson'),
    buffer('hydro/hydro.f32'), buffer('hydro/barangay.u8'), buffer('terrain/ground.f32'), buffer('terrain/landcover.u8'), buffer('hydro/building-count.u8'),
  ]);
  const grid = parseGrid(gridJson);
  const city = prepareCity({
    grid, raster: unpackHydroRaster(hydro, grid), ground: new Float32Array(ground), landcover: new Uint8Array(landcover),
    barangays: unpackBarangayRaster(barangay, grid), barangayNames: parseBarangayNames(barangaysJson), buildingCount: new Uint8Array(count),
  });
  return { city, tide: parseTideConstants(tideJson) };
}

const reply = (message: WorkerReply, transfer: Transferable[] = []) => { self.postMessage(message, { transfer }); };

self.addEventListener('message', (event: MessageEvent<CustomStorm>) => {
  void (async () => {
    try {
      loading ??= load();
      const { city, tide } = await loading;
      const chosen = event.data;
      const { storm, label } = chosen.kind === 'forecast' ? chosen : chosen.kind === 'rain' ? customStorm(chosen.settings, tide)
        : typhoonStorm(chosen.settings, tide, { id: CUSTOM_ID, name: `Your typhoon: ${chosen.name}`, preset: chosen.name });
      const hours = storm.rainfallMm.length;
      const { run, frames } = runStorm(city, storm, label, 0, (hour) => { reply({ kind: 'progress', done: hour / hours }); });
      reply({ kind: 'done', run, frames }, frames.map((frame) => frame.buffer));
    } catch (error) {
      reply({ kind: 'failed', message: error instanceof Error ? error.message : String(error) });
    }
  })();
});
