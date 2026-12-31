/** What the landmarks are made of. Every texture is computed in the shader; there are no image files. */
import * as THREE from 'three';
import { POWER_GLSL, POWER_UNIFORMS } from '../power';
import type { Surfaces } from '../surfaces/paint';
import { SURFACE_READ } from '../surfaces/read';

/** Opaque materials. Each corner carries the number, so all of them are drawn together. */
export const SOLIDS = {
  wall: 0, panel: 1, stone: 2, paint: 3, deck: 4, sheet: 5, pave: 6, grass: 7, granite: 8, asphalt: 9, leaf: 10, sprig: 10.25, bronze: 11, wood: 12, concrete: 13, skin: 14, frond: 15, rock: 16,
} as const;
export type Solid = keyof typeof SOLIDS;
/** Glass panes are dark at night, "litGlass" ones may light up. A lamp glows in its own color. */
export type Surface = Solid | 'glass' | 'litGlass' | 'lamp';
export type Layer = 'solid' | 'glass' | 'lamp';

export function layerOf(surface: Surface): Layer {
  if (surface === 'lamp') return 'lamp';
  return surface === 'glass' || surface === 'litGlass' ? 'glass' : 'solid';
}

const VERTEX = `
attribute vec4 facade;
attribute vec4 tint;
varying vec4 vFacade;
varying vec3 vPlace;
varying vec4 vTint;`;

const VARYINGS = `
varying vec4 vFacade;
varying vec3 vPlace;
varying vec4 vTint;`;

const NOISE = `
float lmHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float lmNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(lmHash(i), lmHash(i + vec2(1.0, 0.0)), f.x), mix(lmHash(i + vec2(0.0, 1.0)), lmHash(i + vec2(1.0)), f.x), f.y);
}
// The same in three dimensions, for shapes without a flat side.
float lmNoise3(vec3 p) {
  float layer = floor(p.z);
  float f = p.z - layer;
  return mix(lmNoise(p.xy + layer * 17.31), lmNoise(p.xy + (layer + 1.0) * 17.31), f * f * (3.0 - 2.0 * f));
}
float lmClouds(vec2 p) {
  return lmNoise(p) * 0.5 + lmNoise(p * 2.3 + 7.1) * 0.3 + lmNoise(p * 5.1 + 3.7) * 0.2;
}
// Line of half-width w metres around every multiple of size, as soft as one pixel and gone when too fine to see.
float lmJoint(float x, float size, float w) {
  float px = max(fwidth(x), 1e-4);
  float d = abs(fract(x / size + 0.5) - 0.5) * size;
  return (1.0 - smoothstep(w, w + px, d)) * min(1.0, 2.5 * w / px) * (1.0 - smoothstep(size * 0.25, size * 0.6, px));
}`;

const SOLID = `
struct LandmarkLook { vec3 color; float roughness; float metalness; float bump; };
LandmarkLook landmark;

LandmarkLook landmarkLook(vec3 base) {
  LandmarkLook look = LandmarkLook(base, 0.88, 0.0, 0.0);
  vec2 at = vFacade.xy;
  float kind = floor(vFacade.z + 0.5);
  float px = max(length(fwidth(at)), 1e-4);
  float fine = 1.0 - smoothstep(0.03, 0.16, px);
  float medium = 1.0 - smoothstep(0.15, 0.9, px);
  float blotch = lmClouds(vPlace.xz * 0.31 + vPlace.y * 0.27);
  float upright = 1.0 - smoothstep(0.55, 0.8, vFacade.w);
  #ifdef LANDMARK_SURFACES
    vec2 atX = dFdx(at);
    vec2 atY = dFdy(at);
    float patchy = lmNoise(at * 0.13) * 6.0 + lmNoise(at * 0.04 + 9.0) * 5.0;
  #endif
  // Rain runs down in streaks, and dirt splashes up from the ground.
  float streak = lmNoise(vec2(at.x * 4.5, at.y * 0.22)) * 0.6 + lmNoise(vec2(at.x * 11.0, at.y * 0.4)) * 0.4;
  float splash = upright * (1.0 - smoothstep(0.0, 0.9, at.y + 0.5 * lmNoise(vec2(at.x * 1.7, 1.0))));

  if (kind < 0.5) { // painted plaster
    look.color *= 0.9 + 0.13 * blotch;
    look.color *= mix(1.0, 0.86 + 0.2 * streak, upright);
    look.color = mix(look.color, look.color * vec3(0.55, 0.53, 0.48), splash * 0.8);
    look.bump = 0.0035 * lmNoise(at * 21.0) * fine;
  } else if (kind < 1.5) { // cladding panels
    float joint = max(lmJoint(at.x, 1.8, 0.014), lmJoint(at.y, 1.2, 0.014));
    float tone = lmHash(floor(at / vec2(1.8, 1.2)));
    look.color *= (0.95 + 0.07 * tone * medium) * (1.0 - 0.5 * joint) * (0.95 + 0.07 * blotch);
    look.color *= mix(1.0, 0.94 + 0.08 * streak, upright);
    look.color *= 1.0 - 0.3 * splash;
    look.roughness = 0.42 + 0.1 * tone;
    look.metalness = 0.12;
    look.bump = -0.006 * joint;
  } else if (kind < 2.5) { // old masonry, plastered long ago and stained black by rain
    float big = lmClouds(at * 0.55 + 3.0);
    float grain = lmClouds(at * 3.1);
    float pits = lmNoise(at * 15.0);
    float run = lmNoise(vec2(at.x * 2.6, at.y * 0.3)) * 0.65 + lmNoise(vec2(at.x * 8.0, at.y * 0.7)) * 0.35;
    look.color *= 0.5 + 0.62 * big + 0.28 * (grain - 0.5) + 0.12 * (pits - 0.5) * fine;
    look.color *= mix(1.0, 0.45 + 0.75 * run, upright * 0.8);
    // Where the plaster has gone, the courses of cut stone show.
    float bare = smoothstep(0.5, 0.62, big) * medium;
    float row = floor(at.y / 0.42);
    float course = max(lmJoint(at.y, 0.42, 0.012), lmJoint(at.x + 0.45 * mod(row, 2.0), 0.9, 0.012));
    look.color *= 1.0 - 0.45 * course * bare;
    look.color = mix(look.color, vec3(0.75, 0.62, 0.45) * look.color * 1.5, bare * 0.35);
    look.color = mix(look.color, vec3(0.07, 0.085, 0.045), smoothstep(0.62, 0.85, grain) * (1.0 - smoothstep(0.0, 2.2, at.y) * upright) * 0.6);
    look.roughness = 0.96;
    look.bump = 0.03 * grain * medium + 0.012 * pits * fine - 0.02 * course * bare;
  } else if (kind < 3.5) { // smooth paint
    look.color *= 0.94 + 0.09 * blotch;
    look.roughness = 0.5;
  } else if (kind < 4.5) { // concrete roof deck
    float damp = lmClouds(vPlace.xz * 0.16);
    look.color *= 0.68 + 0.5 * damp;
    look.color *= 1.0 - 0.18 * max(lmJoint(at.x, 6.0, 0.03), lmJoint(at.y, 6.0, 0.03));
    look.color = mix(look.color, vec3(0.12, 0.115, 0.1), smoothstep(0.6, 0.78, lmClouds(vPlace.xz * 0.07 + 9.0)) * 0.4);
    look.roughness = 0.94;
  } else if (kind < 5.5) { // ribbed steel roof
    float ribs = 1.0 - smoothstep(0.08, 0.22, fwidth(at.x));
    float rib = smoothstep(0.55, 0.95, abs(fract(at.x / 0.42) - 0.5) * 2.0);
    look.color *= 0.92 + 0.12 * lmHash(vec2(floor(at.x / 0.84), floor(at.y / 7.0))) * medium;
    look.color *= 0.86 + 0.2 * lmNoise(vec2(at.x * 1.3, at.y * 0.12)) + 0.08 * (blotch - 0.5);
    look.color *= 1.0 - 0.3 * lmJoint(at.y, 7.0, 0.03);
    look.roughness = 0.6;
    look.metalness = 0.12;
    look.bump = 0.03 * rib * ribs * fine;
  } else if (kind < 6.5) { // paving slabs
    float joint = max(lmJoint(at.x, 0.6, 0.008), lmJoint(at.y, 0.6, 0.008));
    look.color *= (0.86 + 0.2 * lmHash(floor(at / 0.6)) * medium + 0.05 * (1.0 - medium)) * (1.0 - 0.45 * joint) * (0.8 + 0.3 * blotch);
    look.roughness = 0.85;
    look.bump = -0.006 * joint;
    #ifdef LANDMARK_SURFACES
      // Dirt and wear between and on the slabs, the same as on the city's own paving.
      Surface wear = readScattered(LAYER_CONCRETE, at / 6.0, atX / 6.0, atY / 6.0, patchy);
      look.color *= pow(surfaceAccent(wear.color, LAYER_CONCRETE), vec3(0.45));
    #endif
  } else if (kind < 7.5) { // lawn
    float tufts = lmNoise(at * 9.0) * 0.6 + lmNoise(at * 27.0) * 0.4;
    look.color *= mix(0.95, 0.55 + 0.85 * tufts, fine) * (0.75 + 0.5 * lmClouds(at * 0.4));
    look.color = mix(look.color, look.color * vec3(1.5, 1.2, 0.8), smoothstep(0.55, 0.8, lmClouds(at * 0.23 + 5.0)) * 0.5);
    look.roughness = 1.0;
    look.bump = 0.02 * tufts * fine;
    #ifdef LANDMARK_SURFACES
      Surface turf = readScattered(LAYER_LAWN, at / 2.0, atX / 2.0, atY / 2.0, patchy);
      Surface tufty = readScattered(LAYER_FIELD, at / 16.0, atX / 16.0, atY / 16.0, patchy * 0.4);
      // Gardeners keep these lawns, so the bare spots of wild grass hardly show.
      look.color = base * surfaceAccent(turf.color, LAYER_LAWN) * pow(surfaceAccent(tufty.color, LAYER_FIELD), vec3(0.45));
      look.bump = 0.03 * turf.height * fine;
    #endif
  } else if (kind < 8.5) { // polished granite
    float speck = lmHash(floor(at * 130.0));
    float tile = max(lmJoint(at.x, 0.9, 0.006), lmJoint(at.y, 0.7, 0.006));
    look.color *= mix(1.0, 0.72 + 0.6 * speck, 1.0 - smoothstep(0.004, 0.02, px)) * (0.9 + 0.2 * lmNoise(at * 6.0)) * (1.0 - 0.35 * tile);
    look.roughness = 0.2;
    look.metalness = 0.1;
  } else if (kind < 9.5) { // asphalt
    look.color *= (0.72 + 0.4 * lmClouds(at * 0.5)) * mix(1.0, 0.8 + 0.4 * lmNoise(at * 30.0), fine);
    look.roughness = 0.95;
    #ifdef LANDMARK_SURFACES
      Surface tar = readScattered(LAYER_ASPHALT, at / 4.0, atX / 4.0, atY / 4.0, patchy);
      look.color *= pow(surfaceAccent(tar.color, LAYER_ASPHALT), vec3(0.8));
    #endif
  } else if (kind < 10.5) { // leaves
    float leaves = lmNoise3(vPlace * 7.0) * 0.5 + lmNoise3(vPlace * 15.0) * 0.5;
    // The outline is ragged: towards the rim, more and more gaps between the leaves let the background through.
    float rim = 1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition)));
    if (kind < 10.1 && medium > 0.5 && leaves < 0.82 * smoothstep(0.35, 0.95, rim)) discard;
    // Single leaves carry their own shade; only the solid clumps need drawn ones.
    look.color *= mix(0.85, kind < 10.1 ? 0.12 + 1.5 * leaves : 0.6 + 0.6 * leaves, fine) * (0.7 + 0.5 * lmNoise(vPlace.xz * 1.7 + vPlace.y));
    look.color = mix(look.color, look.color * vec3(1.35, 1.2, 0.7), smoothstep(0.62, 0.8, leaves) * 0.6 * fine);
    look.roughness = 0.8;
    look.bump = 0.09 * leaves * fine;
  } else if (kind < 11.5) { // bronze
    float worn = lmClouds(vPlace.xy * 1.6 + vPlace.z);
    look.color *= 0.6 + 0.75 * worn;
    look.roughness = 0.5;
    look.metalness = 0.55;
    look.bump = 0.006 * lmNoise(vPlace.xy * 22.0 + vPlace.z * 9.0) * fine;
  } else if (kind < 12.5) { // timber and logs
    look.color *= 0.6 + 0.65 * lmNoise(vec2(at.x * 24.0, at.y * 2.0));
    look.bump = 0.01 * lmNoise(vec2(at.x * 24.0, at.y * 2.0)) * fine;
  } else if (kind < 13.5) { // bare concrete
    look.color *= 0.72 + 0.4 * lmClouds(at * 0.9) + 0.08 * (lmNoise(at * 14.0) - 0.5) * fine;
    look.color *= mix(1.0, 0.8 + 0.28 * streak, upright);
    look.color *= 1.0 - 0.35 * splash;
    look.roughness = 0.93;
    look.bump = 0.004 * lmNoise(at * 19.0) * fine;
  } else if (kind > 15.5) { // bare sea rock, blackened by rain running down
    float big = lmClouds(vPlace.xz * 0.3 + vPlace.y * 0.24);
    float run = lmNoise3(vec3(vPlace.xz * 1.9, vPlace.y * 0.3)) * 0.6 + lmNoise3(vec3(vPlace.xz * 5.0, vPlace.y * 0.6)) * 0.4;
    float grain = lmNoise3(vPlace * 2.6) * 0.6 + lmNoise3(vPlace * 6.3) * 0.4;
    float pits = lmNoise3(vPlace * 21.0);
    look.color *= 0.5 + 0.7 * big + 0.45 * (grain - 0.5) * medium + 0.3 * (pits - 0.5) * fine;
    look.color *= mix(1.0, 0.62 + 0.72 * run, upright);
    look.color = mix(look.color, vec3(0.3, 0.29, 0.26), smoothstep(0.62, 0.8, big * 0.5 + grain * 0.5) * 0.3 * medium);
    look.roughness = 0.9;
    look.bump = 0.09 * grain * medium + 0.014 * pits * fine;
  } else if (kind > 14.5) { // feather leaves of palms: leaflets with gaps between them
    float leaflet = fract(at.x * 9.0 - at.y * 1.6);
    float cut = 1.0 - smoothstep(0.06, 0.14, fwidth(at.x) );
    if (cut > 0.3 && at.y > 0.16 && leaflet > 0.86 - 0.42 * at.y) discard;
    look.color *= 0.62 + 0.75 * mix(0.5, abs(leaflet - 0.35), cut) + 0.2 * at.y;
    look.color = mix(look.color, vec3(0.42, 0.36, 0.14), (1.0 - smoothstep(0.02, 0.09, at.y)) * 0.7);
    look.roughness = 0.6;
  } else { // painted sculpture with chisel marks
    float chisel = lmNoise(vPlace.xy * 13.0 + vPlace.z * 11.0) * 0.6 + lmNoise(vPlace.zy * 31.0 + vPlace.x * 17.0) * 0.4;
    look.color *= mix(1.0, 0.76 + 0.46 * chisel, fine) * (0.9 + 0.2 * lmNoise(vPlace.xy * 2.4 + vPlace.z * 2.0));
    look.roughness = 0.72;
    look.bump = 0.011 * chisel * fine;
  }
  return look;
}

// Tilt the normal by the slope of a height given in metres.
vec3 landmarkBump(vec3 n, vec3 view, float height) {
  vec3 dx = dFdx(view);
  vec3 dy = dFdy(view);
  vec3 r1 = cross(dy, n);
  vec3 r2 = cross(n, dx);
  float det = dot(dx, r1);
  vec3 slope = sign(det) * (dFdx(height) * r1 + dFdy(height) * r2);
  return normalize(abs(det) * n - slope);
}`;

/** facade on glass: place in the pane in metres, then the pane's width and height. A negative width stays dark at night. */
const GLASS = `
uniform float uNight;
vec3 glassGlow;
float glassFrame;
void landmarkGlass(inout vec3 color) {
  vec2 size = vec2(abs(vFacade.z), vFacade.w);
  vec2 at = vFacade.xy;
  vec2 px = max(fwidth(at), vec2(1e-4));
  float near = 1.0 - smoothstep(0.06, 0.3, max(px.x, px.y));
  float panes = max(1.0, floor(size.x / 1.35 + 0.51));
  float pitch = size.x / panes;
  float rows = size.y > 1.7 ? max(2.0, floor(size.y / 2.0 + 0.51)) : 1.0;
  vec2 cell = vec2(floor(at.x / pitch), floor(at.y / size.y * rows));
  vec2 edge = min(at, size - at);
  float side = 1.0 - smoothstep(0.055, 0.055 + px.x, min(edge.x, abs(fract(at.x / pitch + 0.5) - 0.5) * pitch + 0.02));
  float rail = 1.0 - smoothstep(0.055, 0.055 + px.y, min(edge.y, abs(fract(at.y / size.y * rows + 0.5) - 0.5) * size.y / rows + 0.02));
  float frame = max(side, rail) * near;
  glassFrame = frame;
  vec2 id = cell + floor(vPlace.xz * 0.21) + floor(vPlace.y * 0.3);
  float roll = lmHash(id);
  float height = clamp(at.y / size.y, 0.0, 1.0);
  // Blinds or curtains behind some panes, a shadow under the lintel, and the sky's gradient.
  vec3 inside = mix(color * 0.75, color * 1.5 + vec3(0.02, 0.03, 0.035), height);
  inside = mix(inside, vec3(0.3, 0.29, 0.26), step(0.78, roll) * step(height, 0.4 + 0.6 * lmHash(id + 3.0)) * 0.55);
  inside *= 1.0 - 0.45 * smoothstep(0.82, 1.0, height) * near;
  color = mix(inside, vec3(0.5, 0.51, 0.51), frame * 0.85);
  float lit = step(0.0, vFacade.z) * step(0.42, lmHash(id + 11.0));
  vec3 warm = mix(vec3(1.0, 0.72, 0.42), vec3(0.85, 0.93, 1.0), step(0.6, lmHash(id + 5.0)));
  glassGlow = warm * lit * (1.0 - frame) * (0.45 + 0.6 * height) * uNight * powered(vPlace.xz);
}`;

export interface LandmarkMaterials {
  byLayer: Record<Layer, THREE.MeshStandardMaterial>;
  setNight: (night: number) => void;
}

function withFacade(name: string, material: THREE.MeshStandardMaterial, edit: (shader: { fragmentShader: string; uniforms: Record<string, THREE.IUniform> }) => void): THREE.MeshStandardMaterial {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERTEX}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFacade = facade;\nvPlace = position;\nvTint = vec4(pow(tint.rgb, vec3(2.2)), tint.a);');
    edit(shader);
  };
  // The edits look the same to three.js unless each material names itself.
  material.customProgramCacheKey = () => `landmark-${name}`;
  return material;
}

/** With the painted close-up surfaces, lawns and floors get the same blades, cracks and stains as the city's ground. */
export function createLandmarkMaterials(surfaces?: Pick<Surfaces, 'color' | 'shape'>): LandmarkMaterials {
  const night = { value: 0 };
  const solid = withFacade('solid', new THREE.MeshStandardMaterial({ roughness: 1 }), (shader) => {
    Object.assign(shader.uniforms, { uNight: night }, POWER_UNIFORMS);
    if (surfaces) Object.assign(shader.uniforms, { uSurfaceColor: { value: surfaces.color }, uSurfaceShape: { value: surfaces.shape } });
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${VARYINGS}\nuniform float uNight;${POWER_GLSL}`)
      .replace('#include <normal_pars_fragment>', `#include <normal_pars_fragment>${surfaces ? `\n#define LANDMARK_SURFACES\n${SURFACE_READ}` : ''}${NOISE}${SOLID}`)
      .replace('#include <color_fragment>', 'landmark = landmarkLook(vTint.rgb);\ndiffuseColor.rgb = landmark.color;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = landmark.roughness;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = landmark.metalness;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = landmarkBump(normal, -vViewPosition, landmark.bump);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += landmark.color * vec3(1.0, 0.76, 0.47) * vTint.a * uNight * powered(vPlace.xz) * 1.5;');
  });
  const glass = withFacade('glass', new THREE.MeshStandardMaterial({ roughness: 0.12, metalness: 0.35 }), (shader) => {
    Object.assign(shader.uniforms, { uNight: night }, POWER_UNIFORMS);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${VARYINGS}${POWER_GLSL}${NOISE}${GLASS}`)
      .replace('#include <color_fragment>', 'vec3 paneColor = vTint.rgb;\nlandmarkGlass(paneColor);\ndiffuseColor.rgb = paneColor;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness, 0.55, glassFrame);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += glassGlow;');
  });
  const lamp = withFacade('lamp', new THREE.MeshStandardMaterial({ roughness: 0.4 }), (shader) => {
    Object.assign(shader.uniforms, { uNight: night }, POWER_UNIFORMS);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${VARYINGS}\nuniform float uNight;${POWER_GLSL}`)
      .replace('#include <color_fragment>', 'diffuseColor.rgb = vTint.rgb;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vTint.rgb * uNight * powered(vPlace.xz) * 2.4;');
  });
  return {
    byLayer: { solid, glass, lamp },
    setNight: (value) => {
      night.value = THREE.MathUtils.clamp(value, 0, 1);
    },
  };
}
