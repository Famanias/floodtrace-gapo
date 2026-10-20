import type { BasinModel, BasinState, FloodStats, HydroStep, TideSeries, WeatherSeries } from '../types/flood';
import { classifyAlarm, incrementalRunoff, linearReservoir, dischargeM3s, stageFromDischarge } from './runoff';

export function buildHydroSteps(weather: WeatherSeries, tide: TideSeries, basins: readonly BasinModel[]): HydroStep[] {
  const states = new Map<string, { runoff: number[]; outflow: number[] }>();
  for (const basin of basins) {
    states.set(basin.id, {
      runoff: incrementalRunoff(weather.rainfallMm, basin.curveNumber, basin.lambda),
      outflow: linearReservoir(incrementalRunoff(weather.rainfallMm, basin.curveNumber, basin.lambda), basin.kHours),
    });
  }
  return weather.time.map((time, index) => {
    const basinStates: Record<string, BasinState> = {};
    for (const basin of basins) {
      const state = states.get(basin.id)!;
      const discharge = dischargeM3s(state.outflow[index], basin.areaKm2, basin.baseflowM3s);
      const stage = stageFromDischarge(discharge, basin.rating);
      basinStates[basin.id] = {
        runoffMm: state.runoff[index],
        dischargeM3s: discharge,
        stageM: stage,
        alarm: classifyAlarm(stage, basin.thresholds),
      };
    }
    return {
      time,
      rainfallMm: weather.rainfallMm[index],
      temperatureC: weather.temperatureC[index],
      humidityPct: weather.humidityPct[index],
      windKph: weather.windKph[index],
      windDirDeg: weather.windDirDeg[index],
      tideM: tide.valuesMsl[index],
      tideSource: tide.source,
      basins: basinStates,
      floodedAreaKm2: 0,
      maxDepthM: 0,
    };
  });
}

export function attachFloodStats(steps: readonly HydroStep[], stats: FloodStats): HydroStep[] {
  return steps.map((step, index) => ({
    ...step,
    floodedAreaKm2: stats.floodedAreaKm2[index] ?? 0,
    maxDepthM: stats.maxDepthM[index] ?? 0,
  }));
}

function circularLerp(a: number, b: number, factor: number): number {
  const delta = ((b - a + 540) % 360) - 180;
  return (a + delta * factor + 360) % 360;
}

function interpolate(a: number, b: number, factor: number): number {
  return a + (b - a) * factor;
}

export function formatLocalTime(epochMs: number, offsetSeconds: number): string {
  const shifted = new Date(epochMs + offsetSeconds * 1000);
  const pad = (value: number) => String(value).padStart(2, '0');
  const sign = offsetSeconds >= 0 ? '+' : '-';
  const absolute = Math.abs(offsetSeconds);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}T${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}${sign}${pad(Math.floor(absolute / 3600))}:${pad(Math.floor((absolute % 3600) / 60))}`;
}

export function sampleHydro(steps: readonly HydroStep[], t: number, basins: readonly BasinModel[]): HydroStep {
  if (steps.length === 0) throw new RangeError('steps must not be empty');
  const safeT = Number.isFinite(t) ? Math.min(Math.max(t, 0), steps.length - 1) : 0;
  const lower = Math.floor(safeT);
  const upper = Math.min(lower + 1, steps.length - 1);
  const factor = safeT - lower;
  if (factor === 0) return steps[lower];
  const first = steps[lower];
  const second = steps[upper];
  const offsetMatch = first.time.match(/([+-])(\d{2}):(\d{2})$/);
  const offsetSeconds = offsetMatch ? (Number(offsetMatch[2]) * 3600 + Number(offsetMatch[3]) * 60) * (offsetMatch[1] === '-' ? -1 : 1) : 0;
  const basinStates: Record<string, BasinState> = {};
  for (const basin of basins) {
    const a = first.basins[basin.id];
    const b = second.basins[basin.id];
    const stage = interpolate(a.stageM, b.stageM, factor);
    basinStates[basin.id] = {
      runoffMm: interpolate(a.runoffMm, b.runoffMm, factor),
      dischargeM3s: interpolate(a.dischargeM3s, b.dischargeM3s, factor),
      stageM: stage,
      alarm: classifyAlarm(stage, basin.thresholds),
    };
  }
  return {
    time: formatLocalTime(interpolate(Date.parse(first.time), Date.parse(second.time), factor), offsetSeconds),
    rainfallMm: interpolate(first.rainfallMm, second.rainfallMm, factor),
    temperatureC: interpolate(first.temperatureC, second.temperatureC, factor),
    humidityPct: interpolate(first.humidityPct, second.humidityPct, factor),
    windKph: interpolate(first.windKph, second.windKph, factor),
    windDirDeg: circularLerp(first.windDirDeg, second.windDirDeg, factor),
    tideM: interpolate(first.tideM, second.tideM, factor),
    tideSource: first.tideSource,
    basins: basinStates,
    floodedAreaKm2: interpolate(first.floodedAreaKm2, second.floodedAreaKm2, factor),
    maxDepthM: interpolate(first.maxDepthM, second.maxDepthM, factor),
  };
}

export function stagesAt(step: HydroStep, basins: readonly BasinModel[]): Float32Array {
  const stages = new Float32Array(4);
  for (const basin of basins) stages[basin.index] = step.basins[basin.id]?.stageM ?? 0;
  return stages;
}
