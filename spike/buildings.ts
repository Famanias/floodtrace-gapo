import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createHeightSampler } from '../src/geo/heightSampler';
import type { GridInfo } from '../src/geo/grid';

export interface BuildingTile { file: string; tx: number; tz: number; minX: number; minZ: number; maxX: number; maxZ: number; count: number; triangles: number }

function isFiniteNumber(value: unknown): value is number { return typeof value === 'number' && Number.isFinite(value); }

/** Validate the building index before any GLB requests are made. */
export function validateBuildingTiles(rawTiles: unknown): BuildingTile[] {
  if (!Array.isArray(rawTiles) || rawTiles.length === 0) throw new Error('building index is empty or malformed');
  return rawTiles.map((raw, index) => {
    if (typeof raw !== 'object' || raw === null) throw new Error(`building tile ${index} is malformed`);
    const value = raw as Record<string, unknown>;
    if (typeof value.file !== 'string' || !/^[A-Za-z0-9._-]+\.glb$/.test(value.file) || value.file !== value.file.split(/[\\/]/).pop()) {
      throw new Error(`building tile ${index} has an unsafe file name`);
    }
    for (const key of ['tx', 'tz']) {
      if (typeof value[key] !== 'number' || !Number.isInteger(value[key])) throw new Error(`building tile ${index} has invalid ${key}`);
    }
    for (const key of ['count', 'triangles']) {
      if (typeof value[key] !== 'number' || !Number.isInteger(value[key]) || (value[key] as number) < 0) throw new Error(`building tile ${index} has invalid ${key}`);
    }
    for (const key of ['minX', 'minZ', 'maxX', 'maxZ']) if (!isFiniteNumber(value[key])) throw new Error(`building tile ${index} has invalid bounds`);
    if ((value.minX as number) > (value.maxX as number) || (value.minZ as number) > (value.maxZ as number)) throw new Error(`building tile ${index} has inverted bounds`);
    return value as unknown as BuildingTile;
  });
}

function hash(value: string): number { let h = 2166136261; for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 16777619); return (h >>> 0) / 4294967296; }

function buildingMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRoofNormal;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoofNormal = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vRoofNormal;').replace('#include <color_fragment>', '#include <color_fragment>\nfloat roof = step(0.7, dot(normalize(vRoofNormal), vec3(0.0,1.0,0.0))); float h = fract(sin(dot(vColor.rgb, vec3(12.9898,78.233,37.719))) * 43758.5453); vec3 roofColor = h < 0.33 ? vec3(0.557,0.353,0.267) : (h < 0.66 ? vec3(0.49,0.51,0.525) : vec3(0.608,0.416,0.333)); diffuseColor.rgb = mix(diffuseColor.rgb, roofColor, roof);');
  };
  return material;
}

export async function buildBuildings(tiles: BuildingTile[]): Promise<THREE.Group> {
  if (tiles.length === 0) throw new Error('building index is empty');
  const loader = new GLTFLoader(); const group = new THREE.Group(); group.name = 'buildings'; const material = buildingMaterial(); const failures: string[] = [];
  await Promise.all(tiles.map(async (tile) => {
    try {
      const gltf = await loader.loadAsync(`/data/buildings/${tile.file}`); gltf.scene.traverse((object) => { if (!(object as THREE.Mesh).isMesh) return; const mesh = object as THREE.Mesh; mesh.material = material; mesh.castShadow = true; mesh.receiveShadow = true; }); gltf.scene.name = `building-tile-${tile.tx}-${tile.tz}`; group.add(gltf.scene);
    } catch (error) { failures.push(`${tile.file}: ${error instanceof Error ? error.message : String(error)}`); }
  }));
  if (failures.length > 0) throw new Error(`${failures.length} building GLB asset(s) failed (${failures.slice(0, 3).join('; ')})`);
  if (group.children.length === 0) throw new Error('building GLB assets are empty');
  return group;
}

export async function loadBuildings(): Promise<THREE.Group> {
  const response = await fetch('/data/buildings/index.json');
  if (!response.ok) throw new Error(`building index ${response.status}`);
  return buildBuildings(validateBuildingTiles(await response.json()));
}

export { createHeightSampler };
