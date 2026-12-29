import * as THREE from 'three';

/** Values of the `kind` part of the aRoad attribute. */
export const SURFACE = { major: 0, minor: 1, local: 2, sidewalk: 3, structure: 4 } as const;

const PARS = `
varying vec4 vRoad;
varying float vMarks;
varying vec3 vRoadWorld;

float roadHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float roadNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(roadHash(i), roadHash(i + vec2(1.0, 0.0)), f.x),
             mix(roadHash(i + vec2(0.0, 1.0)), roadHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// Noise that fades out once a pixel is wider than its grain, so it never shimmers far away.
float roadGrain(vec2 p, float scale, float pixel) {
  return (roadNoise(p * scale) - 0.5) * (1.0 - smoothstep(0.35, 1.1, pixel * scale));
}
// Share of the pixel covered by a painted or cut line of half width w at distance d.
float roadLine(float d, float w, float pixel) {
  float edge = max(pixel, 0.004);
  return clamp((w - abs(d)) / edge + 0.5, 0.0, 1.0) * min(1.0, 2.0 * w / edge);
}`;

const COLOR = `
float across = vRoad.x;
float along = vRoad.y;
float halfWidth = vRoad.z;
float kind = floor(vRoad.w + 0.5);
vec2 roadXZ = vRoadWorld.xz;
float pixel = max(fwidth(roadXZ.x), fwidth(roadXZ.y));
float pixelAcross = fwidth(across);
float pixelAlong = fwidth(along);
float edgeGap = halfWidth - abs(across);
float roadPaint = 0.0;
vec3 surface;

if (kind < 1.5) {
  // Asphalt: worn wheel tracks, repair patches, dust along the gutter.
  surface = kind < 0.5 ? vec3(0.074, 0.074, 0.076) : vec3(0.095, 0.094, 0.094);
  float lane = halfWidth * 0.5;
  float track = exp(-pow((abs(abs(across) - lane) - 0.75) / 0.32, 2.0));
  surface *= 1.0 - 0.13 * track;
  float patchSeed = roadHash(floor(vec2(along / 7.0, across / 2.4)) + floor(halfWidth * 10.0));
  surface *= 1.0 - 0.24 * step(0.93, patchSeed);
  surface *= 1.0 + 0.26 * roadGrain(roadXZ, 0.12, pixel) + 0.12 * roadGrain(roadXZ, 2.6, pixel) + 0.26 * roadGrain(roadXZ, 14.0, pixel);
  surface = mix(vec3(0.21, 0.185, 0.15), surface, smoothstep(0.0, 0.55, edgeGap + 0.25 * roadNoise(roadXZ * 0.9)));

  vec3 paint = vec3(0.62, 0.62, 0.58);
  if (kind < 0.5) {
    float center = max(roadLine(across - 0.16, 0.06, pixelAcross), roadLine(across + 0.16, 0.06, pixelAcross));
    float sides = roadLine(edgeGap - 0.42, 0.06, pixelAcross);
    paint = mix(paint, vec3(0.66, 0.40, 0.045), step(sides, center));
    roadPaint = max(center, sides);
  } else {
    float dash = roadLine(mod(along, 7.5) - 3.75, 1.5, pixelAlong);
    roadPaint = roadLine(across, 0.065, pixelAcross) * dash;
  }
  float wear = 0.62 + 0.38 * smoothstep(0.25, 0.6, roadNoise(roadXZ * 1.7));
  roadPaint *= wear * vMarks;
  surface = mix(surface, paint, roadPaint);
} else if (kind < 2.5) {
  // Neighbourhood streets are poured concrete: slabs, joints and tyre stains.
  float slab = roadHash(vec2(floor(along / 4.5), step(0.0, across)) + floor(halfWidth));
  surface = vec3(0.33, 0.318, 0.292) * (0.90 + 0.20 * slab);
  surface *= 1.0 + 0.24 * roadGrain(roadXZ, 0.17, pixel) + 0.20 * roadGrain(roadXZ, 3.1, pixel) + 0.16 * roadGrain(roadXZ, 13.0, pixel);
  surface *= 1.0 - 0.10 * exp(-pow((abs(across) - 0.85) / 0.35, 2.0));
  float joint = max(roadLine(mod(along + 2.25, 4.5) - 2.25, 0.025, pixelAlong), roadLine(across, 0.02, pixelAcross));
  surface *= 1.0 - 0.55 * joint * vMarks;
  surface = mix(vec3(0.15, 0.135, 0.11), surface, smoothstep(0.0, 0.4, edgeGap + 0.2 * roadNoise(roadXZ * 1.1)));
} else if (kind < 3.5) {
  surface = vec3(0.33, 0.318, 0.295) * (1.0 + 0.22 * roadGrain(roadXZ, 0.4, pixel) + 0.18 * roadGrain(roadXZ, 7.0, pixel));
  surface *= 1.0 - 0.35 * roadLine(mod(along + 0.75, 1.5) - 0.75, 0.015, pixelAlong);
} else {
  // Bridge decks, parapets and retaining walls: concrete with rain streaks.
  float streak = roadNoise(vec2((vRoadWorld.x + vRoadWorld.z) * 1.4, vRoadWorld.y * 0.25));
  surface = vec3(0.30, 0.29, 0.27) * (0.82 + 0.28 * streak);
}
diffuseColor.rgb = surface;`;

/** One material for carriageways, kerbs and bridges. Everything on it is computed; there are no image files. */
export function createRoadMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    roughness: 0.9,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  material.name = 'roads';
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec4 aRoad;
attribute float aMarks;
varying vec4 vRoad;
varying float vMarks;
varying vec3 vRoadWorld;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vRoad = aRoad;
vMarks = aMarks;
vRoadWorld = (modelMatrix * vec4(position, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${PARS}`)
      .replace('#include <color_fragment>', COLOR)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.6, roadPaint);');
  };
  return material;
}
