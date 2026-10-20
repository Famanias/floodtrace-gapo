import type { AlarmLevel, RatingCurve, Thresholds } from '../types/flood';

export function scsCumulativeRunoff(pcMm: number, cn: number, lambda = 0.2): number {
  if (pcMm <= 0) return 0;
  const storage = Math.max(0, 25400 / cn - 254);
  const abstraction = lambda * storage;
  if (pcMm <= abstraction) return 0;
  const excess = pcMm - abstraction;
  return (excess * excess) / (excess + storage);
}

export function incrementalRunoff(rainMm: readonly number[], cn: number, lambda = 0.2): number[] {
  let cumulativeRain = 0;
  let previousRunoff = 0;
  return rainMm.map((rain) => {
    cumulativeRain += rain;
    const runoff = scsCumulativeRunoff(cumulativeRain, cn, lambda);
    const increment = runoff - previousRunoff;
    previousRunoff = runoff;
    return increment;
  });
}

export function linearReservoir(runoffMm: readonly number[], kHours: number): number[] {
  if (kHours < 1) throw new RangeError('kHours must be at least 1');
  let storage = 0;
  let previousOutflow = 0;
  return runoffMm.map((runoff) => {
    storage = storage + runoff - previousOutflow;
    const outflow = storage / kHours;
    previousOutflow = outflow;
    return outflow;
  });
}

export function dischargeM3s(outflowMmPerH: number, areaKm2: number, baseflowM3s: number): number {
  return outflowMmPerH * areaKm2 / 3.6 + baseflowM3s;
}

export function stageFromDischarge(q: number, rating: RatingCurve): number {
  if (q <= 0) return rating.h0;
  return rating.h0 + Math.pow(q / rating.a, 1 / rating.b);
}

export function dischargeFromStage(h: number, rating: RatingCurve): number {
  return h <= rating.h0 ? 0 : rating.a * Math.pow(h - rating.h0, rating.b);
}

export function classifyAlarm(stageM: number, thresholds: Thresholds): AlarmLevel {
  if (stageM >= thresholds.critical) return 'critical';
  if (stageM >= thresholds.alert) return 'alert';
  if (stageM >= thresholds.monitor) return 'monitor';
  return 'normal';
}
