import type { LandmarkId } from '../landmarks/models';

/** A few words under each name, so that people who do not know the city can tell what they will see. A landmark without a note shows only its name. */
export const LANDMARK_NOTES: Partial<Record<LandmarkId, string>> = {
  'ulo-ng-apo': 'Giant head on the roundabout',
  'kalaklan-lighthouse': 'Lighthouse, 15 m tall',
  'marina-lighthouse': 'Lighthouse, 27 m tall',
  'spanish-gate': 'Gate of the 1885 arsenal',
  'st-joseph-church': 'Church',
  'st-columban-church': 'Church',
  'city-hall': 'City government',
  'sm-central': 'Shopping mall',
  'sm-downtown': 'Shopping mall',
  'harbor-point-west': 'Shopping mall',
  'convention-center': 'Events hall',
  'hellships-memorial': 'War memorial by the bay',
  'inang-laya': 'Monument by the bay',
  'marikit-park-jet': 'Jet aircraft on display',
  'marina-port': 'Old pier by the lighthouse',
  'marikit-park': 'Park with a train and a stage',
  'gordon-college': 'College with a running track',
  'public-market': 'City market on Rizal Avenue',
  'rizal-triangle': 'Park with the Rizal monument',
};
