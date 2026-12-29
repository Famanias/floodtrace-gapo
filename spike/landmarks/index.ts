import { fetchData } from '../../src/data/fetchData';
import { buildModels, type Landmarks, type LandmarkSite } from './build';
import { MODELS } from './models';

export { siteGround, siteToScene, type Landmarks, type LandmarkSite } from './build';

/** OpenStreetMap buildings that a landmark model replaces, so the plain block must not be drawn too. */
export const LANDMARK_OSM_IDS: ReadonlySet<number> = new Set([
  540967257, 29252684, 103259772, 1420957195, 1420957196, 114541568, 473937732, 836693084, 131639035, 540975625, 540975627, 148064870,
  // A footprint found on satellite images: the canopy of St. Columban.
  3000018763,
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
    return value as LandmarkSite;
  });
}

/** Build every landmark. With detailed false, small parts are left out so that a phone can draw them. */
export function buildLandmarks(sites: LandmarkSite[], sample: (x: number, z: number) => number, detailed = true): Landmarks {
  return buildModels(MODELS, sites, sample, detailed);
}

/** Load the landmarks. Phones get a simpler version of each when detailed is false. */
export async function loadLandmarks(sample: (x: number, z: number) => number, detailed = true): Promise<Landmarks> {
  const response = await fetchData('landmarks.json');
  if (!response.ok) throw new Error(`landmark list ${response.status}`);
  return buildLandmarks(validateLandmarkSites(await response.json()), sample, detailed);
}
