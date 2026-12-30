import type { GridInfo } from '../geo/grid';
import type { HydroRaster } from '../types/flood';
import { BASEFLOW_M3S_PER_KM2, KALAKLAN_AREA_KM2 } from './basins';
import { bankfullDepth, buildRiverNetwork, type RiverNetwork } from './network';
import { createOverlandSolver, type OverlandDomain } from './overland';
import { incrementalRunoff } from './runoff';

/**
 * The flood model behind the 3D water.
 *
 * Rain on the hills becomes river flow (runoff and routing). The rivers and the rain then enter the low ground of
 * the city, where water moves from cell to cell: along channels, over banks, down streets and out to sea.
 */

export const CITY_MODEL = {
  /** Ground above this is treated as hillside that only sheds water. */
  lowlandMaxM: 25,
  /** Low ground this many cells beyond the barangays is included, so the edge does not dam the water. */
  marginCells: 12,
  /** Streets, walls and houses slow the water far more than open ground. Provisional. */
  manningLand: 0.07,
  /** Dug and partly walled rivers let water through more easily than natural ones. */
  manningChannel: 0.03,
  /** Street drains in built-up cells, while the river or sea they empty into is lower than the street. Provisional. */
  drainMmPerHour: 15,
  tickSeconds: 300,
  frameSeconds: 1800,
  spinUpHours: 6,
  /** Hours for the quick part of the rain to pass the whole Kalaklan basin. Fitted to the August 2026 bridge readings. */
  responseHoursAtKalaklan: 2,
  /** Part of the runoff that soaks through the hillsides and reaches the rivers over days. Fitted the same way. */
  slowShare: 0.55,
  slowHours: 48,
  /** River flow between rains in the wet season, when hillsides keep seeping. Fitted the same way. */
  wetBaseflowM3sPerKm2: 0.3,
  /** The city's bridge gauges read 4.0 m when a river spills. The model's rivers spill at bank top, so its gauges do too. */
  gaugeAtSpillM: 4,
} as const;

const OPEN_WATER_BED_M = -1.5;
/** Land cover shows a road bridge or a covered stretch as a gap in a canal. Gaps up to this many cells are opened. */
const CANAL_GAP_CELLS = 3;
const BUILT_UP = 50;
const WATER = 80;

/** SCS curve numbers by ESA WorldCover class, the same table as pipeline/floodtrace_pipeline/basins.py. */
const CURVE_NUMBER: Record<number, number> = { 10: 70, 20: 74, 30: 79, 40: 81, 50: 92, 60: 86, 80: 98, 90: 85, 95: 80, 100: 70 };
const DEFAULT_CURVE_NUMBER = 79;

/** Curve number for ground already soaked by days of rain (antecedent moisture condition III). */
export function wetCurveNumber(cn: number): number {
  return cn / (0.427 + 0.00573 * cn);
}

/** Pits shallower than this are left alone. */
const MIN_PIT_M = 0.1;
/** Low fields by the sea do hold water after rain, so hollows with a rim below this height stay. */
const HILL_FOOT_M = 6;

/**
 * Close the pits that satellite heights leave on hillsides, where no one lives. Every real hollow there has an outlet
 * too narrow for a 30 m grid, so without this each one would hold a pond. `faces` lists neighbouring cells in pairs,
 * with -1 for the sea. Pits that hold any built-up cell stay as they are.
 */
export function closeEmptyPits(level: Float64Array, faces: readonly number[], outlets: readonly number[], builtUp: (cell: number) => boolean): number[] {
  const neighbours: number[][] = Array.from(level, () => []);
  const spill = new Float64Array(level.length).fill(Infinity);
  for (const cell of outlets) spill[cell] = level[cell];
  for (let face = 0; face < faces.length; face += 2) {
    const [one, two] = [faces[face], faces[face + 1]];
    if (two < 0) { spill[one] = level[one]; continue; }
    neighbours[one].push(two);
    neighbours[two].push(one);
  }
  // Water leaves a cell over the lowest rim on the way out. Sweep back and forth until nothing changes.
  for (let changed = true, forward = true; changed; forward = !forward) {
    changed = false;
    for (let step = 0; step < level.length; step += 1) {
      const cell = forward ? step : level.length - 1 - step;
      if (spill[cell] === level[cell]) continue;
      let rim = Infinity;
      for (const other of neighbours[cell]) rim = Math.min(rim, spill[other]);
      const next = Math.max(level[cell], rim);
      if (next < spill[cell]) { spill[cell] = next; changed = true; }
    }
  }
  const closed: number[] = [];
  const seen = new Uint8Array(level.length);
  const inPit = (cell: number) => Number.isFinite(spill[cell]) && spill[cell] - level[cell] > MIN_PIT_M;
  for (let start = 0; start < level.length; start += 1) {
    if (seen[start] || !inPit(start)) continue;
    const pit = [start];
    seen[start] = 1;
    for (let next = 0; next < pit.length; next += 1) {
      for (const other of neighbours[pit[next]]) if (!seen[other] && inPit(other)) { seen[other] = 1; pit.push(other); }
    }
    if (pit.some((cell) => builtUp(cell) || spill[cell] < HILL_FOOT_M)) continue;
    for (const cell of pit) level[cell] = spill[cell];
    closed.push(...pit);
  }
  return closed;
}

export interface CityInputs {
  grid: GridInfo;
  raster: HydroRaster;
  ground: Float32Array;
  landcover: Uint8Array;
  /** Barangay index per grid cell, 255 outside the city. */
  barangays: Uint8Array;
}

interface HillInflow { cell: number; areaKm2: number; curveNumber: number }

export interface CityModel {
  network: RiverNetwork;
  domain: OverlandDomain;
  /** Grid cell of each model cell. */
  cells: Int32Array;
  /** Model cell of each grid cell, or -1. */
  indexOf: Int32Array;
  /** Channel number of each model cell, or -1. */
  channelOf: Int32Array;
  nodeChannel: Int32Array;
  hills: HillInflow[];
  curveNumber: Float32Array;
  drained: Uint8Array;
  /** Canals and basins, with their level before the storm: the tide where they reach the sea (NaN here), else brim full. */
  openWater: { cell: number; brimM: number }[];
  /** Channel that the street drains of each cell empty into, or -1 for the sea. */
  drainsTo: Int32Array;
}

export function buildCityModel(inputs: CityInputs): CityModel {
  const { raster, ground, landcover, barangays } = inputs;
  const { width, height, basin, cellSize } = raster;
  const count = width * height;
  const network = buildRiverNetwork(raster, ground, landcover);
  const { receivers, order, cellNode, nodeCell } = network;

  const near = new Uint8Array(count);
  const margin = CITY_MODEL.marginCells;
  const reachRow = new Uint8Array(count);
  for (let row = 0; row < height; row += 1) {
    let last = -Infinity;
    for (let col = 0; col < width; col += 1) {
      if (barangays[row * width + col] !== 255) last = col;
      if (col - last <= margin) reachRow[row * width + col] = 1;
    }
    last = Infinity;
    for (let col = width - 1; col >= 0; col -= 1) {
      if (barangays[row * width + col] !== 255) last = col;
      if (last - col <= margin) reachRow[row * width + col] = 1;
    }
  }
  for (let col = 0; col < width; col += 1) {
    let last = -Infinity;
    for (let row = 0; row < height; row += 1) {
      if (reachRow[row * width + col]) last = row;
      if (row - last <= margin) near[row * width + col] = 1;
    }
    last = Infinity;
    for (let row = height - 1; row >= 0; row -= 1) {
      if (reachRow[row * width + col]) last = row;
      if (last - row <= margin) near[row * width + col] = 1;
    }
  }
  const inside = new Uint8Array(count);
  for (let cell = 0; cell < count; cell += 1) {
    if (basin[cell] !== -2 && near[cell] && ground[cell] < CITY_MODEL.lowlandMaxM) inside[cell] = 1;
  }
  // Follow every path to the sea, so no low ground is cut off from its outlet.
  // A path may step diagonally but water only crosses the sides of a cell, so the lower corner cell joins the path.
  for (const cell of order) {
    const next = receivers[cell];
    if (!inside[cell] || next < 0) continue;
    inside[next] = 1;
    const col = cell % width;
    const nextCol = next % width;
    if (col === nextCol || Math.floor(cell / width) === Math.floor(next / width)) continue;
    const corners = [cell - col + nextCol, next - nextCol + col];
    if (corners.some((corner) => inside[corner] || basin[corner] === -2)) continue;
    inside[ground[corners[0]] <= ground[corners[1]] ? corners[0] : corners[1]] = 1;
  }
  // Paths that leave over the edge of the map have no outlet here, so their ground stays out of the model.
  const drains = new Uint8Array(count);
  for (let step = order.length - 1; step >= 0; step -= 1) {
    const next = receivers[order[step]];
    if (next === -2 || (next >= 0 && drains[next])) drains[order[step]] = 1;
  }
  for (let cell = 0; cell < count; cell += 1) if (!drains[cell]) inside[cell] = 0;

  const cells = Int32Array.from({ length: count }, (_, cell) => cell).filter((cell) => inside[cell] === 1);
  const indexOf = new Int32Array(count).fill(-1);
  cells.forEach((cell, index) => { indexOf[cell] = index; });

  const channelNodes = Array.from(nodeCell.keys()).filter((node) => inside[nodeCell[node]] === 1);
  const nodeChannel = new Int32Array(nodeCell.length).fill(-1);
  channelNodes.forEach((node, channel) => { nodeChannel[node] = channel; });
  const channelOf = new Int32Array(cells.length).fill(-1);
  channelNodes.forEach((node, channel) => { channelOf[indexOf[nodeCell[node]]] = channel; });

  const besideRiver = new Uint8Array(count);
  for (const cell of nodeCell) {
    for (let dr = -2; dr <= 2; dr += 1) {
      for (let dc = -2; dc <= 2; dc += 1) {
        const other = cell + dr * width + dc;
        if (other >= 0 && other < count) besideRiver[other] = 1;
      }
    }
  }
  // Canals and basins read as water in the land cover. Rivers are left out: they have their own channels.
  const open = new Uint8Array(count);
  for (const cell of cells) if (landcover[cell] === WATER && !besideRiver[cell] && ground[cell] < 6) open[cell] = 1;
  const wide = open.slice();
  for (const cell of cells) {
    if (open[cell] || besideRiver[cell] || ground[cell] >= 6) continue;
    const row = Math.floor(cell / width);
    const col = cell % width;
    /** Steps to the nearest canal or sea cell in one direction. */
    const reach = (dr: number, dc: number) => {
      for (let step = 1; step <= CANAL_GAP_CELLS; step += 1) {
        const r = row + dr * step;
        const c = col + dc * step;
        if (r < 0 || r >= height || c < 0 || c >= width) return Infinity;
        if (open[r * width + c] || basin[r * width + c] === -2) return step;
      }
      return Infinity;
    };
    const touchesCanal = (dr: number, dc: number, steps: number) => open[(row + dr * steps) * width + col + dc * steps] === 1;
    for (const [dr, dc] of [[0, 1], [1, 0]]) {
      const ahead = reach(dr, dc);
      const behind = reach(-dr, -dc);
      if (ahead + behind > CANAL_GAP_CELLS + 1) continue;
      // At least one side has to be a canal. Land between two arms of the sea is a pier, not a bridge.
      if (touchesCanal(dr, dc, ahead) && touchesCanal(-dr, -dc, behind)) wide[cell] = 1;
      else if (ahead + behind <= CANAL_GAP_CELLS && (touchesCanal(dr, dc, ahead) || touchesCanal(-dr, -dc, behind))) wide[cell] = 1;
    }
  }
  const level = Float64Array.from(cells, (cell) => (wide[cell] ? OPEN_WATER_BED_M : ground[cell]));
  channelNodes.forEach((node) => { level[indexOf[nodeCell[node]]] = network.nodeBank[node]; });

  const faces: number[] = [];
  cells.forEach((cell, index) => {
    const row = Math.floor(cell / width);
    const col = cell % width;
    for (const [dr, dc] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
      const r = row + dr;
      const c = col + dc;
      if (r < 0 || r >= height || c < 0 || c >= width) continue;
      const other = r * width + c;
      if (basin[other] === -2) faces.push(index, -1);
      else if (indexOf[other] >= 0 && (dr > 0 || dc > 0)) faces.push(index, indexOf[other]);
    }
  });
  closeEmptyPits(
    level, faces, Array.from(cells.keys()).filter((index) => channelOf[index] >= 0 || wide[cells[index]] === 1),
    (index) => landcover[cells[index]] === BUILT_UP,
  );

  const tidal = new Uint8Array(cells.length);
  const queue: number[] = [];
  const reachTide = (index: number) => {
    if (index < 0 || tidal[index] || !wide[cells[index]]) return;
    tidal[index] = 1;
    queue.push(index);
  };
  for (let face = 0; face < faces.length; face += 2) if (faces[face + 1] === -1) reachTide(faces[face]);
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    const col = cells[next] % width;
    if (col > 0) reachTide(indexOf[cells[next] - 1]);
    if (col < width - 1) reachTide(indexOf[cells[next] + 1]);
    reachTide(indexOf[cells[next] - width] ?? -1);
    reachTide(indexOf[cells[next] + width] ?? -1);
  }
  const openWater = Array.from(cells.keys()).filter((index) => wide[cells[index]] === 1)
    .map((index) => ({ cell: index, brimM: tidal[index] ? Number.NaN : ground[cells[index]] }));

  const links: number[] = [];
  const linkLength: number[] = [];
  channelNodes.forEach((node, channel) => {
    const down = network.nodeDown[node];
    if (down < 0 && !network.nodeAtSea[node]) return;
    links.push(channel, down < 0 ? -1 : nodeChannel[down]);
    linkLength.push(network.nodeLength[node]);
  });
  const domain: OverlandDomain = {
    cellSize, ground: level, manning: CITY_MODEL.manningLand, faces: Int32Array.from(faces),
    channelCell: Int32Array.from(channelNodes, (node) => indexOf[nodeCell[node]]),
    channelBed: Float64Array.from(channelNodes, (node) => Math.min(network.nodeBed[node], network.nodeBank[node] - 0.5)),
    channelWidth: Float64Array.from(channelNodes, (node) => network.nodeWidth[node]),
    channelLength: Float64Array.from(channelNodes, (node) => network.nodeLength[node]),
    channelManning: CITY_MODEL.manningChannel, links: Int32Array.from(links), linkLength: Float64Array.from(linkLength),
  };

  // Hillside area and mean curve number behind every point where runoff enters the low ground.
  const cellKm2 = cellSize * cellSize / 1e6;
  const areaKm2 = new Float64Array(count);
  const weighted = new Float64Array(count);
  const curveAt = (cell: number) => CURVE_NUMBER[landcover[cell]] ?? DEFAULT_CURVE_NUMBER;
  const hills: HillInflow[] = [];
  for (const cell of order) {
    if (inside[cell]) continue;
    areaKm2[cell] += cellKm2;
    weighted[cell] += cellKm2 * curveAt(cell);
    const next = receivers[cell];
    if (next < 0) continue;
    if (inside[next]) hills.push({ cell: indexOf[next], areaKm2: areaKm2[cell], curveNumber: weighted[cell] / areaKm2[cell] });
    else { areaKm2[next] += areaKm2[cell]; weighted[next] += weighted[cell]; }
  }

  return {
    network, domain, cells, indexOf, channelOf, nodeChannel, hills, openWater,
    curveNumber: Float32Array.from(cells, curveAt),
    drained: Uint8Array.from(cells, (cell) => (landcover[cell] === BUILT_UP ? 1 : 0)),
    drainsTo: Int32Array.from(cells, (cell) => (cellNode[cell] >= 0 ? nodeChannel[cellNode[cell]] : -1)),
  };
}

/** Hours for a catchment to pass on its rain. Small hill streams answer in minutes, the whole river in hours. */
export function responseHours(areaKm2: number): number {
  return Math.max(0.25, CITY_MODEL.responseHoursAtKalaklan * Math.sqrt(areaKm2 / KALAKLAN_AREA_KM2));
}

/**
 * Runoff in mm/h at every tick. The quick part passes through two equal linear reservoirs. The slow part seeps through
 * one much larger one, so a river does not empty as soon as the rain stops, or carry the whole storm at once.
 */
export function routedRunoff(runoffMm: readonly number[], hours: number, ticksPerHour: number): Float64Array {
  const out = new Float64Array(runoffMm.length * ticksPerHour);
  const keep = Math.exp(-2 / (hours * ticksPerHour));
  const keepSlow = Math.exp(-1 / (CITY_MODEL.slowHours * ticksPerHour));
  let first = 0;
  let second = 0;
  let slow = 0;
  for (let tick = 0; tick < out.length; tick += 1) {
    const runoff = runoffMm[Math.floor(tick / ticksPerHour)];
    first = first * keep + runoff * (1 - CITY_MODEL.slowShare) * (1 - keep);
    second = second * keep + first * (1 - keep);
    slow = slow * keepSlow + runoff * CITY_MODEL.slowShare * (1 - keepSlow);
    out[tick] = second + slow;
  }
  return out;
}

export interface CityStorm {
  /** Rain in each hour. */
  rainfallMm: readonly number[];
  /** Sea level at the start of each hour, metres above mean sea level. */
  tideM: readonly number[];
  /** Whether the ground is already soaked, as it is in the monsoon. */
  wetGround: boolean;
  /** Rain in each hour before the storm. It wets the ground and fills the hillsides, but is not itself simulated. */
  earlierRainMm?: readonly number[];
}

export interface CityFrame {
  hour: number;
  tideM: number;
  /** Water surface of each model cell. The array is reused, so copy what you keep. */
  surface: Float64Array;
}

export interface CityBalance { addedM3: number; drainedToSeaM3: number; leftM3: number; createdM3: number }

export function simulateCity(model: CityModel, storm: CityStorm, onFrame: (frame: CityFrame) => void): CityBalance {
  const { domain, hills, drained, drainsTo } = model;
  const solver = createOverlandSolver(domain);
  const { surface, volume } = solver.state;
  const cells = model.cells.length;
  const cellArea = domain.cellSize * domain.cellSize;
  const ticksPerHour = 3600 / CITY_MODEL.tickSeconds;
  const hours = storm.rainfallMm.length;
  const curve = (cn: number) => (storm.wetGround ? wetCurveNumber(cn) : cn);

  const earlier = storm.earlierRainMm ?? [];
  const rain = [...earlier, ...storm.rainfallMm];

  /** Runoff in each hour, the earlier rain included. */
  const runoffByCurve = new Map<number, number[]>();
  const runoffFor = (cn: number): number[] => {
    const key = Math.round(curve(cn));
    let runoff = runoffByCurve.get(key);
    if (!runoff) { runoff = incrementalRunoff(rain, key); runoffByCurve.set(key, runoff); }
    return runoff;
  };
  const localRunoff = Array.from(model.curveNumber, runoffFor);
  const earlierTicks = earlier.length * ticksPerHour;
  // Hillsides of similar size and cover share one hydrograph.
  const hydrographs = new Map<string, { flow: Float64Array; hills: HillInflow[] }>();
  for (const hill of hills) {
    const sizeClass = Math.round(Math.log2(hill.areaKm2) * 2);
    const key = `${sizeClass}:${Math.round(curve(hill.curveNumber))}`;
    let entry = hydrographs.get(key);
    if (!entry) {
      entry = { flow: routedRunoff(runoffFor(hill.curveNumber), responseHours(2 ** (sizeClass / 2)), ticksPerHour), hills: [] };
      hydrographs.set(key, entry);
    }
    entry.hills.push(hill);
  }

  const baseflow = storm.wetGround ? CITY_MODEL.wetBaseflowM3sPerKm2 : BASEFLOW_M3S_PER_KM2;
  const inflow = new Float64Array(cells);
  const setInflow = (tick: number) => {
    inflow.fill(0);
    for (const { flow, hills: members } of hydrographs.values()) {
      const storm = tick < 0 && earlierTicks === 0 ? 0 : flow[earlierTicks + Math.max(0, tick)] / 3.6;
      for (const hill of members) {
        // Between rains a hillside's water keeps to its stream. Poured on the 30 m ground, it would pond in the streets.
        const stream = drainsTo[hill.cell] >= 0 ? domain.channelCell[drainsTo[hill.cell]] : hill.cell;
        inflow[stream] += baseflow * hill.areaKm2;
        inflow[hill.cell] += storm * hill.areaKm2;
      }
    }
  };
  const rainOnStreets = (hour: number) => {
    const share = cellArea / 1000 / ticksPerHour;
    for (let cell = 0; cell < cells; cell += 1) {
      const depth = localRunoff[cell][earlier.length + hour];
      if (depth > 0) solver.add(cell, depth * share);
    }
  };
  const drainVolume = CITY_MODEL.drainMmPerHour / 1000 * cellArea / ticksPerHour;
  const drainStreets = (seaLevel: number) => {
    for (let cell = 0; cell < cells; cell += 1) {
      if (!drained[cell] || model.channelOf[cell] >= 0 || volume[cell] <= 0) continue;
      const outlet = drainsTo[cell] >= 0 ? domain.channelCell[drainsTo[cell]] : -1;
      if ((outlet >= 0 ? surface[outlet] : seaLevel) > domain.ground[cell]) continue;
      const removed = -solver.add(cell, -drainVolume);
      if (outlet >= 0) solver.add(outlet, removed);
      else { solver.state.drainedToSea += removed; solver.state.added += removed; }
    }
  };
  const tideAt = (hour: number) => {
    const from = Math.min(hours - 1, Math.floor(hour));
    const to = Math.min(hours - 1, from + 1);
    return storm.tideM[from] + (storm.tideM[to] - storm.tideM[from]) * (hour - from);
  };

  for (const { cell, brimM } of model.openWater) {
    const start = Number.isNaN(brimM) ? storm.tideM[0] : brimM;
    solver.add(cell, Math.max(0, start - domain.ground[cell]) * cellArea);
  }
  setInflow(-1);
  solver.advance(CITY_MODEL.spinUpHours * 3600, inflow, storm.tideM[0]);
  onFrame({ hour: 0, tideM: storm.tideM[0], surface });
  const ticksPerFrame = CITY_MODEL.frameSeconds / CITY_MODEL.tickSeconds;
  for (let tick = 0; tick < hours * ticksPerHour; tick += 1) {
    const hour = (tick + 1) / ticksPerHour;
    const tide = tideAt(hour);
    setInflow(tick);
    rainOnStreets(Math.floor(tick / ticksPerHour));
    solver.advance(CITY_MODEL.tickSeconds, inflow, tide);
    drainStreets(tide);
    if ((tick + 1) % ticksPerFrame === 0) onFrame({ hour, tideM: tide, surface });
  }
  const { added, drainedToSea, created } = solver.state;
  return { addedM3: added, drainedToSeaM3: drainedToSea, leftM3: solver.totalVolume(), createdM3: created };
}

/** What a bridge gauge at a river node would read for a water surface, given that it reads 4.0 m at bank top. */
export function gaugeReading(network: RiverNetwork, node: number, surfaceM: number): number {
  return surfaceM - (network.nodeBed[node] + bankfullDepth(network.nodeAreaKm2[node])) + CITY_MODEL.gaugeAtSpillM;
}
