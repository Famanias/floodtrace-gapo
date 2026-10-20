import proj4 from 'proj4';
import { BOUNDS_LNGLAT, ORIGIN_LNGLAT, SCENE_CRS } from './bounds';

export type LngLat = [number, number];
const WGS84 = 'EPSG:4326';
const UTM51N = '+proj=utm +zone=51 +datum=WGS84 +units=m +no_defs';
export const ORIGIN_UTM: [number, number] = lngLatToUtm(ORIGIN_LNGLAT);

export function lngLatToUtm(p: LngLat): [number, number] {
  const [e, n] = proj4(WGS84, UTM51N, p);
  return [e, n];
}

export function utmToLngLat(e: number, n: number): LngLat {
  const [lon, lat] = proj4(UTM51N, WGS84, [e, n]);
  return [lon, lat];
}

export function lngLatToScene(p: LngLat, elevation = 0): [number, number, number] {
  const [e, n] = lngLatToUtm(p);
  return [e - ORIGIN_UTM[0], elevation, ORIGIN_UTM[1] - n];
}

export function sceneToLngLat(x: number, z: number): LngLat {
  return utmToLngLat(ORIGIN_UTM[0] + x, ORIGIN_UTM[1] - z);
}
