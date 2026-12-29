/**
 * Choose how a building looks from what the map says about it.
 *
 * The map gives the footprint, the type and a height. Roof shape and colors are not mapped,
 * so they are picked at random in proportions that suit Olongapo. The building's id seeds the
 * choice, so a building looks the same on every load.
 */
import { Color } from 'three';
import type { BuildingKind } from './buildingData';

export type RoofShape = 'gable' | 'hip' | 'shed' | 'flat';
/** Read by the wall shader, so the order matters. */
export const WALL_STYLES = ['house', 'shop', 'office', 'industrial', 'mall', 'blank'] as const;
/** What the walls are covered with. The shader reads the position, so the order matters. At most 8. */
export const WALL_FINISHES = ['paint', 'twoTone', 'bareBlock', 'boards', 'stoneBase', 'steel', 'panels', 'weathered'] as const;
/** The same for roofs. */
export const ROOF_FINISHES = ['corrugated', 'longSpan', 'tile'] as const;
export type WallStyle = (typeof WALL_STYLES)[number];

export interface BuildingStyle {
  roof: RoofShape;
  /** Roof slope as rise over run. */
  slope: number;
  overhangM: number;
  wall: WallStyle;
  /** Linear RGB bytes. One color covers every face of the roof. */
  roofColor: readonly [number, number, number];
  wallColor: readonly [number, number, number];
  parapetM: number;
  /** Position in WALL_FINISHES. */
  finish: number;
  /** Position in ROOF_FINISHES. */
  roofFinish: number;
}

/** Repeatable random number from 0 to 1 for a building and a purpose. */
export function seeded(id: number, salt: number): number {
  let h = Math.imul(id ^ Math.imul(salt + 1, 0x9e3779b1), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16), 0x27d4eb2f);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

type Weighted = readonly (readonly [weight: number, hex: string])[];

// Painted and bare corrugated steel ("yero"), the usual roof in the city. Rust and swapped sheets come from the shader.
const METAL_ROOFS: Weighted = [
  [19, '#a7aaa8'], [15, '#8d908e'], [11, '#bdbfbb'], // galvanized, from weathered to new
  [9, '#8f6b57'], [7, '#74503f'], // rusted
  [9, '#833f33'], [5, '#985545'], // oxide red
  [7, '#43695a'], [4, '#6a8a76'], // green
  [7, '#44648a'], [3, '#648ba3'], // blue
  [4, '#554339'], // brown
];
// Sheets pressed into the shape of tiles are always painted.
const TILE_ROOFS: Weighted = [
  [24, '#8a4938'], [15, '#a2644c'], [15, '#633a32'], [14, '#3e5f52'], [14, '#514640'], [9, '#40566f'], [9, '#686d70'],
];
const LARGE_METAL_ROOFS: Weighted = [
  [31, '#b7bbba'], [19, '#999d9c'], [12, '#cdcfcb'], [10, '#4f7694'], [9, '#4b7565'], [9, '#87493c'], [7, '#836653'], [3, '#7b929b'],
];
// Bare decks, and some with a waterproof coat.
const CONCRETE_ROOFS: Weighted = [[34, '#9a958b'], [24, '#aaa59b'], [16, '#85817a'], [12, '#c2beb2'], [7, '#8a6455'], [7, '#73867a']];
const PAINTED_WALLS: Weighted = [
  [14, '#e6dcc6'], [12, '#ece8de'], [10, '#d8c6a3'], // cream, white and sand
  [8, '#d6b068'], [3, '#c08d4e'], // mustard
  [7, '#c08163'], [3, '#9c5a48'], // terracotta
  [7, '#74a39b'], [3, '#477f7d'], // teal
  [8, '#a6b392'], [4, '#87997a'], // sage
  [7, '#9dbac7'], [3, '#6f93a8'], // sky
  [6, '#d2a69c'], [2, '#b87f77'], // dusty pink
  [7, '#a19d95'], // raw concrete
];
const PLAIN_WALLS: Weighted = [
  [25, '#e4ddce'], [17, '#d3c6a8'], [13, '#c9c5bb'], [10, '#d3b583'], [10, '#b6c5b9'], [10, '#a9bfca'], [8, '#cfa58d'], [7, '#cdaaa3'],
];
const STEEL_WALLS: Weighted = [[30, '#b9bcba'], [22, '#cdc9bc'], [14, '#7391a5'], [13, '#9ea3a1'], [12, '#7f9889'], [9, '#a17263']];

const scratch = new Color();
function pick(palette: Weighted, choice: number, shade: number): readonly [number, number, number] {
  const total = palette.reduce((sum, [weight]) => sum + weight, 0);
  let rest = choice * total;
  let hex = palette[palette.length - 1]![1];
  for (const [weight, candidate] of palette) {
    rest -= weight;
    if (rest < 0) {
      hex = candidate;
      break;
    }
  }
  scratch.set(hex).multiplyScalar(shade);
  const byte = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 255);
  return [byte(scratch.r), byte(scratch.g), byte(scratch.b)];
}

export function chooseStyle(id: number, kind: BuildingKind, areaM2: number, heightM: number, canPitch = true): BuildingStyle {
  const roofRoll = seeded(id, 1);
  const wallRoll = seeded(id, 2);
  const shade = 0.88 + 0.24 * seeded(id, 3);
  const slopeRoll = seeded(id, 4);
  const large = areaM2 > 450;

  let roof: RoofShape;
  if (!canPitch && kind !== 'tank' && kind !== 'canopy') roof = 'flat';
  else if (kind === 'industrial' || kind === 'church' || kind === 'canopy') roof = 'gable';
  else if (kind === 'tank') roof = 'hip';
  else if (kind === 'school') roof = roofRoll < 0.8 ? 'gable' : 'hip';
  else if (heightM > 13) roof = 'flat';
  else if (kind === 'commercial' || kind === 'apartments' || kind === 'civic') roof = roofRoll < 0.5 ? 'flat' : roofRoll < 0.85 ? 'gable' : 'hip';
  else if (large) roof = roofRoll < 0.3 ? 'flat' : 'gable';
  else if (areaM2 < 22) roof = roofRoll < 0.6 ? 'shed' : 'gable';
  // Taller town houses more often have a concrete deck.
  else if (heightM > 7.5) roof = roofRoll < 0.42 ? 'flat' : roofRoll < 0.8 ? 'gable' : 'hip';
  else roof = roofRoll < 0.1 ? 'flat' : roofRoll < 0.22 ? 'shed' : roofRoll < 0.74 ? 'gable' : 'hip';

  const wall: WallStyle =
    kind === 'tank' || kind === 'canopy' ? 'blank'
    : kind === 'industrial' ? 'industrial'
    : kind === 'commercial' ? (areaM2 > 2500 ? 'mall' : 'shop')
    : kind === 'school' || kind === 'civic' || kind === 'apartments' ? 'office'
    : kind === 'church' || (kind === 'house' && !large) ? 'house'
    // Most footprints have no type. Large ones are rarely houses; some town buildings hold a shop.
    : areaM2 > 1500 ? (heightM > 13 ? 'office' : 'industrial')
    : large ? 'office'
    : areaM2 > 70 && wallRoll < 0.3 ? 'shop' : 'house';

  const slope =
    kind === 'church' ? 0.55 + 0.15 * slopeRoll
    : kind === 'tank' ? 0.12
    : roof === 'shed' ? 0.1 + 0.1 * slopeRoll
    : large || kind === 'industrial' ? 0.14 + 0.08 * slopeRoll
    : 0.27 + 0.2 * slopeRoll;

  const wallPalette = wall === 'industrial' ? STEEL_WALLS : wall === 'office' || wall === 'mall' || kind === 'tank' || kind === 'church' ? PLAIN_WALLS : PAINTED_WALLS;
  const finishRoll = seeded(id, 11);
  const finish: (typeof WALL_FINISHES)[number] =
    wall === 'industrial' ? 'steel'
    : wall === 'mall' || wall === 'office' ? (finishRoll < 0.5 ? 'panels' : finishRoll < 0.8 ? 'twoTone' : 'paint')
    : kind === 'tank' || kind === 'church' ? 'paint'
    : finishRoll < 0.2 ? 'paint' : finishRoll < 0.44 ? 'twoTone' : finishRoll < 0.56 ? 'bareBlock'
    : finishRoll < 0.7 ? 'boards' : finishRoll < 0.84 ? 'stoneBase' : 'weathered';
  const roofFinish: (typeof ROOF_FINISHES)[number] =
    large || kind === 'industrial' ? 'longSpan' : seeded(id, 12) < 0.5 ? 'corrugated' : seeded(id, 12) < 0.72 ? 'longSpan' : 'tile';
  return {
    finish: WALL_FINISHES.indexOf(finish),
    roofFinish: ROOF_FINISHES.indexOf(roofFinish),
    roof,
    slope,
    overhangM: kind === 'tank' ? 0 : areaM2 < 22 ? 0.2 : large ? 0.5 : 0.35 + 0.25 * seeded(id, 5),
    wall,
    roofColor: pick(roof === 'flat' ? CONCRETE_ROOFS : large || kind === 'tank' ? LARGE_METAL_ROOFS : roofFinish === 'tile' ? TILE_ROOFS : METAL_ROOFS, seeded(id, 6), shade),
    wallColor: pick(wallPalette, seeded(id, 7), 0.9 + 0.2 * seeded(id, 8)),
    parapetM: heightM < 4 ? 0.3 : 0.55 + 0.5 * seeded(id, 9),
  };
}
