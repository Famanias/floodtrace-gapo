import * as THREE from 'three';
import type { GridInfo } from '../src/geo/grid';
import { createHeightSampler } from '../src/geo/heightSampler';

export type Species = 0 | 1 | 2;
export type VegetationInstance = [x: number, y: number, z: number, scale: number, rotationY: number, species: number];
export interface VegetationTile { tx: number; tz: number; start: number; count: number; minX: number; minZ: number; maxX: number; maxZ: number }
export interface VegetationBuild { group: THREE.Group; meshes: THREE.InstancedMesh[]; update: (camera: THREE.Camera) => number; }

function isFiniteNumber(value: unknown): value is number { return typeof value === 'number' && Number.isFinite(value); }

/** Validate the JSON index and binary record count before building GPU meshes. */
export function validateVegetationAssets(rawTiles: unknown, instances: Float32Array): { tiles: VegetationTile[]; instances: Float32Array } {
  if (!Array.isArray(rawTiles) || rawTiles.length === 0) throw new Error('vegetation index is empty or malformed');
  const tiles = rawTiles.map((raw, index) => {
    if (typeof raw !== 'object' || raw === null) throw new Error(`vegetation tile ${index} is malformed`);
    const value = raw as Record<string, unknown>;
    const integerKeys = ['tx', 'tz', 'start', 'count'];
    if (integerKeys.some((key) => typeof value[key] !== 'number' || !Number.isInteger(value[key]) || (key === 'start' || key === 'count') && (value[key] as number) < 0)) {
      throw new Error(`vegetation tile ${index} has invalid index fields`);
    }
    const bounds = ['minX', 'minZ', 'maxX', 'maxZ'];
    if (bounds.some((key) => !isFiniteNumber(value[key]))) throw new Error(`vegetation tile ${index} has invalid bounds`);
    if ((value.minX as number) > (value.maxX as number) || (value.minZ as number) > (value.maxZ as number)) throw new Error(`vegetation tile ${index} has inverted bounds`);
    return value as unknown as VegetationTile;
  });
  const ordered = [...tiles].sort((a, b) => a.start - b.start);
  let cursor = 0;
  for (const tile of ordered) {
    if (tile.start !== cursor) throw new Error(`vegetation index has a gap or overlap at record ${tile.start}`);
    cursor += tile.count;
  }
  if (cursor <= 0 || instances.length !== cursor * 6) throw new Error(`vegetation binary length ${instances.length} does not match ${cursor * 6} records`);
  if (!instances.every(Number.isFinite)) throw new Error('vegetation binary contains non-finite values');
  return { tiles, instances };
}

export function visibleCountForDistance(total: number, distanceM: number): number {
  if (total <= 0) return 0;
  const factor = distanceM <= 2500 ? 1 : distanceM <= 5000 ? 0.5 : 0.2;
  return Math.max(0, Math.floor(total * factor));
}

function assemble(parts: Array<{ geometry: THREE.BufferGeometry; color: (y: number) => THREE.Color }>): THREE.BufferGeometry {
  const positions: number[] = []; const indices: number[] = []; const colors: number[] = []; let offset = 0;
  for (const part of parts) {
    const source = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry; const position = source.getAttribute('position');
    for (let i = 0; i < position.count; i++) { const y = position.getY(i); positions.push(position.getX(i), y, position.getZ(i)); const color = part.color(y); colors.push(color.r, color.g, color.b); indices.push(offset + i); }
    offset += position.count;
  }
  const result = new THREE.BufferGeometry(); result.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3)); result.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3)); result.setIndex(indices); result.computeVertexNormals(); result.computeBoundingSphere(); return result;
}

function canopyColor(y: number, min: number, max: number): THREE.Color {
  return new THREE.Color('#424327').lerp(new THREE.Color('#656437'), THREE.MathUtils.clamp((y - min) / Math.max(0.001, max - min), 0, 1));
}

export function createSpeciesGeometries(): Record<Species, THREE.BufferGeometry> {
  const trunk = new THREE.Color('#5a4630');
  const broadleafCanopy = new THREE.ConeGeometry(4.5, 8, 6); broadleafCanopy.translate(0, 9, 0);
  const broadleaf = assemble([{ geometry: new THREE.CylinderGeometry(0.7, 0.9, 8, 6), color: () => trunk }, { geometry: broadleafCanopy, color: (y) => canopyColor(y, 5, 13) }]); // 24 + 12 = 36 triangles
  const palmCanopy = new THREE.ConeGeometry(5, 8, 8); palmCanopy.translate(0, 14, 0);
  const palm = assemble([{ geometry: new THREE.CylinderGeometry(0.35, 0.55, 12, 6), color: () => trunk }, { geometry: palmCanopy, color: (y) => canopyColor(y, 10, 18) }]); // 24 + 16 = 40 triangles
  const shrubCanopy = new THREE.ConeGeometry(2.5, 3, 3); shrubCanopy.translate(0, 2.5, 0);
  const shrub = assemble([{ geometry: new THREE.CylinderGeometry(0.35, 0.45, 2, 3), color: () => trunk }, { geometry: shrubCanopy, color: (y) => canopyColor(y, 1, 4) }]); // 12 + 6 = 18 triangles
  return { 0: broadleaf, 1: palm, 2: shrub };
}

function materialForSpecies(species: Species): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, name: 'vegetation-' + species });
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
  if (!indexResponse.ok) throw new Error(`vegetation index ${indexResponse.status}`);
  if (!dataResponse.ok) throw new Error(`vegetation binary ${dataResponse.status}`);
  const rawTiles = await indexResponse.json();
  const instances = new Float32Array(await dataResponse.arrayBuffer());
  return validateVegetationAssets(rawTiles, instances);
}

export { createHeightSampler };
