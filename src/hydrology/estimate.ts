import { CITY_MODEL, routedRunoff, wetCurveNumber, type CityStorm } from './cityFlood';
import { incrementalRunoff } from './runoff';

/** What a storm asks of the rivers and streets, in a few numbers that take no time to work out. */

/** The hills above the city on average, and the built-up streets, as SCS curve numbers. */
const HILLS_CN = 71;
const STREETS_CN = 92;
const TICKS_PER_HOUR = 6;
/** Quick streams, and the whole Kalaklan basin. */
const STREAM_HOURS = 0.7;
const RIVER_HOURS = CITY_MODEL.responseHoursAtKalaklan;

export interface StormDemand {
  /** Highest river flow and stream flow, in mm an hour over their basins. */
  river: number;
  stream: number;
  /** Most water that the street drains leave behind, in mm. */
  streets: number;
  /** Wettest hour, wettest six hours and wettest day on the streets, in mm. */
  hour: number;
  sixHours: number;
  day: number;
  /** Sea level around the time the river peaks, and its highest level, in metres. */
  seaAtPeakM: number;
  highestSeaM: number;
  wet: number;
  /** When the rivers and the streets are at their worst, in hours from the start. */
  riverPeakHour: number;
  streetPeakHour: number;
}

const wettest = (values: readonly number[], hours: number) => {
  let best = 0;
  for (let from = 0; from < values.length; from += 1) best = Math.max(best, values.slice(from, from + hours).reduce((sum, value) => sum + value, 0));
  return best;
};
const indexOfMax = (values: ArrayLike<number>, from = 0) => {
  let best = from;
  for (let index = from; index < values.length; index += 1) if (values[index] > values[best]) best = index;
  return best;
};

export function stormDemand(storm: CityStorm): StormDemand {
  const earlier = storm.earlierRainMm ?? [];
  const rain = [...earlier, ...storm.rainfallMm];
  const curve = (cn: number) => (storm.wetGround ? wetCurveNumber(cn) : cn);
  const hills = incrementalRunoff(rain, curve(HILLS_CN));
  const streets = incrementalRunoff(rain, curve(STREETS_CN)).slice(earlier.length);
  const first = earlier.length * TICKS_PER_HOUR;
  const river = routedRunoff(hills, RIVER_HOURS, TICKS_PER_HOUR);
  const stream = routedRunoff(hills, STREAM_HOURS, TICKS_PER_HOUR);
  const riverPeak = indexOfMax(river, first);
  let standing = 0;
  const left = streets.map((runoff) => { standing = Math.max(0, standing + runoff - CITY_MODEL.drainMmPerHour); return standing; });
  const riverPeakHour = (riverPeak - first) / TICKS_PER_HOUR;
  const around = storm.tideM.filter((_, hour) => Math.abs(hour - riverPeakHour) <= 2);
  return {
    river: river[riverPeak], stream: stream[indexOfMax(stream, first)], streets: Math.max(...left),
    hour: wettest(streets, 1), sixHours: wettest(streets, 6), day: wettest(streets, 24),
    seaAtPeakM: around.reduce((sum, level) => sum + level, 0) / Math.max(1, around.length), highestSeaM: Math.max(...storm.tideM),
    wet: storm.wetGround ? 1 : 0, riverPeakHour, streetPeakHour: Math.max(...left) > 0 ? indexOfMax(left) : indexOfMax(streets),
  };
}

/**
 * A small model that learned from floods of made-up storms (scripts/practice.ts and scripts/train-estimate.ts). It
 * compares a storm with every practice storm and blends their floods, the nearest ones most (kernel ridge regression).
 */
export interface EstimateModel {
  /** Centre and reach of each feature. Two storms are alike when they are less than one reach apart. */
  centre: number[];
  reach: number[];
  /** The practice storms, already centred and scaled. */
  storms: number[][];
  /** For each practice storm, its weight in each target. */
  weights: number[][];
  offsets: number[];
  /** Typical error of each target on practice storms that were held back. */
  errors: number[];
  bridges: string[];
  barangays: { name: string; buildings: number }[];
}

/** Targets are the bridge levels, then the square root of the buildings in water: each barangay, and the whole city. */
export interface FloodEstimate {
  bridgesM: number[];
  /** Most buildings in water in each barangay. */
  inWater: number[];
  all: number;
}

export function featuresOf(demand: StormDemand): number[] {
  const { river, stream, streets, hour, sixHours, day, seaAtPeakM, highestSeaM, wet } = demand;
  return [...[river, stream, streets, hour, sixHours, day].map(Math.sqrt), seaAtPeakM, highestSeaM, wet];
}

export const likeness = (a: readonly number[], b: readonly number[]) => {
  let far = 0;
  for (let index = 0; index < a.length; index += 1) far += (a[index] - b[index]) ** 2;
  return Math.exp(-far / 2);
};

function targetsFor(model: EstimateModel, storm: CityStorm): number[] {
  const at = featuresOf(stormDemand(storm)).map((value, index) => (value - model.centre[index]) / model.reach[index]);
  const targets = [...model.offsets];
  model.storms.forEach((practice, row) => {
    const alike = likeness(at, practice);
    model.weights[row].forEach((weight, target) => { targets[target] += alike * weight; });
  });
  return targets;
}

function toFlood(model: EstimateModel, targets: readonly number[]): FloodEstimate {
  const count = (root: number) => Math.max(0, root) ** 2;
  const first = model.bridges.length;
  return {
    bridgesM: targets.slice(0, first),
    inWater: model.barangays.map(({ buildings }, index) => Math.min(buildings, count(targets[first + index]))),
    all: count(targets[first + model.barangays.length]),
  };
}

export const estimateFlood = (model: EstimateModel, storm: CityStorm): FloodEstimate => toFlood(model, targetsFor(model, storm));

/** A barangay counts as flooded from this many buildings in water, as in the list of key moments. */
export const floodedFrom = (buildings: number) => Math.max(15, buildings * 0.02);

export interface FloodOutlook {
  estimate: FloodEstimate;
  /** Buildings in water that 1 in 10 variations stay under, and that 1 in 10 go over. */
  range: [number, number];
  /** The same for the highest level at each bridge, in metres. */
  bridgeRanges: [number, number][];
  /** Share of the variations in which each bridge spills and each barangay floods. */
  spills: number[];
  floods: number[];
}

/** Evenly spread draws from a bell curve, so that a few variations already cover the likely range. */
function bell(share: number): number {
  // Acklam's middle approximation would be longer; this logistic stand-in is within 0.1 of it up to 2.3 spreads.
  return Math.log(share / (1 - share)) / 1.7;
}
/** Points that fill several directions evenly (a Kronecker sequence on the square roots of primes). */
const spreadOut = (index: number, direction: number) => {
  const step = Math.sqrt([2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71, 73, 79, 83, 89][direction % 24]);
  const at = (index + 1) * step % 1;
  return Math.min(0.99, Math.max(0.01, at));
};

/**
 * How likely the flood is, from many slightly different versions of one storm.
 * @param vary Makes one version. Its numbers follow a bell curve around 0, where 1 is a typical miss.
 */
export function floodOutlook(model: EstimateModel, vary: (rain: number, first: number, second: number) => CityStorm, versions = 60): FloodOutlook {
  const draw = (version: number, direction: number) => bell(spreadOut(version, direction));
  const storms = Array.from({ length: versions }, (_, version) => vary(draw(version, 0), draw(version, 1), draw(version, 2)));
  return { ...outlookAmong(model, storms), estimate: estimateFlood(model, vary(0, 0, 0)) };
}

/** How likely a flood is when every one of these storms is as likely as the others. The estimate is the middle of them. */
export function outlookAmong(model: EstimateModel, storms: readonly CityStorm[]): FloodOutlook {
  const versions = storms.length;
  const spills = model.bridges.map(() => 0);
  const floods = model.barangays.map(() => 0);
  const possible = storms.map((storm, version) => {
    // The model's own mistakes are part of not knowing.
    const flood = toFlood(model, targetsFor(model, storm).map((value, target) => value + model.errors[target] * bell(spreadOut(version, 3 + target))));
    flood.bridgesM.forEach((level, index) => { if (level >= CITY_MODEL.gaugeAtSpillM) spills[index] += 1 / versions; });
    flood.inWater.forEach((count, index) => { if (count >= floodedFrom(model.barangays[index].buildings)) floods[index] += 1 / versions; });
    return flood;
  });
  const sorted = (read: (flood: FloodEstimate) => number) => possible.map(read).sort((a, b) => a - b);
  const at = (share: number) => Math.floor(versions * share);
  const middle = (read: (flood: FloodEstimate) => number) => sorted(read)[at(0.5)];
  const range = (read: (flood: FloodEstimate) => number): [number, number] => { const values = sorted(read); return [values[at(0.1)], values[at(0.9)]]; };
  return {
    estimate: {
      bridgesM: model.bridges.map((_, index) => middle(({ bridgesM }) => bridgesM[index])),
      inWater: model.barangays.map((_, index) => middle(({ inWater }) => inWater[index])), all: middle(({ all }) => all),
    },
    range: range(({ all }) => all), bridgeRanges: model.bridges.map((_, index) => range(({ bridgesM }) => bridgesM[index])), spills, floods,
  };
}
