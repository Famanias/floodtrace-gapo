import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createHeightSampler } from '../src/geo/heightSampler';
import type { GridInfo } from '../src/geo/grid';
import type { LoadedOrtho } from './terrain';

export interface BuildingTile {
  file: string;
  tx: number;
  tz: number;
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  count: number;
  triangles: number;
}

export interface BuildingShaderUniforms {
  uNightFactor: { value: number };
  uWideMap: { value: THREE.Texture };
  uCoreMap: { value: THREE.Texture };
  uWideBounds: { value: THREE.Vector4 };
  uCoreBounds: { value: THREE.Vector4 };
  uHasWide: { value: number };
  uHasCore: { value: number };
  uUseOrthoRoof: { value: number };
}

const MACRO_CHUNK_TILES = 4; // Merge 4x4 km tiles to slash draw calls from ~1,200 down to ~20

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Validate the building index before any GLB requests are made. */
export function validateBuildingTiles(rawTiles: unknown): BuildingTile[] {
  if (!Array.isArray(rawTiles) || rawTiles.length === 0) throw new Error('building index is empty or malformed');
  return rawTiles.map((raw, index) => {
    if (typeof raw !== 'object' || raw === null) throw new Error(`building tile ${index} is malformed`);
    const value = raw as Record<string, unknown>;
    if (
      typeof value.file !== 'string' ||
      !/^[A-Za-z0-9._-]+\.glb$/.test(value.file) ||
      value.file !== value.file.split(/[\\/]/).pop()
    ) {
      throw new Error(`building tile ${index} has an unsafe file name`);
    }
    for (const key of ['tx', 'tz']) {
      if (typeof value[key] !== 'number' || !Number.isInteger(value[key])) {
        throw new Error(`building tile ${index} has invalid ${key}`);
      }
    }
    for (const key of ['count', 'triangles']) {
      if (typeof value[key] !== 'number' || !Number.isInteger(value[key]) || (value[key] as number) < 0) {
        throw new Error(`building tile ${index} has invalid ${key}`);
      }
    }
    for (const key of ['minX', 'minZ', 'maxX', 'maxZ']) {
      if (!isFiniteNumber(value[key])) throw new Error(`building tile ${index} has invalid bounds`);
    }
    if ((value.minX as number) > (value.maxX as number) || (value.minZ as number) > (value.maxZ as number)) {
      throw new Error(`building tile ${index} has inverted bounds`);
    }
    return value as unknown as BuildingTile;
  });
}

function normalizeForMerge(source: THREE.BufferGeometry): THREE.BufferGeometry | null {
  const nonIndexed = source.index ? source.toNonIndexed() : source.clone();
  const pos = nonIndexed.getAttribute('position');
  if (!pos || pos.count === 0) {
    nonIndexed.dispose();
    return null;
  }
  const clean = new THREE.BufferGeometry();
  clean.setAttribute('position', pos.clone());
  clean.computeVertexNormals();

  // Store colors and normals as normalized bytes in one layout so every chunk merges identically.
  // The fourth byte keeps each vertex 4-byte aligned; for colors it is read as alpha, so it must be 1.
  // getX/Y/Z already return normalized source colors as 0..1, so they need no further scaling.
  const srcColor = nonIndexed.getAttribute('color');
  const srcNormal = clean.getAttribute('normal');
  const color = new THREE.BufferAttribute(new Uint8Array(pos.count * 4), 4, true);
  const normal = new THREE.BufferAttribute(new Int8Array(pos.count * 4), 4, true);
  for (let i = 0; i < pos.count; i++) {
    if (srcColor) color.setXYZW(i, srcColor.getX(i), srcColor.getY(i), srcColor.getZ(i), 1);
    else color.setXYZW(i, 0.82, 0.82, 0.82, 1);
    normal.setXYZW(i, srcNormal.getX(i), srcNormal.getY(i), srcNormal.getZ(i), 0);
  }
  clean.setAttribute('color', color);
  clean.setAttribute('normal', normal);
  nonIndexed.dispose();
  return clean;
}

function createPlaceholderRoofTex(): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([140, 140, 140, 255]), 1, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildingMaterial(uniforms: BuildingShaderUniforms): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.08,
  });

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vWorldPos;\nvarying vec3 vWorldNormal;',
      )
      .replace(
        '#include <worldpos_vertex>',
        '#include <worldpos_vertex>\nvWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWorldNormal = normalize(mat3(modelMatrix) * objectNormal);',
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uNightFactor;
uniform sampler2D uWideMap;
uniform sampler2D uCoreMap;
uniform vec4 uWideBounds;
uniform vec4 uCoreBounds;
uniform float uHasWide;
uniform float uHasCore;
uniform float uUseOrthoRoof;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

float bHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
vec3 wNorm = normalize(vWorldNormal);
float isRoof = smoothstep(0.55, 0.75, wNorm.y);

// Deterministic per-building seed from quantized location + vertex tint
vec2 bCell = floor(vWorldPos.xz * 0.085);
// Snap to the stored byte: interpolation noise would otherwise flip the hash between neighbouring pixels
vec3 bTint = floor(vColor.rgb * 255.0 + 0.5) / 255.0;
float bSeed = bHash12(bCell + bTint.rg * 17.3);
float bSeed2 = bHash12(bCell * 1.37 + bTint.gb * 29.1);

// Olongapo corrugated metal (yero) & concrete slab fallback roof palette
vec3 roofColor;
if (bSeed < 0.24) {
  roofColor = vec3(0.49, 0.23, 0.18); // weathered oxide terracotta red
} else if (bSeed < 0.44) {
  roofColor = vec3(0.22, 0.34, 0.47); // tropical steel blue
} else if (bSeed < 0.68) {
  roofColor = vec3(0.53, 0.55, 0.56); // oxidized galvanized zinc
} else if (bSeed < 0.82) {
  roofColor = vec3(0.26, 0.38, 0.30); // muted tropical green yero
} else {
  roofColor = vec3(0.60, 0.58, 0.54); // commercial flat concrete deck
}

// When satellite ortho imagery is available, project the actual Olongapo rooftop colour onto roofs
if (isRoof > 0.01 && uUseOrthoRoof > 0.5 && uHasWide > 0.5) {
  vec2 wideUv = vec2(
    clamp((vWorldPos.x - uWideBounds.x) / max(1.0, uWideBounds.y - uWideBounds.x), 0.0, 1.0),
    clamp(1.0 - (vWorldPos.z - uWideBounds.z) / max(1.0, uWideBounds.w - uWideBounds.z), 0.0, 1.0)
  );
  vec3 satRoof = texture2D(uWideMap, wideUv).rgb;
  if (uHasCore > 0.5) {
    vec2 coreUv = vec2(
      (vWorldPos.x - uCoreBounds.x) / max(1.0, uCoreBounds.y - uCoreBounds.x),
      1.0 - (vWorldPos.z - uCoreBounds.z) / max(1.0, uCoreBounds.w - uCoreBounds.z)
    );
    float edgeX = smoothstep(0.0, 0.05, coreUv.x) * (1.0 - smoothstep(0.95, 1.0, coreUv.x));
    float edgeY = smoothstep(0.0, 0.05, coreUv.y) * (1.0 - smoothstep(0.95, 1.0, coreUv.y));
    float coreW = edgeX * edgeY;
    if (coreW > 0.001) {
      satRoof = mix(satRoof, texture2D(uCoreMap, clamp(coreUv, 0.0, 1.0)).rgb, coreW);
    }
  }
  roofColor = mix(roofColor, satRoof * 1.08, 0.82);
}

// Corrugated metal rib pattern + subtle rooftop weathering
float ribCoord = (bSeed2 > 0.5 ? vWorldPos.x : vWorldPos.z) * 2.6;
float rib = sin(ribCoord * 3.14159) * 0.04;
float grime = (bHash12(floor(vWorldPos.xz * 0.6)) - 0.5) * 0.06;
roofColor = clamp(roofColor * (0.96 + rib + grime), 0.05, 0.94);

// Concrete / plastered Philippine wall facades with procedural floors & windows
vec3 wallTint = mix(vec3(0.79, 0.76, 0.71), vec3(0.88, 0.84, 0.77), bSeed2);
float floorH = 3.1;
float floorLocal = fract(vWorldPos.y / floorH);
float horizAxis = abs(wNorm.x) > abs(wNorm.z) ? vWorldPos.z : vWorldPos.x;
float bayLocal = fract(horizAxis / 2.6);

float isFloorBand = smoothstep(0.0, 0.07, floorLocal) * (1.0 - smoothstep(0.93, 1.0, floorLocal));
float isWinY = smoothstep(0.26, 0.32, floorLocal) * (1.0 - smoothstep(0.76, 0.82, floorLocal));
float isWinX = smoothstep(0.18, 0.24, bayLocal) * (1.0 - smoothstep(0.76, 0.82, bayLocal));
float winMask = isWinY * isWinX * (1.0 - isRoof);

// Keep ground-floor commercial frontage slightly shaded
float baseShade = mix(0.84, 1.0, smoothstep(0.0, 9.0, fract(vWorldPos.y * 0.02) * 50.0));
vec3 wallColor = wallTint * mix(0.86, 1.0, isFloorBand) * baseShade;
vec3 glassDay = vec3(0.16, 0.22, 0.29);
wallColor = mix(wallColor, glassDay, winMask * 0.78);

diffuseColor.rgb = mix(wallColor, roofColor, isRoof);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
// Metal roofs & glass windows catch crisp sky/sun reflections
float matRoof = smoothstep(0.55, 0.75, normalize(vWorldNormal).y);
float floorL2 = fract(vWorldPos.y / 3.1);
float horizA2 = abs(vWorldNormal.x) > abs(vWorldNormal.z) ? vWorldPos.z : vWorldPos.x;
float bayL2 = fract(horizA2 / 2.6);
float winM2 = smoothstep(0.26, 0.32, floorL2) * (1.0 - smoothstep(0.76, 0.82, floorL2)) *
              smoothstep(0.18, 0.24, bayL2) * (1.0 - smoothstep(0.76, 0.82, bayL2)) * (1.0 - matRoof);
roughnessFactor = mix(roughnessFactor, 0.48, matRoof * 0.65);
roughnessFactor = mix(roughnessFactor, 0.18, winM2);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
if (uNightFactor > 0.01) {
  float matRoofE = smoothstep(0.55, 0.75, normalize(vWorldNormal).y);
  float floorLE = fract(vWorldPos.y / 3.1);
  float floorIdx = floor(vWorldPos.y / 3.1);
  float horizAE = abs(vWorldNormal.x) > abs(vWorldNormal.z) ? vWorldPos.z : vWorldPos.x;
  float bayLE = fract(horizAE / 2.6);
  float bayIdx = floor(horizAE / 2.6);
  float winME = smoothstep(0.28, 0.33, floorLE) * (1.0 - smoothstep(0.74, 0.80, floorLE)) *
                smoothstep(0.20, 0.25, bayLE) * (1.0 - smoothstep(0.75, 0.80, bayLE)) * (1.0 - matRoofE);
  float litChance = bHash12(vec2(bayIdx + floorIdx * 13.7, floor(vWorldPos.x * 0.05) + floor(vWorldPos.z * 0.05) * 31.3));
  float isLit = step(0.62, litChance);
  vec3 warmGlow = mix(vec3(1.0, 0.72, 0.36), vec3(1.0, 0.88, 0.66), fract(litChance * 11.3));
  totalEmissiveRadiance += warmGlow * winME * isLit * uNightFactor * 1.45;
}`,
      );
  };

  return material;
}

export function setBuildingsNightFactor(buildingsGroup: THREE.Group, nightFactor: number): void {
  const uniforms = buildingsGroup.userData.buildingUniforms as BuildingShaderUniforms | undefined;
  if (uniforms) uniforms.uNightFactor.value = THREE.MathUtils.clamp(nightFactor, 0, 1);
}

export function applyBuildingsOrtho(buildingsGroup: THREE.Group, ortho: LoadedOrtho): void {
  const uniforms = buildingsGroup.userData.buildingUniforms as BuildingShaderUniforms | undefined;
  if (!uniforms) return;
  const w = ortho.manifest.wide;
  uniforms.uWideMap.value = ortho.wideTexture;
  uniforms.uWideBounds.value.set(w.minX, w.maxX, w.minZ, w.maxZ);
  uniforms.uHasWide.value = 1;
  if (ortho.coreTexture && ortho.manifest.core) {
    const c = ortho.manifest.core;
    uniforms.uCoreMap.value = ortho.coreTexture;
    uniforms.uCoreBounds.value.set(c.minX, c.maxX, c.minZ, c.maxZ);
    uniforms.uHasCore.value = 1;
  }
  uniforms.uUseOrthoRoof.value = 1;
}

export function setBuildingsOrthoEnabled(buildingsGroup: THREE.Group, enabled: boolean): void {
  const uniforms = buildingsGroup.userData.buildingUniforms as BuildingShaderUniforms | undefined;
  if (!uniforms) return;
  uniforms.uUseOrthoRoof.value = enabled && uniforms.uHasWide.value > 0.5 ? 1 : 0;
}

export async function buildBuildings(tiles: BuildingTile[]): Promise<THREE.Group> {
  if (tiles.length === 0) throw new Error('building index is empty');
  const loader = new GLTFLoader();
  const group = new THREE.Group();
  group.name = 'buildings';
  const placeholder = createPlaceholderRoofTex();
  const uniforms: BuildingShaderUniforms = {
    uNightFactor: { value: 0 },
    uWideMap: { value: placeholder },
    uCoreMap: { value: placeholder },
    uWideBounds: { value: new THREE.Vector4(-1, 1, -1, 1) },
    uCoreBounds: { value: new THREE.Vector4(-1, 1, -1, 1) },
    uHasWide: { value: 0 },
    uHasCore: { value: 0 },
    uUseOrthoRoof: { value: 0 },
  };
  group.userData.buildingUniforms = uniforms;
  const material = buildingMaterial(uniforms);
  const failures: string[] = [];

  // Bucket tiles into coarse 4x4 km macro-chunks to keep draw calls well under budget
  const chunkBuckets = new Map<string, THREE.BufferGeometry[]>();

  await Promise.all(
    tiles.map(async (tile) => {
      try {
        const gltf = await loader.loadAsync(`/data/buildings/${tile.file}`);
        const cx = Math.floor(tile.tx / MACRO_CHUNK_TILES);
        const cz = Math.floor(tile.tz / MACRO_CHUNK_TILES);
        const key = `${cx}_${cz}`;
        let bucket = chunkBuckets.get(key);
        if (!bucket) {
          bucket = [];
          chunkBuckets.set(key, bucket);
        }
        gltf.scene.updateMatrixWorld(true);
        gltf.scene.traverse((object) => {
          if (!(object as THREE.Mesh).isMesh) return;
          const mesh = object as THREE.Mesh;
          const normalized = normalizeForMerge(mesh.geometry);
          if (normalized) {
            if (!mesh.matrixWorld.equals(new THREE.Matrix4())) {
              normalized.applyMatrix4(mesh.matrixWorld);
            }
            bucket!.push(normalized);
          }
          mesh.geometry.dispose();
        });
      } catch (error) {
        failures.push(`${tile.file}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }),
  );

  if (failures.length > 0) {
    throw new Error(`${failures.length} building GLB asset(s) failed (${failures.slice(0, 3).join('; ')})`);
  }

  for (const [key, geometries] of chunkBuckets.entries()) {
    if (geometries.length === 0) continue;
    const merged = mergeGeometries(geometries, false);
    for (const g of geometries) g.dispose();
    if (!merged) continue;
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = `building-chunk-${key}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  if (group.children.length === 0) throw new Error('building GLB assets are empty');
  return group;
}

export async function loadBuildings(): Promise<THREE.Group> {
  const response = await fetch('/data/buildings/index.json');
  if (!response.ok) throw new Error(`building index ${response.status}`);
  return buildBuildings(validateBuildingTiles(await response.json()));
}

export { createHeightSampler };
