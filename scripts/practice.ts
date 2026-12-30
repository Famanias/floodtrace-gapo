/**
 * Calculates the floods of many made-up storms, for the quick estimate to learn from.
 *
 *   bun scripts/practice.ts <file> <count> <part> <parts>
 *
 * Every storm comes from its own number, so parts can run side by side, stop and go on. Results are added to the file,
 * one line of JSON for each storm. A storm takes about half a minute.
 */
import { appendFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { loadReplayAssetsFromDisk } from '../src/data/assetsNode';
import type { CityStorm } from '../src/hydrology/cityFlood';
import { customStorm, mostRainMm, type GroundState } from '../src/hydrology/customStorm';
import { stormDemand } from '../src/hydrology/estimate';
import { prepareCity, runStorm, type RunLabel } from '../src/hydrology/stormRun';
import type { Monsoon } from '../src/hydrology/typhoon';
import { TRACKS, typhoonStorm, type LngLat } from '../src/hydrology/typhoonStorm';

const DATA = 'public/data';
const [file, countText, partText = '0', partsText = '1'] = process.argv.slice(2);
if (!file || !countText) throw new Error('Usage: bun scripts/practice.ts <file> <count> <part> <parts>');

const { grid, raster, barangayRaster, barangayNames, tideConstants } = await loadReplayAssetsFromDisk(DATA, 'light-rain');
const bytes = async (path: string) => new Uint8Array(await readFile(`${DATA}/${path}`)).slice();
const city = prepareCity({
  grid, raster, ground: new Float32Array((await bytes('terrain/ground.f32')).buffer), landcover: await bytes('terrain/landcover.u8'),
  barangays: barangayRaster, barangayNames, buildingCount: await bytes('hydro/building-count.u8'),
});

function randomFrom(seed: number): () => number {
  let state = Math.imul(seed + 1, 0x9e3779b1) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** A storm like those that the app's forms can make. */
function madeUp(seed: number): { storm: CityStorm; label: RunLabel } {
  const random = randomFrom(seed);
  const between = (low: number, high: number) => low + (high - low) * random();
  const pick = <T,>(values: readonly T[]) => values[Math.floor(random() * values.length)];
  const ground = pick<GroundState>(['dry', 'wet', 'wet', 'soaked']);
  const surgeM = pick([0, 0, 0, 0.5, 2.5]);
  if (random() < 0.5) {
    const hours = Math.round(1 + 47 * random() ** 1.5);
    const most = mostRainMm(hours);
    return customStorm({ totalMm: Math.round(20 * (most / 20) ** Math.sqrt(random())), hours, ground, surgeM }, tideConstants);
  }
  const [east, north, tilt] = [between(-1, 1), between(-1.6, 1.6), between(-0.08, 0.08)];
  const path = pick(TRACKS).path.map(([lng, lat]) => [lng + east, lat + north + tilt * (lng - 120)] as LngLat);
  const settings = {
    path, windKph: between(50, 250), travelKph: between(10, 35), radiusKm: between(20, 80), monsoon: pick<Monsoon>(['none', 'normal', 'strong']), ground, surgeM,
  };
  return typhoonStorm(settings, tideConstants, { id: 'practice', name: 'Practice' });
}

/** Only the hours around the worst of it are worth calculating. What fell before is handed over as earlier rain. */
function worstHours(storm: CityStorm): CityStorm {
  const { riverPeakHour, streetPeakHour } = stormDemand(storm);
  const from = Math.max(0, Math.floor(Math.min(riverPeakHour, streetPeakHour)) - 5);
  const to = Math.min(storm.rainfallMm.length, Math.ceil(Math.max(riverPeakHour, streetPeakHour)) + 5);
  return {
    ...storm, rainfallMm: storm.rainfallMm.slice(from, to), tideM: storm.tideM.slice(from, to),
    earlierRainMm: [...(storm.earlierRainMm ?? []), ...storm.rainfallMm.slice(0, from)],
  };
}

const whole = process.env.WHOLE === '1';
const done = new Set(existsSync(file) ? (await readFile(file, 'utf8')).split('\n').filter(Boolean).map((line) => (JSON.parse(line) as { seed: number }).seed) : []);
for (let seed = Number(partText); seed < Number(countText); seed += Number(partsText)) {
  if (done.has(seed)) continue;
  const { storm, label } = madeUp(seed);
  const started = performance.now();
  const { run } = runStorm(city, whole ? storm : worstHours(storm), label);
  await appendFile(file, `${JSON.stringify({
    seed, demand: stormDemand(storm),
    bridges: run.gauges.map(({ levelM }) => Math.max(...levelM)),
    barangays: run.barangays.map(({ inWater }) => Math.max(...inWater)),
    all: Math.max(...run.tideM.map((_, frame) => run.barangays.reduce((sum, { inWater }) => sum + inWater[frame], 0))),
    seconds: Math.round((performance.now() - started) / 1000),
  })}\n`);
}
