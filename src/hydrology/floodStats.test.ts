import { describe, expect, it } from 'vitest';
import type { BasinModel, HydroRaster, HydroStep } from '../types/flood';
import { computeFloodStats } from './floodStats';

const basin: BasinModel = {
  index: 0, id: 'test', name: 'Test', outletLngLat: [0, 0], areaKm2: 1, curveNumber: 80, touchesEdge: false,
  lambda: 0.2, kHours: 2, baseflowM3sPerKm2: 2 / 30, baseflowM3s: 2, rating: { a: 10, b: 1.6, h0: 0 },
  thresholds: { monitor: 1.8, alert: 2.6, critical: 3.5 }, provisional: true,
};
const raster: HydroRaster = {
  width: 3, height: 3, cellSize: 30,
  hand: new Float32Array([0, .5, 1, 1.5, 2, 2.5, 3, 3.5, 4]),
  basin: new Int8Array(9).fill(0), tidalWeight: new Float32Array(9), flowAngle: new Float32Array(9),
  packed: new Float32Array(36),
};

function stepWith(stage: number, tideM = 0): HydroStep {
  return {
    time: '2024-07-21T00:00+08:00', rainfallMm: 0, temperatureC: 0, humidityPct: 0, windKph: 0, windDirDeg: 0,
    tideM, tideSource: 'harmonic',
    basins: { test: { runoffMm: 0, dischargeM3s: 0, stageM: stage, alarm: 'normal' } },
    floodedAreaKm2: 0, maxDepthM: 0,
  };
}

describe('CPU flood statistics', () => {
  it('computes area, max depth, and first crossing times', () => {
    const stats = computeFloodStats(raster, new Uint8Array(9).fill(255), 0, [stepWith(0), stepWith(1), stepWith(2)], [basin]);
    expect(stats.floodedAreaKm2).toEqual([0, 0.0018, 0.0036]);
    expect(stats.maxDepthM).toEqual([0, 1, 2]);
    expect(stats.firstFloodedT[0]).toBeCloseTo(0.1);
    expect(stats.firstFloodedT[1]).toBeCloseTo(0.6);
    expect(stats.firstFloodedT[3]).toBeCloseTo(1.6);
    expect(stats.firstFloodedT[6]).toBe(Infinity);
  });

  it('skips sea cells and accumulates per-barangay area', () => {
    const withSea = { ...raster, basin: new Int8Array(raster.basin).fill(0) };
    withSea.basin[0] = -2;
    const barangays = new Uint8Array([0, 0, 0, 1, 1, 1, 255, 255, 255]);
    const stats = computeFloodStats(withSea, barangays, 2, [stepWith(0), stepWith(1), stepWith(2)], [basin]);
    expect(stats.floodedAreaKm2[2]).toBe(0.0027);
    expect(stats.barangayFloodedKm2[2]).toEqual([0.0018, 0.0009]);
  });

  it('applies tidal backwater to effective level', () => {
    const withWeight = { ...raster, tidalWeight: new Float32Array(9).fill(1) };
    const stats = computeFloodStats(withWeight, new Uint8Array(9).fill(255), 0, [stepWith(1, 1)], [basin]);
    expect(stats.maxDepthM[0]).toBeCloseTo(1.4);
  });
});
