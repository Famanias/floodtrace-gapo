import type { BasinCalibration, BasinGeometry, BasinId, BasinModel } from '../types/flood';

const calibration = (a: number): BasinCalibration => ({
  lambda: 0.2,
  kHours: 3,
  baseflowM3s: 2,
  rating: { a, b: 1.6, h0: 0 },
  thresholds: { monitor: 1.8, alert: 2.6, critical: 3.5 },
  provisional: true,
});

export const BASIN_CALIBRATION: Record<BasinId, BasinCalibration> = {
  kalaklan: calibration(13.6779),
  'santa-rita': calibration(14.2713),
  mabayuan: calibration(0.855366),
  'outlet-2': calibration(0.985215),
};

export function buildBasinModels(
  geometry: readonly BasinGeometry[],
  calibrations: Record<BasinId, BasinCalibration> = BASIN_CALIBRATION,
): BasinModel[] {
  const ids = new Set(geometry.map((basin) => basin.id));
  for (const id of Object.keys(calibrations)) {
    if (!ids.has(id)) throw new Error(`Calibration for unknown basin "${id}"`);
  }
  return [...geometry].sort((a, b) => a.index - b.index).map((basin) => {
    const model = calibrations[basin.id];
    if (!model) throw new Error(`No calibration for basin "${basin.id}"`);
    return { ...basin, ...model, rating: { ...model.rating }, thresholds: { ...model.thresholds } };
  });
}
