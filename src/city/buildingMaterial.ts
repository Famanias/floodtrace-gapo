/**
 * Walls, windows, shopfronts, roofs and every other building surface, all drawn in the shader.
 *
 * The meshes are plain flat faces, so relief comes from here: window recesses are found by following
 * the view ray into the wall, and ribs, boards, joints and stones tilt the normal so that the sun
 * models them. Whatever is finer than a pixel fades into its average, so nothing flickers from the air.
 */
import * as THREE from 'three';
import { CUTOUT, SURFACE, UV_STEPS, WALL_FLAG } from './buildingMesh';
import { OPENING, OPENINGS_GLSL, WINDOW_TYPE } from './buildingOpenings';
import { SIGN_COLUMNS, SIGN_ROWS } from './buildingSigns';
import { ROOF_FINISHES, WALL_FINISHES, WALL_STYLES } from './buildingStyle';
import { POWER_GLSL, POWER_UNIFORMS } from './power';

export interface BuildingUniforms {
  uNightFactor: { value: number };
  /** The sign atlas. Signs are plain colored boards without it. */
  uSigns?: { value: THREE.Texture };
}

const constants = (prefix: string, entries: Iterable<readonly [string, number]>) =>
  Array.from(entries, ([name, value]) => `const int ${prefix}_${name.toUpperCase()} = ${value};`).join('\n');
const positions = (names: readonly string[]) => names.map((name, i) => [name, i] as const);

const CONSTANTS = [
  constants('SURFACE', Object.entries(SURFACE)),
  constants('CUTOUT', Object.entries(CUTOUT)),
  constants('OPENING', Object.entries(OPENING)),
  constants('WINDOW', Object.entries(WINDOW_TYPE)),
  constants('STYLE', positions(WALL_STYLES)),
  constants('FINISH', positions(WALL_FINISHES)),
  constants('ROOF', positions(ROOF_FINISHES)),
].join('\n');

const VERTEX_HEAD = /* glsl */ `
attribute vec4 info;
varying vec2 vFace;
varying vec3 vSpot;
flat varying ivec4 vInfo;
flat varying vec3 vOut;
`;

const VERTEX_MAIN = /* glsl */ `
vFace = uv / ${UV_STEPS.toFixed(1)};
vSpot = position;
vInfo = ivec4(info + 0.5);
vOut = normal;
`;

/** Noise, lines and boxes that average themselves over a pixel. */
const TOOLS_GLSL = /* glsl */ `
float bHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
/** Smooth noise from 0 to 1 in x, with its slope in yz. */
vec3 bNoised(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  vec2 du = 6.0 * f * (1.0 - f);
  float a = bHash(i);
  float b = bHash(i + vec2(1.0, 0.0));
  float c = bHash(i + vec2(0.0, 1.0));
  float d = bHash(i + vec2(1.0));
  float k = a - b - c + d;
  return vec3(a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y, du * (vec2(b - a, c - a) + k * u.yx));
}
float bNoise(vec2 p) { return bNoised(p).x; }
/** 1 while a pattern that repeats every "size" is wide enough for pixels of px, then 0. */
float seen(float size, float px) { return 1.0 - smoothstep(0.28, 0.6, px / size); }
/** Noise with spots of the given size, which calms down to its average in the distance. */
float calm(float noise, float size, float px) { return mix(noise, 0.5, smoothstep(0.5, 1.3, px / size)); }
/** Share of a pixel at x that lies between lo and hi. */
float cover(float x, float lo, float hi, float px) {
  return clamp((min(x + 0.5 * px, hi) - max(x - 0.5 * px, lo)) / px, 0.0, 1.0);
}
float boxCover(vec2 p, vec2 lo, vec2 hi, vec2 px) { return cover(p.x, lo.x, hi.x, px.x) * cover(p.y, lo.y, hi.y, px.y); }
/** Lines of width w at every whole multiple of the period: share of the pixel in x, slope of the groove in y. */
vec2 groove(float x, float period, float w, float px) {
  float d = (fract(x / period + 0.5) - 0.5) * period;
  float line = clamp((0.5 * (w + px) - abs(d)) / px, 0.0, min(1.0, w / px));
  float gone = smoothstep(0.4, 0.9, px / period);
  return vec2(mix(line, w / period, gone), sign(d) * line * (1.0 - smoothstep(0.5, 2.0, px / w)));
}
/** Slope of raised ribs with slanted sides, one per period. */
float ribSlope(float x, float period, float px) {
  float d = fract(x / period) - 0.5;
  return -sign(d) * smoothstep(0.1, 0.16, abs(d)) * (1.0 - smoothstep(0.24, 0.3, abs(d))) * seen(period * 0.5, px);
}
/** Whether a thin bar covers x. Bars are never thinner than a pixel, because a broken line flickers. */
bool barAt(float x, float period, float w, float px) {
  return abs(fract(x / period + 0.5) - 0.5) * period < 0.5 * max(w, px);
}
/** Screen noise for taking distant bars away little by little. */
float ditherAt(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;

/** What the parts of the shader share. All values belong to the flat face under the pixel. */
const FRAME_GLSL = /* glsl */ `
struct BuildingLook {
  vec3 color;
  float roughness;
  float metalness;
  /** Light that does not depend on the sun: lamps, and the sky mirrored in glass. */
  vec3 glow;
  /** How much the surface rises per meter to the right and upward. */
  vec2 slope;
  /** Faces the viewer. */
  vec3 normal;
  /** How bright the room behind this glass is when its lamps are on. */
  float lamp;
};
vec3 bAlong;    // unit vectors of the face in view space
vec3 bUp;
vec3 bRay;      // from the camera to this point
vec2 bUnit;     // meters per texture unit
vec2 bPx;       // meters per pixel along both
vec2 bSlant;    // sideways way of the view ray per meter that it goes into the wall
vec3 bSun;      // the same toward the sun going out, and in z how far the face turns to it
vec2 bSpot;     // meters on the face, continuous from one part of a building to the next
vec3 bSky;
vec3 bGround;

const vec3 CONCRETE = vec3(0.3, 0.285, 0.26);
const vec3 RUST = vec3(0.21, 0.075, 0.028);
const vec3 DARK_RUST = vec3(0.09, 0.036, 0.02);
const vec3 GRIME = vec3(0.075, 0.07, 0.052);

void readFrame(vec3 normal) {
  vec3 point = -vViewPosition;
  vec3 dx = dFdx(point);
  vec3 dy = dFdy(point);
  vec2 ux = dFdx(vFace);
  vec2 uy = dFdy(vFace);
  vec3 cx = cross(dy, normal);
  vec3 cy = cross(normal, dx);
  float area = dot(dx, cx);
  area = abs(area) < 1e-12 ? 1e-12 : area;
  vec3 alongGradient = (cx * ux.x + cy * uy.x) / area;
  vec3 upGradient = (cx * ux.y + cy * uy.y) / area;
  bUnit = 1.0 / max(vec2(length(alongGradient), length(upGradient)), vec2(1e-3));
  bAlong = alongGradient * bUnit.x;
  bUp = upGradient * bUnit.y;
  bPx = max((abs(ux) + abs(uy)) * bUnit, vec2(1e-5));
  bRay = normalize(point);
  float inward = max(dot(bRay, -normal), 0.06);
  bSlant = vec2(dot(bRay, bAlong), dot(bRay, bUp)) / inward;
#if NUM_DIR_LIGHTS > 0
  vec3 sun = directionalLights[0].direction;
  float facing = dot(sun, normal);
  bSun = vec3(vec2(dot(sun, bAlong), dot(sun, bUp)) / max(facing, 0.05), facing);
#else
  bSun = vec3(0.0);
#endif
#if NUM_HEMI_LIGHTS > 0
  bSky = hemisphereLights[0].skyColor;
  bGround = hemisphereLights[0].groundColor;
#else
  bSky = vec3(0.4, 0.5, 0.6) * (1.0 - uNightFactor);
  bGround = bSky * 0.3;
#endif
  bSpot = abs(vOut.y) > 0.6 ? vSpot.xz : vec2(dot(vSpot.xz, normalize(vec2(vOut.z, -vOut.x) + 1e-5)), vSpot.y);
}

/** Mix two materials, with b in front. */
BuildingLook mixLook(BuildingLook a, BuildingLook b, float t) {
  return BuildingLook(
    mix(a.color, b.color, t), mix(a.roughness, b.roughness, t), mix(a.metalness, b.metalness, t),
    mix(a.glow, b.glow, t), mix(a.slope, b.slope, t), mix(a.normal, b.normal, t), mix(a.lamp, b.lamp, t));
}

/** Glass in front of what look.color already shows: a hazy sky above a row of roofs. */
void addGlass(inout BuildingLook look, float amount, float pane, vec2 tilt) {
  vec3 n = normalize(look.normal - bAlong * tilt.x - bUp * tilt.y);
  vec3 r = reflect(bRay, n);
  float height = dot(r, vec3(viewMatrix[1].xyz));
  float bearing = dot(r, bAlong) * 5.0 + pane * 17.0;
  float skyline = 0.03 + 0.16 * bNoise(vec2(bearing * 1.7, pane * 31.0));
  vec3 mirrored = mix(bSky * 1.15 + 0.02 * dot(bSky, vec3(1.0)), bSky * vec3(0.45, 0.58, 0.8), sqrt(clamp(height, 0.0, 1.0)));
  float facade = bNoise(vec2(bearing * 5.0, height * 9.0 + pane));
  mirrored = mix((bGround * 0.5 + bSky * 0.12) * (0.55 + 0.9 * facade), mirrored, smoothstep(skyline - 0.03, skyline + 0.03, height));
  float fresnel = 0.16 + 0.84 * pow(1.0 - clamp(dot(-bRay, n), 0.0, 1.0), 4.0);
  look.color *= 1.0 - fresnel * amount;
  // A slanted sheen, as on a slightly wavy pane.
  float sheen = smoothstep(0.55, 0.75, bNoise(vec2((bSpot.x + 0.5 * bSpot.y) * 1.4 + pane * 9.0, 3.0)));
  look.glow += (mirrored * fresnel * 0.85 + bSky * 0.07 * sheen) * amount;
  look.roughness = mix(look.roughness, 0.12, amount);
}

/** Rust that creeps over metal. "Much" from 0 to 1. */
void addRust(inout BuildingLook look, float much, float grain) {
  look.color = mix(look.color, mix(RUST, DARK_RUST, grain), much);
  look.roughness = mix(look.roughness, 0.95, much);
  look.metalness *= 1.0 - much;
}

vec3 faded(vec3 color, float amount) { return mix(color, vec3(dot(color, vec3(0.3, 0.5, 0.2))) * 1.15 + 0.03, amount); }
`;

/** Joints and boards that cover walls and fences. All sizes in meters. */
const PATTERNS_GLSL = /* glsl */ `
/** Rows of blocks, each shifted by half a block. */
void hollowBlocks(inout BuildingLook look, vec2 p, vec2 size, vec2 px, float paint) {
  float row = floor(p.y / size.y);
  float x = p.x + 0.5 * size.x * mod(row, 2.0);
  vec2 jx = groove(x, size.x, 0.016, px.x);
  vec2 jy = groove(p.y, size.y, 0.016, px.y);
  float joint = max(jx.x, jy.x);
  float tone = bHash(vec2(floor(x / size.x), row) + 3.7) - 0.5;
  look.color *= 1.0 + 0.24 * tone * seen(size.x, max(px.x, px.y)) * (1.0 - 0.7 * paint);
  look.color = mix(look.color, look.color * mix(0.62, 0.8, paint), joint);
  look.slope += vec2(jx.y, jy.y) * 0.7;
}

/** Overlapping boards that run along x. */
void clapboards(inout BuildingLook look, vec2 p, float width, vec2 px) {
  float row = floor(p.y / width);
  float up = fract(p.y / width);
  float shown = seen(width, px.y);
  float w = clamp(px.y / width, 0.03, 1.0);
  // The next board throws its shadow on the top of this one.
  float shade = smoothstep(0.84 - w, 0.9, up);
  look.color *= 1.0 + shown * (0.14 * (bHash(vec2(row, 5.1)) - 0.5) - 0.55 * shade) - 0.06 * (1.0 - shown);
  float butt = groove(p.x + 7.3 * bHash(vec2(row, 1.9)), 3.4, 0.012, px.x).x;
  look.color *= 1.0 - 0.45 * butt * shown;
  look.slope.y -= 0.2 * shown;
}

/** Cut stones of two sizes in rows. */
void stones(inout BuildingLook look, vec2 p, vec2 px) {
  const float HIGH = 0.26;
  float row = floor(p.y / HIGH);
  float x = p.x / 0.62 + 3.0 * bHash(vec2(row, 8.3));
  float cell = floor(x);
  vec2 f = vec2(fract(x), fract(p.y / HIGH));
  float split = 0.3 + 0.4 * bHash(vec2(cell, row));
  float second = step(split, f.x);
  float left = mix(0.0, split, second);
  float right = mix(split, 1.0, second);
  vec2 lo = vec2((f.x - left) * 0.62, f.y * HIGH);
  vec2 hi = vec2((right - f.x) * 0.62, (1.0 - f.y) * HIGH);
  float edge = min(min(lo.x, hi.x), min(lo.y, hi.y));
  float shown = seen(HIGH, max(px.x, px.y));
  float joint = (1.0 - smoothstep(0.006, 0.02 + max(px.x, px.y), edge)) * shown;
  float tone = bHash(vec2(cell * 2.0 + second, row) + 11.0);
  vec3 stone = mix(vec3(0.3, 0.235, 0.16), vec3(0.21, 0.2, 0.19), tone) * (0.65 + 0.8 * fract(tone * 7.0));
  look.color = mix(mix(vec3(0.24, 0.21, 0.17), stone, shown), vec3(0.075, 0.068, 0.06), joint);
  // Each stone bulges toward its middle.
  vec2 bulge = exp(-lo / 0.035) - exp(-hi / 0.035);
  look.slope += bulge * 0.8 * shown + (vec2(fract(tone * 13.0), fract(tone * 29.0)) - 0.5) * 0.25 * shown;
  look.roughness = 0.9;
}

/** Long horizontal boards, unpainted. */
void planks(inout BuildingLook look, vec2 p, vec2 px) {
  float row = floor(p.y / 0.14);
  vec2 gap = groove(p.y, 0.14, 0.01, px.y);
  float shown = seen(0.14, px.y);
  float grain = bNoise(vec2(p.x * 2.5 + row * 19.0, p.y * 60.0)) - 0.5;
  look.color *= 1.0 + shown * 0.3 * (bHash(vec2(row, 2.0)) - 0.5) + 0.35 * grain * seen(0.03, px.y);
  look.color *= 1.0 - 0.6 * gap.x;
  look.slope.y += gap.y * 0.6;
}
`;

const OPENING_LOOK_GLSL = /* glsl */ `
/** How deep each kind of opening sits in the wall. */
float recessOf(int type) {
  return type == OPENING_SHOPFRONT ? 0.26 : type == OPENING_STRIP ? 0.09 : type == OPENING_DOOR ? 0.12 : 0.16;
}

/** Whether the sun gets through the opening to a point "deep" behind the wall. */
float sunlit(vec2 p, vec2 size, float deep) {
  vec2 through = p + bSun.xy * deep;
  vec2 soft = bPx + 0.012;
  vec2 inside = smoothstep(-soft, soft, through) * smoothstep(-soft, soft, size - through);
  return inside.x * inside.y;
}

const vec3 CLOTHS[6] = vec3[6](vec3(0.55, 0.47, 0.34), vec3(0.42, 0.14, 0.1), vec3(0.1, 0.24, 0.25), vec3(0.5, 0.5, 0.46), vec3(0.45, 0.3, 0.1), vec3(0.2, 0.27, 0.14));
const vec3 STEELS[6] = vec3[6](vec3(0.34, 0.35, 0.34), vec3(0.09, 0.19, 0.36), vec3(0.09, 0.24, 0.16), vec3(0.46, 0.41, 0.3), vec3(0.36, 0.09, 0.055), vec3(0.26, 0.27, 0.27));

const int BARE = 0;
const int HOME_CURTAINS = 1;
const int OFFICE_BLINDS = 2;
/** Curtains or blinds close behind the glass. Returns how much of the view they cover. */
float curtain(inout vec3 color, vec2 p, vec2 size, uint roll, bool office, vec2 px) {
  int kind = rollPart(roll, 2);
  if (kind > 200) return 0.0;
  p += bSlant * 0.07;
  vec2 at = p / size;
  // Offices have blinds, homes all kinds of cloth.
  vec3 cloth = office ? vec3(0.45, 0.44, 0.4) : CLOTHS[rollPart(roll, 3) % 6];
  if (kind > (office ? 40 : 160)) {
    // Blinds, pulled down part of the way.
    float drop = step(0.25 + 0.5 * float(rollPart(roll, 3)) / 255.0, at.y);
    float slat = 0.75 + 0.35 * abs(fract(p.y / 0.05) - 0.5) * 2.0 * seen(0.05, px.y);
    color = mix(color, vec3(0.42, 0.4, 0.35) * slat, drop);
    return drop;
  }
  float half_ = kind < 60 ? 0.5 : 0.16 + 0.14 * float(rollPart(roll, 3)) / 255.0;
  float hang = 1.0 - smoothstep(half_ - 0.02, half_ + 0.02, 0.5 - abs(at.x - 0.5) + 0.03 * sin(at.y * 5.0));
  float fold = 0.72 + 0.28 * sin(p.x * 46.0 + 2.0 * sin(p.y * 3.0)) * seen(0.13, px.x);
  color = mix(color, cloth * fold * (0.55 + 0.35 * at.y), hang);
  return hang;
}

/** Glass panes between bars, with the room behind it. p in meters from the lower left corner. */
void glazing(inout BuildingLook look, vec2 p, vec2 size, vec2 panes, float barWidth, vec3 frame, uint roll, int curtains, vec2 px) {
  vec2 pane = size / panes;
  vec2 gx = groove(p.x, pane.x, barWidth, px.x);
  vec2 gy = groove(p.y, pane.y, barWidth, px.y);
  float edge = 1.0 - boxCover(p, vec2(barWidth), size - barWidth, px);
  float bars = max(edge, max(gx.x, gy.x));
  float id = bHash(floor(p / pane) + float(rollPart(roll, 1)));
  look.color = mix(vec3(0.018, 0.024, 0.03), vec3(0.045, 0.058, 0.068), p.y / size.y);
  float hung = curtains != BARE ? curtain(look.color, p, size, roll, curtains == OFFICE_BLINDS, px) : 0.0;
  vec3 back = look.color;
  vec2 tilt = vec2(id - 0.5, fract(id * 7.0) - 0.5) * 0.09;
  addGlass(look, 1.0 - bars, id, tilt);
  look.color = mix(look.color, frame, bars);
  look.roughness = mix(look.roughness, 0.5, bars);
  look.slope -= vec2(gx.y, gy.y) * 0.5;
  look.glow *= 1.0 - bars;
  vec2 bulb = (p + bSlant * 0.5 - size * vec2(0.3 + 0.4 * float(rollPart(roll, 2)) / 255.0, 0.9)) / size.y;
  look.lamp = (1.0 - bars) * (0.22 + 1.1 * exp(-3.0 * dot(bulb, bulb))) * mix(1.0, dot(back, vec3(1.4)) + 0.25, hung);
}

/** Louvers of a jalousie window between two or more posts. */
void jalousie(inout BuildingLook look, vec2 p, vec2 size, vec3 frame, uint roll, vec2 px) {
  const float SLAT = 0.105;
  float posts = max(2.0, floor(size.x / 0.62 + 0.5));
  float bars = max(1.0 - boxCover(p, vec2(0.05), size - 0.05, px), groove(p.x, size.x / posts, 0.05, px.x).x);
  float up = fract(p.y / SLAT);
  float shown = seen(SLAT, px.y);
  float id = bHash(vec2(floor(p.y / SLAT), floor(p.x / size.x * posts)) + float(rollPart(roll, 1)));
  look.color = mix(vec3(0.05, 0.065, 0.062), vec3(0.11, 0.13, 0.12), id * shown);
  float gap = smoothstep(0.78, 0.86, up) * shown;
  addGlass(look, (1.0 - bars) * (1.0 - gap), 0.3 + 0.1 * id, vec2(0.0, -0.45 + 0.16 * id * shown));
  look.color = mix(mix(look.color, vec3(0.008), gap), frame, bars);
  look.glow *= (1.0 - bars) * (1.0 - gap);
  look.roughness = mix(0.25, 0.5, bars);
  look.slope.y -= 0.3 * shown * (1.0 - bars);
  look.lamp = (1.0 - bars) * (0.35 + 0.65 * gap);
}

/** Slats of a roll-up door. */
void rollUp(inout BuildingLook look, vec2 p, vec2 size, uint roll, vec2 px) {
  const float SLAT = 0.11;
  float curve = fract(p.y / SLAT) - 0.5;
  float shown = seen(SLAT, px.y);
  look.color = faded(STEELS[rollPart(roll, 1) % 6], 0.25);
  look.color *= 1.0 - 0.5 * smoothstep(0.36, 0.5, abs(curve)) * shown - 0.09 * (1.0 - shown);
  look.slope = vec2(0.0, -1.5 * curve * shown);
  look.roughness = 0.5;
  vec3 n = bNoised(vec2(p.x * 2.1 + float(rollPart(roll, 2)), p.y * 0.9 + float(rollPart(roll, 3))));
  float grain = bNoise(p * vec2(8.0, 5.0) + float(rollPart(roll, 3)));
  addRust(look, 0.85 * smoothstep(0.6, 0.85, n.x * 0.5 + grain * 0.3 + 0.32 * exp(-p.y * 2.6)), grain);
  // Bottom rail and side guides.
  float rail = max(cover(p.y, -0.1, 0.09, px.y), 1.0 - cover(p.x, 0.06, size.x - 0.06, px.x));
  look.color = mix(look.color, vec3(0.13, 0.13, 0.125), rail);
}

/** A house door with raised panels, or a pair of them. */
void panelDoor(inout BuildingLook look, vec2 p, vec2 size, uint roll, int seed, vec2 px) {
  int pick = rollPart(roll, 1) % 5;
  vec3 paint = pick < 2 ? vec3(0.13, 0.055, 0.025) : pick == 2 ? faded(ACCENT_COLORS[(seed >> 3) & 7], 0.15) : pick == 3 ? vec3(0.55, 0.53, 0.47) : vec3(0.07, 0.03, 0.018);
  float leaves = size.x > 1.5 ? 2.0 : 1.0;
  float width = size.x / leaves;
  float x = mod(p.x, width);
  vec2 cell = vec2(0.5 * width, size.y / 3.0);
  vec2 f = mod(vec2(x, p.y), cell);
  vec2 lo = f - vec2(0.09);
  vec2 hi = cell - vec2(0.09) - f;
  float inside = min(min(lo.x, hi.x), min(lo.y, hi.y));
  float bevel = smoothstep(-px.x, px.x, inside) * (1.0 - smoothstep(0.03, 0.045 + px.x, inside)) * seen(0.12, px.x);
  vec2 toward = inside == lo.x ? vec2(1.0, 0.0) : inside == hi.x ? vec2(-1.0, 0.0) : inside == lo.y ? vec2(0.0, 1.0) : vec2(0.0, -1.0);
  look.color = paint * (0.9 + 0.2 * bNoise(p * vec2(22.0, 2.0) + float(seed)));
  look.color *= 1.0 - 0.3 * bevel;
  look.slope = toward * bevel * 0.9;
  look.roughness = 0.55;
  float edge = max(1.0 - boxCover(p, vec2(0.06, -1.0), size - 0.06, px), leaves > 1.5 ? cover(p.x, width - 0.012, width + 0.012, px.x) : 0.0);
  look.color = mix(look.color, leaves > 1.5 ? vec3(0.02) : TRIM_COLORS[seed & 7], edge);
  float knob = 1.0 - smoothstep(0.03, 0.035 + px.x, length(vec2(x - (width - 0.13), p.y - 1.0)));
  look.color = mix(look.color, vec3(0.5, 0.38, 0.16), knob);
  look.color = mix(look.color, GRIME, 0.5 * exp(-p.y * 5.0));
}

/** Tall steel gate leaves with a frame of angle bars. */
void steelGate(inout BuildingLook look, vec2 p, vec2 size, uint roll, vec3 wall, vec2 px) {
  int pick = rollPart(roll, 1) % 4;
  look.color = pick == 0 ? wall * 0.5 : STEELS[pick + 1];
  look.slope.x = 0.9 * ribSlope(p.x, 0.2, px.x);
  look.color *= 1.0 + 0.12 * look.slope.x;
  look.roughness = 0.6;
  vec3 n = bNoised(p * vec2(1.6, 0.7) + float(rollPart(roll, 2)));
  addRust(look, 0.8 * smoothstep(0.6, 0.95, n.x * 0.75 + 0.45 * exp(-p.y * 1.4)), n.x);
  float bars = max(1.0 - boxCover(p, vec2(0.1), size - 0.1, px), max(cover(abs(p.x - 0.5 * size.x), 0.012, 0.11, px.x), cover(abs(p.y - 0.5 * size.y), -0.1, 0.06, px.y)));
  look.color = mix(look.color, look.color * 0.55, bars);
  look.slope *= 1.0 - bars;
  look.color *= 1.0 - 0.9 * cover(abs(p.x - 0.5 * size.x), -0.02, 0.012, px.x);
}

/** The part of a wall inside an opening. p in meters from the lower left corner of the opening. */
BuildingLook openingLook(BuildingLook wall, Opening o, vec2 p, vec2 size, int style, int seed, vec2 px) {
  BuildingLook look = wall;
  look.slope = vec2(0.0);
  look.metalness = 0.0;
  vec3 frame = TRIM_COLORS[seed & 7];
  float deep = recessOf(o.type);

  // Follow the view ray until it meets the back or a side of the recess.
  vec2 slant = vec2(abs(bSlant.x) < 1e-4 ? 1e-4 : bSlant.x, abs(bSlant.y) < 1e-4 ? 1e-4 : bSlant.y);
  vec2 leave = max((mix(vec2(0.0), size, step(0.0, slant)) - p) / slant, 0.0);
  float side = min(leave.x, leave.y);
  float crisp = seen(0.4, max(px.x, px.y));
  if (side < deep && crisp > 0.5) {
    bool jamb = leave.x < leave.y;
    look.normal = jamb ? -sign(slant.x) * bAlong : -sign(slant.y) * bUp;
    float light = sunlit(p + slant * side, size, side);
    look.color = mix(wall.color, vec3(0.45, 0.43, 0.39), 0.3) * (1.0 - 0.45 * side / deep) * mix(0.55, 1.0, light);
    look.roughness = 0.9;
    return look;
  }
  p = clamp(p + slant * deep * crisp, vec2(0.0), size);

  int kind = windowType(seed);
  if (o.type == OPENING_WINDOW && kind == WINDOW_JALOUSIE && style < STYLE_OFFICE) jalousie(look, p, size, frame, o.roll, px);
  else if (o.type == OPENING_WINDOW) {
    float columns = max(1.0, floor(size.x / (kind == WINDOW_SLIDING ? 0.8 : 0.5) + 0.5));
    float rows = kind == WINDOW_SLIDING ? 1.0 : kind == WINDOW_CASEMENT ? 3.0 : 2.0;
    glazing(look, p, size, vec2(columns, rows), kind == WINDOW_CASEMENT ? 0.032 : 0.055, frame, o.roll, style == STYLE_OFFICE ? OFFICE_BLINDS : HOME_CURTAINS, px);
  } else if (o.type == OPENING_BALCONYDOOR) glazing(look, p, size, vec2(max(2.0, floor(size.x / 0.75 + 0.5)), 1.0), 0.06, frame, o.roll, HOME_CURTAINS, px);
  else if (o.type == OPENING_STRIP) glazing(look, p, size, vec2(max(2.0, floor(size.x / 0.55 + 0.5)), 1.0), 0.05, vec3(0.2), o.roll, BARE, px);
  else if (o.type == OPENING_DOOR && style == STYLE_OFFICE) glazing(look, p, size, vec2(2.0, 1.0), 0.09, vec3(0.1), o.roll, BARE, px);
  else if (o.type == OPENING_DOOR) panelDoor(look, p, size, o.roll, seed, px);
  else if (o.type == OPENING_GATE) steelGate(look, p, size, o.roll, wall.color, px);
  else if (o.type == OPENING_SHUTTER) rollUp(look, p, size, o.roll, px);
  else {
    // Shop glass, sometimes with the roll-up door left half open.
    float high = size.y * (style == STYLE_SHOP && rollPart(o.roll, 1) < 110 ? 0.62 + 0.2 * float(rollPart(o.roll, 2)) / 255.0 : 1.0);
    if (p.y > high) rollUp(look, p - vec2(0.0, high), size, o.roll, px);
    else {
      float foot = style == STYLE_SHOP ? 0.42 : 0.12;
      vec2 above = p - vec2(0.0, foot);
      glazing(look, above, vec2(size.x, size.y - foot), vec2(max(2.0, floor(size.x / 1.0 + 0.5)), 1.0), 0.07, frame * 0.6 + 0.03, o.roll, BARE, px);
      // Notices pasted on the panes.
      vec2 pane = vec2(size.x / max(2.0, floor(size.x + 0.5)), 1.0);
      vec2 note = vec2(mod(p.x, pane.x), p.y - foot);
      uint draw = o.roll ^ (uint(p.x / pane.x) * 0x9e3779b1u);
      vec2 where = vec2(0.12 + 0.3 * float(rollPart(draw, 1)) / 255.0, 0.12 + 0.55 * float(rollPart(draw, 2)) / 255.0);
      vec2 paper = vec2(0.22 + 0.2 * float(rollPart(draw, 3) & 15) / 15.0, 0.3);
      float pasted = rollPart(draw, 0) < 120 && style == STYLE_SHOP ? boxCover(note, where, where + paper, px) : 0.0;
      vec3 print = mix(SIGN_COLORS[rollPart(draw, 3) % 6], vec3(0.55, 0.53, 0.46), max(cover(note.y - where.y, 0.05, 0.11, px.y), step(0.2, note.y - where.y)) * 0.8);
      look.color = mix(look.color, print, pasted);
      look.glow *= 1.0 - 0.8 * pasted;
      look.roughness = mix(look.roughness, 0.7, pasted);
      float transom = cover(p.y, size.y * 0.76, size.y * 0.76 + 0.07, px.y);
      float plinth = cover(p.y, -1.0, foot, px.y);
      look.color = mix(look.color, frame * 0.6 + 0.03, transom);
      look.color = mix(look.color, ACCENT_COLORS[(seed >> 3) & 7] * 0.8 + 0.02, plinth);
      look.glow *= (1.0 - transom) * (1.0 - plinth);
      look.lamp *= (1.0 - transom) * (1.0 - plinth) * (1.0 - 0.8 * pasted) * 1.5;
      look.roughness = mix(look.roughness, 0.7, max(transom, plinth));
    }
  }
  if (uNightFactor > 0.01) {
    float chance = style == STYLE_HOUSE ? 0.42 : style == STYLE_INDUSTRIAL ? 0.12 : o.type == OPENING_SHOPFRONT ? 0.7 : 0.34;
    float lit = step(float(rollPart(o.roll, 0) ^ 90) / 255.0, chance);
    vec3 lamp = rollPart(o.roll, 3) < 160 ? vec3(1.0, 0.6, 0.28) : vec3(0.72, 0.88, 1.0);
    look.glow += lamp * lit * look.lamp * uNightFactor * powered(vSpot.xz) * (0.3 + 0.6 * float(rollPart(o.roll, 1)) / 255.0);
  }

  // Shadow of the wall on the glass, and the gloom of the recess.
  float light = bSun.z > 0.0 ? sunlit(p, size, deep) : 1.0;
  vec2 corner = min(p, size - p);
  float gloom = 1.0 - 0.3 * exp(-min(corner.x, size.y - p.y) / 0.08);
  look.color *= mix(1.0, mix(0.42, 1.0, light), crisp) * gloom;
  return look;
}
`;

const WALL_GLSL = /* glsl */ `
/** Average share of glass in walls of this kind, for walls too far away to draw windows on. */
float glassShare(int style, bool front, float level) {
  if (style == STYLE_HOUSE) return 0.13;
  if (style == STYLE_SHOP) return front && level < 1.0 ? 0.45 : 0.2;
  if (style == STYLE_OFFICE) return 0.28;
  if (style == STYLE_MALL) return level < 1.0 ? 0.4 : 0.22;
  return style == STYLE_INDUSTRIAL ? 0.05 : 0.0;
}

/** Paint, plaster and what the weather did to them. spots: slow noise with slope. */
void plaster(inout BuildingLook look, vec3 spots, float streak, float fine, float age, vec2 px) {
  look.color *= 0.86 + 0.24 * spots.x;
  look.color = mix(look.color, faded(look.color, 1.0) * 1.05, 0.35 * smoothstep(0.45, 0.9, spots.x) * age);
  look.color = mix(look.color, look.color * vec3(0.7, 0.66, 0.58), 0.55 * smoothstep(0.55, 1.0, streak) * (0.4 + 0.6 * age));
  look.color *= 0.96 + 0.08 * fine;
}

BuildingLook wallLook(BuildingLook look) {
  int doorBay = vInfo.x - ${WALL_FLAG};
  int seed = vInfo.y;
  int storeys = vInfo.z & 31;
  int finish = vInfo.z >> 5;
  int style = vInfo.w & 7;
  int wallIndex = (vInfo.w >> 3) & 15;
  bool front = vInfo.w >= 128;
  float s = float(seed);
  float age = fract(s * 0.618);
  vec3 trim = TRIM_COLORS[seed & 7];
  vec3 accent = ACCENT_COLORS[(seed >> 3) & 7];
  vec3 base = look.color;

  ivec2 cell = ivec2(floor(vFace));
  vec2 size = bUnit;
  vec2 px = bPx;
  vec2 at = fract(vFace) * size;
  float up = vFace.y * size.y;
  float below = (float(storeys) - vFace.y) * size.y;
  float coarse = max(px.x, px.y);

  Opening o = openingAt(style, seed, storeys, wallIndex, front, doorBay, cell.x, cell.y);
  vec2 lo = o.lo * size;
  vec2 hi = o.hi * size;
  // Openings smaller than a couple of pixels fade into their average.
  float detail = 1.0 - smoothstep(0.3, 0.75, max(px.x / size.x, px.y / size.y));
  float hole = o.type == OPENING_NONE ? 0.0 : boxCover(at, lo, hi, px);

  if (hole < 0.999 || detail < 0.999) {
    vec3 spots = bNoised(bSpot * 0.6 + s);
    spots.x = calm(spots.x, 1.6, coarse);
    float streak = calm(bNoise(vec2(bSpot.x * 4.5 + s, bSpot.y * 0.35)), 0.3, px.x);
    vec3 fine = coarse < 0.12 ? bNoised(bSpot * 5.0) : vec3(0.5, 0.0, 0.0);
    // Whole numbers of blocks and boards per bay and storey, so that patterns meet at the edges.
    vec2 blockSize = size / max(floor(size / vec2(0.4, 0.2) + 0.5), 1.0);
    float foot = storeys > 1 && (seed & 4) == 0 ? size.y : min(1.05, 0.4 * size.y);
    float lower = cover(up, -9.0, foot, px.y);
    float ledge = 0.0;
    float chips = 0.0;

    if (finish == FINISH_BAREBLOCK) {
      look.color = mix(CONCRETE, base, 0.22) * (0.8 + 0.4 * spots.x);
      // Cast posts and tie beams frame the block panels.
      float cast_ = max(groove(vFace.x * size.x, size.x * 2.0, 0.3, px.x).x, groove(up, size.y, 0.3, px.y).x);
      BuildingLook blocks = look;
      hollowBlocks(blocks, at, blockSize, px, 0.0);
      look.color *= 1.12;
      look = mixLook(blocks, look, cast_);
      look.color *= 1.0 - 0.35 * smoothstep(0.6, 1.0, streak);
    } else if (finish == FINISH_STEEL) {
      look.slope.x = 0.95 * ribSlope(at.x, size.x / max(floor(size.x / 0.3 + 0.5), 1.0), px.x);
      look.color *= 0.9 + 0.18 * spots.x + 0.1 * look.slope.x;
      look.color *= 1.0 - 0.3 * groove(up, 2.6, 0.03, px.y).x;
      look.roughness = 0.55;
      if ((seed & 24) == 0) look.color = mix(look.color, accent, cover(below, 0.5, 1.3, px.y));
      addRust(look, 0.7 * age * smoothstep(0.62, 0.95, streak * 0.6 + spots.x * 0.3 + 0.35 * exp(-max(up - 1.1, 0.0) * 1.2)), fine.x);
      // Steel sheds stand on a low block wall.
      BuildingLook plinth = look;
      plinth.color = CONCRETE * (0.75 + 0.4 * spots.x);
      plinth.slope = vec2(0.0);
      plinth.roughness = 0.95;
      hollowBlocks(plinth, at, blockSize, px, 0.4);
      look = mixLook(look, plinth, cover(up, -9.0, 1.1, px.y));
      ledge = cover(up, 1.02, 1.12, px.y);
    } else if (finish == FINISH_PANELS) {
      vec2 panel = size / max(floor(size / vec2(1.4, 1.5) + 0.5), 1.0);
      vec2 jx = groove(at.x, panel.x, 0.025, px.x);
      vec2 jy = groove(at.y, panel.y, 0.025, px.y);
      float tone = bHash(floor(vFace * size / panel + 0.001) + s) - 0.5;
      look.color *= 0.94 + 0.1 * spots.x + 0.1 * tone * seen(panel.x, coarse);
      look.color = mix(look.color, accent, (seed & 32) == 0 ? cover(below, 0.0, 0.7, px.y) : 0.0);
      // Malls hang ribbed fields in a second color between the glass ones.
      if (style == STYLE_MALL && cell.y > 0 && below > 0.0 && (cell.x >> 2) % 3 == 1 + (seed & 1)) {
        look.color = mix(faded(accent, 0.25) * 1.1, look.color, 0.2) * (1.0 - 0.35 * groove(at.x, panel.x / 3.0, 0.05, px.x).x);
      }
      look.color *= 1.0 - 0.6 * max(jx.x, jy.x);
      look.color *= 1.0 - 0.18 * smoothstep(0.6, 1.0, streak);
      look.slope = vec2(jx.y, jy.y) * 0.6 + vec2(tone, fract(tone * 9.0) - 0.5) * 0.03;
      look.roughness = 0.45;
    } else {
      if (finish == FINISH_TWOTONE) {
        look.color = mix(look.color, faded(accent, 0.12) * 1.15, lower);
        ledge = cover(up, foot, foot + 0.11, px.y);
      } else if (finish == FINISH_BOARDS) {
        look.color = mix(look.color, mix(faded(base, 0.5), vec3(0.5, 0.47, 0.4), 0.6), lower);
        ledge = cover(up, foot, foot + 0.14, px.y);
      }
      plaster(look, spots, streak, fine.x, age, px);
      look.slope = (fine.yz * 0.035 + spots.yz * 0.015) * seen(0.2, coarse);
      if (coarse < 0.02) {
        // Trowel marks, up close.
        vec3 trowel = bNoised(bSpot * vec2(16.0, 23.0));
        look.slope += trowel.yz * 0.05;
        float grit = coarse < 0.007 ? bNoise(bSpot * 95.0) : 0.5;
        look.color *= 0.9 + 0.1 * trowel.x + 0.1 * grit;
      }
      if (finish == FINISH_BOARDS) {
        BuildingLook boards = look;
        clapboards(boards, vec2(vFace.x * size.x, at.y), size.y / max(floor(size.y / 0.19 + 0.5), 1.0), px);
        look = mixLook(boards, look, lower);
      } else if (finish == FINISH_STONEBASE) {
        BuildingLook stone = look;
        stones(stone, vec2(vFace.x * size.x, up), px);
        look = mixLook(look, stone, lower);
        ledge = cover(up, foot - 0.02, foot + 0.1, px.y);
      }
      // Paint flakes off in patches, more on old walls and near the ground.
      float wear = finish == FINISH_WEATHERED ? 0.2 : 0.02 + 0.07 * age;
      float crumbs = coarse < 0.03 ? bNoise(bSpot * 21.0) : 0.5;
      float mask = spots.x * 0.52 + fine.x * 0.3 + 0.1 * crumbs + 0.08 * streak + 0.1 * exp(-max(up, 0.0));
      if (finish == FINISH_STONEBASE) mask -= lower;
      float line = 0.84 - wear;
      chips = smoothstep(line, line + 0.02 + 0.3 * coarse, mask);
      if (chips > 0.0) {
        BuildingLook bare = look;
        bare.color = CONCRETE * (0.7 + 0.35 * fine.x + 0.25 * crumbs);
        bare.slope = vec2(0.0);
        if (finish == FINISH_WEATHERED) hollowBlocks(bare, at, blockSize, px, 0.0);
        float rim = chips * (1.0 - chips) * 4.0;
        look = mixLook(look, bare, chips);
        look.color *= 1.0 - 0.3 * rim * step(0.5, chips);
        look.slope -= (spots.yz * 0.4 + fine.yz) * rim * 0.4;
      }
    }

    // A raised band at every storey, and a cornice at the top of flat-roofed walls.
    if (finish != FINISH_STEEL && finish != FINISH_BAREBLOCK && style != STYLE_BLANK && (style != STYLE_HOUSE || (seed & 3) != 0)) {
      float line = vFace.y > 0.5 ? (vFace.y - floor(vFace.y + 0.5)) * size.y : 9.0;
      ledge = max(ledge, cover(line, -0.1, 0.09, px.y));
      look.color *= 1.0 - 0.45 * cover(line, -0.24, -0.1, px.y);
    }
    if (ledge > 0.0) {
      look.color = mix(look.color, mix(trim, base, 0.25) * (0.8 + 0.25 * spots.x) * (1.0 - 0.25 * streak), ledge);
      look.slope *= 1.0 - ledge;
    }

    if (o.type != OPENING_NONE && detail > 0.0) {
      float opening = 0.0;
      bool framed = o.type == OPENING_WINDOW || o.type == OPENING_DOOR || o.type == OPENING_BALCONYDOOR;
      if (framed) {
        float casing = boxCover(at, lo - vec2(0.09), hi + vec2(0.09, 0.11), px);
        look.color = mix(look.color, trim * (0.82 + 0.25 * spots.x), casing * detail);
        look.slope *= 1.0 - casing;
        look.roughness = mix(look.roughness, 0.7, casing);
      }
      // Rain runs off the ends of the sill, which also throws a shadow.
      float under = lo.y - 0.09 - at.y;
      if (under > 0.0 && o.type == OPENING_WINDOW) {
        float across = cover(at.x, lo.x - 0.1, hi.x + 0.1, px.x);
        float ends = exp(-min(abs(at.x - lo.x), abs(at.x - hi.x)) / 0.12);
        float runs = bNoise(vec2(at.x * 14.0 + s + float(cell.x) * 5.0, at.y * 0.8));
        look.color = mix(look.color, look.color * vec3(0.42, 0.39, 0.33), across * detail * exp(-under / 0.55) * smoothstep(0.0, 0.35, at.y) * clamp(runs * 0.9 + ends * 0.5 - 0.2, 0.0, 0.85));
        look.color *= 1.0 - 0.4 * across * detail * (1.0 - smoothstep(0.02, 0.12 + px.y, under));
      }
    }

    // Splashed dirt and damp at the foot, moss on some, shade below the eave.
    float damp = exp(-max(up, 0.0) / (0.28 + 0.45 * streak));
    look.color = mix(look.color, mix(GRIME, vec3(0.05, 0.065, 0.03), 0.6 * step(0.5, age)), 0.72 * damp);
    if (up < 0.0) look.color = mix(look.color, CONCRETE * 0.55, 0.7);
    if (below > 0.0) look.color *= 1.0 - 0.42 * exp(-below / 0.35);
    else look.color *= 1.0 - 0.3 * smoothstep(0.35, 0.9, streak);

    float share = below > 0.0 && up > 0.0 && doorBay != 30 ? glassShare(style, front, vFace.y) : 0.0;
    vec3 far = mix(look.color, vec3(0.05, 0.06, 0.07) + bSky * 0.05, share);
    if (uNightFactor > 0.01) {
      float lit = bHash(vec2(cell) + s);
      look.glow += (1.0 - detail) * share * uNightFactor * powered(vSpot.xz) * 0.45 * step(0.55, lit) * mix(vec3(1.0, 0.6, 0.28), vec3(0.72, 0.88, 1.0), step(0.85, lit));
    }
    look.color = mix(far, look.color, detail);
  }

  if (hole > 0.001 && detail > 0.001) {
    BuildingLook plainWall = look;
    plainWall.color = finish == FINISH_BAREBLOCK ? CONCRETE : base;
    plainWall.glow = vec3(0.0);
    look = mixLook(look, openingLook(plainWall, o, at - lo, hi - lo, style, seed, px), hole * detail);
  }
  return look;
}
`;

const SURFACES_GLSL = /* glsl */ `
/** Roof sheets. y runs down the slope from the ridge. */
void roofSheets(inout BuildingLook look) {
  vec2 p = vFace;
  vec2 px = bPx;
  float s = float(vInfo.y);
  int finish = vInfo.w;
  float age = fract(s * 0.618);
  float coarse = max(px.x, px.y);
  vec3 base = look.color;

  vec2 sheet = finish == ROOF_CORRUGATED ? vec2(0.82, 2.4) : finish == ROOF_LONGSPAN ? vec2(1.05, 40.0) : vec2(1.1, 1.05);
  vec2 cell = floor(p / sheet);
  float roll = bHash(cell + s * 1.7);
  float shown = seen(sheet.x, coarse);
  vec3 slow = bNoised(vSpot.xz * 0.22 + s);
  slow.x = calm(slow.x, 4.0, coarse);
  float streak = calm(bNoise(vec2(p.x * 2.6 + s, p.y * 0.22)), 0.45, px.x);
  float mottled = calm(bNoise(vSpot.xz * 1.3 + s), 0.8, coarse);

  // The sun bleaches some parts, soot and leaves darken others.
  look.color *= 0.8 + 0.36 * slow.x;
  look.color = mix(look.color, faded(base, 0.7) * 1.2, 0.5 * smoothstep(0.5, 0.95, slow.x + 0.2 * mottled) * age);
  look.color *= 1.0 + 0.2 * (roll - 0.5) * shown;
  look.roughness = mix(0.42, 0.8, age);
  look.metalness = 0.12;

  float rusty = 0.0;
  if (finish == ROOF_CORRUGATED) {
    // Single sheets were replaced, with new steel or with whatever was at hand.
    float swapped = step(1.0 - 0.16 * age, fract(roll * 13.7)) * shown;
    float kind = fract(roll * 91.3);
    vec3 other = kind < 0.45 ? vec3(0.42, 0.43, 0.43) : kind < 0.8 ? RUST * 1.3 : kind < 0.9 ? vec3(0.07, 0.17, 0.3) : vec3(0.08, 0.2, 0.13);
    look.color = mix(look.color, other * (0.85 + 0.3 * mottled), swapped * 0.9);
    rusty = 0.1 * exp(-(1.0 - fract(p.y / sheet.y)) * 5.0);
    float overlap = fract(p.y / sheet.y) * sheet.y;
    look.color *= 1.0 - 0.45 * cover(overlap, 0.0, 0.05, px.y) - 0.12 * groove(p.x, sheet.x, 0.03, px.x).x;
    float wave = p.x * 6.2832 / 0.137;
    look.slope.x = 0.62 * cos(wave) * seen(0.137, px.x);
    look.color *= 1.0 + 0.16 * sin(wave) * seen(0.137, px.x);
  } else if (finish == ROOF_LONGSPAN) {
    look.slope.x = 1.1 * ribSlope(p.x, 0.35, px.x);
    look.color *= 1.0 + 0.1 * smoothstep(0.32, 0.22, abs(fract(p.x / 0.35) - 0.5)) * seen(0.35, px.x);
    look.color *= 1.0 - 0.3 * groove(p.x, 1.05, 0.025, px.x).x;
  } else {
    // Steel pressed into the shape of tiles.
    float step_ = fract(p.y / 0.35);
    float rows = seen(0.35, px.y);
    float wave = p.x * 6.2832 / 0.21;
    look.slope = vec2(0.6 * cos(wave) * seen(0.21, px.x), 0.22 * rows);
    look.color *= 1.0 + 0.14 * sin(wave) * seen(0.21, px.x) - rows * 0.5 * smoothstep(0.12 + px.y, 0.0, step_) + 0.08 * rows * step_;
    look.color *= 1.0 + 0.16 * rows * (bHash(floor(p / vec2(0.21, 0.35))) - 0.5) * seen(0.21, px.x);
    rusty = -0.12;
  }
  look.slope += slow.yz * 0.02;

  float rust = smoothstep(0.6, 0.86, 0.42 * slow.x + 0.3 * streak + 0.16 * mottled + 0.3 * age + rusty - 0.06);
  addRust(look, 0.8 * rust, clamp(mottled * 1.3 - 0.2, 0.0, 1.0));
  look.color = mix(look.color, look.color * 0.55, 0.5 * smoothstep(0.62, 1.0, streak));

  // The capping along the ridge.
  float cap = cover(p.y, -1.0, 0.24, px.y);
  look.color = mix(look.color, base * (0.95 + 0.2 * mottled), 0.8 * cap);
  look.slope *= 1.0 - cap;
  look.color *= 1.0 - 0.55 * cover(p.y, 0.24, 0.3, px.y);
}

void concrete(inout BuildingLook look, vec3 spots, float fine) {
  look.color *= 0.76 + 0.24 * spots.x + 0.18 * fine;
  if (abs(vOut.y) > 0.6) {
    // Puddles leave dark rings on decks.
    float pool = bNoise(bSpot * 0.4 + 40.0 + float(vInfo.y)) + 0.35 * (fine - 0.5) + 0.3 * (bNoise(bSpot * 1.7) - 0.5);
    look.color *= 1.0 - 0.22 * smoothstep(0.35, 0.75, pool) + 0.12 * smoothstep(0.7, 0.78, pool);
    look.color = mix(look.color, GRIME, 0.4 * smoothstep(0.6, 0.95, bNoise(bSpot * 0.13 + float(vInfo.y))));
  } else {
    look.color *= 1.0 - 0.4 * smoothstep(0.55, 1.0, bNoise(vec2(bSpot.x * 5.0, bSpot.y * 0.5)));
  }
  look.slope = spots.yz * 0.03;
  look.roughness = 0.95;
}

/** Bars, screens and vines: throws the pixel away where there is a hole. */
void cutHoles(inout BuildingLook look) {
  vec2 p = vFace;
  vec2 px = bPx;
  int pattern = vInfo.w;
  float period = 0.12;
  bool solid;
  if (pattern == CUTOUT_LEAVES) {
    vec3 leaves = bNoised(p * 9.0);
    if (leaves.x * 0.65 + 0.35 * bNoise(p * 3.1 + 7.0) < 0.38) discard;
    look.color *= 0.5 + leaves.x;
    look.slope = leaves.yz * 0.4 * seen(0.1, max(px.x, px.y));
    return;
  }
  if (pattern == CUTOUT_BALUSTERS) {
    // Turned posts, which close up into a shaded band far away.
    float width = 0.105 + 0.045 * cos(p.y * 11.0);
    float across = (fract(p.x / 0.2 + 0.5) - 0.5) * 0.2 / width;
    float shown = seen(0.2, px.x);
    if (abs(across) > 0.5 && shown > ditherAt(gl_FragCoord.xy)) discard;
    look.slope.x = -2.2 * across * shown;
    look.color *= mix(0.6, 1.0, shown);
    return;
  }
  if (pattern == CUTOUT_BARS) solid = barAt(p.x, 0.12, 0.018, px.x) || barAt(p.y, 0.6, 0.025, px.y);
  else if (pattern == CUTOUT_GRILLE) {
    // Squares with a diamond in every second one.
    period = 0.15;
    vec2 cell = floor(p / 0.3);
    vec2 f = abs(fract(p / 0.3) - 0.5) * 0.3;
    bool diamond = mod(cell.x + cell.y, 2.0) < 0.5 && abs(f.x + f.y - 0.12) < 0.5 * max(0.02, px.x + px.y);
    solid = diamond || barAt(p.x, 0.15, 0.016, px.x) || barAt(p.y, 0.3, 0.018, px.y);
  } else {
    period = 0.1;
    solid = barAt(p.x + p.y, 0.1, 0.012, px.x + px.y) || barAt(p.x - p.y, 0.1, 0.012, px.x + px.y);
  }
  // Bars this close together on the screen would only speckle what is behind them, so they go.
  if (!solid || max(px.x, px.y) > 0.22 * period) discard;
  look.color *= 0.85 + 0.2 * bNoise(bSpot * 3.0);
  look.roughness = 0.6;
}

void signBoard(inout BuildingLook look, vec2 dx, vec2 dy) {
  vec3 board = look.color;
#ifdef USE_SIGN_ATLAS
  const vec2 GRID = vec2(${SIGN_COLUMNS}.0, ${SIGN_ROWS}.0);
  float column = float(vInfo.w % ${SIGN_COLUMNS});
  float row = float(vInfo.w / ${SIGN_COLUMNS});
  vec2 at = (vec2(column, GRID.y - 1.0 - row) + clamp(vFace, 0.012, 0.988)) / GRID;
  board = textureGrad(uSigns, at, dx / GRID, dy / GRID).rgb;
#endif
  float dirt = bNoise(vec2(bSpot.x * 6.0, bSpot.y * 0.8));
  look.color = faded(board, 0.12) * (0.86 + 0.14 * dirt) * (1.0 - 0.25 * smoothstep(0.65, 1.0, dirt));
  look.roughness = 0.5;
  look.glow = board * uNightFactor * powered(vSpot.xz) * (vInfo.y % 3 == 0 ? 0.12 : 0.75);
}

BuildingLook buildingLook(vec3 base, vec3 normal) {
  readFrame(normal);
  vec2 signDx = dFdx(vFace);
  vec2 signDy = dFdy(vFace);
  BuildingLook look = BuildingLook(base, 0.88, 0.0, vec3(0.0), vec2(0.0), normal, 0.0);
  int surface = vInfo.x;
  if (surface >= ${WALL_FLAG}) look = wallLook(look);
  else if (surface == SURFACE_METALROOF) roofSheets(look);
  else if (surface == SURFACE_CUTOUT) cutHoles(look);
  else if (surface == SURFACE_SIGN) signBoard(look, signDx, signDy);
  else if (surface == SURFACE_GLASS) {
    look.color *= 0.3;
    addGlass(look, 1.0, fract(float(vInfo.y) * 0.37), vec2(0.0));
  } else {
    float s = float(vInfo.y);
    float age = fract(s * 0.618);
    vec3 spots = bNoised(bSpot * 0.6 + s);
    float coarse = max(bPx.x, bPx.y);
    float fine = coarse < 0.12 ? bNoise(bSpot * 5.0) : 0.5;
    if (surface == SURFACE_CONCRETE) concrete(look, spots, fine);
    else if (surface == SURFACE_PLAIN) {
      plaster(look, spots, bNoise(vec2(bSpot.x * 4.5 + s, bSpot.y * 0.35)), fine, age, bPx);
    } else if (surface == SURFACE_TRIM) {
      look.color *= 0.84 + 0.2 * spots.x + 0.06 * fine;
      float worn = bNoise(bSpot * vec2(9.0, 7.0)) * 0.5 + spots.x * 0.4 + 0.1 * age;
      look.color = mix(look.color, vec3(0.2, 0.17, 0.13), 0.6 * smoothstep(0.78, 0.8, worn) * seen(0.1, coarse));
      look.roughness = 0.6;
    } else if (surface == SURFACE_METAL) {
      look.color *= 0.85 + 0.25 * spots.x;
      look.roughness = 0.45;
      look.metalness = 0.25;
      float runs = bNoise(vec2(bSpot.x * 7.0 + s, bSpot.y * 1.1));
      addRust(look, 0.85 * smoothstep(0.6, 0.82, runs * 0.45 + fine * 0.3 + 0.32 * age), fine);
    } else if (surface == SURFACE_MASONRY) {
      if (vInfo.w == 1) {
        look.color = mix(CONCRETE, look.color, 0.35) * (0.75 + 0.4 * spots.x);
        hollowBlocks(look, vFace, vec2(0.4, 0.2), bPx, 0.0);
      } else if (vInfo.w == 2) stones(look, vFace, bPx);
      else plaster(look, spots, bNoise(vec2(bSpot.x * 4.5 + s, bSpot.y * 0.35)), fine, 0.5 + 0.5 * age, bPx);
      look.color = mix(look.color, GRIME, 0.55 * exp(-max(vFace.y, 0.0) / 0.25) * step(abs(vOut.y), 0.6));
    } else if (surface == SURFACE_WOOD) planks(look, vFace, bPx);
    else if (surface == SURFACE_CLOTH) {
      if (vInfo.w == 1) {
        float stripe = mix(step(0.5, fract(vFace.x / 0.5)), 0.5, 1.0 - seen(0.5, bPx.x));
        look.color = mix(look.color, vec3(0.62, 0.59, 0.52), stripe);
      }
      look.color *= 0.8 + 0.25 * spots.x + 0.1 * fine;
      look.slope = vec2(0.12 * cos(vFace.x * 9.0) * seen(0.7, bPx.x), 0.0);
      look.roughness = 0.95;
    } else if (surface == SURFACE_LEAF) {
      vec3 leaves = bNoised(vSpot.xz * 11.0 + vSpot.y * 9.0);
      look.color *= 0.6 + 0.8 * leaves.x;
      look.slope = leaves.yz * 0.4 * seen(0.1, coarse);
    }
  }
  look.normal = normalize(look.normal - bAlong * look.slope.x - bUp * look.slope.y);
  return look;
}
`;

const FRAGMENT_HEAD = /* glsl */ `
uniform float uNightFactor;
#ifdef USE_SIGN_ATLAS
uniform sampler2D uSigns;
#endif
varying vec2 vFace;
varying vec3 vSpot;
flat varying ivec4 vInfo;
flat varying vec3 vOut;
${CONSTANTS}
${POWER_GLSL}${TOOLS_GLSL}${OPENINGS_GLSL}${FRAME_GLSL}${PATTERNS_GLSL}${OPENING_LOOK_GLSL}${WALL_GLSL}${SURFACES_GLSL}`;

export function createBuildingMaterial(uniforms: BuildingUniforms): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, side: THREE.DoubleSide });
  if (uniforms.uSigns) material.defines = { ...material.defines, USE_SIGN_ATLAS: '' };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, POWER_UNIFORMS);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_HEAD}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERTEX_MAIN}`);
    shader.fragmentShader = shader.fragmentShader
      // After the lights, because windows find out whether the sun reaches them.
      .replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>\n${FRAGMENT_HEAD}`)
      .replace(
        '#include <color_fragment>',
        'BuildingLook building = buildingLook(vColor.rgb, normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0));\ndiffuseColor.rgb = building.color;',
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = building.roughness;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = building.metalness;')
      .replace('#include <normal_fragment_maps>', 'normal = building.normal;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += building.glow;');
  };
  return material;
}
