import type { BasinCalibration, BasinGeometry, BasinId, BasinModel } from '../types/flood';

export const KALAKLAN_AREA_KM2 = 89.4;
/** Dry-weather flow per km² of upstream land: 2 m³/s for the whole Kalaklan, and less for each smaller river. */
export const BASEFLOW_M3S_PER_KM2 = 2 / KALAKLAN_AREA_KM2;
export const RESPONSE_HOURS_AT_KALAKLAN = 3;

const calibration = (a: number): BasinCalibration => ({
  lambda: 0.2,
  kHours: RESPONSE_HOURS_AT_KALAKLAN,
  baseflowM3sPerKm2: BASEFLOW_M3S_PER_KM2,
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
    return { ...basin, ...model, baseflowM3s: model.baseflowM3sPerKm2 * basin.areaKm2, rating: { ...model.rating }, thresholds: { ...model.thresholds } };
  });
}
