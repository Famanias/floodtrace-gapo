import type { GridInfo } from '../geo/grid';
import { cellCenterScene } from '../geo/grid';
import { lngLatToScene, sceneToLngLat } from '../geo/projection';
import { buildCityModel, CITY_MODEL, gaugeReading, simulateCity, type CityInputs, type CityModel, type CityStorm } from './cityFlood';
import { CELL_LAND, CELL_RIVER, CELL_WATER, IN_WATER_M, type FloodCells, type FloodGauge, type FloodRun } from './floodRun';

/** One storm through the city, summed up as the run that the 3D view plays. Shared by scripts/simulate.ts and the app. */

const FLOODED_M = 0.1;
/** Deeper water than this on land means that the model has trapped it somewhere. */
const DEEPEST_ON_LAND_M = 15;

/** Where each bridge crosses its river in OpenStreetMap. */
const BRIDGES: { id: string; name: string; lngLat: [number, number]; minAreaKm2: number }[] = [
  { id: 'del-rosario', name: 'Del Rosario Bridge', lngLat: [120.30354, 14.85044], minAreaKm2: 50 },
  { id: 'sta-rita', name: 'Sta. Rita Bridge', lngLat: [120.29032, 14.84568], minAreaKm2: 50 },
  { id: 'kalaklan', name: 'Kalaklan Bridge', lngLat: [120.28151, 14.83966], minAreaKm2: 80 },
];

const round = (value: number, digits: number) => Number(value.toFixed(digits));

export interface City {
  model: CityModel;
  grid: GridInfo;
  /** The model's cells as the 3D view reads them. */
  cells: FloodCells;
  barangays: Uint8Array;
  barangayNames: readonly string[];
  /** Mapped buildings per grid cell. */
  buildingCount: Uint8Array;
}

export function prepareCity(inputs: CityInputs & { barangayNames: readonly string[]; buildingCount: Uint8Array }): City {
  const { grid, ground, barangays, barangayNames, buildingCount } = inputs;
  const model = buildCityModel(inputs);
  const { domain } = model;
  const kind = Uint8Array.from(model.cells, (cell, index) => (
    model.channelOf[index] >= 0 ? CELL_RIVER : domain.ground[index] < ground[cell] ? CELL_WATER : CELL_LAND));
  // The model closes pits on hillsides. Depth is saved above the ground as it is drawn, so no water hangs over them.
  const drawnGround = Float32Array.from(model.cells, (cell, index) => (kind[index] === CELL_LAND ? ground[cell] : domain.ground[index]));
  return { model, grid, cells: { cell: model.cells, ground: drawnGround, kind }, barangays, barangayNames, buildingCount };
}

/** What the run says about itself. Its weather lists start where the saved part starts. */
export type RunLabel = Pick<FloodRun, 'id' | 'name' | 'preset' | 'start' | 'rainfallMm' | 'windKph' | 'windDirDeg' | 'strongestGustKph' | 'assumptions' | 'sources' | 'typhoon'> & {
  /** Reported levels for each bridge id. */
  reported?: Record<string, FloodGauge['reported']>;
};

export interface StormResult { run: FloodRun; frames: Int16Array[] }

/**
 * @param warmUpHours Hours at the start of the storm that are simulated but not saved.
 * @param onHour Called with the hours done so far, the warm-up included.
 */
export function runStorm(city: City, storm: CityStorm, label: RunLabel, warmUpHours = 0, onHour?: (hour: number) => void): StormResult {
  const { model, grid, barangays, barangayNames, buildingCount } = city;
  const { network, domain, cells } = model;
  const { kind } = city.cells;
  const bridges = BRIDGES.map((bridge) => {
    const [x, , z] = lngLatToScene(bridge.lngLat);
    let node = -1;
    let nearest = Infinity;
    network.nodeCell.forEach((cell, index) => {
      if (network.nodeAreaKm2[index] < bridge.minAreaKm2) return;
      const [east, south] = cellCenterScene(grid, Math.floor(cell / grid.width), cell % grid.width);
      const distance = Math.hypot(east - x, south - z);
      if (distance < nearest) { nearest = distance; node = index; }
    });
    return { ...bridge, node, cell: domain.channelCell[model.nodeChannel[node]], levelM: [] as number[] };
  });
  const buildings = barangayNames.map(() => 0);
  barangays.forEach((barangay, cell) => { if (barangay < buildings.length) buildings[barangay] += buildingCount[cell]; });
  const inWater: number[][] = barangayNames.map(() => []);
  /** Building-weighted sum of x, z and the weight itself, over every frame. */
  const centres = barangayNames.map(() => [0, 0, 0]);
  const tideM: number[] = [];
  const floodedKm2: number[] = [];
  const frames: Int16Array[] = [];

  const earlierRainMm = [...(storm.earlierRainMm ?? []), ...storm.rainfallMm.slice(0, warmUpHours)].map((mm) => round(mm, 1));
  const balance = simulateCity(model, storm, ({ hour, tideM: tide, surface }) => {
    onHour?.(hour);
    if (hour < warmUpHours - 1e-6) return;
    const counts = barangayNames.map(() => 0);
    let flooded = 0;
    const frame = new Int16Array(cells.length);
    for (let index = 0; index < cells.length; index += 1) {
      const depth = surface[index] - domain.ground[index];
      const centimetres = Math.round(depth * 100);
      frame[index] = kind[index] === CELL_LAND && centimetres < 2 ? 0 : centimetres;
      if (kind[index] !== CELL_LAND) continue;
      if (depth > DEEPEST_ON_LAND_M) throw new Error(`${label.id} holds ${depth.toFixed(0)} m of water on land at grid cell ${cells[index]}`);
      if (depth >= FLOODED_M) flooded += 1;
      const barangay = barangays[cells[index]];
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
  });
  const imbalance = Math.abs(balance.addedM3 + balance.createdM3 - balance.drainedToSeaM3 - balance.leftM3) / balance.addedM3;
  if (imbalance > 1e-6 || balance.createdM3 / balance.addedM3 > 1e-3) throw new Error(`${label.id} does not conserve water: ${JSON.stringify(balance)}`);

  const centreOf = ([x, z, weight]: number[]): [number, number] | null => {
    if (weight === 0) return null;
    const [lng, lat] = sceneToLngLat(x / weight, z / weight);
    return [round(lng, 5), round(lat, 5)];
  };
  return {
    run: {
      id: label.id, name: label.name, ...(label.preset && { preset: label.preset }), start: label.start,
      frameMinutes: CITY_MODEL.frameSeconds / 60, frames: frames.length,
      rainfallMm: label.rainfallMm, ...(earlierRainMm.some((mm) => mm > 0) && { earlierRainMm }), windKph: label.windKph, windDirDeg: label.windDirDeg,
      ...(label.strongestGustKph && { strongestGustKph: label.strongestGustKph }), tideM, floodedKm2,
      gauges: bridges.map(({ id, name, lngLat, levelM }) => ({ id, name, lngLat, levelM, reported: label.reported?.[id] ?? [] })),
      barangays: barangayNames.map((name, index) => ({ name, floodCentre: centreOf(centres[index]), buildings: buildings[index], inWater: inWater[index] })),
      assumptions: label.assumptions, sources: label.sources, ...(label.typhoon && { typhoon: label.typhoon }),
    },
    frames,
  };
}
