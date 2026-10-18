import * as THREE from 'three';
import type { GridInfo } from '../src/geo/grid';
import { createHeightSampler } from '../src/geo/heightSampler';

export type Species = 0 | 1 | 2;
export type VegetationInstance = [x: number, y: number, z: number, scale: number, rotationY: number, species: number];
export interface VegetationTile { tx: number; tz: number; start: number; count: number; minX: number; minZ: number; maxX: number; maxZ: number }
export interface VegetationBuild { group: THREE.Group; meshes: THREE.InstancedMesh[]; update: (camera: THREE.Camera) => number; }

export function visibleCountForDistance(total: number, distanceM: number): number {
  if (total <= 0) return 0;
  const factor = distanceM <= 2500 ? 1 : distanceM <= 5000 ? 0.5 : 0.2;
  return Math.max(0, Math.floor(total * factor));
}

function colourGeometry(geometry: THREE.BufferGeometry, top: THREE.Color, bottom: THREE.Color): THREE.BufferGeometry {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox ?? new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 1, 0));
  const pos = geometry.getAttribute('position'); const colors = new Float32Array(pos.count * 3); const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) { const t = THREE.MathUtils.clamp((pos.getY(i) - box.min.y) / Math.max(0.001, box.max.y - box.min.y), 0, 1); c.copy(bottom).lerp(top, t); colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b; }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3)); return geometry;
}

export function createSpeciesGeometries(): Record<Species, THREE.BufferGeometry> {
  const broadleaf = colourGeometry(new THREE.ConeGeometry(4.5, 12, 8), new THREE.Color('#656437'), new THREE.Color('#424327'));
  broadleaf.translate(0, 8, 0); // 16 triangles
  const palm = colourGeometry(new THREE.ConeGeometry(5, 16, 10), new THREE.Color('#656437'), new THREE.Color('#424327')); palm.translate(0, 10, 0); // 20 triangles
  const shrub = colourGeometry(new THREE.IcosahedronGeometry(4, 0), new THREE.Color('#656437'), new THREE.Color('#424327')); shrub.translate(0, 3, 0); // 20 triangles
  return { 0: broadleaf, 1: palm, 2: shrub };
}

function materialForSpecies(species: Species): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  if (species === 1) material.color.set('#5a4630');
  return material;
}

export function buildVegetation(
  tiles: VegetationTile[],
  instances: Float32Array,
  _grid?: GridInfo,
  _heights?: Float32Array,
): VegetationBuild {
  const geometries = createSpeciesGeometries(); const group = new THREE.Group(); group.name = 'vegetation'; const meshes: THREE.InstancedMesh[] = [];
  for (const tile of tiles) {
    const bySpecies: Record<Species, VegetationInstance[]> = { 0: [], 1: [], 2: [] };
    for (let i = 0; i < tile.count; i++) { const offset = (tile.start + i) * 6; const species = Math.max(0, Math.min(2, Math.round(instances[offset + 5] ?? 0))) as Species; bySpecies[species].push([instances[offset] ?? 0, instances[offset + 1] ?? 0, instances[offset + 2] ?? 0, instances[offset + 3] ?? 1, instances[offset + 4] ?? 0, species]); }
    for (const species of [0, 1, 2] as Species[]) {
      const rows = bySpecies[species]; if (!rows.length) continue;
      const mesh = new THREE.InstancedMesh(geometries[species], materialForSpecies(species), rows.length); mesh.name = `vegetation-tile-${tile.tx}-${tile.tz}-${species}`; mesh.castShadow = true; mesh.receiveShadow = true;
      const matrix = new THREE.Matrix4(); for (let i = 0; i < rows.length; i++) { const [x, y, z, scale, rotation] = rows[i]; matrix.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotation), new THREE.Vector3(scale, scale, scale)); mesh.setMatrixAt(i, matrix); }
      mesh.instanceMatrix.needsUpdate = true; mesh.geometry.computeBoundingSphere();
      const center = new THREE.Vector3((tile.minX + tile.maxX) / 2, 0, (tile.minZ + tile.maxZ) / 2); const radius = Math.hypot(tile.maxX - tile.minX, tile.maxZ - tile.minZ) / 2 + 32; mesh.userData.tileCenter = center; mesh.userData.tileRadius = radius; mesh.userData.totalCount = rows.length;
      group.add(mesh); meshes.push(mesh);
    }
  }
  const update = (camera: THREE.Camera) => { const position = new THREE.Vector3(); camera.getWorldPosition(position); let total = 0; for (const mesh of meshes) { const center = mesh.userData.tileCenter as THREE.Vector3; const distance = position.distanceTo(center); mesh.count = visibleCountForDistance(mesh.userData.totalCount as number, distance); total += mesh.count; } return total; };
  return { group, meshes, update };
}

export async function loadVegetation(): Promise<{ tiles: VegetationTile[]; instances: Float32Array }> {
  const [indexResponse, dataResponse] = await Promise.all([fetch('/data/vegetation/index.json'), fetch('/data/vegetation/trees.f32')]);
  if (!indexResponse.ok || !dataResponse.ok) throw new Error('Unable to load vegetation assets');
  return { tiles: await indexResponse.json() as VegetationTile[], instances: new Float32Array(await dataResponse.arrayBuffer()) };
}

export { createHeightSampler };
