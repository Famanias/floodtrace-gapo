import type { PerspectiveCamera } from 'three';
import { viewToCamera, type CameraPose, type ViewSpec } from '../src/geo/view';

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

/** Long flights rise by this share of their length, so that they pass over roofs and hills. */
const FLIGHT_RISE = 0.25;
const FLIGHT_RISE_MAX_M = 1_200;

/** Time a flight takes: longer for places farther apart. */
export function flightMs(from: CameraPose, to: CameraPose): number {
  return 1_600 + 1_400 * Math.min(1, flightLength(from, to) / 5_000);
}

/** The view part of the way through a flight, from 0 at the start to 1 at the end. */
export function flightPose(from: CameraPose, to: CameraPose, share: number): CameraPose {
  const eased = share * share * (3 - 2 * share);
  const mix = (a: [number, number, number], b: [number, number, number]): [number, number, number] => [
    a[0] + (b[0] - a[0]) * eased, a[1] + (b[1] - a[1]) * eased, a[2] + (b[2] - a[2]) * eased,
  ];
  const position = mix(from.position, to.position);
  position[1] += 4 * eased * (1 - eased) * Math.min(FLIGHT_RISE_MAX_M, FLIGHT_RISE * flightLength(from, to));
  return { position, target: mix(from.target, to.target) };
}

function flightLength(from: CameraPose, to: CameraPose): number {
  return Math.hypot(to.target[0] - from.target[0], to.target[2] - from.target[2]);
}
