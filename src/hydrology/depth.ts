export const ETA_REF_M = 0.6;
export const FLOODED_DEPTH_M = 0.1;

export function effectiveLevel(stageM: number, tidalWeight: number, tideM: number, etaRef = ETA_REF_M): number {
  return stageM + tidalWeight * Math.max(0, tideM - etaRef);
}

export function floodDepth(hEff: number, hand: number): number {
  return Math.max(0, hEff - hand);
}

export function cellStage(basinIndex: number, stagesByIndex: ArrayLike<number>): number | null {
  if (basinIndex === -2) return null;
  if (basinIndex === -1) return 0;
  return stagesByIndex[basinIndex] ?? 0;
}
