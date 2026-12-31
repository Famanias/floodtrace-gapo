import * as THREE from 'three';
import { POWER_GLSL, POWER_UNIFORMS } from './power';
import type { Surfaces } from './surfaces/paint';
import { SURFACE_READ } from './surfaces/read';

/** Values of the `kind` part of the aRoad attribute. */
export const SURFACE = { major: 0, minor: 1, local: 2, sidewalk: 3, structure: 4 } as const;

export interface RoadMaterialOptions {
  /** Lane lines, arrows, zebra crossings and painted kerbs. Default true. */
  paint?: boolean;
  /** The painted close-up surfaces. They give roads their stains, cracks and stones. */
  surfaces?: Pick<Surfaces, 'color' | 'shape'>;
}

export interface RoadWeather {
  /** 0 dry, 1 soaked with standing puddles. */
  wet: number;
  /** 0 day, 1 street lamps fully on. */
  night: number;
}

const VERTEX_PARS = `
attribute vec4 aRoad;
attribute vec4 aJunction;
attribute float aLit;
varying vec4 vRoad;
varying vec4 vJunction;
varying float vLit;
varying vec3 vRoadWorld;`;

const VERTEX = `
vRoad = aRoad;
vJunction = aJunction;
vLit = aLit;
vRoadWorld = (modelMatrix * vec4(position, 1.0)).xyz;`;

/** From this half width on, a road has two lanes each way. */
export const FOUR_LANES_M = 6.2;

const HELPERS = `
const float FOUR_LANES = ${FOUR_LANES_M.toFixed(1)};
uniform float uWet;
uniform float uNight;
${POWER_GLSL}varying vec4 vRoad;
varying vec4 vJunction;
varying float vLit;
varying vec3 vRoadWorld;

struct RoadLook {
  vec3 color;
  float roughness;
  float height; // metres, for shapes such as cracks, joints and lids
  vec2 slope;   // world x and z slope of the fine grain
  float low;    // how readily water stands here
  float split;  // cracked or cut open here
};

// Read once per pixel, before any branch, because derivatives inside branches are undefined.
float rPixel;
float rPixelAcross;
float rPixelAlong;
float rThin;   // 1 where a pixel is finer than a crack, so its relief can be drawn without breaking into dots
float rEdge;   // metres to the edge of the carriageway
float rOpen;
float rInLane; // 0 inside junctions, where there are no lanes to wear

float roadHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
// Smooth noise 0..1 in x, with its slope in yz.
vec3 roadNoiseD(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  vec2 du = 6.0 * f * (1.0 - f);
  float a = roadHash(i);
  float b = roadHash(i + vec2(1.0, 0.0));
  float c = roadHash(i + vec2(0.0, 1.0));
  float d = roadHash(i + vec2(1.0));
  float k = a - b - c + d;
  return vec3(a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y,
              du * vec2(b - a + k * u.y, c - a + k * u.x));
}
float roadNoise(vec2 p) {
  return roadNoiseD(p).x;
}
// 1 while noise of this many cells per metre is wider than a pixel, 0 once it would only shimmer.
float roadDetail(float scale) {
  return 1.0 - smoothstep(0.35, 1.1, rPixel * scale);
}
// Noise around 0 that fades out with distance.
float roadGrain(vec2 p, float scale) {
  float detail = roadDetail(scale);
  return detail > 0.0 ? (roadNoise(p * scale) - 0.5) * detail : 0.0;
}
// Share of the pixel covered by a line of half width w at distance d.
float roadLine(float d, float w, float pixel) {
  float edge = max(pixel, 0.004);
  return clamp((w - abs(d)) / edge + 0.5, 0.0, 1.0) * min(1.0, 2.0 * w / edge);
}
// Share of the pixel inside a shape, from the signed distance to its outline.
float roadInside(float d, float pixel) {
  return clamp(0.5 - d / max(pixel, 0.004), 0.0, 1.0);
}
// Share of the pixel covered by repeating bars: the first 'bar' metres of every 'period'.
float roadBars(float x, float period, float bar, float pixel) {
  float w = max(pixel, 0.004) / period;
  float duty = bar / period;
  vec2 t = fract(x / period) + vec2(0.5, -0.5) * w;
  vec2 sum = floor(t) * duty + min(fract(t), duty);
  return clamp((sum.x - sum.y) / w, 0.0, 1.0);
}
float roadBox(vec2 q, vec2 size) {
  vec2 d = abs(q) - size;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}
// Distance to wandering, jagged lines: where a warped noise field crosses its middle value.
float roadCrack(vec2 p, float scale) {
  vec2 q = p * scale;
  q += 0.13 * vec2(roadNoise(p * 2.3), roadNoise(p * 2.3 + 17.0));
  q += 0.042 * vec2(roadNoise(p * 9.0), roadNoise(p * 9.0 + 31.0));
  vec3 n = roadNoiseD(q);
  return abs(n.x - 0.5) / (max(length(n.yz), 0.25) * scale);
}
// Stones in the surface: brightness in the return value, relief in slope.
float roadStones(inout RoadLook look, vec2 p, float relief) {
  if (rPixel > 0.06) return 0.0;
  // Two turned layers, so the noise's own square grid never lines up into rows.
  const mat2 TURN = mat2(0.8, 0.6, -0.6, 0.8);
  const mat2 BACK = mat2(0.8, -0.6, 0.6, 0.8);
  vec3 fine = roadNoiseD(TURN * p * 83.0);
  vec3 coarse = roadNoiseD(BACK * p * 37.0);
  float fineDetail = roadDetail(83.0);
  float coarseDetail = roadDetail(37.0);
  look.slope += relief * (BACK * fine.yz * 0.20 * fineDetail + TURN * coarse.yz * 0.13 * coarseDetail);
  float stone = smoothstep(0.42, 0.80, fine.x * 0.6 + coarse.x * 0.4);
  return (stone - 0.33) * 0.55 * fineDetail + (coarse.x - 0.5) * 0.40 * coarseDetail + roadGrain(p, 9.0) * 0.35;
}`;

const ASPHALT = `
void roadAsphalt(inout RoadLook look, vec2 p, float across, float along, float halfWidth, bool major) {
  float lane = halfWidth * 0.5;
  float side = across < 0.0 ? 0.0 : 1.0;
  float group = major ? 4.0 : 3.0; // chance must not depend on the width, which changes along a road
  vec3 base = major ? vec3(0.158, 0.150, 0.138) : vec3(0.172, 0.163, 0.148);

  // Broad tone: sun and weather over tens of metres, and stretches resurfaced one lane at a time.
  float tone = 1.0 + 0.20 * roadGrain(p, 0.045) + 0.22 * roadGrain(p, 0.21) + 0.13 * roadGrain(p, 1.1);
  float stretch = along / 67.0 + side * 0.43;
  float resurfaced = roadHash(vec2(floor(stretch), side + group * 7.0)) - 0.5;
  tone *= 1.0 + 0.20 * resurfaced * rInLane;
  tone *= 1.0 + 0.24 * (roadNoise(vec2(across * 1.6, along * 0.07)) - 0.5) * rInLane;

  // Wheels polish two tracks per lane, and engines drip between them.
  float off = abs(abs(across) - lane);
  if (halfWidth > FOUR_LANES) off = abs(off - halfWidth * 0.25);
  float track = exp(-pow((off - 0.80) / 0.30, 2.0)) * rInLane;
  float drip = exp(-pow(off / 0.34, 2.0)) * rInLane * (0.35 + 0.9 * roadNoise(vec2(across * 2.0, along * 0.21)));
  tone *= (1.0 - 0.12 * track) * (1.0 - 0.17 * drip);
  if (rPixel < 0.25) {
    float spots = smoothstep(0.62, 0.92, roadNoise(p * 2.9) * 0.7 + roadNoise(p * 7.1) * 0.3) * exp(-pow(off / 0.6, 2.0)) * roadDetail(3.7);
    tone *= 1.0 - 0.30 * spots;
  }
  look.roughness = 0.90 - 0.07 * track - 0.06 * drip;
  look.low = 0.10 * track;

  // Saw-cut repairs: ragged boxes of newer or older asphalt with a tar edge, and trenches across the road.
  float cellAlong = floor(along / 12.0);
  vec2 cell = vec2(cellAlong + group * 53.0, side);
  float seed = roadHash(cell + 0.37);
  float trenchSeed = roadHash(vec2(floor(along / 71.0), 5.0 + group));
  float shape = 1e3;
  if (seed > 0.72) {
    vec2 size = vec2(0.45 + 0.75 * roadHash(cell + 4.1), 0.6 + 2.3 * pow(roadHash(cell + 8.3), 2.0));
    vec2 middle = vec2((side * 2.0 - 1.0) * (lane + 0.9 * (roadHash(cell + 1.7) - 0.5)), (cellAlong + 0.36 + 0.28 * roadHash(cell + 2.9)) * 12.0);
    shape = roadBox(vec2(across, along) - middle, size);
  }
  if (trenchSeed > 0.62) {
    float cut = along - (floor(along / 71.0) + 0.2 + 0.6 * fract(trenchSeed * 37.0)) * 71.0;
    shape = min(shape, abs(cut + 0.12 * across) - 0.38);
    seed = trenchSeed;
  }
  float age = fract(seed * 91.7);
  shape += 0.16 * (roadNoise(p * 1.9) - 0.5) + 0.06 * (roadNoise(p * 8.0) - 0.5);
  float repair = roadInside(shape, rPixel) * rInLane;
  float seal = roadLine(shape - 0.01, 0.028, rPixel) * rInLane * step(0.35, age);
  tone *= mix(1.0, (age < 0.6 ? 0.66 + 0.18 * age : 1.20) * (0.95 + 0.14 * roadNoise(p * 2.7)), repair);
  look.height += 0.004 * repair * rThin;

  look.color = base * tone * (1.0 + 0.72 * roadStones(look, p, mix(1.0, 0.7, repair)));
  // Bleached stones are warmer and paler than the tar between them.
  look.color *= mix(vec3(1.0), vec3(1.03, 1.0, 0.95), clamp(tone - 0.7, 0.0, 1.0));

  // Cracks: thin and open, or sealed with a wobbling band of tar. Thinner than a pixel they are only a faint tone.
  float tar = seal * 0.75;
  float crack = 0.0;
  if (rPixel < 0.6) {
    float worn = smoothstep(0.50, 0.66, roadNoise(p * 0.13 + 9.0));
    float sealed = step(0.52, roadNoise(p * 0.06 + 3.0));
    float d = roadCrack(p, 0.33);
    crack = roadLine(d, 0.0035 + 0.005 * roadNoise(p * 1.3), rPixel) * worn * (1.0 - sealed);
    tar = max(tar, roadLine(d, 0.022 + 0.016 * roadNoise(p * 4.0), rPixel) * worn * sealed * 0.85);
    // Net-like cracking where the base has failed.
    float failed = smoothstep(0.70, 0.78, roadNoise(p * 0.27 + 41.0)) * (0.4 + track);
    if (failed > 0.0 && rPixel < 0.12) crack = max(crack, roadLine(roadCrack(p + 5.0, 2.1), 0.004, rPixel) * failed);
    // A crack straight across every so often, and the seam the paver leaves along the road.
    float athwart = along - (floor(along / 19.0) + 0.5) * 19.0 + 0.7 * (roadNoise(vec2(across * 0.7, along * 0.02)) - 0.5) + 0.12 * roadNoise(p * 6.0);
    float athwartSeed = roadHash(vec2(floor(along / 19.0), group));
    tar = max(tar, roadLine(athwart, 0.024, rPixel) * step(0.45, athwartSeed) * rInLane * 0.8);
    float seam = abs(across) - halfWidth + 1.15 + 0.05 * roadNoise(vec2(along * 0.8, side)) + 0.35 * roadNoise(vec2(along * 0.09, side + 3.0));
    crack = max(crack, 0.7 * roadLine(seam, 0.005, rPixelAcross) * smoothstep(0.45, 0.65, roadNoise(vec2(along * 0.11, side + 7.0))) * rInLane);
  }
  crack *= 1.0 - repair;
  look.color = mix(look.color, vec3(0.045, 0.044, 0.043), tar);
  look.color *= 1.0 - 0.78 * crack;
  look.roughness = mix(look.roughness, 0.62, tar);
  look.height -= 0.012 * rThin * crack;

  look.split = max(crack, 0.6 * tar);

  // Manhole lids, each with a cast frame set in a collar of patching.
  float lidCell = floor(along / 47.0);
  float lidSeed = roadHash(vec2(lidCell, 21.0 + group));
  if (lidSeed > 0.42 && rPixel < 0.5) {
    vec2 q = vec2(across - (lidSeed > 0.7 ? lane : -lane) * (0.82 + 0.3 * fract(lidSeed * 17.0)), along - (lidCell + 0.3 + 0.4 * fract(lidSeed * 53.0)) * 47.0);
    float d = length(q);
    float collar = roadInside(roadBox(q, vec2(0.46)) + 0.05 * roadNoise(p * 7.0), rPixel) * rInLane;
    float lid = roadInside(d - 0.34, rPixel) * rInLane;
    look.color = mix(look.color, vec3(0.215, 0.205, 0.185) * (0.9 + 0.2 * roadNoise(p * 9.0)), collar * 0.75);
    float gap = roadLine(d - 0.295, 0.009, rPixel);
    vec2 grid = abs(fract(q / 0.075) - 0.5);
    float studs = roadInside(max(grid.x, grid.y) * 0.075 - 0.022, rPixel) * roadInside(d - 0.26, rPixel);
    vec3 iron = mix(vec3(0.085, 0.072, 0.060), vec3(0.135, 0.120, 0.105), studs * roadDetail(12.0) + 0.3 * roadNoise(q * 5.0));
    look.color = mix(look.color, iron * (1.0 - 0.8 * gap), lid);
    look.roughness = mix(look.roughness, 0.55, lid);
    look.height = mix(look.height, 0.004 * studs - 0.014 * gap, lid);
  }
}

// Dust washed to the edge, darker where it stays damp, and iron drain grates.
void roadGutter(inout RoadLook look, vec2 p, float across, float along) {
  float wander = 0.42 * (roadNoise(p * 0.8) - 0.4) + 0.14 * (roadNoise(p * 5.0) - 0.5);
  float dust = (1.0 - smoothstep(0.0, 0.60, rEdge + wander)) * rOpen;
  vec3 dirt = vec3(0.190, 0.165, 0.130) * (0.85 + 0.35 * roadNoise(p * 3.1));
  look.color = mix(look.color, dirt, 0.80 * dust);
  look.color *= 1.0 - 0.30 * roadLine(rEdge, 0.07, rPixelAcross) * rOpen;
  look.slope *= 1.0 - 0.5 * dust;
  look.low += 0.26 * (1.0 - smoothstep(0.15, 0.75, rEdge)) * rOpen;

  float cell = floor(along / 33.0);
  float seed = roadHash(vec2(cell, across < 0.0 ? 61.0 : 67.0));
  if (seed > 0.35 && rEdge < 0.7 && rPixel < 0.4) {
    vec2 q = vec2(rEdge - 0.25, along - (cell + 0.2 + 0.6 * fract(seed * 29.0)) * 33.0);
    float frame = roadInside(roadBox(q, vec2(0.21, 0.46)), rPixel) * smoothstep(0.6, 0.9, rOpen);
    float slots = roadBars(q.y, 0.10, 0.055, rPixelAlong) * roadInside(roadBox(q, vec2(0.16, 0.41)), rPixel);
    look.color = mix(look.color, mix(vec3(0.110, 0.095, 0.080), vec3(0.012), slots), frame);
    look.height = mix(look.height, -0.02 * slots, frame);
    look.roughness = mix(look.roughness, 0.6, frame);
    look.low = mix(look.low, -1.0, frame);
  }
}`;

const CONCRETE = `
// Neighbourhood streets are poured concrete, one slab per lane, many cracked and some replaced.
void roadConcrete(inout RoadLook look, vec2 p, float across, float along, float halfWidth) {
  // An alley is one slab wide and has no joint down its middle.
  float lanes = step(1.7, halfWidth);
  float side = across < 0.0 ? 0.0 : lanes;
  vec2 cell = vec2(floor(along / 4.5), side + 6.0);
  vec2 q = vec2(abs(across), along - (cell.x + 0.5) * 4.5);
  float seed = roadHash(cell + 0.7);
  float seed2 = roadHash(cell + 13.9);
  float slabDetail = 1.0 - smoothstep(1.2, 3.0, rPixel);
  float tone = 1.0 + 0.30 * (seed - 0.5) * slabDetail * rInLane;
  tone *= 1.0 + 0.18 * roadGrain(p, 0.09) + 0.24 * roadGrain(p, 0.55) + 0.14 * roadGrain(p, 2.9);
  look.color = mix(vec3(0.480, 0.432, 0.348), vec3(0.440, 0.414, 0.364), seed2);
  look.roughness = 0.90;

  // Broom marks across the slab.
  if (rPixel < 0.04) tone *= 1.0 + 0.10 * (roadNoise(vec2(across * 3.0, along * 60.0)) - 0.5) * roadDetail(60.0);
  // Tyres darken two tracks, with rubber smeared unevenly along them.
  float track = exp(-pow((abs(across) - min(0.95, 0.55 * halfWidth)) / 0.30, 2.0)) * rInLane;
  tone *= 1.0 - (0.10 + 0.17 * roadNoise(vec2(across * 2.2, along * 0.30))) * track;
  tone *= 1.0 - 0.22 * smoothstep(0.66, 0.90, roadNoise(p * 0.8 + 23.0)) * roadDetail(0.8);
  look.color *= tone * (1.0 + 0.34 * roadStones(look, p, 0.45));
  look.low = 0.05 * track;

  float ragged = 0.05 * (roadNoise(p * 7.0) - 0.5);
  float joint = max(roadLine(abs(q.y) - 2.25, 0.014, rPixelAlong), roadLine(across, 0.012, rPixelAcross) * lanes) * rInLane;
  if (rPixel < 0.5) {
    // Some slabs were cut out and filled with asphalt.
    float fill = step(0.93, seed2) * roadInside(roadBox(q - vec2(halfWidth * 0.5, 0.6), vec2(0.8, 1.0)) + 4.0 * ragged, rPixel) * rInLane;
    look.color = mix(look.color, vec3(0.135, 0.130, 0.122) * (0.9 + 0.3 * roadNoise(p * 4.0)), fill);
    // Broken corners show darker, rougher stone.
    vec2 corner = vec2(q.x, 2.25 - abs(q.y));
    float cut = (corner.x + corner.y * (0.7 + seed)) * 0.75 - (0.25 + 0.65 * seed2) + 2.0 * ragged;
    float broken = step(0.76, fract(seed * 7.3 + step(0.0, q.y) * 0.37)) * rInLane;
    look.color *= 1.0 - 0.26 * broken * roadInside(cut, rPixel);
    look.height -= 0.012 * broken * roadInside(cut, rPixel) * rThin;
    float crack = roadLine(cut, 0.008, rPixel) * broken;
    // One wandering crack through every third slab.
    float wander = q.y * mix(0.25, 1.0, seed) + q.x * mix(1.0, 0.2, seed) - 1.0 + 0.7 * (roadNoise(p * 0.9) - 0.5) + 3.0 * ragged;
    crack = max(crack, roadLine(wander, 0.006, rPixel) * step(0.62, fract(seed * 23.0)) * rInLane);
    look.color *= 1.0 - 0.72 * crack * (1.0 - fill);
    look.height -= 0.012 * crack * rThin;
  }
  look.color = mix(look.color, vec3(0.110, 0.098, 0.080), 0.80 * joint);
  look.height -= 0.010 * joint * rThin;

  // A shallow gutter, silt, and grass creeping in along the open edge and the joints.
  float wander = 0.36 * (roadNoise(p * 0.7) - 0.45) + 0.16 * (roadNoise(p * 4.3) - 0.5);
  float gutter = (1.0 - smoothstep(0.22, 0.36, rEdge)) * rOpen;
  float silt = (1.0 - smoothstep(0.0, 0.42, rEdge + wander)) * rOpen;
  look.color *= 1.0 - 0.16 * gutter;
  look.color = mix(look.color, vec3(0.225, 0.190, 0.140), 0.72 * silt);
  float growth = smoothstep(0.50, 0.72, roadNoise(p * 0.33 + 77.0));
  float tufts = 0.5 + 0.5 * smoothstep(0.35, 0.65, mix(0.5, roadNoise(p * 17.0), roadDetail(17.0)));
  float moss = growth * tufts * max((1.0 - smoothstep(0.02, 0.32, rEdge + 0.8 * wander)) * rOpen, 0.5 * joint);
  look.color = mix(look.color, vec3(0.085, 0.115, 0.038), 0.85 * moss);
  look.low += 0.24 * gutter;
}

// Pavements: a pale kerb stone, then scored concrete or worn clay pavers.
void roadSidewalk(inout RoadLook look, vec2 p, float across, float along, float halfWidth) {
  float inward = abs(across) - halfWidth;
  float stretch = floor(along / 74.0 + (across < 0.0 ? 0.5 : 0.0));
  float seed = roadHash(vec2(stretch, 34.0));
  float kerb = roadInside(inward - 0.18, rPixelAcross);
  look.roughness = 0.90;

  vec3 slab = vec3(0.400, 0.385, 0.350) * (1.0 + 0.16 * (roadHash(vec2(floor(along / 1.5), stretch)) - 0.5) * roadDetail(0.8));
  float joint = max(1.0 - roadBars(along + 0.01, 1.5, 1.48, rPixelAlong), roadLine(inward - 0.84, 0.008, rPixelAcross));
  if (seed > 0.45) {
    // Brick-bond pavers, 0.4 m by 0.2 m, in dusty red or grey.
    float row = floor((inward - 0.18) / 0.2);
    float shift = along + 0.2 * mod(row, 2.0);
    float brick = roadHash(vec2(floor(shift / 0.4), row));
    vec3 clay = seed > 0.72 ? vec3(0.330, 0.205, 0.155) : vec3(0.330, 0.320, 0.300);
    slab = clay * (1.0 + 0.34 * (brick - 0.5) * roadDetail(3.5));
    joint = max(roadBars(shift + 0.006, 0.4, 0.012, rPixelAlong), roadBars(inward - 0.174, 0.2, 0.012, rPixelAcross));
  }
  float crack = rPixel < 0.4 ? roadLine(roadCrack(p + 11.0, 0.5), 0.006, rPixel) * smoothstep(0.52, 0.66, roadNoise(p * 0.21 + 5.0)) : 0.0;
  slab *= (1.0 - 0.50 * joint) * (1.0 - 0.65 * crack);
  look.height -= (0.006 * joint + 0.008 * crack) * (1.0 - kerb) * rThin;

  // Kerb stones, one metre long, scuffed dark along the bottom by tyres and gutter water.
  vec3 stone = vec3(0.520, 0.505, 0.465) * (0.93 + 0.14 * roadHash(vec2(floor(along), 3.0)) * roadDetail(1.0));
#ifdef ROAD_PAINT
  // No-parking kerbs: yellow and black at crossings, white and black at small junctions.
  float zone = step(0.0, vJunction.x) * step(vJunction.x, vJunction.y > 0.5 ? 12.0 : 6.0);
  float worn = smoothstep(0.26, 0.46, roadNoise(p * 5.0) * 0.6 + 0.4 * roadNoise(p * 23.0));
  vec3 bright = vJunction.y > 0.5 ? vec3(0.690, 0.430, 0.045) : vec3(0.660, 0.650, 0.610);
  vec3 bands = mix(vec3(0.040), bright, roadBars(along, 1.4, 0.7, rPixelAlong));
  stone = mix(stone, bands, zone * (0.45 + 0.45 * worn));
#endif
  stone *= 1.0 - 0.45 * roadBars(along + 0.006, 1.0, 0.012, rPixelAlong);
  float seam = roadLine(inward - 0.18, 0.009, rPixelAcross);
  look.height += (0.010 * kerb - 0.008 * seam) * rThin;
  look.color = mix(slab, stone, kerb) * (1.0 - 0.55 * seam);

  // Dirt gathers against walls and in patches; gum and drips spot the rest.
  float grime = smoothstep(0.42, 0.85, roadNoise(p * 0.6) * 0.6 + roadNoise(p * 2.7) * 0.4);
  float back = smoothstep(1.0, 1.5, inward + 0.35 * (roadNoise(p * 1.3) - 0.5));
  look.color = mix(look.color, vec3(0.185, 0.160, 0.125), 0.42 * max(grime * (1.0 - 0.6 * kerb), back));
  float weeds = back * smoothstep(0.58, 0.75, roadNoise(p * 0.45 + 51.0));
  look.color = mix(look.color, vec3(0.090, 0.120, 0.042), 0.55 * weeds);
  look.color *= (1.0 + 0.20 * roadGrain(p, 7.0)) * (1.0 + 0.30 * roadStones(look, p, 0.35));
  look.low = 0.04 - 0.5 * kerb;
}

// Bridges and retaining walls: board-marked concrete, streaked by rain from the top down.
void roadStructure(inout RoadLook look, vec3 world, float along, float upright) {
  float run = world.x + world.z;
  float streak = roadNoise(vec2(run * 2.3, world.y * 0.22)) * 0.6 + roadNoise(vec2(run * 7.0, world.y * 0.5)) * 0.4 * roadDetail(7.0) + 0.2 * (1.0 - roadDetail(7.0));
  float blotch = roadNoise(vec2(run, world.y) * 0.55);
  look.color = vec3(0.430, 0.402, 0.345) * (0.88 + 0.24 * blotch) * (1.0 + 0.30 * roadStones(look, world.xz, 0.0));
  look.color *= mix(1.0, 0.70 + 0.40 * smoothstep(0.18, 0.62, streak), 0.8 * upright);
  look.roughness = 0.92;
  // Pilaster-like panels between vertical joints, and faint lines left by the formwork.
  float panel = 1.0 - roadBars(along + 0.02, 2.4, 2.36, rPixelAlong);
  float inset = roadBars(along - 0.22, 2.4, 1.96, rPixelAlong);
  float board = roadBars(world.y, 0.3, 0.012, max(rPixel, 0.004));
  look.color *= 1.0 - 0.5 * panel;
  look.color *= 1.0 - (0.13 * inset + 0.16 * board) * upright;
  look.height -= ((0.012 * inset + 0.004 * board) * upright + 0.012 * panel) * rThin;
  float moss = smoothstep(0.56, 0.80, roadNoise(vec2(run * 0.4, world.y * 0.7) + 19.0)) * (0.5 + 0.5 * upright);
  look.color = mix(look.color, vec3(0.105, 0.115, 0.070), 0.38 * moss);
}`;

const PAINT = `
#ifdef ROAD_PAINT
// One arrow, 4 m long, pointing along +y from its tail at y = 0; +x is the driver's right.
float roadArrow(vec2 q, bool turns, float pixel) {
  float shaft = roadBox(q - vec2(0.0, 1.3), vec2(0.075, 1.3));
  float head = max(2.45 - q.y, (abs(q.x) * 1.45 + (q.y - 4.0) * 0.44) * 0.66);
  float d = min(shaft, head);
  if (turns) {
    vec2 t = q - vec2(0.0, 1.05);
    float arm = roadBox(t - vec2(0.30, 0.34 * clamp(t.x / 0.6, 0.0, 1.0)), vec2(0.34, 0.12));
    float tip = max(0.55 - t.x, (abs(t.y - 0.34) * 1.05 + (t.x - 1.15) * 0.62) * 0.8);
    d = min(d, min(arm, tip));
  }
  return roadInside(d, pixel);
}

void roadPaint(inout RoadLook look, vec2 p, float across, float along, float halfWidth, bool major) {
  float stop = vJunction.x;
  if (stop <= 0.0) return;
  bool crossing = vJunction.y > 0.5;
  float ahead = vJunction.z < 0.0 ? -1.0 : 1.0;
  float lines = smoothstep(-0.5, 0.5, (stop - (crossing ? 5.4 : 1.0)) / max(rPixelAlong, 0.02));
  float edges = lines * smoothstep(0.55, 0.95, rOpen);

  float white = 0.0;
  float yellow = 0.0;
  if (major) {
    yellow = max(roadLine(across - 0.15, 0.06, rPixelAcross), roadLine(across + 0.15, 0.06, rPixelAcross)) * lines;
    white = roadLine(rEdge - 0.45, 0.065, rPixelAcross) * edges;
    // Room for four lanes.
    white = max(white, roadLine(abs(across) - halfWidth * 0.5, 0.06, rPixelAcross) * roadBars(along, 7.5, 3.0, rPixelAlong) * lines * step(FOUR_LANES, halfWidth));
  } else {
    // Two lines of traffic do not fit where a street is this narrow, so nobody paints a line there.
    white = roadLine(across, 0.065, rPixelAcross) * roadBars(along, 7.5, 3.0, rPixelAlong) * lines * smoothstep(2.35, 2.55, halfWidth);
  }
  float traffic = 0.0; // tyres wear marks that lie across their path much faster
  if (crossing && stop < 16.0) {
    float zebra = roadBars(across + 0.25, 1.0, 0.5, rPixelAcross) * roadLine(stop - 2.6, 1.4, rPixelAlong) * smoothstep(0.15, 0.25, rEdge);
    float approach = smoothstep(-0.5, 0.5, (-across * ahead - 0.24) / max(rPixelAcross, 0.01));
    float bar = roadLine(stop - 5.0, 0.2, rPixelAlong) * approach * smoothstep(0.35, 0.45, rEdge);
    traffic = max(zebra, bar);
    white = max(white, traffic);
    if (major) {
      // The junction's mouth is one fixed spot, so its whole arrow agrees on the same shape.
      bool turns = roadHash(vec2(floor((along + ahead * stop) / 7.0 + 0.37), 4.75)) > 0.45;
      vec2 q = vec2(-across * ahead - halfWidth * (halfWidth > FOUR_LANES ? 0.25 : 0.49), 13.0 - stop);
      float arrow = q.y > -0.5 && q.y < 4.5 ? roadArrow(q, turns, rPixel) : 0.0;
      white = max(white, arrow);
      traffic = max(traffic, arrow);
    }
  }
  float cover = max(white, yellow);
  if (cover <= 0.0) return;
  float track = exp(-pow((abs(abs(across) - halfWidth * 0.5) - 0.80) / 0.34, 2.0));
  float chips = mix(0.55, roadNoise(p * 19.0) * 0.55 + roadNoise(p * 47.0) * 0.45, roadDetail(19.0));
  float faded = roadNoise(p * 0.9) * 0.55 + 0.45 * roadNoise(p * 3.3);
  float wear = 1.0 - smoothstep(0.42, 0.78, faded * 0.62 + chips * 0.42 + 0.17 * track * traffic - 0.06);
  cover *= 0.30 + 0.62 * wear;
  // Cracks and tar stay visible through old paint.
  cover *= 1.0 - 0.75 * look.split;
  vec3 paint = yellow > white ? vec3(0.720, 0.420, 0.040) : vec3(0.690, 0.680, 0.640);
  look.color = mix(look.color, paint * (0.92 + 0.12 * faded), cover);
  look.roughness = mix(look.roughness, 0.62, cover);
  look.height += 0.002 * cover;
  look.slope *= 1.0 - 0.45 * cover;
}
#endif`;

const LAMPS = `
// Light from one street lamp: x is what falls on the road, y is its glint in a wet surface.
vec2 roadLamp(float k, vec4 road, vec3 toLeft, vec3 forward, vec3 up, vec3 eye, float gloss) {
  if (k < 0.0) return vec2(0.0);
  float side = mod(k, 2.0) < 0.5 ? 1.0 : -1.0;
  vec3 local = vec3(side * (road.z - 1.0) - road.x, 18.0 + 36.0 * k - road.y, 7.5);
  float r2 = dot(local.xy, local.xy) / 56.25;
  float pool = 1.0 / ((1.0 + 0.85 * r2) * (1.0 + 0.85 * r2));
  vec3 halfway = normalize(normalize(toLeft * local.x + forward * local.y + up * local.z) + eye);
  float a = max(gloss * gloss, 0.07);
  float c = clamp(dot(halfway, up), 0.0, 1.0);
  float lobe = a / (c * c * (a * a - 1.0) + 1.0);
  float fresnel = 0.03 + 0.97 * pow(1.0 - clamp(dot(halfway, eye), 0.0, 1.0), 5.0);
  // Glints reach far along the road; fade them before the lamp drops out of the sum.
  return vec2(pool, lobe * lobe * fresnel * (1.0 - smoothstep(40.0, 70.0, abs(local.y))));
}`;

/** Stains, cracks, patches and stones from the painted surfaces. They stay visible from much farther than the fine lines above. */
const WEATHERED = `
#ifdef ROAD_SURFACES
${SURFACE_READ}
void roadWeathered(inout RoadLook look, float kind, vec2 p, vec2 gx, vec2 gy, vec4 road, vec2 rx, vec2 ry) {
  // Paving far away is finer than a pixel.
  float seen = 1.0 - smoothstep(0.8, 2.5, rPixel);
  if (seen <= 0.0) return;
  float broken = roadNoise(p * 0.11) * 6.0 + roadNoise(p * 0.031 + 40.0) * 5.0;
  Surface stains = readScattered(LAYER_YARD, p / 13.0, gx / 13.0, gy / 13.0, broken * 0.5);
  float stain = dot(surfaceAccent(stains.color, LAYER_YARD), vec3(0.3, 0.5, 0.2));
  if (kind < 1.5) {
    Surface near = readScattered(LAYER_ASPHALT, p / 4.0, gx / 4.0, gy / 4.0, broken);
    // The same surface again, three times as large, for long cracks and big patches.
    const mat2 turned = mat2(0.7986, 0.6018, -0.6018, 0.7986);
    Surface wide = readScattered(LAYER_ASPHALT, turned * p / 13.0, turned * gx / 13.0, turned * gy / 13.0, broken + 3.0);
    float large = smoothstep(0.004, 0.03, rPixel);
    // Traffic wears a street evenly, so its spots are fainter than those on a yard, but cracks stay dark.
    vec3 accent = pow(surfaceAccent(near.color, LAYER_ASPHALT), vec3(0.75)) * pow(surfaceAccent(wide.color, LAYER_ASPHALT), vec3(0.25 + 0.2 * large));
    look.color *= mix(vec3(1.0), accent * mix(1.0, stain, 0.22), 0.85 * seen);
    look.slope -= near.tilt * 0.8;
  } else if (kind < 2.5) {
    // One slab of the picture on each slab of the road, mirrored and swapped so that no two neighbours match.
    vec2 slab = vec2(road.x / 3.0, road.y / 4.5);
    vec2 id = floor(slab);
    vec2 inside = slab - id;
    vec2 flip = step(vec2(0.5), vec2(surfaceHash(id + 2.3), surfaceHash(id + 9.1)));
    vec2 pick = step(vec2(0.5), vec2(surfaceHash(id + 4.7), surfaceHash(id + 6.9)));
    vec2 uv = (pick + mix(inside, 1.0 - inside, flip)) * 0.5;
    Surface poured = readSurface(LAYER_CONCRETE, uv, rx / vec2(6.0, 9.0), ry / vec2(6.0, 9.0));
    vec3 accent = surfaceAccent(poured.color, LAYER_CONCRETE);
    if (rInLane < 1.0) {
      Surface loose = readScattered(LAYER_CONCRETE, p / 6.0, gx / 6.0, gy / 6.0, broken);
      accent = mix(surfaceAccent(loose.color, LAYER_CONCRETE), accent, rInLane);
    }
    look.color *= mix(vec3(1.0), accent * mix(1.0, stain, 0.6), 0.9 * seen) * mix(1.0, 0.9, seen);
    look.height += (poured.height - 0.5) * 0.03 * rThin * rInLane;
  } else if (kind < 3.5) {
    Surface grit = readScattered(LAYER_ASPHALT, p / 4.0, gx / 4.0, gy / 4.0, broken);
    float speck = dot(surfaceAccent(grit.color, LAYER_ASPHALT), vec3(0.33));
    look.color *= mix(1.0, mix(1.0, stain, 0.7) * mix(1.0, speck, 0.4), 0.9 * seen);
    look.slope -= grit.tilt * 0.4;
  }
}
#endif`;

const PARS = `${HELPERS}${ASPHALT}${CONCRETE}${PAINT}${LAMPS}${WEATHERED}`;

const COLOR = `
float roadKind = floor(vRoad.w + 0.5);
// View space keeps full precision kilometres from the scene's origin.
vec3 roadDx = dFdx(vViewPosition);
vec3 roadDy = dFdy(vViewPosition);
vec3 roadCross = cross(roadDx, roadDy);
vec3 roadFlat = roadCross / max(length(roadCross), 1e-12);
vec3 roadUp = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
float roadLevel = abs(dot(roadFlat, roadUp));
// Slide the noise with height on upright faces, or it would smear into vertical bars there.
vec2 roadXZ = vRoadWorld.xz + vRoadWorld.y * vec2(0.83, 1.21) * (1.0 - smoothstep(0.3, 0.8, roadLevel));
// Mostly the long side of the pixel, or the road turns to mush at eye level.
float roadLong = max(length(roadDx), length(roadDy));
float roadShort = min(length(roadDx), length(roadDy));
rPixel = max(roadLong * pow(max(roadShort, 1e-6) / max(roadLong, 1e-6), 0.3), 1e-4);
rThin = 1.0 - smoothstep(0.0025, 0.007, roadLong);
vec2 roadAcrossD = vec2(dFdx(vRoad.x), dFdy(vRoad.x));
rPixelAcross = abs(roadAcrossD.x) + abs(roadAcrossD.y);
rPixelAlong = fwidth(vRoad.y);
rEdge = vRoad.z - abs(vRoad.x);
rOpen = smoothstep(0.0, 1.0, vJunction.w);
rInLane = smoothstep(-0.5, 2.0, vJunction.x);

RoadLook look = RoadLook(vec3(0.0), 0.9, 0.0, vec2(0.0), 0.0, 0.0);
#ifdef ROAD_SURFACES
  vec2 roadGx = dFdx(roadXZ);
  vec2 roadGy = dFdy(roadXZ);
  vec2 roadRx = dFdx(vRoad.xy);
  vec2 roadRy = dFdy(vRoad.xy);
  #define ROAD_WEAR roadWeathered(look, roadKind, roadXZ, roadGx, roadGy, vRoad, roadRx, roadRy);
#else
  #define ROAD_WEAR
#endif
if (roadKind < 1.5) {
  roadAsphalt(look, roadXZ, vRoad.x, vRoad.y, vRoad.z, roadKind < 0.5);
  ROAD_WEAR
  roadGutter(look, roadXZ, vRoad.x, vRoad.y);
#ifdef ROAD_PAINT
  roadPaint(look, roadXZ, vRoad.x, vRoad.y, vRoad.z, roadKind < 0.5);
#endif
} else if (roadKind < 2.5) {
  roadConcrete(look, roadXZ, vRoad.x, vRoad.y, vRoad.z);
  ROAD_WEAR
} else if (roadKind < 3.5) {
  roadSidewalk(look, roadXZ, vRoad.x, vRoad.y, vRoad.z);
  ROAD_WEAR
} else {
  roadStructure(look, vRoadWorld, vRoad.y, 1.0 - smoothstep(0.3, 0.8, roadLevel));
}

// Rain darkens the surface, then fills the low spots with standing water.
float roadPuddle = 0.0;
if (uWet > 0.0) {
  float hollow = roadNoise(roadXZ * 0.23 + 63.0) * 0.60 + roadNoise(roadXZ * 0.71) * 0.28 + roadNoise(roadXZ * 2.3) * 0.12;
  float level = mix(1.0, roadKind < 2.5 ? 0.60 : 0.68, uWet);
  // Far away the many small shorelines blend into one even sheen.
  float distant = smoothstep(0.06, 0.45, rPixel);
  float shore = 0.05 + 0.40 * distant;
  roadPuddle = smoothstep(level - 0.4 * shore, level + shore, hollow + look.low + 0.05 * look.split);
  roadPuddle *= smoothstep(0.90, 0.97, roadLevel) * (roadKind < 3.5 ? 1.0 : 0.0);
  look.color *= mix(1.0, roadKind < 1.5 ? 0.56 : 0.64, uWet);
  look.color = mix(look.color, look.color * 0.58 + vec3(0.014, 0.012, 0.009), roadPuddle * (1.0 - 0.6 * distant));
  look.roughness = mix(look.roughness, look.roughness * 0.46, uWet);
  look.roughness = mix(look.roughness, mix(0.05, 0.30, distant), roadPuddle);
}
diffuseColor.rgb = look.color;`;

const ROUGHNESS = `
roughnessFactor = look.roughness * roughness / 0.9;`;

const NORMAL = `
// Relief: the grain's slope is known exactly; larger shapes come from how the height changes between pixels.
float roadBump = 1.0 - smoothstep(0.012, 0.07, rPixel);
if (roadBump > 0.0) {
  vec3 grainSlope = mat3(viewMatrix) * vec3(look.slope.x, 0.0, look.slope.y) * roadLevel;
  float area = dot(roadCross, roadFlat);
  vec3 shapeSlope = (dFdx(look.height) * cross(roadDy, roadFlat) + dFdy(look.height) * cross(roadFlat, roadDx)) / max(area, 1e-9);
  // vViewPosition points from the surface to the eye, so its derivatives run backwards.
  vec3 slope = grainSlope - clamp(shapeSlope, -0.9, 0.9);
  slope -= normal * dot(slope, normal);
  normal = normalize(normal - slope * roadBump * (1.0 - roadPuddle) * (1.0 - 0.4 * uWet));
}`;

const EMISSIVE = `
if (uNight * vLit > 0.0) {
  float power = uNight * uNight * (3.0 - 2.0 * uNight) * vLit * powered(vRoadWorld.xz);
  vec3 up = roadUp;
  vec3 toLeft = -(roadAcrossD.x * cross(roadDy, roadFlat) + roadAcrossD.y * cross(roadFlat, roadDx));
  // Vertical kerb faces have no sideways direction of their own; they get light but no glint.
  float glint = dot(toLeft, toLeft) > 0.0 && roadLevel > 0.5 && roadKind < 3.5 ? uWet : 0.0;
  toLeft = glint > 0.0 ? normalize(toLeft) : vec3(1.0, 0.0, 0.0);
  vec3 forward = cross(toLeft, up);
  vec3 eye = normalize(vViewPosition);
  vec4 spot = roadKind < 3.5 ? vRoad : vec4(0.0, vRoad.y, 4.0, 0.0);
  float k = floor((vRoad.y - 18.0) / 36.0);
  vec2 lamps = vec2(0.0);
  for (float i = -1.0; i < 2.5; i++) lamps += roadLamp(k + i, spot, toLeft, forward, up, eye, look.roughness);
  vec3 warm = vec3(1.0, 0.66, 0.33);
  // Several roads' lamps meet in a junction: settle on their average so no road's pools end in a hard line.
  float middle = roadKind < 3.5 ? 1.0 - smoothstep(-1.0, 2.5, vJunction.x) : 0.0;
  float pool = mix(lamps.x, 0.24, middle);
  // Soft shoulder: a glint may be bright but never a flat white disc.
  float shine = 0.09 * glint * lamps.y * (1.0 - middle);
  totalEmissiveRadiance += power * warm * (look.color * pool * 1.1 + 0.55 * shine / (shine + 0.55));
}`;

/** The three.js shader lines this material builds on. Exported so a test can notice when three.js renames one. */
export const REPLACED_CHUNKS = {
  vertex: ['#include <common>', '#include <begin_vertex>'],
  fragment: [
    '#include <common>',
    '#include <color_fragment>',
    '#include <roughnessmap_fragment>',
    '#include <normal_fragment_maps>',
    '#include <emissivemap_fragment>',
  ],
} as const;

type WeatherUniforms = { uWet: { value: number }; uNight: { value: number } };

/** One material for carriageways, kerbs and bridges. Everything on it is computed; there are no image files. */
export function createRoadMaterial({ paint = true, surfaces }: RoadMaterialOptions = {}): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0 });
  material.name = 'roads';
  if (paint) material.defines = { ...material.defines, ROAD_PAINT: '' };
  if (surfaces) material.defines = { ...material.defines, ROAD_SURFACES: '' };
  const uniforms: WeatherUniforms = { uWet: { value: 0 }, uNight: { value: 0 } };
  material.userData.roadWeather = uniforms;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, POWER_UNIFORMS, surfaces && { uSurfaceColor: { value: surfaces.color }, uSurfaceShape: { value: surfaces.shape } });
    const after = (source: string, chunk: string, code: string) => source.replace(chunk, `${chunk}\n${code}`);
    const [vertexCommon, beginVertex] = REPLACED_CHUNKS.vertex;
    shader.vertexShader = after(after(shader.vertexShader, vertexCommon, VERTEX_PARS), beginVertex, VERTEX);
    const [common, color, roughness, normal, emissive] = REPLACED_CHUNKS.fragment;
    const parts = [[common, PARS], [color, COLOR], [roughness, ROUGHNESS], [normal, NORMAL], [emissive, EMISSIVE]] as const;
    for (const [chunk, code] of parts) shader.fragmentShader = after(shader.fragmentShader, chunk, code);
  };
  return material;
}

/** Set how wet the roads are and how far the street lamps are on, 0 to 1 each. */
export function setRoadWeather(material: THREE.MeshStandardMaterial, { wet, night }: RoadWeather): void {
  const uniforms = material.userData.roadWeather as WeatherUniforms | undefined;
  if (!uniforms) throw new Error('setRoadWeather needs a material from createRoadMaterial');
  uniforms.uWet.value = THREE.MathUtils.clamp(wet, 0, 1);
  uniforms.uNight.value = THREE.MathUtils.clamp(night, 0, 1);
}
