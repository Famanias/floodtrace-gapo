import * as THREE from 'three';
import type { GridInfo } from '../src/geo/grid';
import { cellCenterScene } from '../src/geo/grid';

const PALETTE: Record<number, string> = { 10: '#424327', 20: '#6a6351', 30: '#938570', 40: '#bcab8d', 50: '#af986f', 60: '#bcab8d', 80: '#5d6e6c', 90: '#656437', 95: '#424327' };
const DEFAULT = '#938570';
// Scene frame: +X east, +Z south. Azimuth 0° points north (-Z).
const sunDir = new THREE.Vector3(Math.sin(230 * Math.PI / 180) * Math.cos(32 * Math.PI / 180), Math.sin(32 * Math.PI / 180), -Math.cos(230 * Math.PI / 180) * Math.cos(32 * Math.PI / 180)).normalize();

export function createTerrain(grid: GridInfo, heights: Float32Array, landcover?: Uint8Array): THREE.Mesh {
  const width = Math.floor(grid.width); const height = Math.floor(grid.height); const count = width * height;
  const positions = new Float32Array(count * 3); const colors = new Float32Array(count * 3); const indices: number[] = [];
  for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) {
    const i = row * width + col; const [x, z] = cellCenterScene(grid, row, col); const y = heights[i] ?? 0;
    positions[i * 3] = x; positions[i * 3 + 1] = y; positions[i * 3 + 2] = z;
  }
  for (let row = 0; row < height - 1; row++) for (let col = 0; col < width - 1; col++) {
    const a = row * width + col; const b = a + 1; const c = a + width; const d = c + 1;
    indices.push(a, c, b, b, c, d);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3)); geometry.setIndex(indices); geometry.computeVertexNormals();
  const normal = geometry.getAttribute('normal');
  const color = new THREE.Color(); const hill = new THREE.Vector3();
  for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) {
    const i = row * width + col; color.set(PALETTE[landcover?.[i] ?? 0] ?? DEFAULT);
    const n = new THREE.Vector3(normal.getX(i), normal.getY(i), normal.getZ(i)); const slope = Math.acos(Math.max(-1, Math.min(1, n.y)));
    const slopeT = THREE.MathUtils.clamp((slope - 25 * Math.PI / 180) / (15 * Math.PI / 180), 0, 1);
    color.lerp(new THREE.Color('#8b7a56'), slopeT);
    const elevT = THREE.MathUtils.clamp(((heights[i] ?? 0) - 300) / 300, 0, 1) * 0.2; color.lerp(new THREE.Color('#a49270'), elevT);
    const illumination = hill.copy(n).dot(sunDir); const shade = 0.55 + 0.45 * Math.max(0, illumination); color.multiplyScalar(shade);
    colors[i * 3] = color.r; colors[i * 3 + 1] = color.g; colors[i * 3 + 2] = color.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3)); geometry.computeBoundingSphere();
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWorldPos;').replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWorldPos = worldPosition.xyz;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWorldPos;\nfloat valueNoise(vec3 p){ return fract(sin(dot(p,vec3(12.9898,78.233,37.719)))*43758.5453); }').replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'float detail = (valueNoise(vWorldPos / 8.0) - 0.5) * 0.08 + (valueNoise(vWorldPos / 40.0) - 0.5) * 0.08;\nvec4 diffuseColor = vec4( diffuse * (1.0 + detail), opacity );').replace('#include <fog_fragment>', '#include <fog_fragment>\nfloat heightFog = exp(-0.0004 * max(vWorldPos.y, 0.0));\ngl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor * heightFog);');
  };
  const mesh = new THREE.Mesh(geometry, material); mesh.name = 'terrain'; mesh.receiveShadow = true; mesh.castShadow = false;
  return mesh;
}

export function createTreeInstances(grid: GridInfo, heights: Float32Array, count = 2500): THREE.InstancedMesh {
  const geometry = new THREE.ConeGeometry(4, 18, 6); geometry.translate(0, 9, 0);
  const material = new THREE.MeshStandardMaterial({ color: '#4f5b42', roughness: 1 });
  const trees = new THREE.InstancedMesh(geometry, material, count); trees.name = 'vegetation'; trees.castShadow = true; trees.receiveShadow = true;
  const spanX = grid.width * grid.cellSize; const spanZ = grid.height * grid.cellSize; const matrix = new THREE.Matrix4();
  let seed = 0x19861018;
  const random = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 0x100000000; };
  for (let i = 0; i < count; i++) { const x = (random() - 0.5) * spanX; const z = (random() - 0.5) * spanZ; const row = Math.max(0, Math.min(grid.height - 1, Math.floor((grid.north - (grid.originN - z)) / grid.cellSize - 0.5))); const col = Math.max(0, Math.min(grid.width - 1, Math.floor((grid.originE + x - grid.west) / grid.cellSize - 0.5))); const y = heights[row * grid.width + col] ?? 0; const s = 0.55 + random() * 0.9; matrix.makeScale(s, s, s); matrix.setPosition(x, y, z); trees.setMatrixAt(i, matrix); }
  trees.instanceMatrix.needsUpdate = true; return trees;
}
