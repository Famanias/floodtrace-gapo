import type { DetailRange } from './buildingDetails';
import type { RoadOptions } from './roads';

/** How much to draw. "Light" keeps the whole city on a phone by leaving out what a small screen hardly shows. */
export interface Quality {
  id: 'full' | 'light';
  /** Highest number of drawn pixels per screen point. */
  maxPixelRatio: number;
  /** Smooth edges while drawing, which phone graphics chips do almost for free, and not in extra passes. */
  multisample: boolean;
  /** Redraw shadows while the view moves. Otherwise they catch up when it rests. */
  shadowsWhileMoving: boolean;
  shadowMapSize: number;
  /** Leave out parapets, roof tanks and cooling units. */
  simpleBuildings: boolean;
  /** Where window frames, porches, gutters and other exterior parts appear around the camera. Undefined leaves them out. */
  buildingDetail: DetailRange | undefined;
  /** How many times larger the ground mesh's allowed height errors are. */
  groundError: number;
  maxTrees: number;
  roads: RoadOptions;
  rainDrops: number;
  /** Free each mesh's memory once the graphics card has it. */
  dropMeshCopies: boolean;
  /** Lower the resolution when frames take too long. */
  adaptResolution: boolean;
}

const FULL: Quality = {
  id: 'full',
  // Cap pixelRatio to 1 to keep fill-rate light and prevent GPU spikes on high-DPI displays.
  maxPixelRatio: 1,
  multisample: false,
  shadowsWhileMoving: true,
  shadowMapSize: 2048,
  simpleBuildings: false,
  buildingDetail: { midM: 450, nearM: 180, sliceMs: 3, maxTriangles: 2_500_000 },
  groundError: 1,
  // Keep visible instances GPU-safe so desktop GPUs stay cool and never stall.
  maxTrees: 80_000,
  roads: {},
  rainDrops: 9_000,
  dropMeshCopies: false,
  adaptResolution: false,
};

const LIGHT: Quality = {
  id: 'light',
  maxPixelRatio: 1.5,
  multisample: true,
  shadowsWhileMoving: false,
  shadowMapSize: 1024,
  simpleBuildings: true,
  // Phones close pages that hold too much, so keep only the nearest houses.
  buildingDetail: { midM: 150, nearM: 70, sliceMs: 2, maxTriangles: 350_000 },
  groundError: 3,
  maxTrees: 12_000,
  roads: { details: false },
  rainDrops: 2_500,
  dropMeshCopies: true,
  adaptResolution: true,
};

export interface Device {
  /** The main pointer is a finger. */
  touch: boolean;
  /** Shorter side of the screen in CSS pixels. */
  shortSide: number;
}

/** `?quality=full` or `?quality=light` decides; otherwise phones and small tablets get the light version. */
export function pickQuality(asked: string | null, device: Device): Quality {
  if (asked === 'full') return FULL;
  if (asked === 'light') return LIGHT;
  return device.touch && device.shortSide < 900 ? LIGHT : FULL;
}

export function thisDevice(): Device {
  return { touch: matchMedia('(pointer: coarse)').matches, shortSide: Math.min(screen.width, screen.height) };
}
