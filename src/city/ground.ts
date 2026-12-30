import * as THREE from 'three';
import type { GridInfo } from '../geo/grid';
import { buildGroundMaps } from './groundCover';
import { GROUND_PLAN_PARS } from './groundPlan';
import { buildCanopyTexture, buildDetailTexture, DETAIL_SIZE } from './groundTextures';
import { SURFACE_NAMES, type Surfaces } from './surfaces/paint';
import { SURFACE_READ } from './surfaces/read';

/**
 * The ground's surface, coded rather than photographed. Land cover data decides where each surface goes,
 * and the shader below draws it: forest, grass, farmland, pavement, bare soil, sand, mud and rock.
 *
 * The material needs only positions and normals, so any number of terrain meshes can share it.
 */

/** River bed mask in scene metres: 0 is ordinary ground, 255 is the river bed, and values between are the bank. */
export interface GroundChannel {
  data: Uint8Array;
  size: number;
  minX: number;
  minZ: number;
  extent: number;
}

/** Everything that groundPlan.ts reads. The grass blades share these. */
export interface GroundPlanUniforms {
  uCoverA: THREE.IUniform<THREE.Texture>;
  uCoverB: THREE.IUniform<THREE.Texture>;
  uSite: THREE.IUniform<THREE.Texture>;
  uCanopy: THREE.IUniform<THREE.Texture>;
  uDetail: THREE.IUniform<THREE.Texture>;
  uChannel: THREE.IUniform<THREE.Texture>;
  uGridRect: THREE.IUniform<THREE.Vector4>;
  uChannelRect: THREE.IUniform<THREE.Vector4>;
  uHasChannel: THREE.IUniform<number>;
}

interface GroundUniforms extends GroundPlanUniforms {
  uSurfaceColor: THREE.IUniform<THREE.Texture>;
  uSurfaceShape: THREE.IUniform<THREE.Texture>;
  /** 0 is dry ground and 1 is soaked, with puddles. */
  uWet: THREE.IUniform<number>;
}

/**
 * The drawn depth of the ground and the sea, pushed back by two pixels. Roads lie centimetres above the ground, so from
 * far away the two would flicker. Pushing the ground back, and not pulling roads forward, also keeps flood water on top
 * of the roads.
 */
export const BEHIND_ROADS = { polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 } as const;

function dataTexture(data: Uint8Array, width: number, height: number, format: THREE.PixelFormat = THREE.RGBAFormat): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, width, height, format, THREE.UnsignedByteType);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

function patternTexture(data: Uint8Array): THREE.DataTexture {
  const texture = dataTexture(data, DETAIL_SIZE, DETAIL_SIZE);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

const VERTEX_PARS = /* glsl */ `
#include <common>
varying vec3 vGroundPos;
varying vec3 vGroundNormal;`;

const VERTEX_MAIN = /* glsl */ `
#include <worldpos_vertex>
vGroundPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vGroundNormal = mat3(modelMatrix) * objectNormal;`;

const FRAGMENT_PARS = /* glsl */ `
#include <common>
#define GROUND_READ(picture, uv) texture2D(picture, uv)
uniform float uWet;
varying vec3 vGroundPos;
varying vec3 vGroundNormal;
${SURFACE_READ}
${GROUND_PLAN_PARS}

vec3 surfaceTone(int layer, GroundPlan plan) {
  if (layer == LAYER_LAWN) return plan.lawn;
  if (layer == LAYER_MEADOW) return plan.meadow;
  if (layer == LAYER_SOIL) return plan.soil;
  if (layer == LAYER_SAND) return srgb(214.0, 194.0, 156.0);
  if (layer == LAYER_GRAVEL) return mix(plan.soil, srgb(142.0, 134.0, 122.0), 0.65);
  if (layer == LAYER_CONCRETE) return plan.concrete;
  if (layer == LAYER_PAVERS) return srgb(150.0, 124.0, 106.0);
  if (layer == LAYER_LITTER) return srgb(92.0, 74.0, 48.0);
  if (layer == LAYER_ROCK) return srgb(122.0, 108.0, 92.0);
  if (layer == LAYER_ASPHALT) return srgb(98.0, 97.0, 96.0);
  return srgb(104.0, 92.0, 72.0);
}`;

const FRAGMENT_COLOR = /* glsl */ `
#include <color_fragment>
float groundRough = 0.95;
float groundShine = 1.0;
vec3 groundTilt = vec3(0.0);
if (vGroundPos.y < -3.0) {
  // The bay covers this almost completely, so skip the detailed surfaces.
  diffuseColor.rgb = mix(srgb(120.0, 122.0, 98.0), srgb(44.0, 72.0, 72.0), smoothstep(3.0, 9.0, -vGroundPos.y));
} else {
  vec2 p = vGroundPos.xz;
  float elevation = vGroundPos.y;
  float viewDistance = length(cameraPosition - vGroundPos);
  float steepness = 1.0 - clamp(normalize(vGroundNormal).y, 0.0, 1.0);
  vec2 gx = dFdx(p);
  vec2 gy = dFdy(p);
  // Metres of ground that one pixel covers, seen from the front and not along the slant.
  float pixel = sqrt(max(length(gx) * length(gy), 1e-8));
  GroundPlan plan = groundPlan(p, elevation, steepness, pixel, gx, gy);

  // The three surfaces with the largest share are drawn, and the rest is too little to see.
  ivec3 best = ivec3(LAYER_SOIL);
  vec3 most = vec3(0.0);
  for (int i = 0; i < LAYERS; i++) {
    float share = plan.share[i];
    if (share > most.x) { most = vec3(share, most.xy); best = ivec3(i, best.xy); }
    else if (share > most.y) { most.yz = vec2(share, most.y); best.yz = ivec2(i, best.y); }
    else if (share > most.z) { most.z = share; best.z = i; }
  }

  // Too small a share never rises above the largest, however tall it is.
  most *= step(most.x - 0.5, most);

  float crownsVisible = smoothstep(260.0, 900.0, viewDistance) * plan.crowns;
  // Single blades and stones, until they are finer than a pixel.
  float closeUp = 1.0 - smoothstep(0.1, 0.3, pixel);
  vec2 lotTurned = LOT_TURN * p;
  vec3 colors[3];
  vec2 tilts[3];
  vec3 roughs = vec3(0.95);
  vec3 heights = vec3(0.5);
  float green = 0.0;
  float greenTotal = 0.0;
  for (int i = 0; i < 3; i++) {
    int layer = best[i];
    colors[i] = surfaceTone(layer, plan);
    tilts[i] = vec2(0.0);
    if (most[i] < 0.03) continue;
    bool laid = layer == LAYER_CONCRETE || layer == LAYER_PAVERS || layer == LAYER_ASPHALT;
    if (closeUp > 0.0 && crownsVisible < 0.99) {
      float metres = METRES[layer];
      Surface s;
      if (laid) {
        s = readSurface(layer, lotTurned / metres + plan.lot * (layer == LAYER_PAVERS ? 0.0 : 1.0), LOT_TURN * gx / metres, LOT_TURN * gy / metres);
        s.tilt = s.tilt * LOT_TURN;
      } else {
        s = readScattered(layer, p / metres, gx / metres, gy / metres, plan.broken);
      }
      colors[i] *= mix(vec3(1.0), surfaceAccent(s.color, layer), closeUp);
      tilts[i] = s.tilt * closeUp;
      heights[i] = mix(0.5, s.height, closeUp);
      roughs[i] = mix(0.95, s.rough, closeUp);
    }
  }

  // The higher one shows where two surfaces meet: stones stand out of the sand, and blades reach over the soil.
  vec3 score = most + heights * 0.42 * step(0.03, most);
  float top = max(score.x, max(score.y, score.z));
  vec3 weight = max(score - top + 0.13, 0.0) * step(0.03, most);
  weight /= max(weight.x + weight.y + weight.z, 1e-4);
  vec3 ground = colors[0] * weight.x + colors[1] * weight.y + colors[2] * weight.z;
  groundTilt.xz = tilts[0] * weight.x + tilts[1] * weight.y + tilts[2] * weight.z;
  groundRough = dot(roughs, weight);
  float height = dot(heights, weight);
  float hard = 0.0;
  float sandy = 0.0;
  for (int i = 0; i < 3; i++) {
    int layer = best[i];
    if (layer == LAYER_LAWN || layer == LAYER_MEADOW) green += weight[i];
    if (layer == LAYER_CONCRETE || layer == LAYER_PAVERS || layer == LAYER_ASPHALT) hard += weight[i];
    if (layer == LAYER_SAND) sandy += weight[i];
  }

  // Tufts, weeds, stones and damp spots, for a view from a few steps up to a few hundred metres.
  float middle = 1.0 - smoothstep(0.7, 2.4, pixel);
  if (middle > 0.0 && crownsVisible < 0.99) {
    // Close up only the broad tones of this layer show. Its tufts would look like giant leaves between real blades.
    float blur = max(1.0, 0.16 / pixel * (1.0 - smoothstep(0.008, 0.024, pixel)));
    vec2 uv = GROUND_TURN_B * p / 16.0;
    vec2 ux = GROUND_TURN_B * gx / 16.0 * blur;
    vec2 uy = GROUND_TURN_B * gy / 16.0 * blur;
    if (green > 0.01) {
      Surface s = readScattered(LAYER_FIELD, uv, ux, uy, plan.broken * 0.4);
      vec3 accent = surfaceAccent(s.color, LAYER_FIELD);
      // Thin spots turn olive. Truly bare ones belong to the soil.
      accent.r = min(accent.r, accent.g * 1.3);
      ground *= mix(vec3(1.0), accent, green * middle);
      groundTilt.xz += s.tilt * GROUND_TURN_B * green * middle * 0.8;
    }
    if (green < 0.99) {
      Surface s = readScattered(LAYER_YARD, uv, ux, uy, plan.broken * 0.4 + 0.5);
      float amount = (1.0 - green) * middle * mix(1.0, 0.55, hard) * mix(1.0, 0.28, sandy);
      ground *= mix(vec3(1.0), surfaceAccent(s.color, LAYER_YARD), amount);
      groundTilt.xz += s.tilt * GROUND_TURN_B * amount * mix(0.8, 0.25, hard);
    }
  }

  // Crowns from far away. Their own trees stand on them close up.
  ground = mix(ground, plan.crown, crownsVisible);
  groundTilt.xz = mix(groundTilt.xz, plan.crownTilt * 0.85, crownsVisible);
  groundRough = mix(groundRough, 0.96, crownsVisible);

  // The bed of the bay: pale shallows, darker with depth.
  vec3 seabed = mix(srgb(150.0, 146.0, 112.0), srgb(44.0, 72.0, 72.0), smoothstep(0.5, 9.0, -elevation));
  ground = mix(ground, seabed, plan.bed * smoothstep(-0.2, -1.2, elevation));

  // Rain soaks in and darkens the ground, and fills the hollows of whatever holds water.
  float soaked = uWet * (1.0 - crownsVisible);
  ground *= mix(1.0, 0.6, max(soaked * (1.0 - green * 0.55), plan.damp * (1.0 - plan.bed) * 0.8));
  groundRough = mix(groundRough, 0.42, max(soaked * 0.75, plan.damp * 0.8));
  float puddle = smoothstep(0.56, 0.62, GROUND_READ(uDetail, GROUND_TURN_A * p / 41.0).r + (0.5 - height) * 0.35) * smoothstep(0.35, 0.9, soaked)
    * (1.0 - green) * (1.0 - smoothstep(0.004, 0.02, steepness)) * (1.0 - smoothstep(0.4, 1.4, pixel));
  ground *= 1.0 - 0.35 * puddle;
  groundTilt *= 1.0 - 0.95 * puddle;
  groundRough = mix(groundRough, 0.05, puddle);
  // Blades scatter light instead of mirroring the sky.
  groundShine = mix(1.0, 0.45, green * (1.0 - soaked * 0.5));

  diffuseColor.rgb = ground;
}`;

const FRAGMENT_ROUGHNESS = /* glsl */ `
#include <roughnessmap_fragment>
roughnessFactor = groundRough;`;

const FRAGMENT_NORMAL = /* glsl */ `
#include <normal_fragment_maps>
normal = normalize(normal + mat3(viewMatrix) * groundTilt);`;

const FRAGMENT_SHINE = /* glsl */ `
#include <lights_physical_fragment>
material.specularColorBlended *= groundShine;`;

// Same aerial haze as before: it thins with altitude, so the mountains keep their shape.
const FRAGMENT_FOG = /* glsl */ `
#ifdef USE_FOG
  float groundFog = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, clamp(groundFog * exp(-0.00055 * max(vGroundPos.y, 0.0)), 0.0, 0.88));
#endif`;

function replaceChunk(source: string, chunk: string, replacement: string): string {
  if (!source.includes(chunk)) throw new Error(`ground shader: three.js no longer has ${chunk}`);
  return source.replace(chunk, replacement);
}

/** Plain grey layers, for wherever there is no graphics card to paint the real ones. */
function blankSurfaces(): Pick<Surfaces, 'color' | 'shape'> {
  const grey = () => {
    const texture = new THREE.DataArrayTexture(new Uint8Array(SURFACE_NAMES.length * 4).fill(128), 1, 1, SURFACE_NAMES.length);
    texture.needsUpdate = true;
    return texture;
  };
  return { color: grey(), shape: grey() };
}

export function createGroundMaterial(
  grid: GridInfo,
  heights: Float32Array,
  landcover?: Uint8Array,
  sea?: Uint8Array,
  surfaces: Pick<Surfaces, 'color' | 'shape'> = blankSurfaces(),
): THREE.MeshStandardMaterial {
  const maps = buildGroundMaps(grid, heights, landcover, sea);
  const uniforms: GroundUniforms = {
    uCoverA: { value: dataTexture(maps.coverA, maps.width, maps.height) },
    uCoverB: { value: dataTexture(maps.coverB, maps.width, maps.height) },
    uSite: { value: dataTexture(maps.site, maps.width, maps.height) },
    uCanopy: { value: patternTexture(buildCanopyTexture()) },
    uDetail: { value: patternTexture(buildDetailTexture()) },
    uChannel: { value: dataTexture(new Uint8Array([0]), 1, 1, THREE.RedFormat) },
    // Scene x of the west edge, scene z of the north edge, then the width and depth. Raster rows run north to south.
    uGridRect: {
      value: new THREE.Vector4(
        grid.west - grid.originE,
        grid.originN - grid.north,
        grid.width * grid.cellSize,
        grid.height * grid.cellSize,
      ),
    },
    uChannelRect: { value: new THREE.Vector4(0, 0, 1, 1) },
    uHasChannel: { value: 0 },
    uSurfaceColor: { value: surfaces.color },
    uSurfaceShape: { value: surfaces.shape },
    uWet: { value: 0 },
  };

  const material = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, ...BEHIND_ROADS });
  material.name = 'ground';
  material.userData.groundUniforms = uniforms;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = replaceChunk(shader.vertexShader, '#include <common>', VERTEX_PARS);
    shader.vertexShader = replaceChunk(shader.vertexShader, '#include <worldpos_vertex>', VERTEX_MAIN);
    let fragment = replaceChunk(shader.fragmentShader, '#include <common>', FRAGMENT_PARS);
    fragment = replaceChunk(fragment, '#include <color_fragment>', FRAGMENT_COLOR);
    fragment = replaceChunk(fragment, '#include <roughnessmap_fragment>', FRAGMENT_ROUGHNESS);
    fragment = replaceChunk(fragment, '#include <normal_fragment_maps>', FRAGMENT_NORMAL);
    fragment = replaceChunk(fragment, '#include <lights_physical_fragment>', FRAGMENT_SHINE);
    shader.fragmentShader = replaceChunk(fragment, '#include <fog_fragment>', FRAGMENT_FOG);
  };
  material.customProgramCacheKey = () => 'floodtrace-ground';
  return material;
}

/** What the grass needs to know about the ground. */
export function groundPlanUniforms(material: THREE.Material): GroundPlanUniforms {
  const { uCoverA, uCoverB, uSite, uCanopy, uDetail, uChannel, uGridRect, uChannelRect, uHasChannel } = material.userData.groundUniforms as GroundUniforms;
  return { uCoverA, uCoverB, uSite, uCanopy, uDetail, uChannel, uGridRect, uChannelRect, uHasChannel };
}

/** 0 is dry ground and 1 is soaked, with puddles. */
export function setGroundWet(material: THREE.Material, wet: number): void {
  (material.userData.groundUniforms as GroundUniforms).uWet.value = THREE.MathUtils.clamp(wet, 0, 1);
}

/** Give the ground a river bed mask, so beds show mud and gravel and banks show grass and soil. */
export function setGroundChannel(material: THREE.Material, channel: GroundChannel): void {
  const uniforms = material.userData.groundUniforms as GroundUniforms | undefined;
  if (!uniforms) throw new Error('setGroundChannel needs the material from createGroundMaterial');
  if (channel.data.length !== channel.size * channel.size) {
    throw new Error(`river mask has ${channel.data.length} samples, expected ${channel.size * channel.size}`);
  }
  uniforms.uChannel.value.dispose();
  uniforms.uChannel.value = dataTexture(channel.data, channel.size, channel.size, THREE.RedFormat);
  uniforms.uChannelRect.value.set(channel.minX, channel.minZ, channel.extent, channel.extent);
  uniforms.uHasChannel.value = 1;
}
