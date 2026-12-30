import * as THREE from 'three';
import type { GridInfo } from '../geo/grid';
import { citySampleScene, type Ground } from '../geo/ground';
import { BEHIND_ROADS, createGroundMaterial, setGroundChannel } from './ground';
import { buildBaseGeometry, buildCityGeometries } from './groundMesh';
import type { RoadLine } from './roadNetwork';
import type { Surfaces } from './surfaces/paint';

export function createTerrain(
  ground: Ground,
  landcover?: Uint8Array,
  sea?: Uint8Array,
  roads: RoadLine[] = [],
  errorScale = 1,
  surfaces?: Surfaces,
): THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> {
  const { grid, heights, city } = ground;
  const geometry = buildBaseGeometry(ground, errorScale);
  geometry.computeBoundingSphere();

  const material = createGroundMaterial(grid, heights, landcover, sea, surfaces);
  if (city) {
    const { header, channel } = city;
    const [x, z] = citySampleScene(grid, header, 0, 0);
    // Texels are centred on the samples, so the mask starts half a cell before the first one.
    const half = header.cellSize / 2;
    setGroundChannel(material, {
      data: channel,
      size: header.size,
      minX: x - half,
      minZ: z - half,
      extent: header.size * header.cellSize,
    });
  }

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'terrain';
  // Draw the ground after everything that stands on it, so that nothing is spent on ground that nobody sees.
  mesh.renderOrder = 2;
  mesh.receiveShadow = true;
  mesh.castShadow = true;

  // The fine city square fills the hole in the 30 m mesh and shares its material.
  for (const cityGeometry of buildCityGeometries(ground, roads, errorScale)) {
    const cityMesh = new THREE.Mesh(cityGeometry, material);
    cityMesh.name = 'terrain-city';
    cityMesh.renderOrder = mesh.renderOrder;
    cityMesh.receiveShadow = true;
    cityMesh.castShadow = true;
    mesh.add(cityMesh);
  }
  return mesh;
}

export function createTreeInstances(grid: GridInfo, heights: Float32Array, count = 2500): THREE.InstancedMesh {
  const geometry = new THREE.ConeGeometry(4, 18, 6);
  geometry.translate(0, 9, 0);
  const material = new THREE.MeshStandardMaterial({ color: '#3b5933', roughness: 0.95, ...BEHIND_ROADS });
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
