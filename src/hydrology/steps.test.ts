import { describe, expect, it } from 'vitest';
import type { BasinModel, TideSeries, WeatherSeries } from '../types/flood';
import { buildHydroSteps, sampleHydro, stagesAt } from './steps';

const weather: WeatherSeries = {
  time: ['2024-07-21T00:00+08:00', '2024-07-21T01:00+08:00', '2024-07-21T02:00+08:00'],
  rainfallMm: [10, 10, 30],
  temperatureC: [25, 25, 26],
  humidityPct: [80, 80, 81],
  windKph: [10, 10, 12],
  windDirDeg: [90, 90, 100],
};
const tide: TideSeries = { source: 'harmonic', valuesMsl: [0, 0, 0] };
const basin: BasinModel = {
  index: 0, id: 'test', name: 'Test River', outletLngLat: [0, 0], areaKm2: 30, curveNumber: 80, touchesEdge: false,
  lambda: 0.2, kHours: 2, baseflowM3sPerKm2: 2 / 30, baseflowM3s: 2,
  rating: { a: 10, b: 1.6, h0: 0 }, thresholds: { monitor: 1.8, alert: 2.6, critical: 3.5 }, provisional: true,
};

describe('hydro steps', () => {
  it('builds routed discharge and stages', () => {
    const steps = buildHydroSteps(weather, tide, [basin]);
    expect(steps.map((step) => step.basins.test.dischargeM3s)).toEqual([
      2, 5.136181732580036, 57.942243128418966,
    ]);
    // The last digit of a power depends on the Node.js version.
    [0.3657158199959149, 0.6594019675652246, 2.9982791526283754].forEach((stage, index) => {
      expect(steps[index].basins.test.stageM).toBeCloseTo(stage, 12);
    });
    expect(steps.map((step) => step.basins.test.alarm)).toEqual(['normal', 'normal', 'alert']);
    expect(steps[2].basins.test.runoffMm).toBeCloseTo(13.049796542910949, 12);
  });

  it('samples continuously, clamps out of range, and interpolates wind direction circularly', () => {
    const steps = buildHydroSteps(weather, tide, [basin]);
    const sample = sampleHydro(steps, 1.5, [basin]);
    expect(sample.basins.test.stageM).toBeCloseTo(1.8288405600968, 12);
    expect(sample.basins.test.alarm).toBe('monitor');
    expect(sample.time).toBe('2024-07-21T01:30+08:00');
    expect(sampleHydro(steps, -3, [basin])).toEqual(steps[0]);
    expect(sampleHydro(steps, 99, [basin])).toEqual(steps[2]);
    expect(sampleHydro(steps, Number.NaN, [basin])).toEqual(steps[0]);

    const wrapped = steps.map((step, index) => ({ ...step, windDirDeg: index === 0 ? 350 : 10 }));
    expect(sampleHydro(wrapped, 0.5, [basin]).windDirDeg % 360).toBeCloseTo(0);
  });

  it('indexes stage values by basin index in a four-slot array', () => {
    const steps = buildHydroSteps(weather, tide, [basin]);
    expect(stagesAt(steps[2], [basin])[0]).toBeCloseTo(2.9982791526283754, 6);
    expect(Array.from(stagesAt(steps[2], [basin]).slice(1))).toEqual([0, 0, 0]);
  });
});
