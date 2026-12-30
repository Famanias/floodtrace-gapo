/**
 * Where windows, doors and shopfronts are.
 *
 * The shader draws them on the walls of the whole city, and near the camera real frames, sills and
 * awnings are built around them. Both must agree, so the rules are written twice here, once for each
 * side, with whole-number arithmetic that gives the same result everywhere. Change both together.
 */
export const NO_DOOR = 31;
export const OPENING = { none: 0, window: 1, door: 2, shopfront: 3, shutter: 4, balconyDoor: 5, strip: 6, gate: 7 } as const;
/** Window types, one for each building. */
export const WINDOW_TYPE = { sliding: 0, jalousie: 1, casement: 2, awning: 3 } as const;

/** Linear RGB from 0 to 1. A building uses entry seed & 7 for its trim and (seed >> 3) & 7 for its accent. */
export const TRIM_COLORS = [
  [0.78, 0.76, 0.7], [0.72, 0.7, 0.62], [0.055, 0.045, 0.04], [0.16, 0.075, 0.035],
  [0.8, 0.79, 0.75], [0.05, 0.13, 0.12], [0.24, 0.25, 0.26], [0.1, 0.045, 0.03],
] as const;
export const ACCENT_COLORS = [
  [0.33, 0.06, 0.035], [0.04, 0.19, 0.2], [0.55, 0.27, 0.04], [0.05, 0.1, 0.22],
  [0.12, 0.2, 0.07], [0.42, 0.13, 0.05], [0.28, 0.2, 0.13], [0.09, 0.095, 0.1],
] as const;
export const SIGN_COLORS = [
  [0.5, 0.04, 0.03], [0.03, 0.12, 0.4], [0.7, 0.38, 0.02], [0.03, 0.25, 0.1], [0.62, 0.6, 0.55], [0.02, 0.28, 0.3],
] as const;

export interface Opening {
  type: number;
  /** Lower left and upper right corner as fractions of the bay and the storey. */
  lo: readonly [number, number];
  hi: readonly [number, number];
  /** 32 random bits that belong to this opening. */
  roll: number;
}

/** 32 random bits for a place on a wall. */
export function bayRoll(seed: number, wall: number, bay: number, floor: number, salt = 0): number {
  let h = Math.imul(seed + 1 + 256 * (wall & 15) + 4096 * salt, 0x9e3779b1) ^ Math.imul(bay + 512 * floor + 1, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 13), 0x27d4eb2f);
  return (h ^ (h >>> 16)) >>> 0;
}
/** Eight of those bits, from 0 to 255. */
export const part = (roll: number, n: number): number => (roll >>> (8 * n)) & 255;

export const windowType = (seed: number): number => (seed >> 6) & 3;
/** Houses and shops of two or more storeys may have a balcony on floor 1 at the front. */
export function hasBalcony(style: number, seed: number, storeys: number): boolean {
  return style < 2 && storeys >= 2 && part(bayRoll(seed, 15, 0, 0, 1), 0) < 140;
}
/** A shop's sign covers two bays. */
export const signColor = (seed: number, wall: number, bay: number): number => part(bayRoll(seed, wall, bay >> 1, 0, 2), 0) % 6;

/** What is in one bay of one storey, or undefined for plain wall. Styles are numbered as in WALL_STYLES. */
export function openingAt(style: number, seed: number, storeys: number, wall: number, front: boolean, doorBay: number, bay: number, floor: number): Opening | undefined {
  if (doorBay === 30 || floor < 0 || floor >= storeys || style === 5) return undefined;
  const roll = bayRoll(seed, wall, bay, floor);
  const r0 = part(roll, 0);
  const r1 = part(roll, 1);
  const make = (type: number, x0: number, y0: number, x1: number, y1: number): Opening => ({ type, lo: [x0, y0], hi: [x1, y1], roll });
  if (style === 3) {
    if (floor > 0) return undefined;
    if (front && (bay === doorBay || r0 < 50)) return make(OPENING.gate, 0.08, 0, 0.92, 0.62);
    return r0 < 170 ? make(OPENING.strip, 0.08, 0.74, 0.92, 0.86) : undefined;
  }
  if (style === 4) {
    if (floor === 0) return front || r0 < 60 ? make(OPENING.shopfront, 0.04, 0.02, 0.96, 0.8) : undefined;
    return (bay >> 2) % 3 === (seed & 1) ? make(OPENING.shopfront, 0.04, 0.12, 0.96, 0.88) : undefined;
  }
  if (style === 2) {
    if (floor === 0 && bay === doorBay) return make(OPENING.door, 0.16, 0, 0.84, 0.76);
    return front || r0 < 200 ? make(OPENING.window, 0.12, 0.32, 0.88, 0.78) : undefined;
  }
  if (floor === 0 && style === 1 && front) return make(r0 < 105 ? OPENING.shutter : OPENING.shopfront, 0.07, 0, 0.93, 0.72);
  if (floor === 0 && bay === doorBay) return make(OPENING.door, 0.31, 0, 0.69, 0.72);
  if (floor === 1 && front && bay === (doorBay > 29 ? 0 : doorBay) && hasBalcony(style, seed, storeys)) return make(OPENING.balconyDoor, 0.2, 0, 0.8, 0.74);
  if (!front && r1 < 45) return make(OPENING.window, 0.39, 0.5, 0.61, 0.72);
  if (r0 < (front ? 40 : 115)) return undefined;
  const wide = style === 1 ? 0.31 : 0.2 + (((seed >> 1) & 3) * 0.035);
  const sill = style === 1 ? 0.3 : 0.34 - ((seed >> 4) & 1) * 0.08;
  return make(OPENING.window, 0.5 - wide, sill, 0.5 + wide, 0.73);
}

const list = (name: string, colors: readonly (readonly number[])[]) =>
  `const vec3 ${name}[${colors.length}] = vec3[${colors.length}](${colors.map((c) => `vec3(${c.map((v) => v.toFixed(3)).join(', ')})`).join(', ')});`;

/** The same rules for the shader. WebGL does not allow ?: between structs. */
export const OPENINGS_GLSL = /* glsl */ `
${list('TRIM_COLORS', TRIM_COLORS)}
${list('ACCENT_COLORS', ACCENT_COLORS)}
${list('SIGN_COLORS', SIGN_COLORS)}
struct Opening { int type; vec2 lo; vec2 hi; uint roll; };
uint bayRoll(int seed, int wall, int bay, int level, int salt) {
  uint h = (uint(seed + 1 + 256 * (wall & 15) + 4096 * salt) * 0x9e3779b1u) ^ (uint(bay + 512 * level + 1) * 0x85ebca6bu);
  h = (h ^ (h >> 15u)) * 0xc2b2ae35u;
  h = (h ^ (h >> 13u)) * 0x27d4eb2fu;
  return h ^ (h >> 16u);
}
int rollPart(uint roll, int n) { return int((roll >> uint(8 * n)) & 255u); }
int windowType(int seed) { return (seed >> 6) & 3; }
bool hasBalcony(int style, int seed, int storeys) {
  return style < 2 && storeys >= 2 && rollPart(bayRoll(seed, 15, 0, 0, 1), 0) < 140;
}
int signColor(int seed, int wall, int bay) { return rollPart(bayRoll(seed, wall, bay >> 1, 0, 2), 0) % 6; }
Opening openingAt(int style, int seed, int storeys, int wall, bool front, int doorBay, int bay, int level) {
  uint roll = bayRoll(seed, wall, bay, level, 0);
  Opening none = Opening(0, vec2(0.0), vec2(0.0), roll);
  if (doorBay == 30 || level < 0 || level >= storeys || style == 5) return none;
  int r0 = rollPart(roll, 0);
  int r1 = rollPart(roll, 1);
  if (style == 3) {
    if (level > 0) return none;
    if (front && (bay == doorBay || r0 < 50)) return Opening(7, vec2(0.08, 0.0), vec2(0.92, 0.62), roll);
    if (r0 < 170) return Opening(6, vec2(0.08, 0.74), vec2(0.92, 0.86), roll);
    return none;
  }
  if (style == 4) {
    if (level == 0 && !front && r0 >= 60) return none;
    if (level == 0) return Opening(3, vec2(0.04, 0.02), vec2(0.96, 0.8), roll);
    if ((bay >> 2) % 3 != (seed & 1)) return none;
    return Opening(3, vec2(0.04, 0.12), vec2(0.96, 0.88), roll);
  }
  if (style == 2) {
    if (level == 0 && bay == doorBay) return Opening(2, vec2(0.16, 0.0), vec2(0.84, 0.76), roll);
    if (!front && r0 >= 200) return none;
    return Opening(1, vec2(0.12, 0.32), vec2(0.88, 0.78), roll);
  }
  if (level == 0 && style == 1 && front) return Opening(r0 < 105 ? 4 : 3, vec2(0.07, 0.0), vec2(0.93, 0.72), roll);
  if (level == 0 && bay == doorBay) return Opening(2, vec2(0.31, 0.0), vec2(0.69, 0.72), roll);
  if (level == 1 && front && bay == (doorBay > 29 ? 0 : doorBay) && hasBalcony(style, seed, storeys)) return Opening(5, vec2(0.2, 0.0), vec2(0.8, 0.74), roll);
  if (!front && r1 < 45) return Opening(1, vec2(0.39, 0.5), vec2(0.61, 0.72), roll);
  if (r0 < (front ? 40 : 115)) return none;
  float wide = style == 1 ? 0.31 : 0.2 + float((seed >> 1) & 3) * 0.035;
  float sill = style == 1 ? 0.3 : 0.34 - float((seed >> 4) & 1) * 0.08;
  return Opening(1, vec2(0.5 - wide, sill), vec2(0.5 + wide, 0.73), roll);
}
`;
