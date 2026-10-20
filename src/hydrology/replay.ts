import type { RatingCurve, Replay, ReplayAssets } from '../types/flood';
import { buildBasinModels } from './basins';
import { computeFloodStats } from './floodStats';
import { deriveKeyEvents, mergeKeyEvents } from './events';
import { attachFloodStats, buildHydroSteps } from './steps';

export const CALIBRATION_TARGETS = {
  largestBasinStageM: 3.8,
  otherBasinStageM: 3,
} as const;

export function calibrateRating(peakDischargeM3s: number, targetStageM: number, rating: RatingCurve): RatingCurve {
  if (targetStageM <= rating.h0) throw new RangeError('target stage must exceed h0');
  return { ...rating, a: peakDischargeM3s / Math.pow(targetStageM - rating.h0, rating.b) };
}

export function buildReplay(assets: ReplayAssets): Replay {
  const basins = buildBasinModels(assets.basins);
  const steps = buildHydroSteps(assets.event.weather, assets.event.tide, basins);
  const stats = computeFloodStats(assets.raster, assets.barangayRaster, assets.barangayNames.length, steps, basins);
  const attachedSteps = attachFloodStats(steps, stats);
  const events = mergeKeyEvents(deriveKeyEvents(attachedSteps, basins), assets.event.authoredEvents);
  return { event: assets.event, basins, steps: attachedSteps, stats, events };
}
