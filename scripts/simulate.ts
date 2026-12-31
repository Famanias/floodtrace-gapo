/**
 * Runs the flood model for one or more storms and saves the results that the 3D view plays.
 *
 *   bun run simulate               every storm
 *   bun run simulate monsoon-2013  one storm
 *
 * A storm takes one to two minutes.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { loadReplayAssetsFromDisk } from '../src/data/assetsNode';
import { CITY_MODEL } from '../src/hydrology/cityFlood';
import { encodeCells, encodeFrames, type FloodRun } from '../src/hydrology/floodRun';
import { prepareCity, runStorm, type City, type RunLabel } from '../src/hydrology/stormRun';
import type { CityStorm } from '../src/hydrology/cityFlood';
import { TYPHOON_PRESETS, typhoonStorm } from '../src/hydrology/typhoonStorm';

const DATA = 'public/data';

interface StormPlan {
  /** Part of the storm file to simulate, in hours from its start. */
  from?: number;
  hours?: number;
  /** Hours before `from` that are simulated but not saved, so that the rivers and hills already hold the earlier rain. */
  warmUp?: number;
  /** For a quick preset: its rain in a few words. */
  preset?: string;
  /** Strongest gust measured at Cubi Point, where PAGASA's records name this storm. The weather model's wind is too weak. */
  strongestGustKph?: number;
  assumptions: string[];
  /** Bridge levels reported in the news: local time, then Del Rosario, Sta. Rita and Kalaklan. */
  reported?: [string, number, number, number][];
}

const PATTERN = 'The storm total is recorded. How it fell hour by hour is estimated from weather model data.';

const STORMS: Record<string, StormPlan> = {
  'light-rain': {
    preset: '47 mm in a day',
    assumptions: [
      'The day\'s total was measured at the Kalaklan station on 26 August 2026. How it fell hour by hour is assumed: showers all day, never heavy.',
      'The ground is wet, as it usually is in the monsoon months.',
    ],
  },
  'heavy-monsoon': {
    preset: '569.5 mm in two days',
    assumptions: [
      'Both daily totals were measured at the Kalaklan station on 28 and 29 August 2026. How the rain fell hour by hour is estimated from weather model data.',
      'The ground is wet but no storm came just before. In the real flood 118 mm fell the day before, so its rivers started higher. That flood is in the list as 28 August 2026.',
    ],
  },
  'monsoon-2026-08-28': {
    from: 18,
    hours: 40,
    warmUp: 18,
    assumptions: ['Each day\'s rain is recorded. How it fell hour by hour is estimated from weather model data, moved two hours earlier to match the bridge readings.'],
    reported: [
      ['2026-08-28T09:40+08:00', 2.9, 3.2, 2.7], ['2026-08-28T13:20+08:00', 3.2, 3.5, 2.7], ['2026-08-28T16:35+08:00', 3.1, 3.3, 2.9],
      ['2026-08-28T18:30+08:00', 4, 4, 3.3], ['2026-08-29T01:00+08:00', 3, 3.2, 2.8], ['2026-08-29T06:00+08:00', 3.2, 3.5, 2.9],
    ],
  },
  'monsoon-2013': {
    hours: 44,
    assumptions: [PATTERN, 'Most of the rain is placed after midnight, because witnesses saw the water start to rise around 02:00.'],
  },
  'pedring-2011': {
    strongestGustKph: 122,
    assumptions: ['The day\'s rain is recorded. How it fell hour by hour is estimated from weather model data.'],
  },
  'carina-2024': {
    from: 60,
    hours: 48,
    warmUp: 36,
    assumptions: [PATTERN, 'The flood on the evening of 23 July comes from the estimated pattern and is not confirmed by any report we found.'],
  },
  'monsoon-2026-08-17': {
    from: 18,
    hours: 32,
    warmUp: 18,
    assumptions: ['No rain total was found for this day. It is estimated from weather model data, scaled by how much that data missed on 27 to 29 August 2026.'],
    reported: [['2026-08-17T05:30+08:00', 1.8, 1.7, 2.3], ['2026-08-17T13:00+08:00', 3.2, 3, 3.1], ['2026-08-17T16:45+08:00', 4, 4, 4]],
  },
  'cloudburst-2025': {
    assumptions: ['Three stations recorded 142, 94.5 and 77.5 mm in two hours. The model uses their average everywhere. The start time is assumed.'],
  },
};

const bytes = async (path: string) => new Uint8Array(await readFile(path));
const floats = async (path: string) => { const data = await bytes(path); return new Float32Array(data.slice().buffer); };

const requested = process.argv.slice(2);
const imagined = new Map(TYPHOON_PRESETS.map((preset) => [preset.id, preset]));
/** The order of the app's list: the rain presets, the typhoon presets, then the real storms. */
const isRainPreset = (id: string) => STORMS[id].preset !== undefined;
const known = [...Object.keys(STORMS).filter(isRainPreset), ...imagined.keys(), ...Object.keys(STORMS).filter((id) => !isRainPreset(id))];
const ids = requested.length > 0 ? requested : known;
for (const id of ids) if (!known.includes(id)) throw new Error(`Unknown storm "${id}". Choose from: ${known.join(', ')}`);

const groundPath = existsSync(`${DATA}/terrain/ground.f32`) ? `${DATA}/terrain/ground.f32` : `${DATA}/terrain/height.f32`;
const [ground, landcover, buildingCount] = await Promise.all([
  floats(groundPath), bytes(`${DATA}/terrain/landcover.u8`), bytes(`${DATA}/hydro/building-count.u8`),
]);
await mkdir(`${DATA}/flood`, { recursive: true });

/** Run one storm and save it. */
async function save(city: City, storm: CityStorm, label: RunLabel, warmUp = 0): Promise<void> {
  const started = performance.now();
  const { run, frames } = runStorm(city, storm, label, warmUp);
  await writeFile(`${DATA}/flood/${label.id}.json`, `${JSON.stringify(run)}\n`);
  const packed = gzipSync(encodeFrames(frames), { level: 9 });
  await writeFile(`${DATA}/flood/${label.id}.bin`, packed);
  const total = frames.map((_, frame) => run.barangays.reduce((sum, { inWater }) => sum + inWater[frame], 0));
  console.log(`${label.id}: ${frames.length} frames, ${(packed.length / 1e6).toFixed(2)} MB, up to ${Math.max(...total)} buildings in water, ${((performance.now() - started) / 1000).toFixed(0)} s`);
}

for (const id of ids) {
  const typhoon = imagined.get(id);
  if (typhoon) {
    // Any recorded storm brings the city's own files along; only its weather is replaced.
    const { grid, raster, barangayRaster, barangayNames, tideConstants } = await loadReplayAssetsFromDisk(DATA, Object.keys(STORMS)[0]);
    const city = prepareCity({ grid, raster, ground, landcover, barangays: barangayRaster, barangayNames, buildingCount });
    const { storm, label } = typhoonStorm(typhoon.settings, tideConstants, { id, name: typhoon.name, preset: typhoon.preset });
    await save(city, storm, label);
    continue;
  }
  const plan = STORMS[id];
  const { grid, raster, barangayRaster, barangayNames, event } = await loadReplayAssetsFromDisk(DATA, id);
  const city = prepareCity({ grid, raster, ground, landcover, barangays: barangayRaster, barangayNames, buildingCount });
  await writeFile(`${DATA}/flood/cells.bin`, gzipSync(encodeCells(city.cells), { level: 9 }));

  const from = plan.from ?? 0;
  const hours = Math.min(plan.hours ?? event.hours, event.hours - from);
  const slice = <T,>(values: readonly T[]) => values.slice(from, from + hours);
  const warmUp = plan.warmUp ?? 0;
  if (warmUp > from) throw new Error(`${id} has only ${from} hours of weather before it starts`);
  const withWarmUp = <T,>(values: readonly T[]) => values.slice(from - warmUp, from + hours);
  const start = event.weather.time[from];
  const frameMinutes = CITY_MODEL.frameSeconds / 60;
  const reported = (column: number) => (plan.reported ?? []).map((row) => ({
    frame: (Date.parse(row[0]) - Date.parse(start)) / 60000 / frameMinutes, levelM: row[column] as number,
  }));

  await save(
    city,
    { rainfallMm: withWarmUp(event.weather.rainfallMm), tideM: withWarmUp(event.tide.valuesMsl), wetGround: event.wetGround },
    {
      id, name: event.name, preset: plan.preset, start,
      rainfallMm: slice(event.weather.rainfallMm), windKph: slice(event.weather.windKph), windDirDeg: slice(event.weather.windDirDeg),
      strongestGustKph: plan.strongestGustKph,
      assumptions: plan.assumptions, sources: event.sources.map(({ name, url }) => ({ name, url })),
      reported: { 'del-rosario': reported(1), 'sta-rita': reported(2), kalaklan: reported(3) },
    },
    warmUp,
  );
}
await writeFile(`${DATA}/flood/index.json`, `${JSON.stringify(
  await Promise.all(known.filter((id) => existsSync(`${DATA}/flood/${id}.json`)).map(async (id) => {
    const run = JSON.parse(await readFile(`${DATA}/flood/${id}.json`, 'utf8')) as FloodRun;
    return { id, name: run.name, preset: run.preset };
  })), null, 2)}\n`);
