import { describe, expect, it } from 'vitest';
import { ORIGIN_LNGLAT } from './bounds';
import { ORIGIN_UTM, lngLatToScene, lngLatToUtm, sceneToLngLat, utmToLngLat } from './projection';
describe('projection', () => {
  it('projects the origin to the known UTM 51N coordinate', () => { const [e,n]=lngLatToUtm(ORIGIN_LNGLAT); expect(e).toBeCloseTo(207965.31938,3); expect(n).toBeCloseTo(1642246.51774,3); });
  it('maps the origin to scene zero and north to -Z', () => { const [x,y,z]=lngLatToScene(ORIGIN_LNGLAT); expect([x,y,z].map(v=>Math.abs(v)<1e-6)).toEqual([true,true,true]); const [x2,,z2]=lngLatToScene(utmToLngLat(ORIGIN_UTM[0]+500,ORIGIN_UTM[1]+1000)); expect(x2).toBeCloseTo(500,6); expect(z2).toBeCloseTo(-1000,6); });
  it('round-trips scene coordinates', () => { const [x,,z]=lngLatToScene([120.31,14.86]); const [lng,lat]=sceneToLngLat(x,z); expect(lng).toBeCloseTo(120.31,9); expect(lat).toBeCloseTo(14.86,9); });
});
