import type { Monsoon } from './typhoon';
import { AssetFormatError } from '../data/errors';
import { damageMoments, stormDamage } from './damage';

/**
 * A finished flood simulation, as saved by scripts/simulate.ts and played by the 3D view.
 *
 * The JSON holds everything the panels show. The water itself is a gzip file of whole-centimetre depths, one
 * frame after another, each stored as the change since the frame before.
 */

export interface FloodGauge {
  id: string;
  name: string;
  lngLat: [number, number];
  /** Reading on the city's scale, where 4.0 m means the river is spilling. One per frame. */
  levelM: number[];
  /** Readings reported in the news at the time, for comparison. */
  reported: { frame: number; levelM: number }[];
}

export interface FloodBarangay {
  name: string;
  /** Middle of the buildings that flood in this run, or null when none do. */
  floodCentre: [number, number] | null;
  buildings: number;
  /** Mapped buildings standing in at least IN_WATER_M of water, one per frame. */
  inWater: number[];
}

/** Where the centre of a typhoon is, and what the city feels, at the start of an hour. */
export interface TyphoonHour { lngLat: [number, number]; windKph: number; gustKph: number; pressureHpa: number; distanceKm: number }
export interface TyphoonPath {
  path: [number, number][];
  radiusKm: number;
  /** One for each hour of the run, and one for its end. */
  hours: TyphoonHour[];
  monsoon: Monsoon;
  /** Turning points of the storm itself, by hour of the run. */
  moments: { hour: number; text: string }[];
}

export interface FloodRun {
  id: string;
  name: string;
  /** Set for a quick preset, which has no date of its own: its rain in a few words. */
  preset?: string;
  /** Local start time with its UTC offset. For a preset it only sets the tide and the sun. */
  start: string;
  frameMinutes: number;
  frames: number;
  /** One per hour. */
  rainfallMm: number[];
  /** Rain of the hours before the start, when the run knows it. */
  earlierRainMm?: number[];
  windKph: number[];
  windDirDeg: number[];
  /** Strongest gust that a station in the city measured, for storms whose hourly wind comes from a weather model. */
  strongestGustKph?: number;
  /** One per frame. */
  tideM: number[];
  floodedKm2: number[];
  gauges: FloodGauge[];
  barangays: FloodBarangay[];
  /** What was assumed rather than recorded, in plain words. */
  assumptions: string[];
  sources: { name: string; url: string }[];
  /** Set when a moving typhoon brought the weather. */
  typhoon?: TyphoonPath;
}

export const IN_WATER_M = 0.3;
export const GAUGE_LEVELS = [
  { atM: 4, name: 'Spilling' },
  { atM: 3, name: 'Evacuation' },
  { atM: 2.5, name: 'Critical' },
] as const;

export const CELL_LAND = 0;
export const CELL_RIVER = 1;
export const CELL_WATER = 2;

export interface FloodCells {
  /** Index of each cell in the 30 m grid. */
  cell: Int32Array;
  /** Ground elevation, or the bank top for a river cell, or the bed for open water. */
  ground: Float32Array;
  kind: Uint8Array;
}

export function gaugeStatus(levelM: number): string {
  return GAUGE_LEVELS.find((level) => levelM >= level.atM)?.name ?? 'Normal';
}

export function encodeCells(cells: FloodCells): Uint8Array {
  const count = cells.cell.length;
  const out = new Uint8Array(count * 9);
  out.set(new Uint8Array(cells.cell.buffer, cells.cell.byteOffset, count * 4), 0);
  out.set(new Uint8Array(cells.ground.buffer, cells.ground.byteOffset, count * 4), count * 4);
  out.set(cells.kind, count * 8);
  return out;
}

export function decodeCells(bytes: Uint8Array): FloodCells {
  const count = bytes.length / 9;
  if (!Number.isInteger(count) || count === 0) throw new AssetFormatError(`flood cells are ${bytes.length} bytes, not a multiple of 9`);
  const copy = bytes.slice();
  return {
    cell: new Int32Array(copy.buffer, 0, count),
    ground: new Float32Array(copy.buffer, count * 4, count),
    kind: copy.slice(count * 8),
  };
}

/** Water surface minus ground in whole centimetres. River cells go below zero when the river is inside its banks. */
export function encodeFrames(frames: readonly Int16Array[]): Uint8Array {
  const count = frames[0]?.length ?? 0;
  const out = new Uint8Array(frames.length * count * 2);
  let write = 0;
  const previous = new Int16Array(count);
  for (const frame of frames) {
    // Low bytes first, then high bytes, because the high bytes are nearly all alike and compress to nothing.
    for (let cell = 0; cell < count; cell += 1) {
      const change = frame[cell] - previous[cell];
      out[write + cell] = change & 0xff;
      out[write + count + cell] = (change >> 8) & 0xff;
    }
    previous.set(frame);
    write += count * 2;
  }
  return out;
}

export function decodeFrames(bytes: Uint8Array, count: number, frames: number): Int16Array[] {
  if (bytes.length !== count * frames * 2) {
    throw new AssetFormatError(`flood frames are ${bytes.length} bytes, expected ${count * frames * 2}`);
  }
  const out: Int16Array[] = [];
  let previous = new Int16Array(count);
  for (let frame = 0; frame < frames; frame += 1) {
    const offset = frame * count * 2;
    const values = new Int16Array(count);
    for (let cell = 0; cell < count; cell += 1) {
      values[cell] = previous[cell] + (((bytes[offset + count + cell] << 8) | bytes[offset + cell]) << 16 >> 16);
    }
    out.push(values);
    previous = values;
  }
  return out;
}

export interface RunMoment { frame: number; text: string }

/** Turning points of a run, in time order: heavy rain, rivers rising past each mark, barangays taking on water, the peak. */
export function keyMoments(run: FloodRun): RunMoment[] {
  const moments: RunMoment[] = [];
  const framesPerHour = 60 / run.frameMinutes;
  for (const { hour, text } of run.typhoon?.moments ?? []) moments.push({ frame: Math.round(hour * framesPerHour), text });
  for (const { hour, text } of damageMoments(stormDamage(run))) moments.push({ frame: Math.round(hour * framesPerHour), text });
  const heavy = run.rainfallMm.findIndex((rain) => rain >= 15);
  if (heavy >= 0) moments.push({ frame: heavy * framesPerHour, text: `Heavy rain starts, ${Math.round(run.rainfallMm[heavy])} mm in one hour` });
  for (const gauge of run.gauges) {
    for (const level of GAUGE_LEVELS) {
      const frame = gauge.levelM.findIndex((value, index) => value >= level.atM && (gauge.levelM[index - 1] ?? 0) < level.atM);
      if (frame > 0 && level.name !== 'Critical') moments.push({ frame, text: `${gauge.name} reaches ${level.atM.toFixed(1)} m (${level.name.toLowerCase()})` });
    }
  }
  for (const barangay of run.barangays) {
    const start = barangay.inWater[0];
    const frame = barangay.inWater.findIndex((count) => count - start >= Math.max(15, barangay.buildings * 0.02));
    if (frame > 0) moments.push({ frame, text: `${barangay.name} floods` });
  }
  const total = run.tideM.map((_, frame) => run.barangays.reduce((sum, barangay) => sum + barangay.inWater[frame], 0));
  const peak = total.reduce((best, value, frame) => (value > total[best] ? frame : best), 0);
  // Rounded to fifties, fewer than this would read as no buildings at all.
  if (total[peak] > total[0] && total[peak] >= 25) moments.push({ frame: peak, text: `Flood peaks with about ${(Math.round(total[peak] / 50) * 50).toLocaleString('en-US')} mapped buildings in water` });
  const highest = run.gauges.map((gauge) => ({ name: gauge.name, levelM: Math.max(...gauge.levelM), frame: gauge.levelM.indexOf(Math.max(...gauge.levelM)) }))
    .sort((a, b) => b.levelM - a.levelM)[0];
  if (highest && gaugeStatus(highest.levelM) === 'Normal') {
    moments.push({ frame: highest.frame, text: `Rivers stay low. ${highest.name} peaks at ${highest.levelM.toFixed(1)} m` });
  }
  return moments.sort((a, b) => a.frame - b.frame);
}
