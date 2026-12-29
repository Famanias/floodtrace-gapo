import type { PerspectiveCamera } from 'three';
import type { ViewSpec } from '../src/geo/view';
import { viewToCamera } from '../src/geo/view';

/** Keep the camera above the ground, at the lowest a little above eye height. */
export function clampAboveTerrain(position: [number, number, number], sample: (x: number, z: number) => number, clearanceM = 2.5): [number, number, number] {
  const ground = sample(position[0], position[2]);
  return [position[0], Math.max(position[1], ground + clearanceM), position[2]];
}

/**
 * How far to raise the view in this frame so that it stays on the ground: it follows the slope as the target
 * moves, and rises gently when the target is under the ground. Pass NaN for a height that is not known or not wanted.
 */
export function groundShift(targetY: number, ground: number, previousGround: number): number {
  if (Number.isNaN(ground)) return 0;
  const follow = Number.isNaN(previousGround) ? 0 : ground - previousGround;
  const buried = ground - targetY - follow;
  // The last centimeter does not show, and stopping there lets the view come to rest.
  return follow + (buried > 0.01 ? 0.2 * buried : 0);
}

export function applyView(camera: PerspectiveCamera, view: ViewSpec, targetY: number): [number, number, number] {
  const pose = viewToCamera(view, targetY);
  camera.position.set(...pose.position); camera.lookAt(...pose.target); camera.updateProjectionMatrix();
  return pose.target;
}
