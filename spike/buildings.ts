import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createHeightSampler } from '../src/geo/heightSampler';
import type { GridInfo } from '../src/geo/grid';

export interface BuildingTile { file: string; tx: number; tz: number; minX: number; minZ: number; maxX: number; maxZ: number; count: number; triangles: number }

function hash(value: string): number { let h = 2166136261; for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 16777619); return (h >>> 0) / 4294967296; }

function buildingMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRoofNormal;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoofNormal = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vRoofNormal;').replace('vec4 diffuseColor = vec4( diffuse, opacity );', "vec4 diffuseColor = vec4( diffuse, opacity ); float roof = step(0.7, dot(normalize(vRoofNormal), vec3(0.0,1.0,0.0))); float h = fract(sin(dot(diffuseColor.rgb, vec3(12.9898,78.233,37.719))) * 43758.5453); vec3 roofColor = h < 0.33 ? vec3(0.557,0.353,0.267) : (h < 0.66 ? vec3(0.49,0.51,0.525) : vec3(0.608,0.416,0.333)); diffuseColor.rgb = mix(diffuseColor.rgb, roofColor, roof);");
  };
  return material;
}

export async function buildBuildings(tiles: BuildingTile[]): Promise<THREE.Group> {
  const loader = new GLTFLoader(); const group = new THREE.Group(); group.name = 'buildings'; const material = buildingMaterial();
  await Promise.all(tiles.map(async (tile) => {
    try {
      const gltf = await loader.loadAsync(`/data/buildings/${tile.file}`); gltf.scene.traverse((object) => { if (!(object as THREE.Mesh).isMesh) return; const mesh = object as THREE.Mesh; mesh.material = material; mesh.castShadow = true; mesh.receiveShadow = true; }); gltf.scene.name = `building-tile-${tile.tx}-${tile.tz}`; group.add(gltf.scene);
    } catch (error) { console.warn(`building tile ${tile.file} failed`, error); }
  }));
  return group;
}

export async function loadBuildings(): Promise<THREE.Group> { const response = await fetch('/data/buildings/index.json'); if (!response.ok) throw new Error('Unable to load building index'); return buildBuildings(await response.json() as BuildingTile[]); }

export { createHeightSampler };
