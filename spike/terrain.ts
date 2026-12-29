import * as THREE from 'three';
import type { GridInfo } from '../src/geo/grid';
import { sceneToGrid } from '../src/geo/grid';
import type { Ground } from '../src/geo/ground';
import { buildBaseGeometry, buildCityGeometries } from './groundMesh';
import type { RoadLine } from './roadNetwork';

// Fallback tropical landcover palette (used before or without satellite ortho imagery)
const PALETTE: Record<number, string> = {
  10: '#2e4a2b', // tropical tree cover
  20: '#4a5c38', // shrubland
  30: '#6e7b49', // grassland
  40: '#8a8c52', // cropland
  50: '#8c867c', // built-up concrete/asphalt
  60: '#9e9278', // bare / sparse
  80: '#2d586e', // permanent water
  90: '#466140', // wetland
  95: '#25442b', // mangrove
};
const DEFAULT = '#6e7b49';

export interface OrthoLayerMeta {
  name: string;
  file: string;
  width: number;
  height: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface OrthoManifest {
  source: string;
  wide: OrthoLayerMeta;
  core?: OrthoLayerMeta;
}

export interface LoadedOrtho {
  manifest: OrthoManifest;
  wideTexture: THREE.Texture;
  coreTexture?: THREE.Texture;
}

export interface TerrainUniforms {
  uWideMap: { value: THREE.Texture };
  uCoreMap: { value: THREE.Texture };
  uWideBounds: { value: THREE.Vector4 };
  uCoreBounds: { value: THREE.Vector4 };
  uHasWide: { value: number };
  uHasCore: { value: number };
  uUseOrtho: { value: number };
}

function createPlaceholderTexture(): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function configureOrthoTexture(texture: THREE.Texture): THREE.Texture {
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 4;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

function loadTextureAsync(loader: THREE.TextureLoader, url: string): Promise<THREE.Texture> {
  return new Promise((resolve, reject) => {
    loader.load(url, (tex) => resolve(configureOrthoTexture(tex)), undefined, reject);
  });
}

export async function loadOrthoImagery(): Promise<LoadedOrtho> {
  const response = await fetch('/data/ortho/index.json');
  if (!response.ok) throw new Error(`ortho manifest ${response.status}`);
  const manifest = (await response.json()) as OrthoManifest;
  if (!manifest?.wide?.file) throw new Error('ortho manifest missing wide layer');
  const loader = new THREE.TextureLoader();
  const wideTexture = await loadTextureAsync(loader, `/data/ortho/${manifest.wide.file}`);
  let coreTexture: THREE.Texture | undefined;
  if (manifest.core?.file) {
    try {
      coreTexture = await loadTextureAsync(loader, `/data/ortho/${manifest.core.file}`);
    } catch {
      coreTexture = undefined;
    }
  }
  return { manifest, wideTexture, coreTexture };
}

export function applyTerrainOrtho(terrain: THREE.Mesh, ortho: LoadedOrtho): void {
  const uniforms = terrain.userData.terrainUniforms as TerrainUniforms | undefined;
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
  uniforms.uUseOrtho.value = 1;
}

export function setTerrainOrthoEnabled(terrain: THREE.Mesh, enabled: boolean): void {
  const uniforms = terrain.userData.terrainUniforms as TerrainUniforms | undefined;
  if (!uniforms) return;
  uniforms.uUseOrtho.value = enabled && uniforms.uHasWide.value > 0.5 ? 1 : 0;
}

export function createTerrain(ground: Ground, landcover?: Uint8Array, roads: RoadLine[] = []): THREE.Mesh {
  const { grid, heights } = ground;
  const width = Math.floor(grid.width);
  const height = Math.floor(grid.height);
  const count = width * height;
  const colors = new Float32Array(count * 3);
  const geometry = buildBaseGeometry(ground);

  const normal = geometry.getAttribute('normal');
  const color = new THREE.Color();
  const cliffColor = new THREE.Color('#6b6355');
  const ridgeColor = new THREE.Color('#3b5633');
  const sandColor = new THREE.Color('#c2b291');

  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const i = row * width + col;
      const elev = heights[i] ?? 0;
      color.set(PALETTE[landcover?.[i] ?? 0] ?? DEFAULT);
      const ny = Math.max(-1, Math.min(1, normal.getY(i)));
      const slope = Math.acos(ny);
      const slopeT = THREE.MathUtils.clamp((slope - 28 * Math.PI / 180) / (20 * Math.PI / 180), 0, 1);
      color.lerp(cliffColor, slopeT * 0.75);
      const elevT = THREE.MathUtils.clamp((elev - 220) / 380, 0, 1) * 0.25;
      color.lerp(ridgeColor, elevT);
      if (elev >= -0.5 && elev <= 2.5 && (landcover?.[i] ?? 0) !== 50) {
        const beachT = 1 - Math.abs(elev - 0.8) / 1.8;
        color.lerp(sandColor, THREE.MathUtils.clamp(beachT, 0, 1) * 0.35);
      }
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
    }
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();

  const placeholder = createPlaceholderTexture();
  const terrainUniforms: TerrainUniforms = {
    uWideMap: { value: placeholder },
    uCoreMap: { value: placeholder },
    uWideBounds: { value: new THREE.Vector4(-1, 1, -1, 1) },
    uCoreBounds: { value: new THREE.Vector4(-1, 1, -1, 1) },
    uHasWide: { value: 0 },
    uHasCore: { value: 0 },
    uUseOrtho: { value: 0 },
  };

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.0,
  });

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, terrainUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorldPos;\nvarying vec3 vWorldNormal;')
      .replace(
        '#include <worldpos_vertex>',
        '#include <worldpos_vertex>\nvWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWorldNormal = normalize(mat3(modelMatrix) * objectNormal);',
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform sampler2D uWideMap;
uniform sampler2D uCoreMap;
uniform vec4 uWideBounds;
uniform vec4 uCoreBounds;
uniform float uHasWide;
uniform float uHasCore;
uniform float uUseOrtho;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float smoothNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float grain = (smoothNoise(vWorldPos.xz * 0.06) - 0.5) * 0.08 + (smoothNoise(vWorldPos.xz * 0.25) - 0.5) * 0.05;
if (uUseOrtho > 0.5 && uHasWide > 0.5) {
  vec2 wideUv = vec2(
    clamp((vWorldPos.x - uWideBounds.x) / max(1.0, uWideBounds.y - uWideBounds.x), 0.0, 1.0),
    clamp(1.0 - (vWorldPos.z - uWideBounds.z) / max(1.0, uWideBounds.w - uWideBounds.z), 0.0, 1.0)
  );
  vec3 orthoRgb = texture2D(uWideMap, wideUv).rgb;
  if (uHasCore > 0.5) {
    vec2 coreUv = vec2(
      (vWorldPos.x - uCoreBounds.x) / max(1.0, uCoreBounds.y - uCoreBounds.x),
      1.0 - (vWorldPos.z - uCoreBounds.z) / max(1.0, uCoreBounds.w - uCoreBounds.z)
    );
    float edgeX = smoothstep(0.0, 0.06, coreUv.x) * (1.0 - smoothstep(0.94, 1.0, coreUv.x));
    float edgeY = smoothstep(0.0, 0.06, coreUv.y) * (1.0 - smoothstep(0.94, 1.0, coreUv.y));
    float coreWeight = edgeX * edgeY;
    if (coreWeight > 0.001) {
      vec3 coreRgb = texture2D(uCoreMap, clamp(coreUv, 0.0, 1.0)).rgb;
      orthoRgb = mix(orthoRgb, coreRgb, coreWeight);
    }
  }
  // Subtle micro-detail & steep cliff rock accent so close-ups stay textured
  float steep = smoothstep(0.55, 0.85, 1.0 - clamp(vWorldNormal.y, 0.0, 1.0));
  orthoRgb = mix(orthoRgb, orthoRgb * vec3(0.92, 0.89, 0.85), steep * 0.35);
  diffuseColor.rgb = orthoRgb * (1.0 + grain * 0.65);
} else {
  diffuseColor.rgb *= (1.0 + grain);
}`,
      )
      .replace(
        '#include <fog_fragment>',
        `#include <fog_fragment>
float heightFog = exp(-0.00055 * max(vWorldPos.y, 0.0));
gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, clamp(fogFactor * heightFog, 0.0, 0.88));`,
      );
  };

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'terrain';
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  mesh.userData.terrainUniforms = terrainUniforms;

  // The fine city square fills the hole in the 30 m mesh and shares its material.
  for (const cityGeometry of buildCityGeometries(ground, roads)) {
    addCityColors(cityGeometry, grid, colors);
    const city = new THREE.Mesh(cityGeometry, material);
    city.name = 'terrain-city';
    city.receiveShadow = true;
    city.castShadow = true;
    mesh.add(city);
  }
  return mesh;
}

/** Give the fine mesh the blended colors of the 30 m cells around each vertex. */
function addCityColors(geometry: THREE.BufferGeometry, grid: GridInfo, colors: Float32Array): void {
  const position = geometry.getAttribute('position');
  const out = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const { row, col } = sceneToGrid(grid, position.getX(i), position.getZ(i));
    const r = Math.floor(row);
    const c = Math.floor(col);
    const fr = row - r;
    const fc = col - c;
    const k = (r * grid.width + c) * 3;
    const below = k + grid.width * 3;
    for (let channel = 0; channel < 3; channel++) {
      out[i * 3 + channel] =
        (colors[k + channel] * (1 - fc) + colors[k + 3 + channel] * fc) * (1 - fr) +
        (colors[below + channel] * (1 - fc) + colors[below + 3 + channel] * fc) * fr;
    }
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(out, 3));
}

export function createTreeInstances(grid: GridInfo, heights: Float32Array, count = 2500): THREE.InstancedMesh {
  const geometry = new THREE.ConeGeometry(4, 18, 6);
  geometry.translate(0, 9, 0);
  const material = new THREE.MeshStandardMaterial({ color: '#3b5933', roughness: 0.95 });
  const trees = new THREE.InstancedMesh(geometry, material, count);
  trees.name = 'vegetation';
  trees.castShadow = true;
  trees.receiveShadow = true;
  const spanX = grid.width * grid.cellSize;
  const spanZ = grid.height * grid.cellSize;
  const matrix = new THREE.Matrix4();
  let seed = 0x19861018;
  const random = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  for (let i = 0; i < count; i++) {
    const x = (random() - 0.5) * spanX;
    const z = (random() - 0.5) * spanZ;
    const row = Math.max(0, Math.min(grid.height - 1, Math.floor((grid.north - (grid.originN - z)) / grid.cellSize - 0.5)));
    const col = Math.max(0, Math.min(grid.width - 1, Math.floor((grid.originE + x - grid.west) / grid.cellSize - 0.5)));
    const y = heights[row * grid.width + col] ?? 0;
    const s = 0.55 + random() * 0.9;
    matrix.makeScale(s, s, s);
    matrix.setPosition(x, y, z);
    trees.setMatrixAt(i, matrix);
  }
  trees.instanceMatrix.needsUpdate = true;
  return trees;
}
