import type { ModelBuilder, Point } from './kit';

export interface LandmarkModel {
  /** Name shown over the model. Empty when another part of the same landmark carries it. */
  name: string;
  /** Height of the tallest point above the ground, in metres. */
  height: number;
  /** Where the size and position come from. */
  source: string;
  /** What is a guess rather than taken from a source. */
  guessed: string;
  /** Points whose highest ground carries the model, in its own frame. Without them it stands on the lowest corner of its outline. */
  footing?: Point[];
  /** Fixed scene height to stand on, for places where the ground data is wrong. */
  level?: number;
  /** Height the camera looks at, when that is not a bit below the middle. */
  lookAt?: number;
  build: (m: ModelBuilder, outline: Point[]) => void;
}

export const WHITE = '#f1efe8';
export const FLAT_ROOF = '#a9a69d';
export const OSM = 'OpenStreetMap';
export const PHOTO = 'Wikimedia Commons';
export const HMDB = 'Historical Marker Database';
export const HEIGHTS = 'Google Open Buildings 2.5D Temporal (2023)';
export const DIRECTORY = 'Lighthouse Directory (ibiblio.org/lighthouse/phlnw.htm)';
