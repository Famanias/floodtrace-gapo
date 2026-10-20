import type { ViewSpec } from '../src/geo/view';
import { ORIGIN_LNGLAT } from '../src/geo/bounds';

export const VIEWS: Record<'overview' | 'oblique' | 'close', ViewSpec> = {
  overview: { target: ORIGIN_LNGLAT, distance: 9000, pitchDeg: 62, bearingDeg: 45 },
  oblique: { target: ORIGIN_LNGLAT, distance: 2800, pitchDeg: 60, bearingDeg: 70 },
  close: { target: ORIGIN_LNGLAT, distance: 320, pitchDeg: 58, bearingDeg: 30 },
};
