import type { PerspectiveCamera } from 'three';
import type { ViewSpec } from '../src/geo/view';
import { viewToCamera } from '../src/geo/view';

export function clampAboveTerrain(position: [number, number, number], sample: (x: number, z: number) => number, clearanceM = 10): [number, number, number] {
  const ground = sample(position[0], position[2]);
  return [position[0], Math.max(position[1], ground + clearanceM), position[2]];
}

export function applyView(camera: PerspectiveCamera, view: ViewSpec, targetY: number): [number, number, number] {
  const pose = viewToCamera(view, targetY);
  camera.position.set(...pose.position); camera.lookAt(...pose.target); camera.updateProjectionMatrix();
  return pose.target;
}
