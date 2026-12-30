import { loadFootprints } from './buildingData';
import { createSite } from './buildingSite';
import type { Occupied } from './roadJunctions';

/** No building has this number, so none is left out of the search. */
const NOBODY = -1;

/** Where buildings stand, for whatever is put beside the roads. Undefined when no footprints load: roads draw without them. */
export async function loadOccupied(): Promise<Occupied | undefined> {
  const sets = await Promise.allSettled(['osm', 'ml'].map((name) => loadFootprints(name)));
  const footprints = sets.flatMap((set) => (set.status === 'fulfilled' ? set.value : []));
  if (footprints.length === 0) {
    console.warn('no building footprints; pavements and street furniture ignore the buildings');
    return undefined;
  }
  const { occupied } = createSite(footprints);
  return (x, z) => occupied(x, z, NOBODY);
}
