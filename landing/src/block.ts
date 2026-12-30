/** The square of Olongapo that the landing page shows, in the app's scene metres (x east, z south). */
export const BLOCK = { x0: -2600, z0: -2200, size: 5000 } as const;
/** Samples per side of the fine height grid, and their spacing. */
export const FINE = 641;
export const FINE_STEP = BLOCK.size / (FINE - 1);
/** The flood grid keeps the app's own 30 m cells. */
export const FLOOD_CELLS = 170;
export const HEIGHT_OFFSET = 60;
export const HEIGHT_SCALE = 0.01;
/** Where the camera goes for the river chapter. */
export const SANTA_RITA = { x: 1868, z: -1448 } as const;

export interface StormFacts {
  id: string;
  name: string;
  when: string;
  /** Rain in the replay, hour by hour. */
  rain: number[];
  totalMm: number;
  hours: number;
  /** The most buildings in at least 30 cm of water at one time, in the simulation. */
  buildings: number;
}

export interface PackHeader {
  arrays: Record<string, { type: 'u8' | 'i8' | 'u16' | 'i16'; offset: number; length: number }>;
  floodOrigin: [x: number, z: number];
  storms: StormFacts[];
  river: { start: string; minutes: number[]; levelM: number[]; santaRita: number[]; peakName: string };
  barangays: Array<{ name: string; x: number; z: number }>;
  landmarks: unknown[];
  kinds: number;
}
