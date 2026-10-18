import type { LngLat } from './projection';
import { lngLatToScene, sceneToLngLat } from './projection';

export interface ViewSpec { target: LngLat; distance: number; pitchDeg: number; bearingDeg: number }
export interface CameraPose { position: [number, number, number]; target: [number, number, number] }

export function viewToCamera(view: ViewSpec, targetY: number): CameraPose {
  const [x, , z] = lngLatToScene(view.target, targetY);
  const pitch = view.pitchDeg * Math.PI / 180;
  const bearing = view.bearingDeg * Math.PI / 180;
  const horizontal = Math.sin(pitch) * view.distance;
  return {
    position: [x - Math.sin(bearing) * horizontal, targetY + Math.cos(pitch) * view.distance, z + Math.cos(bearing) * horizontal],
    target: [x, targetY, z],
  };
}

export function cameraToView(position: [number, number, number], target: [number, number, number]): ViewSpec {
  const dx = position[0] - target[0]; const dy = position[1] - target[1]; const dz = position[2] - target[2];
  const distance = Math.hypot(dx, dy, dz);
  const pitchDeg = distance > 0 ? Math.acos(Math.max(-1, Math.min(1, dy / distance))) * 180 / Math.PI : 0;
  const bearingDeg = (Math.atan2(-dx, dz) * 180 / Math.PI + 360) % 360;
  return { target: sceneToLngLat(target[0], target[2]), distance, pitchDeg, bearingDeg };
}
