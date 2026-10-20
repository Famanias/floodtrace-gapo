function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Ambient occlusion radius in world metres for a camera distance. */
export function aoRadiusForDistance(distanceM: number): number {
  return clamp(0.01 * distanceM, 3, 60);
}

/** Orthographic directional shadow extent in world metres for a camera distance. */
export function shadowExtentForDistance(distanceM: number): number {
  return clamp(1.2 * distanceM, 400, 8000);
}