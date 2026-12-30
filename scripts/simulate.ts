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
import { cellCenterScene } from '../src/geo/grid';
import { lngLatToScene, sceneToLngLat } from '../src/geo/projection';
import { buildCityModel, CITY_MODEL, gaugeReading, simulateCity } from '../src/hydrology/cityFlood';
import { CELL_LAND, CELL_RIVER, CELL_WATER, encodeCells, encodeFrames, IN_WATER_M, type FloodRun } from '../src/hydrology/floodRun';

const DATA = 'public/data';
const FLOODED_M = 0.1;

interface StormPlan {
  /** Part of the storm file to simulate, in hours from its start. */
  from?: number;
  hours?: number;
  /** Hours before `from` that are simulated but not saved, so that the rivers and hills already hold the earlier rain. */
  warmUp?: number;
  /** For a quick preset: its rain in a few words. */
  preset?: string;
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

/** Where each bridge crosses its river in OpenStreetMap. */
const BRIDGES: { id: string; name: string; lngLat: [number, number]; minAreaKm2: number }[] = [
  { id: 'del-rosario', name: 'Del Rosario Bridge', lngLat: [120.30354, 14.85044], minAreaKm2: 50 },
  { id: 'sta-rita', name: 'Sta. Rita Bridge', lngLat: [120.29032, 14.84568], minAreaKm2: 50 },
  { id: 'kalaklan', name: 'Kalaklan Bridge', lngLat: [120.28151, 14.83966], minAreaKm2: 80 },
];

const bytes = async (path: string) => new Uint8Array(await readFile(path));
const floats = async (path: string) => { const data = await bytes(path); return new Float32Array(data.slice().buffer); };
const centreOf = ([x, z, weight]: number[]): [number, number] | null => {
  if (weight === 0) return null;
  const [lng, lat] = sceneToLngLat(x / weight, z / weight);
  return [round(lng, 5), round(lat, 5)];
};
/** Deeper water than this on land means that the model has trapped it somewhere. */
const DEEPEST_ON_LAND_M = 15;
const round = (value: number, digits: number) => Number(value.toFixed(digits));

const requested = process.argv.slice(2);
const ids = requested.length > 0 ? requested : Object.keys(STORMS);
for (const id of ids) if (!STORMS[id]) throw new Error(`Unknown storm "${id}". Choose from: ${Object.keys(STORMS).join(', ')}`);

const groundPath = existsSync(`${DATA}/terrain/ground.f32`) ? `${DATA}/terrain/ground.f32` : `${DATA}/terrain/height.f32`;
const [ground, landcover, buildingCount] = await Promise.all([
  floats(groundPath), bytes(`${DATA}/terrain/landcover.u8`), bytes(`${DATA}/hydro/building-count.u8`),
]);
await mkdir(`${DATA}/flood`, { recursive: true });

for (const id of ids) {
  const plan = STORMS[id];
  const assets = await loadReplayAssetsFromDisk(DATA, id);
  const { grid, barangayRaster, barangayNames, event } = assets;
  const model = buildCityModel({ grid, raster: assets.raster, ground, landcover, barangays: barangayRaster });
  const { network, domain, cells } = model;
  const from = plan.from ?? 0;
  const hours = Math.min(plan.hours ?? event.hours, event.hours - from);
  const slice = <T,>(values: readonly T[]) => values.slice(from, from + hours);
  const warmUp = plan.warmUp ?? 0;
  if (warmUp > from) throw new Error(`${id} has only ${from} hours of weather before it starts`);
  const withWarmUp = <T,>(values: readonly T[]) => values.slice(from - warmUp, from + hours);

  const kind = Uint8Array.from(cells, (cell, index) => (
    model.channelOf[index] >= 0 ? CELL_RIVER : domain.ground[index] < ground[cell] ? CELL_WATER : CELL_LAND));
  // The model closes pits on hillsides. Depth is saved above the ground as it is drawn, so no water hangs over them.
  const drawnGround = Float32Array.from(cells, (cell, index) => (kind[index] === CELL_LAND ? ground[cell] : domain.ground[index]));
  await writeFile(`${DATA}/flood/cells.bin`, gzipSync(encodeCells({ cell: cells, ground: drawnGround, kind }), { level: 9 }));

  const bridges = BRIDGES.map((bridge) => {
    const [x, , z] = lngLatToScene(bridge.lngLat);
    let node = -1;
    let nearest = Infinity;
    network.nodeCell.forEach((cell, index) => {
      if (network.nodeAreaKm2[index] < bridge.minAreaKm2) return;
      const east = grid.west + (cell % grid.width + 0.5) * grid.cellSize - grid.originE;
      const south = grid.originN - grid.north + (Math.floor(cell / grid.width) + 0.5) * grid.cellSize;
      const distance = Math.hypot(east - x, south - z);
      if (distance < nearest) { nearest = distance; node = index; }
    });
    return { ...bridge, node, cell: domain.channelCell[model.nodeChannel[node]], levelM: [] as number[] };
  });
  const buildings = barangayNames.map(() => 0);
  barangayRaster.forEach((barangay, cell) => { if (barangay < buildings.length) buildings[barangay] += buildingCount[cell]; });
  const inWater: number[][] = barangayNames.map(() => []);
  /** Building-weighted sum of x, z and the weight itself, over every frame. */
  const centres = barangayNames.map(() => [0, 0, 0]);
  const tideM: number[] = [];
  const floodedKm2: number[] = [];
  const frames: Int16Array[] = [];

  const started = performance.now();
  const balance = simulateCity(
    model,
    { rainfallMm: withWarmUp(event.weather.rainfallMm), tideM: withWarmUp(event.tide.valuesMsl), wetGround: event.wetGround },
    ({ hour, tideM: tide, surface }) => {
      if (hour < warmUp - 1e-6) return;
      const counts = barangayNames.map(() => 0);
      let flooded = 0;
      const frame = new Int16Array(cells.length);
      for (let index = 0; index < cells.length; index += 1) {
        const depth = surface[index] - domain.ground[index];
        const centimetres = Math.round(depth * 100);
        frame[index] = kind[index] === CELL_LAND && centimetres < 2 ? 0 : centimetres;
        if (kind[index] !== CELL_LAND) continue;
        if (depth > DEEPEST_ON_LAND_M) throw new Error(`${id} holds ${depth.toFixed(0)} m of water on land at grid cell ${cells[index]}`);
        if (depth >= FLOODED_M) flooded += 1;
        const barangay = barangayRaster[cells[index]];
        const standing = buildingCount[cells[index]];
        if (depth < IN_WATER_M || barangay >= counts.length || standing === 0) continue;
        counts[barangay] += standing;
        const [x, z] = cellCenterScene(grid, Math.floor(cells[index] / grid.width), cells[index] % grid.width);
        centres[barangay][0] += x * standing;
        centres[barangay][1] += z * standing;
        centres[barangay][2] += standing;
      }
      frames.push(frame);
      counts.forEach((count, barangay) => inWater[barangay].push(count));
      floodedKm2.push(round(flooded * grid.cellSize ** 2 / 1e6, 3));
      tideM.push(round(tide, 2));
      for (const bridge of bridges) bridge.levelM.push(round(gaugeReading(network, bridge.node, surface[bridge.cell]), 2));
    },
  );
  const imbalance = Math.abs(balance.addedM3 + balance.createdM3 - balance.drainedToSeaM3 - balance.leftM3) / balance.addedM3;
  if (imbalance > 1e-6 || balance.createdM3 / balance.addedM3 > 1e-3) throw new Error(`${id} does not conserve water: ${JSON.stringify(balance)}`);

  const frameMinutes = CITY_MODEL.frameSeconds / 60;
  const start = event.weather.time[from];
  const run: FloodRun = {
    id, name: event.name, ...(plan.preset && { preset: plan.preset }), start, frameMinutes, frames: frames.length,
    rainfallMm: slice(event.weather.rainfallMm), windKph: slice(event.weather.windKph), windDirDeg: slice(event.weather.windDirDeg),
    tideM, floodedKm2,
    gauges: bridges.map((bridge, index) => ({
      id: bridge.id, name: bridge.name, lngLat: bridge.lngLat, levelM: bridge.levelM,
      reported: (plan.reported ?? []).map((row) => ({
        frame: (Date.parse(row[0]) - Date.parse(start)) / 60000 / frameMinutes, levelM: row[index + 1] as number,
      })),
    })),
    barangays: barangayNames.map((name, index) => ({ name, floodCentre: centreOf(centres[index]), buildings: buildings[index], inWater: inWater[index] })),
    assumptions: plan.assumptions,
    sources: event.sources.map(({ name, url }) => ({ name, url })),
  };
  await writeFile(`${DATA}/flood/${id}.json`, `${JSON.stringify(run)}\n`);
  const packed = gzipSync(encodeFrames(frames), { level: 9 });
  await writeFile(`${DATA}/flood/${id}.bin`, packed);
  const total = frames.map((_, frame) => inWater.reduce((sum, counts) => sum + counts[frame], 0));
  console.log(`${id}: ${frames.length} frames, ${(packed.length / 1e6).toFixed(2)} MB, up to ${Math.max(...total)} buildings in water, ${((performance.now() - started) / 1000).toFixed(0)} s`);
}
await writeFile(`${DATA}/flood/index.json`, `${JSON.stringify(
  await Promise.all(Object.keys(STORMS).filter((id) => existsSync(`${DATA}/flood/${id}.json`)).map(async (id) => {
    const run = JSON.parse(await readFile(`${DATA}/flood/${id}.json`, 'utf8')) as FloodRun;
    return { id, name: run.name, preset: run.preset };
  })), null, 2)}\n`);
