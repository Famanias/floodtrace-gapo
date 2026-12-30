import type { DetailRange } from './buildingDetails';
import type { PlantQuality } from './vegetation';
import type { RoadOptions } from './roads';
import type { RoadsideOptions } from './roadside';
import type { TrafficQuality } from './traffic';
import type { CloudQuality } from './clouds';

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
  /** Pixels per side of each close-up picture of the ground: grass, sand, concrete and so on. */
  surfaceSize: number;
  plants: PlantQuality;
  roads: RoadOptions;
  /** Poles, wires, lamps and vehicles near the viewer. */
  roadside: RoadsideOptions;
  traffic: TrafficQuality;
  rainDrops: number;
  clouds: CloudQuality;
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
  buildingDetail: { midM: 280, nearM: 150, sliceMs: 3, maxTriangles: 2_500_000 },
  groundError: 1,
  surfaceSize: 1024,
  plants: {
    nearM: 75,
    midM: 230,
    treesM: 900,
    fullUntilM: 2600,
    // Each of these is a flat picture with two triangles.
    maxFar: 160_000,
    fillForestM: 7000,
    groundPlantsM: 90,
    turf: { reachM: 62, tuftsPerM2: 32 },
    pictureCell: 128,
    leafCell: 256,
    smoothEdges: false,
  },
  roads: {},
  roadside: {},
  traffic: { vehicles: 4000, range: 1400, near: 120 },
  rainDrops: 9_000,
  clouds: { width: 4096, height: 512, steps: 160, billows: 96 },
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
  buildingDetail: { midM: 140, nearM: 70, sliceMs: 2, maxTriangles: 350_000 },
  groundError: 3,
  surfaceSize: 512,
  // About 200,000 triangles for all plants together, also in dense forest.
  plants: {
    nearM: 32,
    midM: 100,
    treesM: 480,
    fullUntilM: 1500,
    maxFar: 32_000,
    fillForestM: 3500,
    groundPlantsM: 0,
    turf: { reachM: 0, tuftsPerM2: 0 },
    pictureCell: 64,
    leafCell: 128,
    smoothEdges: true,
  },
  roads: { details: false },
  roadside: { radius: 450 },
  traffic: { vehicles: 2400, range: 500, near: 45 },
  rainDrops: 2_500,
  clouds: { width: 3072, height: 384, steps: 96, billows: 64 },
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
