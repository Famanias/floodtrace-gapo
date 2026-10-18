import * as THREE from 'three';
import { lngLatToScene } from '../src/geo/projection';
import type { GridInfo } from '../src/geo/grid';

interface RoadFeature { geometry?: { type: string; coordinates: unknown }; properties?: { road_class?: string } }

export async function createRoads(sample: (x: number, z: number) => number, _grid?: GridInfo): Promise<THREE.Mesh> {
  const response = await fetch('/data/osm/roads.geojson'); if (!response.ok) throw new Error('Unable to load roads'); const json = await response.json() as { features: RoadFeature[] };
  const positions: number[] = []; const indices: number[] = []; let vertex = 0;
  for (const feature of json.features ?? []) {
    if (feature.geometry?.type !== 'LineString' || !Array.isArray(feature.geometry.coordinates)) continue; const points = feature.geometry.coordinates as [number, number][]; const width = feature.properties?.road_class === 'major' ? 10 : feature.properties?.road_class === 'minor' ? 7 : 5;
    for (let i = 0; i < points.length - 1; i++) { const a = lngLatToScene(points[i]); const b = lngLatToScene(points[i + 1]); const dx = b[0] - a[0]; const dz = b[2] - a[2]; const len = Math.hypot(dx, dz) || 1; const nx = -dz / len * width / 2; const nz = dx / len * width / 2; const ax = a[0] + nx, az = a[2] + nz, bx = a[0] - nx, bz = a[2] - nz, cx = b[0] + nx, cz = b[2] + nz, dx2 = b[0] - nx, dz2 = b[2] - nz; positions.push(ax, sample(ax, az) + 0.3, az, bx, sample(bx, bz) + 0.3, bz, cx, sample(cx, cz) + 0.3, cz, dx2, sample(dx2, dz2) + 0.3, dz2); indices.push(vertex, vertex + 1, vertex + 2, vertex + 2, vertex + 1, vertex + 3); vertex += 4; }
  }
  const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3)); geometry.setIndex(indices); geometry.computeVertexNormals(); const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: '#8f8270', roughness: 0.95 })); mesh.name = 'roads'; mesh.receiveShadow = true; return mesh;
}
