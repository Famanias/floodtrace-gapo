import type { HydroRaster } from '../types/flood';

/**
 * Rivers and their channels on the 30 m grid.
 *
 * Every stream that drains at least STREAM_AREA_KM2 becomes a chain of nodes, one per grid cell. The drainage
 * comes from the flow angles in hydro.f32 and the levels from the elevation raster.
 */

export const STREAM_AREA_KM2 = 1;

/** Channel shape against upstream area. Provisional: docs/data/hydrology.md says where each number comes from. */
export const CHANNEL = {
  /**
   * The mapped Santa Rita River is 36 m wide where it drains 70 km². The exponent gives the Mabayuan the 14 m implied
   * by the city's desilting plan. Where the land cover shows wider open water, as on the lower Kalaklan, that is used.
   */
  widthM: 36,
  widthAreaKm2: 70,
  widthExponent: 0.6,
  /** Bed to bank top at bankfullAreaKm2: the depth DPWH dredged the Kalaklan to in 2021. */
  bankfullM: 3,
  bankfullAreaKm2: 72,
  bankfullExponent: 0.3,
  minBankfullM: 0.7,
} as const;

const WATER = 80;
const WIDTH_SMOOTHING_PASSES = 40;
/**
 * The river's slope is averaged over about a kilometre. Satellite heights beside it see rooftops as well as streets, and
 * with less averaging they put a flat step in the bed at Del Rosario Bridge that held the water there far too high.
 */
const PROFILE_SMOOTHING_PASSES = 800;
/** Small streams are steep and curved, so that much averaging would lift their beds above the valley floor. */
const SMALL_PROFILE_SMOOTHING_PASSES = 40;
/** The longer averaging fades in from this upstream area to twice as much. */
const LARGE_RIVER_KM2 = 20;
/** How far above the ground beside it the overall slope of a small stream may run. */
const PROFILE_ABOVE_GROUND_M = 0.5;
/** How far a single stretch of bank may sit below or above the river's overall slope. */
const BANK_DIP_M = 1;
const BANK_RISE_M = 1.5;

export interface RiverNetwork {
  /** Downstream cell of each land cell, -1 off the map, -2 into the sea. */
  receivers: Int32Array;
  /** Land cells, each before the cell it drains to. */
  order: Int32Array;
  /** For each grid cell, the stream node its runoff reaches first, or -1. */
  cellNode: Int32Array;
  /** Grid cell of each node, ordered upstream to downstream. */
  nodeCell: Int32Array;
  /** Downstream node, or -1 at the sea or the map edge. */
  nodeDown: Int32Array;
  nodeLength: Float32Array;
  nodeAreaKm2: Float32Array;
  nodeAtSea: Uint8Array;
  nodeWidth: Float32Array;
  /** Bank-top and bed elevation in metres above sea level. */
  nodeBank: Float32Array;
  nodeBed: Float32Array;
}

export function bankfullDepth(areaKm2: number): number {
  const depth = CHANNEL.bankfullM * Math.pow(areaKm2 / CHANNEL.bankfullAreaKm2, CHANNEL.bankfullExponent);
  return Math.min(CHANNEL.bankfullM, Math.max(CHANNEL.minBankfullM, depth));
}

export function channelWidth(areaKm2: number): number {
  return CHANNEL.widthM * Math.pow(areaKm2 / CHANNEL.widthAreaKm2, CHANNEL.widthExponent);
}

export function flowReceivers(raster: HydroRaster): Int32Array {
  const { width, height, basin, flowAngle } = raster;
  const receivers = new Int32Array(width * height).fill(-1);
  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      const cell = row * width + col;
      if (basin[cell] === -2) continue;
      const nextRow = row - Math.round(Math.sin(flowAngle[cell]));
      const nextCol = col + Math.round(Math.cos(flowAngle[cell]));
      if (nextRow < 0 || nextRow >= height || nextCol < 0 || nextCol >= width) continue;
      const next = nextRow * width + nextCol;
      receivers[cell] = basin[next] === -2 ? -2 : next;
    }
  }
  return receivers;
}

export function drainageOrder(receivers: Int32Array, basin: Int8Array): Int32Array {
  const incoming = new Int32Array(receivers.length);
  for (const next of receivers) if (next >= 0) incoming[next] += 1;
  const order = new Int32Array(receivers.length);
  let filled = 0;
  for (let cell = 0; cell < receivers.length; cell += 1) {
    if (basin[cell] !== -2 && incoming[cell] === 0) order[filled++] = cell;
  }
  for (let read = 0; read < filled; read += 1) {
    const next = receivers[order[read]];
    if (next >= 0 && --incoming[next] === 0) order[filled++] = next;
  }
  return order.subarray(0, filled);
}

export function buildRiverNetwork(raster: HydroRaster, heights: Float32Array, landcover?: Uint8Array): RiverNetwork {
  const { width, height, basin, cellSize } = raster;
  const count = width * height;
  if (heights.length !== count) throw new RangeError('height raster must match the hydro raster');
  const receivers = flowReceivers(raster);
  const order = drainageOrder(receivers, basin);
  const cellKm2 = cellSize * cellSize / 1e6;
  const upstream = new Float32Array(count);
  for (const cell of order) {
    upstream[cell] += 1;
    if (receivers[cell] >= 0) upstream[receivers[cell]] += upstream[cell];
  }

  const threshold = Math.round(STREAM_AREA_KM2 / cellKm2);
  const nodeCell = order.filter((cell) => upstream[cell] >= threshold);
  const nodes = nodeCell.length;
  const cellNode = new Int32Array(count).fill(-1);
  nodeCell.forEach((cell, node) => { cellNode[cell] = node; });
  const nodeDown = new Int32Array(nodes).fill(-1);
  const nodeLength = new Float32Array(nodes).fill(cellSize);
  const nodeAreaKm2 = new Float32Array(nodes);
  const nodeAtSea = new Uint8Array(nodes);
  /** The largest tributary of each node, or -1 at a source. */
  const mainUp = new Int32Array(nodes).fill(-1);
  for (let node = 0; node < nodes; node += 1) {
    const cell = nodeCell[node];
    const next = receivers[cell];
    nodeAreaKm2[node] = upstream[cell] * cellKm2;
    if (next === -2) nodeAtSea[node] = 1;
    if (next < 0) continue;
    const down = cellNode[next];
    nodeDown[node] = down;
    const diagonal = Math.abs(next - cell) !== 1 && Math.abs(next - cell) !== width;
    nodeLength[node] = diagonal ? cellSize * Math.SQRT2 : cellSize;
    if (mainUp[down] < 0 || nodeAreaKm2[node] > nodeAreaKm2[mainUp[down]]) mainUp[down] = node;
  }

  // The ground beside the river, a little above its lowest point, stands for the bank top.
  const beside = new Float32Array(nodes);
  let openWater: Float32Array = new Float32Array(nodes);
  for (let node = 0; node < nodes; node += 1) {
    const cell = nodeCell[node];
    const row = Math.floor(cell / width);
    const col = cell % width;
    const levels: number[] = [];
    for (let r = Math.max(0, row - 2); r <= Math.min(height - 1, row + 2); r += 1) {
      for (let c = Math.max(0, col - 2); c <= Math.min(width - 1, col + 2); c += 1) {
        const near = r * width + c;
        if (landcover?.[near] === WATER && basin[near] !== -2) openWater[node] += cellSize / 5;
        if (basin[near] !== -2 && upstream[near] < threshold) levels.push(heights[near]);
      }
    }
    levels.sort((a, b) => a - b);
    beside[node] = levels.length > 0 ? levels[Math.floor(levels.length * 0.3)] : heights[cell];
  }
  // A river falls all the way down, so take the falling profile midway between the dips and the bumps.
  const lowest = beside.slice();
  for (let node = 0; node < nodes; node += 1) {
    const down = nodeDown[node];
    if (down >= 0) lowest[down] = Math.min(lowest[down], lowest[node]);
  }
  const highest = beside.slice();
  for (let node = nodes - 1; node >= 0; node -= 1) {
    const down = nodeDown[node];
    if (down >= 0) highest[node] = Math.max(highest[node], highest[down]);
  }
  const smoothAlong = (values: Float32Array, passes: number): Float32Array<ArrayBuffer> => {
    let current = Float32Array.from(values);
    for (let pass = 0; pass < passes; pass += 1) {
      const last = current;
      current = last.map((value, node) => {
        const up = mainUp[node] >= 0 ? last[mainUp[node]] : value;
        const down = nodeDown[node] >= 0 ? last[nodeDown[node]] : value;
        return 0.25 * up + 0.5 * value + 0.25 * down;
      });
    }
    return current;
  };
  const between = lowest.map((level, node) => (level + highest[node]) / 2);
  const longAverage = smoothAlong(between, PROFILE_SMOOTHING_PASSES);
  const profile = smoothAlong(between, SMALL_PROFILE_SMOOTHING_PASSES);
  /** Upstream to downstream, so that the river never climbs. */
  const keepFalling = (limit: (node: number) => number) => {
    for (let node = 0; node < nodes; node += 1) {
      profile[node] = Math.min(profile[node], limit(node));
      const down = nodeDown[node];
      if (down >= 0) profile[down] = Math.min(profile[down], profile[node]);
    }
  };
  keepFalling((node) => beside[node] + PROFILE_ABOVE_GROUND_M);
  for (let node = 0; node < nodes; node += 1) {
    const large = Math.min(1, Math.max(0, nodeAreaKm2[node] / LARGE_RIVER_KM2 - 1));
    profile[node] += (longAverage[node] - profile[node]) * large;
  }
  keepFalling(() => Infinity);
  openWater = smoothAlong(openWater, WIDTH_SMOOTHING_PASSES);
  const nodeWidth = openWater.map((open, node) => Math.max(open, channelWidth(nodeAreaKm2[node])));
  const nodeBank = new Float32Array(nodes);
  const nodeBed = new Float32Array(nodes);
  for (let node = 0; node < nodes; node += 1) {
    nodeBank[node] = Math.min(profile[node] + BANK_RISE_M, Math.max(profile[node] - BANK_DIP_M, beside[node]));
    nodeBed[node] = profile[node] - bankfullDepth(nodeAreaKm2[node]);
  }

  for (let index = order.length - 1; index >= 0; index -= 1) {
    const cell = order[index];
    if (cellNode[cell] < 0 && receivers[cell] >= 0) cellNode[cell] = cellNode[receivers[cell]];
  }
  return { receivers, order, cellNode, nodeCell, nodeDown, nodeLength, nodeAreaKm2, nodeAtSea, nodeWidth, nodeBank, nodeBed };
}
