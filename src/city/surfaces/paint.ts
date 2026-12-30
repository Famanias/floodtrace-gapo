import * as THREE from 'three';
import { field, FLOATS_PER_STROKE, lawn, litter, meadow, scatter, StrokeList, yard } from './strokes';

/**
 * Close-up ground surfaces, painted by the graphics card when the page opens. There are no image files: a small shader
 * draws the soil, sand, stone or concrete below, and strokes.ts lays blades, leaves and stones on top.
 *
 * Every surface is one layer of two textures that repeat without a seam:
 *   color: RGB is the square root of the colour, A is the height from 0 to 1.
 *   shape: RG is the slope along x and z, B is how open the spot is to the sky, A is how rough it is.
 */

interface Recipe {
  /** Side of the tile in metres. */
  metres: number;
  /** Shader code that fills `color`, `height` in metres and `rough` for the place `uv`. */
  paint: string;
  strokes?: (metres: number, seed: number) => StrokeList;
  /** Height range that is kept, in metres. */
  range: [low: number, high: number];
  /** Slopes are multiplied by this: below 1 flattens busy surfaces. */
  relief?: number;
  /** How dark the gaps between things get, from 0 to 1. */
  gaps?: number;
}

const RECIPES = {
  lawn: {
    metres: 2,
    range: [0, 0.07],
    relief: 0.5,
    gaps: 0.85,
    strokes: lawn,
    paint: 'soil(uv, 1.0); color *= vec3(0.5, 0.55, 0.42); height *= 0.4;',
  },
  meadow: {
    metres: 3,
    range: [0, 0.16],
    relief: 0.5,
    gaps: 0.9,
    strokes: meadow,
    paint: 'soil(uv, 1.0); color = mix(color * 0.6, straw(uv), 0.35); height *= 0.5;',
  },
  field: {
    metres: 16,
    range: [0, 0.4],
    relief: 0.75,
    gaps: 0.75,
    strokes: field,
    paint: `soil(uv, 0.2);
      float green = tFbm(uv, 9.0, 5, 61u);
      color = mix(color * 0.85, mix(screen(74.0, 104.0, 44.0), screen(128.0, 142.0, 68.0), tFbm(uv, 48.0, 3, 67u)), smoothstep(0.36, 0.52, green));
      height *= 0.5;`,
  },
  soil: {
    metres: 3,
    range: [-0.03, 0.05],
    relief: 0.9,
    gaps: 0.6,
    strokes: (metres, seed) => scatter(metres, seed, { stones: [150, 0.006, 0.05], twigs: 7, straws: 26, tufts: 0.7 }),
    paint: 'soil(uv, 1.0);',
  },
  sand: {
    metres: 3,
    range: [-0.03, 0.04],
    relief: 1,
    gaps: 0.4,
    strokes: (metres, seed) => scatter(metres, seed, { stones: [22, 0.005, 0.026], twigs: 2.2, straws: 2 }),
    // Wind ripples in a few places, dents left by feet, and single dark grains.
    paint: `float drift = uv.y * 22.0 + (tFbm(uv, 3.0, 4, 5u) - 0.5) * 4.0;
      float wave = pow(0.5 + 0.5 * sin(drift * 6.2831853), 1.6) * smoothstep(0.5, 0.75, tFbm(uv, 3.0, 4, 15u)) * (0.4 + 0.6 * tFbm(uv, 14.0, 2, 9u));
      vec3 foot = tCells(uv + (vec2(tFbm(uv, 24.0, 3, 35u), tFbm(uv, 24.0, 3, 36u)) - 0.5) * 0.03, 11.0, 33u);
      float dent = smoothstep(0.42, 0.1, foot.x) * step(0.45, foot.z);
      float dips = tFbm(uv, 7.0, 5, 21u);
      height = 0.005 * wave + 0.03 * (dips - 0.5) + 0.004 * tFbm(uv, 90.0, 4, 23u) - 0.016 * dent;
      float grains = tRandom(uv, 1024.0, 31u);
      color = mix(screen(186.0, 162.0, 124.0), screen(226.0, 208.0, 172.0), 0.2 + 0.55 * dips + 0.12 * wave);
      color *= (0.78 + 0.44 * grains) * (0.86 + 0.26 * tFbm(uv, 40.0, 5, 39u)) * (1.0 - 0.16 * dent);
      color = mix(color, screen(92.0, 78.0, 66.0), step(0.965, tRandom(uv, 700.0, 37u)) * 0.55);
      rough = 0.96;`,
  },
  gravel: {
    metres: 2.5,
    range: [-0.02, 0.05],
    relief: 0.7,
    gaps: 0.85,
    strokes: (metres, seed) => scatter(metres, seed, { stones: [2600, 0.012, 0.06], twigs: 2, straws: 5, tufts: 0.25 }),
    paint: 'soil(uv, 1.0); color *= vec3(0.86, 0.88, 0.9);',
  },
  concrete: {
    metres: 6,
    range: [-0.03, 0.03],
    relief: 1,
    gaps: 0.7,
    strokes: (metres, seed) => scatter(metres, seed, { stones: [5, 0.006, 0.024], twigs: 0.5, straws: 1.6 }),
    paint: `vec2 slab = uv * 2.0;
      vec2 edge = min(fract(slab), 1.0 - fract(slab)) * 3.0 + (tFbm(uv, 60.0, 2, 3u) - 0.5) * 0.02;
      float joint = 1.0 - smoothstep(0.006, 0.02, min(edge.x, edge.y));
      float tone = tRandom(uv, 2.0, 5u);
      float cloud = tFbm(uv, 5.0, 6, 7u);
      float speck = tFbm(uv, 180.0, 3, 11u);
      color = mix(screen(136.0, 131.0, 121.0), screen(178.0, 172.0, 158.0), 0.3 * tone + 0.7 * cloud) * (0.84 + 0.32 * speck);
      // Pale grains of sand and dark pores.
      color *= 1.0 + 0.3 * step(0.93, tRandom(uv, 800.0, 13u)) - 0.42 * step(0.955, tRandom(uv, 700.0, 17u));
      // Water leaves dark tide marks, and rust and oil leave spots.
      float mark = tFbm(uv, 4.0, 5, 19u);
      color *= 1.0 - 0.34 * smoothstep(0.52, 0.6, mark) + 0.12 * smoothstep(0.5, 0.52, mark) * (1.0 - smoothstep(0.52, 0.55, mark));
      color = mix(color, screen(74.0, 70.0, 66.0), smoothstep(0.66, 0.76, tFbm(uv, 7.0, 4, 23u)) * 0.6);
      float crack = cracks(uv, 5.0, 0.012, 29u) * smoothstep(0.42, 0.56, tFbm(uv, 4.0, 2, 31u));
      float hairline = cracks(uv, 13.0, 0.006, 37u) * smoothstep(0.55, 0.65, tFbm(uv, 5.0, 2, 41u));
      float worn = smoothstep(0.62, 0.68, tFbm(uv, 9.0, 5, 43u));
      color = mix(color, color * (0.7 + 0.75 * tCells(uv, 160.0, 47u).z), worn * 0.8);
      color *= 1.0 - 0.72 * max(max(joint, crack), hairline * 0.65);
      // Moss and dust collect in the joints.
      float moss = smoothstep(0.1, 0.0, min(edge.x, edge.y)) * smoothstep(0.45, 0.65, tFbm(uv, 11.0, 4, 53u));
      color = mix(color, screen(86.0, 96.0, 56.0) * (0.6 + 0.8 * speck), moss * 0.7);
      height = 0.006 * (cloud - 0.5) + 0.0016 * speck - 0.014 * max(joint, crack) - 0.006 * hairline - 0.005 * worn * tRandom(uv, 260.0, 59u) + 0.004 * tone;
      rough = 0.86 + 0.1 * worn;`,
  },
  pavers: {
    metres: 2,
    range: [-0.03, 0.02],
    relief: 1,
    gaps: 0.7,
    strokes: (metres, seed) => scatter(metres, seed, { stones: [9, 0.004, 0.012], twigs: 1, straws: 5 }),
    // Bricks of 10 by 20 cm in a herringbone, the usual paving of plazas and walkways.
    paint: `vec2 g = uv * 20.0;
      vec2 cell = floor(g);
      float turn = mod(cell.x + cell.y, 4.0);
      vec2 brick = cell;
      vec2 size = vec2(2.0, 1.0);
      if (turn < 0.5) brick = cell;
      else if (turn < 1.5) brick = cell - vec2(1.0, 0.0);
      else if (turn < 2.5) { size = vec2(1.0, 2.0); brick = cell; }
      else { size = vec2(1.0, 2.0); brick = cell - vec2(0.0, 1.0); }
      vec2 at = g - brick;
      vec2 edge = min(at, size - at) * 0.1 + (tFbm(uv, 90.0, 2, 3u) - 0.5) * 0.004;
      float inside = min(edge.x, edge.y);
      vec2 id = mod(brick, 20.0);
      float tone = hash3(uvec3(uint(id.x), uint(id.y), 7u));
      float other = hash3(uvec3(uint(id.x), uint(id.y), 11u));
      color = mix(screen(150.0, 104.0, 84.0), screen(176.0, 136.0, 112.0), tone);
      color = mix(color, screen(158.0, 146.0, 132.0), step(0.72, other) * 0.75);
      color *= 0.78 + 0.44 * tFbm(uv, 120.0, 3, 13u);
      color *= 1.0 - 0.35 * step(0.95, tRandom(uv, 600.0, 17u));
      color *= 0.78 + 0.4 * tFbm(uv, 6.0, 4, 19u);
      float gap = 1.0 - smoothstep(0.002, 0.006, inside);
      float moss = smoothstep(0.42, 0.62, tFbm(uv, 8.0, 4, 23u));
      color = mix(color, mix(screen(92.0, 82.0, 66.0), screen(82.0, 98.0, 48.0), moss) * (0.55 + 0.7 * tRandom(uv, 400.0, 29u)), gap);
      height = smoothstep(0.0, 0.012, inside) * 0.007 + 0.004 * (other - 0.5) + 0.0012 * tFbm(uv, 200.0, 2, 31u);
      rough = 0.88;`,
  },
  litter: {
    metres: 2.5,
    range: [-0.02, 0.09],
    relief: 0.6,
    gaps: 0.9,
    strokes: litter,
    paint: 'soil(uv, 1.0); color *= vec3(0.52, 0.48, 0.42);',
  },
  rock: {
    metres: 6,
    range: [-0.25, 0.3],
    relief: 0.8,
    gaps: 0.8,
    strokes: (metres, seed) => scatter(metres, seed, { stones: [14, 0.02, 0.12], tufts: 1.4 }),
    paint: `vec2 warp = vec2(tFbm(uv, 4.0, 5, 3u), tFbm(uv, 4.0, 5, 5u)) - 0.5;
      // Broken ledges: steps between layers of stone, split across by joints.
      float bed = (uv.y + warp.y * 0.34) * 9.0 + tFbm(uv, 3.0, 5, 13u) * 2.0;
      float step_ = fract(bed);
      float ledge = smoothstep(0.0, 0.78, step_) * (1.0 - smoothstep(0.86, 1.0, step_));
      vec3 block = tCells(uv * vec2(1.0, 1.0) + warp * 0.2, 7.0, 7u);
      float split = 1.0 - smoothstep(0.0, 0.1, block.y - block.x);
      float ridge = 1.0 - abs(tFbm(uv + warp * 0.06, 12.0, 6, 17u) * 2.0 - 1.0);
      float grain = tFbm(uv, 80.0, 4, 19u);
      height = 0.16 * ledge + 0.12 * (block.z - 0.5) + 0.09 * ridge + 0.02 * grain - 0.07 * split - 0.08;
      color = mix(screen(96.0, 84.0, 72.0), screen(158.0, 144.0, 124.0), 0.4 * ledge + 0.35 * ridge + 0.25 * block.z);
      color = mix(color, screen(146.0, 100.0, 70.0), smoothstep(0.5, 0.75, tFbm(uv, 5.0, 5, 23u)) * 0.5);
      color *= (0.62 + 0.76 * grain) * (1.0 - 0.4 * split);
      color = mix(color, screen(170.0, 170.0, 148.0), smoothstep(0.62, 0.7, tFbm(uv, 16.0, 5, 29u)) * 0.4);
      float hollow = smoothstep(0.02, -0.08, height) * smoothstep(0.35, 0.6, tFbm(uv, 7.0, 4, 31u));
      color = mix(color, screen(74.0, 90.0, 44.0) * (0.45 + grain), hollow * 0.8);
      rough = 0.92;`,
  },
  mud: {
    metres: 3,
    range: [-0.05, 0.05],
    relief: 1,
    gaps: 0.6,
    strokes: (metres, seed) => scatter(metres, seed, { stones: [18, 0.008, 0.06], twigs: 5, straws: 4 }),
    paint: `float lumps = tFbm(uv, 6.0, 5, 3u);
      float fine = tFbm(uv, 60.0, 3, 7u);
      vec3 plate = tCells(uv + (vec2(tNoise(uv * 14.0, 14.0, 9u), tNoise(uv * 14.0, 14.0, 10u)) - 0.5) * 0.04, 30.0, 11u);
      float dryer = smoothstep(0.42, 0.72, lumps);
      float split = (1.0 - smoothstep(0.02, 0.12, plate.y - plate.x)) * smoothstep(0.62, 0.78, lumps) * (0.35 + 0.65 * plate.z);
      height = 0.05 * (lumps - 0.5) + 0.004 * fine - 0.012 * split + 0.004 * dryer * plate.z;
      color = mix(screen(78.0, 66.0, 50.0), screen(136.0, 118.0, 92.0), dryer * 0.7 + 0.3 * lumps) * (0.78 + 0.44 * fine) * (1.0 - 0.5 * split);
      float pool = smoothstep(0.3, 0.24, lumps);
      color *= 1.0 - 0.45 * pool;
      height = mix(height, -0.006, pool);
      rough = mix(mix(0.5, 0.95, dryer), 0.08, pool);`,
  },
  asphalt: {
    metres: 4,
    range: [-0.03, 0.02],
    relief: 1,
    gaps: 0.6,
    strokes: (metres, seed) => scatter(metres, seed, { stones: [7, 0.004, 0.016], straws: 0.8 }),
    paint: `float grit = tFbm(uv, 256.0, 2, 3u);
      vec3 chip = tCells(uv, 300.0, 5u);
      float worn = tFbm(uv, 5.0, 5, 7u);
      color = mix(screen(74.0, 74.0, 76.0), screen(112.0, 110.0, 106.0), worn);
      color *= 0.62 + 0.62 * chip.z * smoothstep(0.75, 0.3, chip.x) + 0.2 * grit;
      color = mix(color, screen(168.0, 162.0, 150.0), step(0.93, chip.z) * smoothstep(0.55, 0.2, chip.x) * 0.55);
      float crack = cracks(uv, 7.0, 0.01, 11u) * smoothstep(0.46, 0.58, tFbm(uv, 4.0, 2, 13u));
      float web = cracks(uv, 26.0, 0.007, 17u) * smoothstep(0.72, 0.8, tFbm(uv, 5.0, 3, 19u));
      color *= 1.0 - 0.7 * max(crack, web);
      color *= 1.0 - 0.4 * smoothstep(0.62, 0.74, tFbm(uv, 6.0, 4, 23u));
      height = 0.0035 * smoothstep(0.8, 0.2, chip.x) * chip.z + 0.006 * (worn - 0.5) - 0.009 * max(crack, web);
      rough = 0.93;`,
  },
  yard: {
    metres: 16,
    range: [-0.12, 0.14],
    relief: 0.9,
    gaps: 0.4,
    strokes: yard,
    paint: `vec2 warp = vec2(tFbm(uv, 5.0, 4, 3u), tFbm(uv, 5.0, 4, 5u)) - 0.5;
      float broad = tFbm(uv + warp * 0.12, 6.0, 6, 7u);
      float damp = smoothstep(0.5, 0.62, tFbm(uv + warp * 0.08, 8.0, 5, 11u));
      float grain = tFbm(uv, 120.0, 4, 17u);
      color = mix(screen(120.0, 100.0, 78.0), screen(172.0, 152.0, 122.0), broad) * (0.74 + 0.52 * grain);
      color *= (1.0 - 0.36 * damp);
      height = 0.12 * (broad - 0.5) + 0.02 * grain;
      rough = 0.95;`,
  },
} satisfies Record<string, Recipe>;

export type SurfaceName = keyof typeof RECIPES;
export const SURFACE_NAMES = Object.keys(RECIPES) as SurfaceName[];
/** Layer number of each surface. */
export const SURFACE = Object.fromEntries(SURFACE_NAMES.map((name, i) => [name, i])) as Record<SurfaceName, number>;

export function surfaceMetres(name: SurfaceName): number {
  return RECIPES[name].metres;
}

/** Names and sizes of the layers for shaders: LAYER_LAWN, METRES[LAYER_LAWN] and so on. */
export const SURFACE_GLSL = `
${SURFACE_NAMES.map((name, i) => `#define LAYER_${name.toUpperCase()} ${i}`).join('\n')}
#define LAYERS ${SURFACE_NAMES.length}
const float METRES[LAYERS] = float[LAYERS](${SURFACE_NAMES.map((name) => RECIPES[name].metres.toFixed(1)).join(', ')});`;

/** Noise that repeats at the edges of the tile, and the surfaces that several recipes share. */
const PAINT_PARS = /* glsl */ `
vec3 color = vec3(0.5);
float height = 0.0;
float rough = 0.95;

vec3 screen(float r, float g, float b) { return pow(vec3(r, g, b) / 255.0, vec3(2.2)); }

float hash3(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return float(v.x >> 8u) / 16777216.0;
}
float corner(vec2 cell, float period, uint seed) {
  vec2 c = mod(cell, period);
  return hash3(uvec3(uint(c.x), uint(c.y), seed));
}
/** One random number for each of size by size squares. */
float tRandom(vec2 uv, float size, uint seed) { return corner(floor(uv * size), size, seed); }
float tNoise(vec2 p, float period, uint seed) {
  vec2 i = floor(p);
  vec2 f = p - i;
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(corner(i, period, seed), corner(i + vec2(1.0, 0.0), period, seed), f.x),
             mix(corner(i + vec2(0.0, 1.0), period, seed), corner(i + vec2(1.0), period, seed), f.x), f.y);
}
float tFbm(vec2 uv, float period, int octaves, uint seed) {
  float sum = 0.0;
  float weight = 0.0;
  float amplitude = 1.0;
  for (int i = 0; i < octaves; i++) {
    sum += tNoise(uv * period, period, seed + uint(i) * 101u) * amplitude;
    weight += amplitude;
    amplitude *= 0.55;
    period *= 2.0;
  }
  // Stretch it, because sums of noise crowd around the middle.
  return clamp((sum / weight - 0.5) * 1.55 + 0.5, 0.0, 1.0);
}
/** Distances to the two nearest scattered points in cells, and a random number for the nearest. */
vec3 tCells(vec2 uv, float period, uint seed) {
  vec2 p = uv * period;
  vec2 i = floor(p);
  vec3 found = vec3(9.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 c = i + vec2(x, y);
    vec2 at = c + 0.1 + 0.8 * vec2(corner(c, period, seed), corner(c, period, seed + 1u));
    float d = length(at - p);
    if (d < found.x) found = vec3(d, found.x, corner(c, period, seed + 2u));
    else if (d < found.y) found.y = d;
  }
  return found;
}
/** Thin winding cracks between large irregular plates. width is a share of the tile. */
float cracks(vec2 uv, float plates, float width, uint seed) {
  vec2 bend = vec2(tFbm(uv, plates * 2.0, 4, seed + 7u), tFbm(uv, plates * 2.0, 4, seed + 9u)) - 0.5;
  vec3 cell = tCells(uv + bend * 0.5 / plates, plates, seed);
  return 1.0 - smoothstep(width * plates * 0.12, width * plates * 0.5, cell.y - cell.x);
}

void soil(vec2 uv, float scale) {
  float broad = tFbm(uv, 4.0, 5, 71u);
  float clods = tFbm(uv, 26.0, 4, 73u);
  float crumbs = tFbm(uv, 110.0, 3, 79u);
  vec3 lump = tCells(uv, 60.0, 83u);
  vec3 speck = tCells(uv, 190.0, 89u);
  color = mix(screen(96.0, 74.0, 52.0), screen(158.0, 130.0, 98.0), 0.6 * broad + 0.4 * clods);
  color *= 0.66 + 0.68 * crumbs;
  float clod = smoothstep(0.62, 0.15, lump.x) * step(0.45, lump.z);
  color *= 1.0 + 0.22 * clod * (lump.z - 0.5);
  float pebble = smoothstep(0.42, 0.3, speck.x) * step(0.82, speck.z);
  color = mix(color, screen(170.0, 156.0, 134.0) * (0.6 + 2.0 * (speck.z - 0.82)), pebble * 0.8);
  height = (0.03 * (broad - 0.5) + 0.016 * (clods - 0.5) + 0.006 * crumbs + 0.007 * clod + 0.004 * pebble) * scale;
}
vec3 straw(vec2 uv) {
  return mix(screen(142.0, 122.0, 76.0), screen(186.0, 168.0, 112.0), tFbm(uv, 40.0, 4, 97u));
}`;

const QUAD_VERTEX = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const base = (recipe: Recipe) => /* glsl */ `
layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outExtra;
in vec2 vUv;
${PAINT_PARS}
void main() {
  vec2 uv = vUv;
  ${recipe.paint}
  outColor = vec4(max(color, 0.0), height);
  outExtra = vec4(rough, 0.0, 0.0, 1.0);
}`;

const STROKE_VERTEX = /* glsl */ `
in vec4 place;
in vec4 form;
in vec4 tone;
out vec2 vAt;
out vec4 vTone;
flat out vec2 vForm;
out float vHeight;
void main() {
  float along = position.y;
  float across = position.x;
  int kind = int(tone.w + 0.5);
  float half_ = form.x * 0.5;
  // Blades taper to a point. The shapes of the others are cut out below.
  if (kind == 0) half_ *= pow(max(0.0, 1.0 - along), 0.55) * (0.55 + 0.45 * smoothstep(0.0, 0.25, along));
  vec2 way = vec2(cos(place.z), sin(place.z));
  vec2 side = vec2(-way.y, way.x);
  float reach = kind == 3 ? along - 0.5 : along;
  vec2 at = place.xy + way * reach * place.w + side * (form.y * along * along + across * half_);
  float arch = kind == 3 ? 0.0 : along * (1.75 - along);
  vHeight = form.z + form.w * arch;
  vAt = vec2(across, along);
  vTone = tone;
  vForm = vec2(form.w, tone.w);
  gl_Position = vec4(at * 2.0 - 1.0, 0.0, 1.0);
}`;

const STROKE_FRAGMENT = /* glsl */ `
layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outExtra;
in vec2 vAt;
in vec4 vTone;
flat in vec2 vForm;
in float vHeight;
void main() {
  float s = abs(vAt.x);
  float t = vAt.y;
  int kind = int(vForm.y + 0.5);
  vec3 color = vTone.rgb;
  float height = vHeight;
  float rough = 0.8;
  if (kind == 0) { // blade: dark at the foot, folded along the middle
    color *= mix(0.42, 1.18, smoothstep(0.0, 0.7, t)) * mix(1.12, 0.86, s);
    height += 0.0015 * (1.0 - s);
    rough = 0.72;
  } else if (kind == 1) { // leaf with a rib and veins
    float shape = pow(sin(3.14159 * pow(t, 0.8)), 0.75);
    if (s > shape) discard;
    float rib = 1.0 - smoothstep(0.0, 0.12, s);
    float vein = smoothstep(0.6, 1.0, sin((t * 9.0 - s * 1.6) * 6.2831853) * 0.5 + 0.5);
    color *= 0.86 + 0.25 * rib - 0.14 * vein + 0.18 * (s / max(shape, 0.05) - 0.5) * sign(vAt.x);
    height += 0.003 * s;
    rough = 0.75;
  } else if (kind == 2) { // twig: a round stick
    height += 0.004 * sqrt(max(0.0, 1.0 - s * s));
    color *= 0.7 + 0.5 * sqrt(max(0.0, 1.0 - s * s));
    rough = 0.9;
  } else { // stone: a worn, uneven dome
    vec2 q = vec2(vAt.x, t * 2.0 - 1.0);
    float turn = atan(q.y, q.x);
    float rim = 0.86 + 0.09 * sin(turn * 3.0 + vTone.r * 90.0) + 0.05 * sin(turn * 5.0 + vTone.g * 170.0);
    float r = length(q) / rim;
    if (r > 1.0) discard;
    float dome = pow(1.0 - r * r, 0.45);
    height += vForm.x * dome;
    color *= 0.55 + 0.5 * dome;
    rough = 0.82;
  }
  outColor = vec4(color, height);
  outExtra = vec4(rough, 0.0, 0.0, 1.0);
  gl_FragDepth = clamp(0.5 - height, 0.0, 1.0);
}`;

/** Turns the painted heights into slopes and shade, and packs everything into bytes. */
const FINISH = /* glsl */ `
layout(location = 0) out vec4 outValue;
in vec2 vUv;
uniform sampler2D uColor;
uniform sampler2D uExtra;
uniform vec2 uRange;
uniform float uMetres;
uniform float uRelief;
uniform float uGaps;
uniform float uTexel;
uniform bool uShape;

float heightAt(vec2 at) { return textureLod(uColor, at, 0.0).a; }

void main() {
  vec4 painted = textureLod(uColor, vUv, 0.0);
  float open = 0.0;
  for (int i = 0; i < 24; i++) {
    float turn = float(i) * 2.399963;
    float reach = uTexel * (1.5 + 14.0 * float(i) / 24.0);
    float higher = max(0.0, heightAt(vUv + vec2(cos(turn), sin(turn)) * reach) - painted.a);
    open += higher / (higher + reach * uMetres * 0.8 + 0.0004);
  }
  open = clamp(1.0 - open / 24.0 * 1.7, 0.0, 1.0);
  if (!uShape) {
    vec3 color = painted.rgb * mix(1.0, open, uGaps);
    outValue = vec4(sqrt(clamp(color, 0.0, 1.0)), clamp((painted.a - uRange.x) / (uRange.y - uRange.x), 0.0, 1.0));
    return;
  }
  float d = uTexel;
  float dx = heightAt(vUv + vec2(d, 0.0)) - heightAt(vUv - vec2(d, 0.0));
  float dz = heightAt(vUv + vec2(0.0, d)) - heightAt(vUv - vec2(0.0, d));
  vec2 slope = -vec2(dx, dz) / (2.0 * d * uMetres) * uRelief;
  // Keep steep edges within what a byte can hold without clipping them flat.
  slope /= 1.0 + 0.45 * length(slope);
  outValue = vec4(0.5 + slope * 0.25, open, textureLod(uExtra, vUv, 0.0).r);
}`;

export interface Surfaces {
  color: THREE.Texture;
  shape: THREE.Texture;
  /** Paint again, after the graphics card has lost the textures. */
  paint: () => void;
  dispose: () => void;
}

/** A blade is a strip of several pieces so that it can bend. */
function strip(pieces: number): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(2, 1, 1, pieces);
  geometry.translate(0, 0.5, 0);
  return geometry;
}

export function paintSurfaces(renderer: THREE.WebGLRenderer, size: number, anisotropy: number): Surfaces {
  const layers = SURFACE_NAMES.length;
  const make = () => {
    const target = new THREE.WebGLArrayRenderTarget(size, size, layers, {
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      anisotropy,
    });
    return target;
  };
  const colors = make();
  const shapes = make();

  const paint = () => {
    // Paint at twice the size, so that thin blades get smooth edges.
    const draft = new THREE.WebGLRenderTarget(size * 2, size * 2, {
      count: 2,
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      depthBuffer: true,
    });
    for (const texture of draft.textures) texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    const waste: Array<{ dispose: () => void }> = [draft];
    const camera = new THREE.Camera();
    const quad = new THREE.PlaneGeometry(2, 2);
    const blade = strip(6);
    waste.push(quad, blade);
    const finish = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: QUAD_VERTEX,
      fragmentShader: FINISH,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uColor: { value: draft.textures[0] },
        uExtra: { value: draft.textures[1] },
        uRange: { value: new THREE.Vector2() },
        uMetres: { value: 1 },
        uRelief: { value: 1 },
        uGaps: { value: 1 },
        uTexel: { value: 1 / size },
        uShape: { value: false },
      },
    });
    waste.push(finish);
    const finishScene = new THREE.Scene();
    const finishQuad = new THREE.Mesh(quad, finish);
    finishQuad.frustumCulled = false;
    finishScene.add(finishQuad);

    const before = renderer.getRenderTarget();
    const shadowsWaiting = renderer.shadowMap.needsUpdate;
    renderer.shadowMap.needsUpdate = false;
    SURFACE_NAMES.forEach((name, layer) => {
      const recipe: Recipe = RECIPES[name];
      const scene = new THREE.Scene();
      const ground = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3, vertexShader: QUAD_VERTEX, fragmentShader: base(recipe), depthTest: false, depthWrite: false,
      });
      waste.push(ground);
      const groundQuad = new THREE.Mesh(quad, ground);
      groundQuad.frustumCulled = false;
      groundQuad.renderOrder = 0;
      scene.add(groundQuad);
      if (recipe.strokes) {
        const buffer = new THREE.InstancedInterleavedBuffer(recipe.strokes(recipe.metres, 101 + layer * 13).toArray(), FLOATS_PER_STROKE);
        const geometry = new THREE.InstancedBufferGeometry();
        geometry.index = blade.index;
        geometry.setAttribute('position', blade.getAttribute('position'));
        geometry.setAttribute('place', new THREE.InterleavedBufferAttribute(buffer, 4, 0));
        geometry.setAttribute('form', new THREE.InterleavedBufferAttribute(buffer, 4, 4));
        geometry.setAttribute('tone', new THREE.InterleavedBufferAttribute(buffer, 4, 8));
        geometry.instanceCount = buffer.count;
        const material = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: STROKE_VERTEX, fragmentShader: STROKE_FRAGMENT, side: THREE.DoubleSide });
        const strokes = new THREE.Mesh(geometry, material);
        strokes.frustumCulled = false;
        strokes.renderOrder = 1;
        scene.add(strokes);
        waste.push(geometry, material);
      }
      renderer.setRenderTarget(draft);
      renderer.clear();
      renderer.render(scene, camera);
      finish.uniforms.uRange!.value.set(...recipe.range);
      finish.uniforms.uMetres!.value = recipe.metres;
      finish.uniforms.uRelief!.value = recipe.relief ?? 1;
      finish.uniforms.uGaps!.value = recipe.gaps ?? 0.5;
      for (const [target, isShape] of [[colors, false], [shapes, true]] as const) {
        finish.uniforms.uShape!.value = isShape;
        renderer.setRenderTarget(target, layer);
        renderer.render(finishScene, camera);
      }
    });
    renderer.setRenderTarget(before);
    renderer.shadowMap.needsUpdate = shadowsWaiting;
    for (const thing of waste) thing.dispose();
  };
  paint();
  return {
    color: colors.texture,
    shape: shapes.texture,
    paint,
    dispose: () => {
      colors.dispose();
      shapes.dispose();
    },
  };
}
