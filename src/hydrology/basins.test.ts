import { describe, expect, it } from 'vitest';
import type { BasinGeometry } from '../types/flood';
import { buildBasinModels, KALAKLAN_AREA_KM2 } from './basins';
import { stageFromDischarge } from './runoff';

const geometry: BasinGeometry[] = [
  { index: 1, id: 'b', name: 'B', outletLngLat: [0, 0], areaKm2: 1, curveNumber: 70, touchesEdge: false },
  { index: 0, id: 'a', name: 'A', outletLngLat: [0, 0], areaKm2: 1, curveNumber: 70, touchesEdge: false },
];

describe('basin calibration', () => {
  it('sorts basin models by index', () => {
    const models = buildBasinModels(geometry, {
      a: { lambda: 0.2, kHours: 3, baseflowM3sPerKm2: 0.02, rating: { a: 10, b: 1.6, h0: 0 }, thresholds: { monitor: 1.8, alert: 2.6, critical: 3.5 }, provisional: true },
      b: { lambda: 0.2, kHours: 3, baseflowM3sPerKm2: 0.02, rating: { a: 10, b: 1.6, h0: 0 }, thresholds: { monitor: 1.8, alert: 2.6, critical: 3.5 }, provisional: true },
    });
    expect(models.map((model) => model.id)).toEqual(['a', 'b']);
  });

  it('gives a small river less dry-weather flow than a large one', () => {
    const rivers = [
      { ...geometry[1], id: 'kalaklan', areaKm2: KALAKLAN_AREA_KM2 }, { ...geometry[0], id: 'santa-rita', areaKm2: 72 },
      { ...geometry[0], index: 2, id: 'mabayuan', areaKm2: 14.5 }, { ...geometry[0], index: 3, id: 'outlet-2', areaKm2: 30.6 },
    ];
    const models = buildBasinModels(rivers);
    expect(models[0].baseflowM3s).toBeCloseTo(2, 6);
    expect(models[2].baseflowM3s).toBeCloseTo(0.324, 3);
    for (const model of models) {
      const dryStage = stageFromDischarge(model.baseflowM3s, model.rating);
      expect(dryStage).toBeLessThan(model.thresholds.monitor / 3);
    }
  });

  it('rejects missing and unknown calibration ids', () => {
    expect(() => buildBasinModels([geometry[0]], {})).toThrow('No calibration for basin "b"');
    expect(() => buildBasinModels([], { extra: { lambda: 0.2, kHours: 3, baseflowM3sPerKm2: 0.02, rating: { a: 10, b: 1.6, h0: 0 }, thresholds: { monitor: 1.8, alert: 2.6, critical: 3.5 }, provisional: true } })).toThrow('Calibration for unknown basin "extra"');
  });
});
