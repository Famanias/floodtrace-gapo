import * as THREE from 'three';
import { paintLeafAtlas } from './leafAtlas';
import { PLANT, PLANT_KINDS } from './models';
import { GUST_SHARE } from './wind';

/**
 * How plants are drawn. Every plant is an instance: `place` is where it stands and its size, and `look` is its turn,
 * its kind, and its rank, which decides who stays when far plants thin out. The graphics card decides from the distance which version of a plant shows, so nothing is recomputed
 * when the camera moves:
 *
 *   detailed model, then plain model, then a flat picture of one tree, then a flat picture of a whole forest patch.
 *
 * Each plant switches at its own slightly different distance, so there is no visible line where the versions meet.
 */

/** Rows of pictures: seen from the side, then from higher and higher. */
export const PICTURE_ELEVATIONS_DEG = [2, 28, 55, 82] as const;
/** Pictures from this many sides. */
export const PICTURE_SIDES = 4;

/** Slim trunks give way to the wind, and thick ones hardly. Kinds that are left out bend as much as the forest canopy. */
const SUPPLE: Partial<Record<number, number>> = {
  [PLANT.lauan]: 0.75,
  [PLANT.rainTree]: 0.55,
  [PLANT.mango]: 0.65,
  [PLANT.coconut]: 1.5,
  [PLANT.banana]: 1.6,
  [PLANT.bamboo]: 2,
  [PLANT.shrub]: 1.3,
  [PLANT.bougainvillea]: 1.3,
};

/**
 * How easily each kind is blown over, against a grown tree. Bananas go first, as in PAGASA's list for each wind signal,
 * and palms and bamboo last. Bushes have nothing to topple.
 */
const TOPPLES: Partial<Record<number, number>> = {
  [PLANT.banana]: 8,
  [PLANT.coconut]: 0.4,
  [PLANT.bamboo]: 0.4,
  [PLANT.shrub]: 0,
  [PLANT.bougainvillea]: 0,
  [PLANT.forestPatch]: 0,
  [PLANT.forestPatchTall]: 0,
  [PLANT.mangrovePatch]: 0,
};

export interface PlantUniforms {
  /** Where the viewer is, also while shadows are drawn from the sun. */
  uEye: THREE.IUniform<THREE.Vector3>;
  uTime: THREE.IUniform<number>;
  /** Average wind in m/s along x and z. */
  uWind: THREE.IUniform<THREE.Vector2>;
  /** How far the wind has carried its gusts, in metres along x and z. */
  uGusts: THREE.IUniform<THREE.Vector2>;
  /** Metres where the detailed model ends, the plain model ends, and single trees end. */
  uReach: THREE.IUniform<THREE.Vector3>;
  /** Beyond this many metres fewer and fewer of the far plants are drawn. */
  uFullUntil: THREE.IUniform<number>;
  /** Share of far plants that the device can afford, from 0 to 1. */
  uShare: THREE.IUniform<number>;
  uGroundReach: THREE.IUniform<number>;
  /** Direction to the sun, or to the moon at night. */
  uSun: THREE.IUniform<THREE.Vector3>;
  uLeaves: THREE.IUniform<THREE.Texture>;
  uPictureColor: THREE.IUniform<THREE.Texture | null>;
  uPictureNormal: THREE.IUniform<THREE.Texture | null>;
  /** Half the width, half the height and the middle height of each kind. */
  uKindSize: THREE.IUniform<THREE.Vector3[]>;
  /** How easily each kind bends in the wind. */
  uSupple: THREE.IUniform<number[]>;
  /** Share of the grown trees that a storm has blown over. */
  uFallen: THREE.IUniform<number>;
  /** The way they fell, along x and z. */
  uFellAlong: THREE.IUniform<THREE.Vector2>;
  uTopples: THREE.IUniform<number[]>;
}

export function createPlantUniforms(leafCell: number): PlantUniforms {
  const { data, size } = paintLeafAtlas(leafCell);
  const leaves = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  leaves.minFilter = THREE.LinearMipmapLinearFilter;
  leaves.magFilter = THREE.LinearFilter;
  leaves.generateMipmaps = true;
  leaves.anisotropy = 4;
  leaves.needsUpdate = true;
  return {
    uEye: { value: new THREE.Vector3() },
    uTime: { value: 0 },
    uWind: { value: new THREE.Vector2(2.5, 1) },
    uGusts: { value: new THREE.Vector2() },
    uReach: { value: new THREE.Vector3(80, 220, 900) },
    uFullUntil: { value: 2500 },
    uShare: { value: 1 },
    uGroundReach: { value: 90 },
    uSun: { value: new THREE.Vector3(0.5, 0.7, 0.5).normalize() },
    uLeaves: { value: leaves },
    uPictureColor: { value: null },
    uPictureNormal: { value: null },
    uKindSize: { value: Array.from({ length: PLANT_KINDS }, () => new THREE.Vector3(1, 1, 1)) },
    uSupple: { value: Array.from({ length: PLANT_KINDS }, (_, kind) => SUPPLE[kind] ?? 1) },
    uFallen: { value: 0 },
    uFellAlong: { value: new THREE.Vector2(1, 0) },
    uTopples: { value: Array.from({ length: PLANT_KINDS }, (_, kind) => TOPPLES[kind] ?? 1) },
  };
}

/** Which distances a mesh covers. */
export type Band = 'near' | 'mid' | 'tree' | 'patch' | 'ground';

const BAND: Record<Band, string> = {
  near: 'away < edge.x',
  mid: 'away >= edge.x && away < edge.y',
  tree: 'away >= edge.y && away < edge.z',
  patch: 'away >= edge.z',
  ground: 'away < uGroundReach',
};

const PLACE_PARS = /* glsl */ `
attribute vec4 place;
attribute vec4 look;
uniform vec3 uEye;
uniform float uTime;
uniform vec2 uWind;
uniform vec2 uGusts;
uniform vec3 uKindSize[KINDS];
uniform float uSupple[KINDS];
uniform float uFallen;
uniform vec2 uFellAlong;
uniform float uTopples[KINDS];
uniform vec3 uReach;
uniform float uFullUntil;
uniform float uShare;
uniform float uGroundReach;

float plantHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

/** Size of this plant in this mesh, or 0 when another version of it shows. */
float plantScale() {
  float away = distance(uEye, place.xyz);
  float own = plantHash(place.xz + 17.0);
  vec3 edge = uReach * (1.0 - 0.16 * own);
  float scale = (BAND_TEST) ? place.w : 0.0;
  #ifdef FAR_PLANTS
    // Fewer plants far away, each a little larger, so that the forest stays closed.
    float share = uShare * min(1.0, uFullUntil / away);
    scale *= smoothstep(0.0, 0.08, share - look.z) * pow(share, -0.28);
  #endif
  #ifdef GROUND_PLANTS
    scale *= smoothstep(uGroundReach, uGroundReach * 0.7, away);
  #endif
  return scale;
}

/** How far this plant has gone over, from 0 to 1. Which ones fall is made up, how many is not. */
float plantDown() {
  #ifdef GROUND_PLANTS
    return 0.0;
  #else
    float goes = uFallen * uTopples[int(look.y * 255.0 + 0.5)];
    return goes <= 0.0 ? 0.0 : smoothstep(0.0, 0.006, goes - plantHash(place.zx + 31.0));
  #endif
}

/** A tint for each plant: some yellower, some darker, and whole hillsides that differ a little. */
vec3 plantTint() {
  float own = plantHash(place.xz);
  float other = plantHash(place.zx + 5.0);
  float hill = 0.5 + 0.5 * sin(place.x * 0.006 + sin(place.z * 0.0043) * 2.0) * sin(place.z * 0.0071);
  float dry = clamp(look.w * 0.75 + hill * 0.35 + (own - 0.5) * 0.7, 0.0, 1.0);
  vec3 tint = mix(vec3(0.62, 0.78, 0.8), vec3(1.0, 1.0, 1.0), smoothstep(0.0, 0.5, dry));
  tint = mix(tint, vec3(1.42, 1.22, 0.92), smoothstep(0.55, 1.0, dry));
  // Strong wind tears and burns leaves. A forest patch in the distance also shows the gaps between its fallen trees.
  #ifdef FAR_PLANTS
    float torn = min(0.9, uFallen * 1.4);
  #else
    float torn = min(0.9, uFallen * 0.8);
  #endif
  tint = mix(tint, vec3(1.4, 0.86, 0.55), torn);
  return tint * (0.82 + 0.36 * other);
}`;

/**
 * The wind at one plant. Gusts are a pattern on the ground that the wind carries along, so they cross a forest as
 * waves. All versions of a plant, from the detailed model to the forest patch, use the same rules and move alike.
 */
export const PLANT_AIR = /* glsl */ `
struct PlantAir { vec2 along; float speed; float gust; };

PlantAir plantAir() {
  PlantAir air;
  vec2 p = place.xz - uGusts;
  float broad = sin(p.x * 0.019 + 1.7 * sin(p.y * 0.0131)) * sin(p.y * 0.0163 + 1.4 * sin(p.x * 0.0117 + 1.0));
  float fine = sin(p.x * 0.061 + p.y * 0.037 + 2.0 * sin(p.y * 0.029)) * sin(p.y * 0.053 - p.x * 0.031);
  air.gust = clamp(broad * 1.15 + fine * 0.35, -1.0, 1.0);
  float average = length(uWind);
  air.along = uWind / max(average, 0.01);
  air.speed = average * (1.0 + ${GUST_SHARE.toFixed(2)} * air.gust);
  return air;
}`;

const WIND_PARS = /* glsl */ `
${PLANT_AIR}

/** How far the wind pushes a point at this height above the foot of the plant. The foot stays where it is. */
vec3 plantSway(PlantAir air, float height, float size) {
  if (size <= 0.0 || height <= 0.0) return vec3(0.0);
  #ifdef GROUND_PLANTS
    float tall = 1.2 * size;
    float supple = 2.4;
  #else
    int kind = int(look.y * 255.0 + 0.5);
    float tall = max(2.0 * uKindSize[kind].z * size, 0.5);
    float supple = uSupple[kind];
  #endif
  float own = plantHash(place.zx + 9.0) * 6.2831853;
  // Tall plants swing slowly.
  float beat = uTime * 6.2831853 / (1.1 + 0.13 * tall);
  float lean = min(0.55, supple * 0.3 * pow(air.speed / 25.0, 1.2));
  float bend = height * min(1.3, height / tall);
  vec2 push = lean * bend * (air.along * (1.0 + 0.42 * sin(beat + own)) + vec2(-air.along.y, air.along.x) * 0.3 * sin(beat * 0.77 + own * 2.0));
  return vec3(push.x, -0.6 * dot(push, push) / max(height, 0.5), push.y);
}

/** Gusts turn leaves over and show their paler undersides, which is how wind on a hillside shows from far away. */
vec3 plantFlash(PlantAir air) {
  float strength = smoothstep(2.0, 16.0, length(uWind));
  return vec3(1.0) + strength * air.gust * vec3(0.17, 0.16, 0.2);
}`;

const MODEL_VERTEX = /* glsl */ `
float plantSize = plantScale();
float plantTurn = look.x * 6.2831853;
float plantCos = cos(plantTurn);
float plantSin = sin(plantTurn);
mat3 plantYaw = mat3(plantCos, 0.0, -plantSin, 0.0, 1.0, 0.0, plantSin, 0.0, plantCos);
// A fallen tree lies along the wind, give or take, with its crown on the ground.
float plantFell = plantDown();
if (plantFell > 0.0) {
  float spread = (plantHash(place.xz + 47.0) - 0.5) * 1.2;
  vec2 along = mat2(cos(spread), sin(spread), -sin(spread), cos(spread)) * uFellAlong;
  float c = cos(1.42 * plantFell);
  float s = sin(1.42 * plantFell);
  vec3 axis = vec3(along.y, 0.0, -along.x);
  mat3 cross_ = mat3(0.0, axis.z, -axis.y, -axis.z, 0.0, axis.x, axis.y, -axis.x, 0.0);
  plantYaw = (mat3(1.0) + s * cross_ + (1.0 - c) * cross_ * cross_) * plantYaw;
}
`;

const MODEL_POSITION = /* glsl */ `
vec3 plantLocal = plantYaw * position * plantSize;
#ifndef PLANT_SHADOW
  vec3 plantPush = plantSway(plantWindNow, plantLocal.y, plantSize);
  // Leaves stream downwind and flutter, faster in a strong wind. Past 65 km/h they are stretched as far as they go.
  float leafPull = flex.x * plantSize * pow(min(plantWindNow.speed, 18.0) / 2.8, 0.7);
  float leafPhase = place.x + position.x * 1.3 + position.y * 0.9;
  float flutter = 0.5 * sin(uTime * 2.7 + leafPhase) + min(0.45, plantWindNow.speed * 0.025) * sin(uTime * 8.3 + leafPhase * 2.3 + position.z * 1.9);
  plantPush.xz += leafPull * (plantWindNow.along * (0.4 + flutter) + vec2(-plantWindNow.along.y, plantWindNow.along.x) * 0.45 * flutter);
  plantPush.y += leafPull * 0.35 * flutter;
  plantLocal += plantPush;
#endif
vec3 transformed = place.xyz + plantLocal;`;

/** Shadows are drawn once and not in every frame, so look them up where this part of the plant stands without wind. */
const CALM_SHADOWS = (push: string) => /* glsl */ `
#include <worldpos_vertex>
#if defined(USE_SHADOWMAP)
  worldPosition.xyz -= (${push});
#endif`;

/**
 * Turn a picture towards the viewer and pick the one taken from about the same direction.
 * View direction, size of the card and picture cell all use the same rules as impostors.ts.
 */
const PICTURE_PARS = /* glsl */ `
uniform vec3 uSun;

struct PictureCard { vec3 center; vec3 right; vec3 up; vec3 toward; vec2 uv; float depth; };

PictureCard pictureCard(float size, vec3 toward, vec2 corner) {
  PictureCard card;
  int kind = int(look.y * 255.0 + 0.5);
  // A fallen tree is a low heap from far away.
  vec3 extent = uKindSize[kind] * size * mix(vec3(1.0), vec3(1.25, 0.35, 0.3), plantDown());
  float pitch = asin(clamp(toward.y, -1.0, 1.0));
  // Between two pictures each plant takes one or the other, so a turning view changes them one by one.
  float row = clamp(degrees(pitch) / 26.7 + plantHash(place.zx) - 0.5, 0.0, 3.0);
  row = floor(row + 0.5);
  float bearing = atan(toward.z, toward.x) / 6.2831853 + look.x;
  float side = floor(fract(bearing) * SIDES);
  vec3 flatRight = length(toward.xz) > 0.001 ? normalize(vec3(toward.z, 0.0, -toward.x)) : vec3(1.0, 0.0, 0.0);
  card.right = flatRight;
  card.up = cross(toward, flatRight);
  card.toward = toward;
  float halfHeight = extent.y * abs(cos(pitch)) + extent.x * abs(sin(pitch));
  card.center = place.xyz + vec3(0.0, extent.z, 0.0);
  card.center += card.right * corner.x * extent.x + card.up * corner.y * halfHeight;
  card.depth = extent.x * (0.25 + 0.75 * abs(sin(pitch)));
  card.uv = (vec2(float(kind), row * SIDES + side) + 0.5 + corner * 0.5) / vec2(KINDS, 4.0 * SIDES);
  return card;
}`;

const FOG_VERTEX = /* glsl */ `
#include <fog_vertex>
vPlantHeight = place.y;`;

/** The same haze as the ground, which thins with altitude, so that trees never look paler than their hill. */
const FOG_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
  float plantFog = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, clamp(plantFog * exp(-0.00055 * max(vPlantHeight, 0.0)), 0.0, 0.88));
#endif`;

/** Leaves let some sunlight through, which makes trees glow when the sun is behind them. */
const SUN_THROUGH_LEAVES = /* glsl */ `
#include <lights_fragment_end>
#if NUM_DIR_LIGHTS > 0
  float sunBehind = saturate(0.35 - 0.65 * dot(normal, directionalLights[0].direction));
  reflectedLight.directDiffuse += directionalLights[0].color * BRDF_Lambert(material.diffuseColor) * vec3(1.05, 1.0, 0.45) * sunBehind * plantGlow * 0.3;
#endif`;

function swap(source: string, chunk: string, replacement: string): string {
  if (!source.includes(chunk)) throw new Error(`plant shader: three.js no longer has ${chunk}`);
  return source.replace(chunk, () => replacement);
}

function bandDefines(band: Band): string {
  return `#define KINDS ${PLANT_KINDS}\n#define SIDES ${PICTURE_SIDES}.0\n${band === 'patch' ? '#define FAR_PLANTS\n' : ''}${band === 'ground' ? '#define GROUND_PLANTS\n' : ''}`;
}
const placePars = (band: Band) => `${bandDefines(band)}${PLACE_PARS.replace('BAND_TEST', BAND[band])}`;

/** Edges of leaves shrink away in small copies of a texture. This keeps their cover the same at any distance. */
const LEAF_ALPHA = /* glsl */ `
float leafAlpha(sampler2D picture, vec2 uv, float alpha, float texels) {
  vec2 dx = dFdx(uv) * texels;
  vec2 dy = dFdy(uv) * texels;
  float copy = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
  return alpha * (1.0 + copy * 0.1);
}`;

/** Leaves right in front of the viewer dissolve, so that flying through a crown never blocks the view. */
const CLEAR_VIEW = /* glsl */ `
if (length(vViewPosition) < 7.0 + 9.0 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard;`;

export function createModelMaterial(uniforms: PlantUniforms, band: 'near' | 'mid' | 'ground', smoothEdges: boolean): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, side: THREE.DoubleSide, vertexColors: true });
  material.name = `plants-${band}`;
  material.alphaToCoverage = smoothEdges;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    let vertex = swap(shader.vertexShader, '#include <common>', `#include <common>\n${placePars(band)}\n${WIND_PARS}\nattribute vec2 flex;\nvarying vec2 vLeafUv;\nvarying float vGlow;\nvarying float vPlantHeight;`);
    vertex = swap(vertex, '#include <color_vertex>', '#include <color_vertex>\nPlantAir plantWindNow = plantAir();\nvColor.rgb *= plantTint() * plantFlash(plantWindNow);\nvLeafUv = uv;\nvGlow = flex.y;');
    vertex = swap(vertex, '#include <beginnormal_vertex>', `${MODEL_VERTEX}\nvec3 objectNormal = plantYaw * normal;`);
    vertex = swap(vertex, '#include <begin_vertex>', MODEL_POSITION);
    vertex = swap(vertex, '#include <worldpos_vertex>', CALM_SHADOWS('plantPush'));
    shader.vertexShader = swap(vertex, '#include <fog_vertex>', FOG_VERTEX);
    let fragment = swap(shader.fragmentShader, '#include <common>', `#include <common>\nuniform sampler2D uLeaves;\nvarying vec2 vLeafUv;\nvarying float vGlow;\nvarying float vPlantHeight;\n${LEAF_ALPHA}`);
    fragment = swap(fragment, '#include <map_fragment>', /* glsl */ `
      ${CLEAR_VIEW}
      vec4 leaf = texture2D(uLeaves, vLeafUv);
      float leafCover = leafAlpha(uLeaves, vLeafUv, leaf.a, float(textureSize(uLeaves, 0).x));
      ${smoothEdges ? 'diffuseColor.a = clamp((leafCover - 0.5) / max(fwidth(leafCover), 0.0001) + 0.5, 0.0, 1.0); if (diffuseColor.a < 0.02) discard;' : 'if (leafCover < 0.5) discard;'}
      diffuseColor.rgb *= leaf.rgb * 2.0;
      float plantGlow = vGlow;`);
    fragment = swap(fragment, '#include <normal_fragment_begin>', 'float faceDirection = 1.0;\nvec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;');
    fragment = swap(fragment, '#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColorBlended *= 0.4;');
    fragment = swap(fragment, '#include <lights_fragment_end>', SUN_THROUGH_LEAVES);
    shader.fragmentShader = swap(fragment, '#include <fog_fragment>', FOG_FRAGMENT);
  };
  material.customProgramCacheKey = () => `floodtrace-plants-${band}-${smoothEdges}`;
  return material;
}

export function createModelShadowMaterial(uniforms: PlantUniforms, band: 'near' | 'mid'): THREE.MeshDepthMaterial {
  const material = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    const vertex = swap(shader.vertexShader, '#include <common>', `#include <common>\n#define PLANT_SHADOW\n${placePars(band)}\nvarying vec2 vLeafUv;`);
    shader.vertexShader = swap(vertex, '#include <begin_vertex>', `vLeafUv = uv;\n${MODEL_VERTEX}\n${MODEL_POSITION}`);
    const fragment = swap(shader.fragmentShader, '#include <common>', `#include <common>\nuniform sampler2D uLeaves;\nvarying vec2 vLeafUv;\n${LEAF_ALPHA}`);
    shader.fragmentShader = swap(fragment, '#include <map_fragment>', 'if (leafAlpha(uLeaves, vLeafUv, texture2D(uLeaves, vLeafUv).a, float(textureSize(uLeaves, 0).x)) < 0.5) discard;');
  };
  material.customProgramCacheKey = () => `floodtrace-plants-shadow-${band}`;
  return material;
}

export function createPictureMaterial(uniforms: PlantUniforms, band: 'tree' | 'patch', smoothEdges: boolean): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
  material.name = `plant-pictures-${band}`;
  material.alphaToCoverage = smoothEdges;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    let vertex = swap(shader.vertexShader, '#include <common>', `#include <common>\n${placePars(band)}\n${WIND_PARS}\n${PICTURE_PARS}\nvarying vec2 vPictureUv;\nvarying vec3 vRight;\nvarying vec3 vUp;\nvarying vec3 vToward;\nvarying vec3 vTint;\nvarying float vPlantHeight;`);
    vertex = swap(vertex, '#include <beginnormal_vertex>', /* glsl */ `
      float plantSize = plantScale();
      PictureCard card = pictureCard(plantSize, normalize(cameraPosition - place.xyz), position.xy);
      PlantAir plantWindNow = plantAir();
      vec3 plantPush = plantSway(plantWindNow, card.center.y - place.y, plantSize);
      vPictureUv = card.uv;
      vRight = mat3(viewMatrix) * card.right;
      vUp = mat3(viewMatrix) * card.up;
      vToward = mat3(viewMatrix) * card.toward;
      vTint = plantTint() * plantFlash(plantWindNow);
      vec3 objectNormal = card.toward;`);
    vertex = swap(vertex, '#include <begin_vertex>', 'vec3 transformed = card.center + plantPush;');
    // Draw the card as deep as the front of the crown, so that steep ground does not cut through it.
    vertex = swap(vertex, '#include <project_vertex>', /* glsl */ `
      #include <project_vertex>
      vec4 front = projectionMatrix * (mvPosition + vec4(0.0, 0.0, card.depth, 0.0));
      gl_Position.z = front.z / front.w * gl_Position.w;`);
    // Look up shadows from the sunny side of the crown, so that a plant's own shadow card does not darken it.
    vertex = swap(vertex, '#include <worldpos_vertex>', CALM_SHADOWS('plantPush - uSun * card.depth * 1.15'));
    shader.vertexShader = swap(vertex, '#include <fog_vertex>', FOG_VERTEX);
    let fragment = swap(shader.fragmentShader, '#include <common>', `#include <common>\nuniform sampler2D uPictureColor;\nuniform sampler2D uPictureNormal;\nvarying vec2 vPictureUv;\nvarying vec3 vRight;\nvarying vec3 vUp;\nvarying vec3 vToward;\nvarying vec3 vTint;\nvarying float vPlantHeight;\n${LEAF_ALPHA}`);
    fragment = swap(fragment, '#include <map_fragment>', /* glsl */ `
      vec4 picture = texture2D(uPictureColor, vPictureUv);
      float leafCover = leafAlpha(uPictureColor, vPictureUv, picture.a, float(textureSize(uPictureColor, 0).x));
      ${smoothEdges ? 'diffuseColor.a = clamp((leafCover - 0.5) / max(fwidth(leafCover), 0.0001) + 0.5, 0.0, 1.0); if (diffuseColor.a < 0.02) discard;' : 'if (leafCover < 0.5) discard;'}
      diffuseColor.rgb = picture.rgb * picture.rgb * vTint;
      float plantGlow = 1.0;`);
    fragment = swap(fragment, '#include <normal_fragment_begin>', /* glsl */ `
      float faceDirection = 1.0;
      vec3 taken = texture2D(uPictureNormal, vPictureUv).xyz * 2.0 - 1.0;
      vec3 normal = normalize(vRight * taken.x + vUp * taken.y + vToward * taken.z);
      vec3 nonPerturbedNormal = normalize(vToward);`);
    fragment = swap(fragment, '#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColorBlended *= 0.4;');
    fragment = swap(fragment, '#include <lights_fragment_end>', SUN_THROUGH_LEAVES);
    shader.fragmentShader = swap(fragment, '#include <fog_fragment>', FOG_FRAGMENT);
  };
  material.customProgramCacheKey = () => `floodtrace-plant-pictures-${band}-${smoothEdges}`;
  return material;
}

/** Shadows of pictures: a card turned to the sun. */
export function createPictureShadowMaterial(uniforms: PlantUniforms, band: 'tree' | 'patch'): THREE.MeshDepthMaterial {
  const material = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    const vertex = swap(shader.vertexShader, '#include <common>', `#include <common>\n${placePars(band)}\n${PICTURE_PARS}\nvarying vec2 vPictureUv;`);
    shader.vertexShader = swap(vertex, '#include <begin_vertex>', /* glsl */ `
      vec3 toSun = normalize(vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]));
      PictureCard card = pictureCard(plantScale(), toSun, position.xy);
      vPictureUv = card.uv;
      vec3 transformed = card.center;`);
    const fragment = swap(shader.fragmentShader, '#include <common>', `#include <common>\nuniform sampler2D uPictureColor;\nvarying vec2 vPictureUv;`);
    shader.fragmentShader = swap(fragment, '#include <map_fragment>', 'if (texture2D(uPictureColor, vPictureUv).a < 0.4) discard;');
  };
  material.customProgramCacheKey = () => `floodtrace-plant-pictures-shadow-${band}`;
  return material;
}
