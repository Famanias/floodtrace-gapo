import { fetchData } from '../../data/fetchData';
import type { Surfaces } from '../surfaces/paint';
import { buildModels, siteToScene, type Landmarks, type LandmarkSite } from './build';
import type { Point } from './kit';
import { MODELS } from './models';

export { siteGround, siteToScene, type Landmarks, type LandmarkSite } from './build';

/** OpenStreetMap buildings that a landmark model replaces, so the plain block must not be drawn too. */
export const LANDMARK_OSM_IDS: ReadonlySet<number> = new Set([
  540967257, 29252684, 103259772, 1420957195, 1420957196, 114541568, 473937732, 836693084, 131639035, 540975625, 540975627, 148064870,
  // The hotel beside the marina lighthouse.
  245141608,
  // Marikit Park.
  198254755, 1169210376, 1169210377, 1169210378, 1169211307,
  // The covered court in Rizal Triangle Park.
  103258548,
  // Gordon College and the schools around its oval.
  245576363, 245603184, 245603237, 245744776, 245744876, 114749408,
  // Footprints found on satellite images: the canopy of St. Columban, trees in Rizal Triangle Park,
  // and huts on the forecourts of SM Downtown and the Convention Center.
  3000018763, 3000020023, 3000002855, 3000004078, 3000012974,
]);

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export function validateLandmarkSites(raw: unknown): LandmarkSite[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('landmark list is empty or malformed');
  return raw.map((value, index) => {
    const site = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
    if (typeof site.id !== 'string' || !Object.hasOwn(MODELS, site.id)) throw new Error(`landmark ${index} has no model`);
    if (!finite(site.x) || !finite(site.z) || !finite(site.angleDeg)) throw new Error(`landmark ${site.id} has an invalid position`);
    const outline = site.outline;
    if (!Array.isArray(outline) || (outline.length > 0 && outline.length < 3) || outline.some((p) => !Array.isArray(p) || p.length !== 2 || !p.every(finite))) {
      throw new Error(`landmark ${site.id} has an invalid outline`);
    }
    if (!Array.isArray(site.replacesOsmIds) || !site.replacesOsmIds.every(Number.isInteger)) throw new Error(`landmark ${site.id} has invalid building ids`);
    if (site.grounds !== undefined && !(Array.isArray(site.grounds) && site.grounds.length === 4 && site.grounds.every(finite))) throw new Error(`landmark ${site.id} has invalid grounds`);
    return value as LandmarkSite;
  });
}

/** Build every landmark. With detailed false, small parts are left out so that a phone can draw them. */
export function buildLandmarks(sites: LandmarkSite[], sample: (x: number, z: number) => number, detailed = true, surfaces?: Pick<Surfaces, 'color' | 'shape'>): Landmarks {
  return buildModels(MODELS, sites, sample, detailed, surfaces);
}

let sites: Promise<LandmarkSite[]> | undefined;

/** The list of landmarks, downloaded once. */
export function loadLandmarkSites(): Promise<LandmarkSite[]> {
  sites ??= fetchData('landmarks.json').then(async (response) => {
    if (!response.ok) throw new Error(`landmark list ${response.status}`);
    return validateLandmarkSites(await response.json());
  });
  return sites;
}

/** Plots wider than this have mapped land of others inside the box, so there the building's outline and the strip around it count. */
const WIDE_M = 110;
const FORECOURT_M = 16;

/** The land a landmark takes up with its building, gardens and paving: closed outlines of x and z, and the strip around each that belongs to it. */
export function landmarkGrounds({ outline, grounds, ...site }: LandmarkSite): Array<{ outline: number[]; clear: number }> {
  const ring = (points: Point[], clear: number) => ({ outline: points.flatMap((point) => siteToScene({ ...site, outline }, point)), clear });
  const out = outline.length > 0 ? [ring(outline, 3)] : [];
  if (!grounds) return out;
  const [u0, u1, v0, v1] = grounds;
  if (outline.length > 0 && u1 - u0 > WIDE_M) return [ring(outline, FORECOURT_M)];
  return [...out, ring([[u0, v0], [u1, v0], [u1, v1], [u0, v1]], 1)];
}

/** Circles around the smaller landmarks where power lines would cross the view. The malls are too big to be hidden by a cable. */
export function landmarkClearings(list: LandmarkSite[]): Array<{ x: number; z: number; radius: number }> {
  return list.flatMap(({ x, z, outline }) => {
    const reach = Math.max(12, ...outline.map(([u, v]) => Math.hypot(u, v)));
    return reach > 60 ? [] : [{ x, z, radius: reach + 22 }];
  });
}

/** Load the landmarks. Phones get a simpler version of each when detailed is false. */
export async function loadLandmarks(sample: (x: number, z: number) => number, detailed = true, surfaces?: Pick<Surfaces, 'color' | 'shape'>): Promise<Landmarks> {
  return buildLandmarks(await loadLandmarkSites(), sample, detailed, surfaces);
}
