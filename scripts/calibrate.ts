import { loadReplayAssetsFromDisk } from '../src/data/assetsNode';
import { buildBasinModels } from '../src/hydrology/basins';
import { buildHydroSteps } from '../src/hydrology/steps';
import { calibrateRating, CALIBRATION_TARGETS } from '../src/hydrology/replay';

const assets = await loadReplayAssetsFromDisk('public/data', 'carina-2024');
const basins = buildBasinModels(assets.basins);
const steps = buildHydroSteps(assets.event.weather, assets.event.tide, basins);
const largest = [...basins].sort((a, b) => b.areaKm2 - a.areaKm2)[0];
console.log('BASIN_CALIBRATION snippet:');
for (const basin of basins) {
  const peakDischarge = Math.max(...steps.map((step) => step.basins[basin.id].dischargeM3s));
  const target = basin.id === largest.id ? CALIBRATION_TARGETS.largestBasinStageM : CALIBRATION_TARGETS.otherBasinStageM;
  const rating = calibrateRating(peakDischarge, target, basin.rating);
  console.log(`  ${basin.id}: { ...rating: { a: ${rating.a.toPrecision(6)}, b: ${rating.b}, h0: ${rating.h0} } } // Qpeak ${peakDischarge.toFixed(6)} m³/s`);
}
