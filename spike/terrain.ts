import * as THREE from 'three';
import type { GridInfo } from '../src/geo/grid';
import { cellCenterScene } from '../src/geo/grid';
import { createGroundMaterial } from './ground';

export function createTerrain(grid: GridInfo, heights: Float32Array, landcover?: Uint8Array, sea?: Uint8Array): THREE.Mesh {
  const width = Math.floor(grid.width);
  const height = Math.floor(grid.height);
  const count = width * height;
  const positions = new Float32Array(count * 3);
  const indices: number[] = [];

  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const i = row * width + col;
      const [x, z] = cellCenterScene(grid, row, col);
      const y = heights[i] ?? 0;
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
    }
  }
  for (let row = 0; row < height - 1; row++) {
    for (let col = 0; col < width - 1; col++) {
      const a = row * width + col;
      const b = a + 1;
      const c = a + width;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  geometry.computeBoundingSphere();

  const mesh = new THREE.Mesh(geometry, createGroundMaterial(grid, heights, landcover, sea));
  mesh.name = 'terrain';
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  return mesh;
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
