import type { ViewSpec } from '../../geo/view';
import { sceneToLngLat } from '../../geo/projection';

/** Where the person is on the map, and how the map follows them. Headings are radians clockwise from north. */

export interface Spot { x: number; z: number }
export interface Tracker extends Spot { heading: number }

/** Below the first distance the person stands where the camera is; past the second, over the place they look at. */
const ON_FOOT_M = 150;
const IN_THE_AIR_M = 1_000;
/** Going to a place on the map comes at least this close to it. */
const ARRIVE_M = 1_500;

/** How much of the way from the camera to the place looked at the marker stands. */
function airShare(distance: number): number {
  const t = Math.min(1, Math.max(0, (distance - ON_FOOT_M) / (IN_THE_AIR_M - ON_FOOT_M)));
  return t * t * (3 - 2 * t);
}

/**
 * The camera of a wide view hangs kilometres away from what it shows, so there the marker is on the place looked at.
 * On a street it is where the person stands. In between it slides from one to the other.
 */
export function trackerSpot(camera: Spot, target: Spot, distance: number): Spot {
  const share = airShare(distance);
  return { x: camera.x + (target.x - camera.x) * share, z: camera.z + (target.z - camera.z) * share };
}

/** Metres that the minimap shows from side to side. */
export function minimapSpan(distance: number): number {
  return Math.min(9_000, Math.max(500, 1.3 * distance));
}

/** The view that puts the marker on a spot, looking the same way as now. */
export function viewAt(spot: Spot, heading: number, distance: number, pitchDeg: number): ViewSpec {
  const near = Math.min(distance, ARRIVE_M);
  const ahead = Math.sin((pitchDeg * Math.PI) / 180) * near * (1 - airShare(near));
  return {
    target: sceneToLngLat(spot.x + Math.sin(heading) * ahead, spot.z - Math.cos(heading) * ahead),
    distance: near,
    pitchDeg,
    bearingDeg: (heading * 180) / Math.PI,
  };
}
