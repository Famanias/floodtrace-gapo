import { describe, expect, it } from 'vitest';
import type { BasinGeometry } from '../types/flood';
import { buildBasinModels } from './basins';

const geometry: BasinGeometry[] = [
  { index: 1, id: 'b', name: 'B', outletLngLat: [0, 0], areaKm2: 1, curveNumber: 70, touchesEdge: false },
  { index: 0, id: 'a', name: 'A', outletLngLat: [0, 0], areaKm2: 1, curveNumber: 70, touchesEdge: false },
];

describe('basin calibration', () => {
  it('sorts basin models by index', () => {
    const models = buildBasinModels(geometry, {
      a: { lambda: 0.2, kHours: 3, baseflowM3s: 2, rating: { a: 10, b: 1.6, h0: 0 }, thresholds: { monitor: 1.8, alert: 2.6, critical: 3.5 }, provisional: true },
      b: { lambda: 0.2, kHours: 3, baseflowM3s: 2, rating: { a: 10, b: 1.6, h0: 0 }, thresholds: { monitor: 1.8, alert: 2.6, critical: 3.5 }, provisional: true },
    });
    expect(models.map((model) => model.id)).toEqual(['a', 'b']);
  });

  it('rejects missing and unknown calibration ids', () => {
    expect(() => buildBasinModels([geometry[0]], {})).toThrow('No calibration for basin "b"');
    expect(() => buildBasinModels([], { extra: { lambda: 0.2, kHours: 3, baseflowM3s: 2, rating: { a: 10, b: 1.6, h0: 0 }, thresholds: { monitor: 1.8, alert: 2.6, critical: 3.5 }, provisional: true } })).toThrow('Calibration for unknown basin "extra"');
  });
});
