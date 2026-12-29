import { describe, expect, it } from 'vitest';
import type { BasinModel, HydroStep, KeyEvent } from '../types/flood';
import { deriveKeyEvents, mergeKeyEvents } from './events';

const basin: BasinModel = {
  index: 0, id: 'test', name: 'Test River', outletLngLat: [0, 0], areaKm2: 1, curveNumber: 80, touchesEdge: false,
  lambda: 0.2, kHours: 2, baseflowM3sPerKm2: 2 / 30, baseflowM3s: 2, rating: { a: 10, b: 1.6, h0: 0 },
  thresholds: { monitor: 1.8, alert: 2.6, critical: 3.5 }, provisional: true,
};
const steps: HydroStep[] = [0, 1, 2, 3, 4, 3, 1, 0].map((stage, index) => ({
  time: `2024-07-21T0${index}:00+08:00`, rainfallMm: [0, 2, 4, 6, 0, 0, 0, 0][index],
  temperatureC: 0, humidityPct: 0, windKph: 0, windDirDeg: 0, tideM: [0, 0, .7, 0, 0, 0, 0, 0][index], tideSource: 'harmonic',
  basins: { test: { runoffMm: 0, dischargeM3s: 0, stageM: stage, alarm: stage >= 3.5 ? 'critical' : stage >= 2.6 ? 'alert' : stage >= 1.8 ? 'monitor' : 'normal' } },
  floodedAreaKm2: 0, maxDepthM: 0,
}));

describe('key events', () => {
  it('derives rain, threshold, peak, recession, and tide events', () => {
    const events = deriveKeyEvents(steps, [basin]);
    expect(events.find((event) => event.id === 'rain-onset')?.t).toBe(3);
    expect(events.find((event) => event.id === 'threshold-test-monitor-1')?.t).toBeCloseTo(1.8);
    expect(events.find((event) => event.id === 'threshold-test-alert-1')?.t).toBeCloseTo(2.6);
    expect(events.find((event) => event.id === 'threshold-test-critical-1')?.t).toBeCloseTo(3.5);
    expect(events.find((event) => event.id === 'peak-test')?.label).toBe('Test River peaks at 4.00 m');
    expect(events.find((event) => event.id === 'recession-test')?.t).toBeCloseTo(5.6);
    expect(events.find((event) => event.id === 'tide-2')?.label).toBe('High tide +0.70 m');
  });

  it('merges authored events in time and id order', () => {
    const authored: KeyEvent = { id: 'evac-1', t: 2, kind: 'evacuation', label: 'Evacuate' };
    const merged = mergeKeyEvents(deriveKeyEvents(steps, [basin]), [authored]);
    expect(merged.findIndex((event) => event.id === 'evac-1')).toBeLessThan(merged.findIndex((event) => event.id === 'tide-2'));
  });
});
