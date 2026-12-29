import * as THREE from 'three';
import type { GridInfo } from '../src/geo/grid';
import { BEACH_FRONT_MAX_X, buildGroundMaps } from './groundCover';
import { buildCanopyTexture, buildDetailTexture, DETAIL_SIZE } from './groundTextures';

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

interface GroundUniforms {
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

const ANISOTROPY = 4;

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
  texture.anisotropy = ANISOTROPY;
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
#define BEACH_FRONT_MAX_X ${BEACH_FRONT_MAX_X.toFixed(1)}
uniform sampler2D uCoverA;
uniform sampler2D uCoverB;
uniform sampler2D uSite;
uniform sampler2D uCanopy;
uniform sampler2D uDetail;
uniform sampler2D uChannel;
uniform vec4 uGridRect;
uniform vec4 uChannelRect;
uniform float uHasChannel;
varying vec3 vGroundPos;
varying vec3 vGroundNormal;

const mat2 GROUND_TURN_A = mat2(0.7986, 0.6018, -0.6018, 0.7986);
const mat2 GROUND_TURN_B = mat2(0.3090, -0.9511, 0.9511, 0.3090);

// Colours are written as they look on screen and converted to linear light here.
vec3 srgb(float r, float g, float b) {
  return pow(vec3(r, g, b) / 255.0, vec3(2.2));
}

float groundHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}`;

const FRAGMENT_COLOR = /* glsl */ `
#include <color_fragment>
float groundRough = 0.95;
vec3 groundTilt = vec3(0.0);
if (vGroundPos.y < -3.0) {
  // The bay covers this almost completely, so skip the detailed surfaces.
  diffuseColor.rgb = mix(srgb(120.0, 122.0, 98.0), srgb(44.0, 72.0, 72.0), smoothstep(3.0, 9.0, -vGroundPos.y));
} else {
  vec2 p = vGroundPos.xz;
  float elevation = vGroundPos.y;
  float viewDistance = length(cameraPosition - vGroundPos);
  float steepness = 1.0 - clamp(normalize(vGroundNormal).y, 0.0, 1.0);
  // 1 at street level, 0 once small patterns are too fine to see.
  float closeUp = 1.0 - smoothstep(150.0, 900.0, viewDistance);

  // The same noise read at several scales and angles, so repeats never line up.
  vec4 broad = texture2D(uDetail, p / 2300.0);
  vec4 patches = texture2D(uDetail, GROUND_TURN_A * p / 510.0);
  vec4 clumps = texture2D(uDetail, GROUND_TURN_B * p / 118.0);
  vec4 near = texture2D(uDetail, p / 24.0);
  vec4 fine = texture2D(uDetail, GROUND_TURN_A * p / 5.3);
  float region = broad.r * 0.55 + patches.r * 0.45;

  // Bend the 30 m land cover cells so their edges look natural instead of stepped.
  vec2 bend = (vec2(clumps.r, texture2D(uDetail, GROUND_TURN_A * p / 131.0 + 0.37).r) - 0.5) * 34.0
            + (vec2(near.r, fine.r) - 0.5) * 5.0;
  vec2 coverUv = (p + bend - uGridRect.xy) / uGridRect.zw;
  vec4 a = texture2D(uCoverA, coverUv);
  vec4 b = texture2D(uCoverB, coverUv);
  vec4 site = texture2D(uSite, (p - uGridRect.xy) / uGridRect.zw);
  float relief = site.r;
  float dry = clamp(site.g + (region - 0.5) * 0.75 + (clumps.r - 0.5) * 0.25, 0.0, 1.0);

  // ---- Forest: tree crowns from above, with undergrowth close to the camera ----
  vec4 crownsA = texture2D(uCanopy, GROUND_TURN_A * p / 121.0);
  vec4 crownsB = texture2D(uCanopy, GROUND_TURN_B * p / 163.0);
  vec4 crowns = mix(crownsA, crownsB, smoothstep(0.42, 0.58, patches.r));
  vec3 leaf = mix(srgb(38.0, 66.0, 31.0), srgb(72.0, 98.0, 44.0), crowns.a * 0.65 + region * 0.35);
  leaf = mix(leaf, srgb(106.0, 118.0, 60.0), smoothstep(0.62, 1.0, dry) * 0.6);
  leaf = mix(leaf, srgb(26.0, 54.0, 30.0), smoothstep(0.5, 0.15, relief) * 0.55);
  vec3 forest = leaf * mix(0.42, 1.22, crowns.r);
  vec3 undergrowth = mix(srgb(56.0, 76.0, 36.0), srgb(86.0, 96.0, 48.0), clumps.r * 0.5 + near.a * 0.5);
  undergrowth = mix(undergrowth, srgb(94.0, 80.0, 54.0), smoothstep(0.6, 0.9, near.r * 0.7 + fine.r * 0.3) * 0.7);
  undergrowth *= mix(0.62, 1.25, fine.a * 0.5 + fine.g * 0.5);
  // Fallen leaves and shade between the modelled trees.
  undergrowth = mix(undergrowth, srgb(70.0, 58.0, 38.0) * mix(0.7, 1.3, fine.g), smoothstep(0.42, 0.7, patches.a * 0.3 + near.a * 0.4 + clumps.r * 0.45) * 0.65);
  undergrowth *= mix(0.72, 1.0, clumps.r);
  float crownsVisible = smoothstep(260.0, 900.0, viewDistance);
  forest = mix(undergrowth, forest, crownsVisible);

  // ---- Grass and cogon: green in the wet season, straw-coloured on dry ridges ----
  float blades = mix(0.5, mix(fine.a, fine.g, 0.5), closeUp);
  vec3 grass = mix(srgb(74.0, 98.0, 46.0), srgb(118.0, 128.0, 70.0), region);
  grass = mix(grass, srgb(164.0, 142.0, 92.0), smoothstep(0.48, 0.88, dry) * 0.75);
  grass = mix(grass, srgb(134.0, 104.0, 72.0), smoothstep(0.72, 0.95, clumps.r + (near.r - 0.5) * 0.4) * 0.6);
  grass = mix(grass, srgb(62.0, 84.0, 40.0), smoothstep(0.55, 0.9, clumps.a) * 0.35);
  grass *= mix(0.72, 1.28, blades);

  // ---- Farmland: small parcels, each at its own stage of growth, with planted rows ----
  vec2 field = GROUND_TURN_A * (p + bend * 0.25) / vec2(74.0, 46.0);
  vec2 fieldId = floor(field);
  vec2 fieldEdge = min(fract(field), 1.0 - fract(field)) * vec2(74.0, 46.0);
  float stage = groundHash(fieldId);
  vec3 crop = mix(srgb(98.0, 120.0, 58.0), srgb(166.0, 146.0, 98.0), stage);
  crop = mix(crop, srgb(126.0, 98.0, 70.0), step(0.78, groundHash(fieldId + 7.3)));
  float fieldPixel = max(fwidth(field.x) * 74.0, 0.001);
  float rows = sin(field.y * 46.0 * 3.4) * (1.0 - smoothstep(0.3, 0.9, fieldPixel));
  crop *= 1.0 + rows * 0.12 + (near.r - 0.5) * 0.25;
  float hedge = 1.0 - smoothstep(0.8, 2.4 + fieldPixel, min(fieldEdge.x, fieldEdge.y));
  crop = mix(crop, srgb(70.0, 86.0, 44.0), hedge * 0.7);

  // ---- Built-up: concrete yards and compacted earth, with weeds in the gaps ----
  vec3 concrete = mix(srgb(136.0, 131.0, 122.0), srgb(170.0, 163.0, 150.0), patches.r * 0.5 + near.r * 0.5);
  concrete *= mix(0.95, 0.72 + 0.3 * near.b, closeUp);
  concrete *= 1.0 - smoothstep(0.62, 0.95, clumps.r) * 0.28;
  concrete *= mix(1.0, mix(0.9, 1.08, fine.g), closeUp);
  vec3 earth = mix(srgb(122.0, 101.0, 78.0), srgb(156.0, 134.0, 106.0), clumps.r) * mix(0.8, 1.16, mix(0.5, fine.g, closeUp));
  float earthMix = smoothstep(0.5, 0.66, clumps.r * 0.55 + patches.r * 0.45 + (near.r - 0.5) * 0.35);
  vec3 built = mix(concrete, earth, earthMix);
  float weeds = smoothstep(0.62, 0.8, near.r * 0.6 + patches.g * 0.2 + clumps.g * 0.3) * mix(0.35, 0.8, earthMix);
  built = mix(built, srgb(86.0, 102.0, 52.0) * mix(0.75, 1.2, blades), weeds);

  // ---- Bare ground: pale quarry cuts and fresh construction soil ----
  vec3 bare = mix(srgb(166.0, 136.0, 102.0), srgb(212.0, 190.0, 158.0), region * 0.5 + clumps.r * 0.5);
  bare *= mix(0.82, 1.14, near.g * 0.5 + near.r * 0.5) * mix(1.0, mix(0.85, 1.1, fine.a), closeUp);

  // ---- Shore: dry sand above the tide line, darker wet sand below it ----
  float tideLine = elevation + (near.r - 0.5) * 0.5;
  float wetSand = 1.0 - smoothstep(0.25, 0.95, tideLine);
  vec3 sand = mix(srgb(204.0, 186.0, 152.0), srgb(222.0, 208.0, 178.0), clumps.r) * mix(0.93, 1.05, fine.g);
  sand = mix(sand, srgb(140.0, 121.0, 92.0), wetSand);

  // ---- Water beds: pale shallows, darker with depth ----
  float bedDepth = max(0.0, -elevation);
  vec3 seabed = mix(srgb(150.0, 146.0, 112.0), srgb(44.0, 72.0, 72.0), smoothstep(0.5, 9.0, bedDepth));
  seabed *= mix(0.8, 1.15, clumps.r);
  vec3 mud = mix(srgb(38.0, 56.0, 50.0), srgb(56.0, 72.0, 58.0), patches.r);
  vec3 water = mix(mud, seabed, smoothstep(-0.2, -1.2, elevation));
  // The 10 m land cover calls some shores and banks water that the map shows as land. Above the water they are sand,
  // or concrete east of the beaches, where they are piers, quays and river walls.
  water = mix(water, p.x > BEACH_FRONT_MAX_X ? concrete : sand, smoothstep(0.0, 0.3, elevation));

  // ---- Wetland and mangrove: dense dark leaves over mud ----
  vec3 wetland = mix(srgb(46.0, 42.0, 30.0), srgb(44.0, 70.0, 34.0), smoothstep(0.15, 0.45, crowns.r)) * mix(0.7, 1.2, crowns.r);
  // Close up the mangroves are modelled, and between them lies wet mud with fallen leaves and green slime.
  vec3 mudflat = mix(srgb(74.0, 66.0, 50.0), srgb(98.0, 88.0, 68.0), near.r) * mix(0.75, 1.15, fine.g);
  mudflat = mix(mudflat, srgb(62.0, 76.0, 44.0), smoothstep(0.5, 0.85, clumps.r * 0.5 + near.a * 0.5) * 0.7);
  mudflat = mix(mudflat, srgb(50.0, 54.0, 47.0), smoothstep(0.5, 0.75, patches.r * 0.5 + clumps.r * 0.5) * 0.5);
  wetland = mix(mudflat, wetland, crownsVisible);

  // Let the taller surface win where two meet, which gives crisp, uneven borders instead of a blur.
  vec4 liftA = vec4(crowns.r * 0.5, clumps.a * 0.35, 0.15, near.b * 0.25);
  vec4 liftB = vec4(clumps.r * 0.3, 0.1, crowns.r * 0.4, near.r * 0.2);
  vec4 scoreA = a + liftA * step(0.02, a);
  vec4 scoreB = b + liftB * step(0.02, b);
  float top = max(max(max(scoreA.x, scoreA.y), max(scoreA.z, scoreA.w)), max(max(scoreB.x, scoreB.y), max(scoreB.z, scoreB.w)));
  vec4 wa = max(scoreA - top + 0.22, 0.0) * step(0.02, a);
  vec4 wb = max(scoreB - top + 0.22, 0.0) * step(0.02, b);
  float total = max(1e-4, dot(wa, vec4(1.0)) + dot(wb, vec4(1.0)));
  wa /= total;
  wb /= total;
  vec3 ground = forest * wa.x + grass * wa.y + crop * wa.z + built * wa.w
              + bare * wb.x + water * wb.y + wetland * wb.z + sand * wb.w;

  // Red-brown soil and rock break through where the slope is too steep to hold plants.
  float cliff = smoothstep(0.24, 0.42, steepness + (clumps.r - 0.5) * 0.16) * (1.0 - wa.w * 0.6);
  vec3 rock = mix(srgb(108.0, 88.0, 68.0), srgb(134.0, 122.0, 106.0), near.r) * mix(0.72, 1.12, clumps.g);
  ground = mix(ground, rock, cliff * 0.7);

  // River bed and banks, where the terrain provides a mask.
  float channel = 0.0;
  if (uHasChannel > 0.5) {
    vec2 channelUv = (p - uChannelRect.xy) / uChannelRect.zw;
    vec2 inside = step(vec2(0.0), channelUv) * step(channelUv, vec2(1.0));
    channel = texture2D(uChannel, channelUv).r * inside.x * inside.y;
    vec3 bank = mix(srgb(96.0, 104.0, 56.0), srgb(118.0, 96.0, 70.0), smoothstep(0.35, 0.65, near.r)) * mix(0.8, 1.15, fine.g);
    vec3 bed = mix(srgb(82.0, 74.0, 56.0), srgb(132.0, 124.0, 108.0), smoothstep(0.55, 0.8, near.a * 0.5 + clumps.r * 0.5)) * mix(0.8, 1.15, fine.a);
    ground = mix(ground, bank, smoothstep(0.04, 0.3, channel));
    ground = mix(ground, bed, smoothstep(0.5, 0.85, channel));
  }

  diffuseColor.rgb = ground;

  float bedCover = wb.y * (1.0 - smoothstep(0.0, 0.3, elevation));
  float wetGround = max(max(wb.w * wetSand, bedCover), smoothstep(0.5, 0.9, channel));
  groundRough = mix(0.96, mix(0.42, 0.16, bedCover), wetGround);
  groundRough = mix(groundRough, 0.84, wa.w * (1.0 - earthMix));

  // Bumps: crowns from far away, grain and tufts close up.
  vec2 crownTilt = (crowns.gb - 0.5) * 2.0;
  groundTilt.xz = crownTilt * (wa.x + wb.z) * crownsVisible * (1.0 - cliff) * 0.85;
  if (closeUp > 0.01) {
    // Explicit gradients, because texture lookups inside a branch cannot work out their own.
    vec2 fineUv = GROUND_TURN_A * p / 5.3;
    vec2 gx = dFdx(fineUv);
    vec2 gy = dFdy(fineUv);
    float texel = 1.5 / 512.0;
    float east = textureGrad(uDetail, fineUv + GROUND_TURN_A * vec2(texel, 0.0), gx, gy).g;
    float south = textureGrad(uDetail, fineUv + GROUND_TURN_A * vec2(0.0, texel), gx, gy).g;
    float rough = mix(0.55, 0.12, wa.w * (1.0 - earthMix)) * (1.0 - wetGround * 0.7);
    groundTilt.xz += vec2(fine.g - east, fine.g - south) * rough * closeUp;
  }
}`;

const FRAGMENT_ROUGHNESS = /* glsl */ `
#include <roughnessmap_fragment>
roughnessFactor = groundRough;`;

const FRAGMENT_NORMAL = /* glsl */ `
#include <normal_fragment_maps>
normal = normalize(normal + mat3(viewMatrix) * groundTilt);`;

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

export function createGroundMaterial(
  grid: GridInfo,
  heights: Float32Array,
  landcover?: Uint8Array,
  sea?: Uint8Array,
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
    shader.fragmentShader = replaceChunk(fragment, '#include <fog_fragment>', FRAGMENT_FOG);
  };
  material.customProgramCacheKey = () => 'floodtrace-ground';
  return material;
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
