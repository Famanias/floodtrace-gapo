import * as THREE from 'three';
import { createHeightSampler } from '../src/geo/heightSampler';

export type Species = 0 | 1 | 2;
export type VegetationInstance = [x: number, y: number, z: number, scale: number, rotationY: number, species: number];
export interface VegetationTile {
  tx: number;
  tz: number;
  start: number;
  count: number;
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}
export interface VegetationBuild {
  group: THREE.Group;
  meshes: THREE.InstancedMesh[];
  update: (camera: THREE.Camera) => number;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Validate the JSON index and binary record count before building GPU meshes. */
export function validateVegetationAssets(
  rawTiles: unknown,
  instances: Float32Array,
): { tiles: VegetationTile[]; instances: Float32Array } {
  if (!Array.isArray(rawTiles) || rawTiles.length === 0) throw new Error('vegetation index is empty or malformed');
  const tiles = rawTiles.map((raw, index) => {
    if (typeof raw !== 'object' || raw === null) throw new Error(`vegetation tile ${index} is malformed`);
    const value = raw as Record<string, unknown>;
    const integerKeys = ['tx', 'tz', 'start', 'count'];
    if (
      integerKeys.some(
        (key) =>
          typeof value[key] !== 'number' ||
          !Number.isInteger(value[key]) ||
          ((key === 'start' || key === 'count') && (value[key] as number) < 0),
      )
    ) {
      throw new Error(`vegetation tile ${index} has invalid index fields`);
    }
    const bounds = ['minX', 'minZ', 'maxX', 'maxZ'];
    if (bounds.some((key) => !isFiniteNumber(value[key]))) throw new Error(`vegetation tile ${index} has invalid bounds`);
    if ((value.minX as number) > (value.maxX as number) || (value.minZ as number) > (value.maxZ as number)) {
      throw new Error(`vegetation tile ${index} has inverted bounds`);
    }
    return value as unknown as VegetationTile;
  });
  const ordered = [...tiles].sort((a, b) => a.start - b.start);
  let cursor = 0;
  for (const tile of ordered) {
    if (tile.start !== cursor) throw new Error(`vegetation index has a gap or overlap at record ${tile.start}`);
    cursor += tile.count;
  }
  if (cursor <= 0 || instances.length !== cursor * 6) {
    throw new Error(`vegetation binary length ${instances.length} does not match ${cursor * 6} records`);
  }
  if (!instances.every(Number.isFinite)) throw new Error('vegetation binary contains non-finite values');
  return { tiles, instances };
}

export function visibleCountForDistance(total: number, distanceM: number): number {
  if (total <= 0) return 0;
  const factor = distanceM <= 2500 ? 1 : distanceM <= 5000 ? 0.5 : 0.2;
  return Math.max(0, Math.floor(total * factor));
}

function assemble(
  parts: Array<{ geometry: THREE.BufferGeometry; color: (y: number, x: number, z: number) => THREE.Color }>,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const colors: number[] = [];
  let offset = 0;
  for (const part of parts) {
    const source = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry;
    const position = source.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i);
      const y = position.getY(i);
      const z = position.getZ(i);
      positions.push(x, y, z);
      const color = part.color(y, x, z);
      colors.push(color.r, color.g, color.b);
      indices.push(offset + i);
    }
    offset += position.count;
    if (source !== part.geometry) source.dispose();
    part.geometry.dispose();
  }
  const result = new THREE.BufferGeometry();
  result.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  result.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  result.setIndex(indices);
  result.computeVertexNormals();
  result.computeBoundingSphere();
  return result;
}

function tropicalCanopyColor(y: number, min: number, max: number, darkHex: string, lightHex: string): THREE.Color {
  const t = THREE.MathUtils.clamp((y - min) / Math.max(0.001, max - min), 0, 1);
  return new THREE.Color(darkHex).lerp(new THREE.Color(lightHex), t);
}

/** Build 6 arched coconut-palm frond blades (4 triangles each = 24 triangles). */
function createPalmFrondsGeometry(crownY: number, tipOffsetX: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const frondCount = 6;
  const midR = 2.6;
  const tipR = 5.0;
  const midRise = 1.05;
  const tipDrop = -1.25;
  const halfWidth = 0.62;

  for (let i = 0; i < frondCount; i++) {
    const angle = (i / frondCount) * Math.PI * 2 + 0.25;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const perpX = -sinA;
    const perpZ = cosA;

    const p0: [number, number, number] = [tipOffsetX, crownY, 0];
    const pMidL: [number, number, number] = [
      tipOffsetX + cosA * midR + perpX * halfWidth,
      crownY + midRise,
      sinA * midR + perpZ * halfWidth,
    ];
    const pMidR: [number, number, number] = [
      tipOffsetX + cosA * midR - perpX * halfWidth,
      crownY + midRise,
      sinA * midR - perpZ * halfWidth,
    ];
    const pTip: [number, number, number] = [
      tipOffsetX + cosA * tipR,
      crownY + tipDrop,
      sinA * tipR,
    ];

    // Upper and underside faces (double-sided visual without needing DoubleSide material)
    // Inner triangle: p0 -> pMidL -> pMidR
    positions.push(...p0, ...pMidL, ...pMidR);
    // Outer triangle: pMidL -> pTip -> pMidR
    positions.push(...pMidL, ...pTip, ...pMidR);
    // Slight underside volume so low viewing angles stay lush
    positions.push(...p0, ...pMidR, ...pMidL);
    positions.push(...pMidR, ...pTip, ...pMidL);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

export function createSpeciesGeometries(): Record<Species, THREE.BufferGeometry> {
  const bark = new THREE.Color('#5c4a38');
  const palmBark = new THREE.Color('#7a6a58');

  // Species 0 — Tropical broadleaf (narra/mango/rainforest): 10 + 20 + 8 = 38 tris (<= 40)
  const broadleafTrunk = new THREE.CylinderGeometry(0.42, 0.72, 6.2, 5, 1, true);
  broadleafTrunk.translate(0, 3.1, 0);
  const mainCrown = new THREE.IcosahedronGeometry(4.3, 0);
  mainCrown.scale(1.12, 0.78, 1.05);
  mainCrown.translate(0, 8.2, 0);
  const sideCrown = new THREE.OctahedronGeometry(2.5, 0);
  sideCrown.scale(1.1, 0.8, 1.0);
  sideCrown.translate(1.8, 7.2, 0.9);
  const broadleaf = assemble([
    { geometry: broadleafTrunk, color: () => bark },
    { geometry: mainCrown, color: (y) => tropicalCanopyColor(y, 5.2, 11.6, '#234221', '#4f7a34') },
    { geometry: sideCrown, color: (y) => tropicalCanopyColor(y, 5.2, 9.5, '#2b4c26', '#5c883c') },
  ]);

  // Species 1 — Coconut palm: 30 + 24 = 54 tris (<= 60)
  const palmTrunk = new THREE.CylinderGeometry(0.24, 0.44, 12.2, 5, 3, true);
  palmTrunk.translate(0, 6.1, 0);
  const posAttr = palmTrunk.getAttribute('position');
  for (let i = 0; i < posAttr.count; i++) {
    const t = posAttr.getY(i) / 12.2;
    posAttr.setX(i, posAttr.getX(i) + 1.15 * t * t);
  }
  const palmFronds = createPalmFrondsGeometry(12.1, 1.15);
  const palm = assemble([
    { geometry: palmTrunk, color: (y) => palmBark.clone().multiplyScalar(0.85 + 0.25 * (y / 12.2)) },
    { geometry: palmFronds, color: (y) => tropicalCanopyColor(y, 10.8, 13.2, '#2d5724', '#65943c') },
  ]);

  // Species 2 — Tropical shrub/understory: 20 tris (<= 20)
  const shrubCrown = new THREE.IcosahedronGeometry(2.1, 0);
  shrubCrown.scale(1.15, 0.72, 1.08);
  shrubCrown.translate(0, 1.3, 0);
  const shrub = assemble([
    { geometry: shrubCrown, color: (y) => tropicalCanopyColor(y, 0.2, 2.8, '#294822', '#527e35') },
  ]);

  return { 0: broadleaf, 1: palm, 2: shrub };
}

function materialForSpecies(species: Species): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0,
    flatShading: true,
    name: 'vegetation-' + species,
  });
}

function instanceTint(x: number, z: number, species: Species): THREE.Color {
  // Deterministic organic foliage tint per tree so hills look richly variegated
  const h = Math.abs(Math.sin(x * 12.9898 + z * 78.233 + species * 37.719) * 43758.5453) % 1;
  const tint = new THREE.Color();
  tint.setHSL(0.24 + (h - 0.5) * 0.055, 0.08 + h * 0.14, 0.84 + h * 0.26);
  return tint;
}

export function buildVegetation(
  tiles: VegetationTile[],
  instances: Float32Array,
  /** Height of the drawn ground. Without it, trees keep the height stored in their file. */
  ground?: (x: number, z: number) => number,
): VegetationBuild {
  const geometries = createSpeciesGeometries();
  const materials: Record<Species, THREE.MeshStandardMaterial> = {
    0: materialForSpecies(0),
    1: materialForSpecies(1),
    2: materialForSpecies(2),
  };
  const group = new THREE.Group();
  group.name = 'vegetation';
  const meshes: THREE.InstancedMesh[] = [];

  const matrix = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scaleVec = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  for (const tile of tiles) {
    const bySpecies: Record<Species, VegetationInstance[]> = { 0: [], 1: [], 2: [] };
    for (let i = 0; i < tile.count; i++) {
      const offset = (tile.start + i) * 6;
      const species = Math.max(0, Math.min(2, Math.round(instances[offset + 5] ?? 0))) as Species;
      const x = instances[offset] ?? 0;
      const z = instances[offset + 2] ?? 0;
      bySpecies[species].push([
        x,
        ground ? ground(x, z) : (instances[offset + 1] ?? 0),
        z,
        instances[offset + 3] ?? 1,
        instances[offset + 4] ?? 0,
        species,
      ]);
    }
    for (const species of [0, 1, 2] as Species[]) {
      const rows = bySpecies[species];
      if (!rows.length) continue;
      const mesh = new THREE.InstancedMesh(geometries[species], materials[species], rows.length);
      mesh.name = `vegetation-tile-${tile.tx}-${tile.tz}-${species}`;
      mesh.castShadow = species !== 2; // Skip shrub shadow casting to keep GPU light
      mesh.receiveShadow = true;

      for (let i = 0; i < rows.length; i++) {
        const [x, y, z, scale, rotation] = rows[i];
        pos.set(x, y, z);
        quat.setFromAxisAngle(up, rotation);
        scaleVec.set(scale, scale, scale);
        matrix.compose(pos, quat, scaleVec);
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, instanceTint(x, z, species));
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

      const center = new THREE.Vector3((tile.minX + tile.maxX) / 2, 0, (tile.minZ + tile.maxZ) / 2);
      const radius = Math.hypot(tile.maxX - tile.minX, tile.maxZ - tile.minZ) / 2 + 48;
      mesh.boundingSphere = new THREE.Sphere(center.clone(), radius);
      mesh.userData.tileCenter = center;
      mesh.userData.tileRadius = radius;
      mesh.userData.totalCount = rows.length;
      group.add(mesh);
      meshes.push(mesh);
    }
  }

  const camPos = new THREE.Vector3();
  const frustum = new THREE.Frustum();
  const projScreen = new THREE.Matrix4();
  const sphere = new THREE.Sphere();

  const update = (camera: THREE.Camera) => {
    camera.getWorldPosition(camPos);
    camera.updateMatrixWorld();
    projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreen);
    let total = 0;
    for (const mesh of meshes) {
      const center = mesh.userData.tileCenter as THREE.Vector3;
      const radius = mesh.userData.tileRadius as number;
      sphere.set(center, radius);
      if (!frustum.intersectsSphere(sphere)) {
        mesh.count = 0;
        continue;
      }
      const distance = camPos.distanceTo(center);
      mesh.count = visibleCountForDistance(mesh.userData.totalCount as number, distance);
      total += mesh.count;
    }
    return total;
  };
  return { group, meshes, update };
}

export async function loadVegetation(): Promise<{ tiles: VegetationTile[]; instances: Float32Array }> {
  const [indexResponse, dataResponse] = await Promise.all([
    fetch('/data/vegetation/index.json'),
    fetch('/data/vegetation/trees.f32'),
  ]);
  if (!indexResponse.ok) throw new Error(`vegetation index ${indexResponse.status}`);
  if (!dataResponse.ok) throw new Error(`vegetation binary ${dataResponse.status}`);
  const rawTiles = await indexResponse.json();
  const instances = new Float32Array(await dataResponse.arrayBuffer());
  return validateVegetationAssets(rawTiles, instances);
}

export { createHeightSampler };
