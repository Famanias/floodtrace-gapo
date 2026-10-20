import type { BasinModel, FloodStats, HydroRaster, HydroStep } from '../types/flood';
import { effectiveLevel, FLOODED_DEPTH_M, ETA_REF_M } from './depth';
import { stagesAt } from './steps';

export function computeFloodStats(
  raster: HydroRaster,
  barangays: Uint8Array,
  barangayCount: number,
  steps: readonly HydroStep[],
  basins: readonly BasinModel[],
  etaRef = ETA_REF_M,
): FloodStats {
  const count = raster.width * raster.height;
  if (raster.hand.length !== count || raster.basin.length !== count || raster.tidalWeight.length !== count || barangays.length !== count) {
    throw new RangeError('raster and barangay arrays must match raster dimensions');
  }
  const floodedAreaKm2 = Array.from({ length: steps.length }, () => 0);
  const maxDepthM = Array.from({ length: steps.length }, () => 0);
  const barangayFloodedKm2 = Array.from({ length: steps.length }, () => Array.from({ length: barangayCount }, () => 0));
  const firstFloodedT = new Float32Array(count);
  firstFloodedT.fill(Infinity);
  const cellArea = raster.cellSize * raster.cellSize / 1e6;
  const stageArrays = steps.map((step) => stagesAt(step, basins));
  const maximumTide = steps.reduce((maximum, step) => Math.max(maximum, step.tideM), -Infinity);
  const maximumStageByIndex = new Float32Array(4);
  for (const stages of stageArrays) {
    for (let index = 0; index < stages.length; index += 1) {
      maximumStageByIndex[index] = Math.max(maximumStageByIndex[index], stages[index]);
    }
  }

  for (let cell = 0; cell < count; cell += 1) {
    const basinIndex = raster.basin[cell];
    if (basinIndex === -2) continue;
    const maximumStage = basinIndex >= 0
      ? maximumStageByIndex[basinIndex]
      : 0;
    const maximumEffectiveLevel = maximumStage
      + raster.tidalWeight[cell] * Math.max(0, maximumTide - etaRef);
    if (maximumEffectiveLevel - raster.hand[cell] <= FLOODED_DEPTH_M) continue;
    let previousLevel: number | null = null;
    for (let index = 0; index < steps.length; index += 1) {
      const stage = basinIndex >= 0 ? stageArrays[index][basinIndex] : 0;
      const level = effectiveLevel(stage, raster.tidalWeight[cell], steps[index].tideM, etaRef);
      const depth = level - raster.hand[cell];
      if (depth > FLOODED_DEPTH_M) {
        floodedAreaKm2[index] += cellArea;
        maxDepthM[index] = Math.max(maxDepthM[index], depth);
        const barangay = barangays[cell];
        if (barangay < barangayCount) barangayFloodedKm2[index][barangay] += cellArea;
        if (firstFloodedT[cell] === Infinity) {
          if (index === 0 || previousLevel === null) {
            firstFloodedT[cell] = index;
          } else {
            const denominator = level - previousLevel;
            const crossing = denominator > 0
              ? (index - 1) + (raster.hand[cell] + FLOODED_DEPTH_M - previousLevel) / denominator
              : index;
            firstFloodedT[cell] = crossing;
          }
        }
      }
      previousLevel = level;
    }
  }
  return { floodedAreaKm2, maxDepthM, barangayFloodedKm2, firstFloodedT };
}
